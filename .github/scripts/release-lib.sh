#!/usr/bin/env bash
# Shared shell functions for .github/workflows/release.yml.
#
# Source this file; it needs the AWS CLI with credentials already configured, `jq`,
# and RELEASE_STORE (the release store bucket name). Nothing here prints a value read
# from AWS: the workflow log is public (specs/004-continuous-delivery/research.md R13),
# so failures say what failed and never quote the service's reply.

STACKS=(MaxHeight-Agent MaxHeight-Frontend)

# require_value <what> <value>: stops the job when a value read from AWS is empty or the
# CLI's "no value" text. `set -e` does not see a failure hidden inside `export x "$(aws ...)"`,
# so every capture is assigned to a variable first and checked here. The value is never echoed.
require_value() {
  have_value "${2:-}" || {
    echo "Reading $1 returned nothing." >&2
    exit 1
  }
}

# have_value <value>: succeeds when the value is neither empty nor the CLI's "no value" text.
# For code that runs where `set -e` is switched off (inside an `if observe` call), which must
# `|| return 1` on it instead of exiting.
have_value() {
  case "${1:-}" in
    '' | None | null) return 1 ;;
  esac
}

# mask_value <value>: registers a value with the runner's log masker. Call it before the
# value is written anywhere else.
mask_value() {
  echo "::add-mask::$1"
}

# aws_error_note <stderr-file>: what the public log may say about a failed AWS CLI call: the
# service's error code and operation, or a category (lib/delivery/aws-error.ts). Prints nothing
# when the CLI that describes it cannot run, so a failure then says only that it failed. It
# never prints the file.
aws_error_note() {
  local input="$RUNNER_TEMP/aws-error-input.json" output="$RUNNER_TEMP/aws-error-output.json"
  jq -n --rawfile stderr "$1" '{stderr: $stderr}' >"$input" 2>/dev/null || return 0
  release_cli describe-aws-error --input "$input" --output "$output" >/dev/null 2>&1 || return 0
  jq -r '.message // empty' "$output" 2>/dev/null || true
}

# aws_run <what> <aws arguments...>: the AWS CLI with its stderr kept out of the public log. The
# CLI quotes role ARNs and resource names, which the runner's masker does not cover (the account
# ID is the only masked value), so stderr goes to a private file and a failure prints <what> and
# aws_error_note only (PR #125 review, finding 8). stdout is unchanged and so is the exit status,
# so `|| return 1`, `if !` and `$(...)` callers behave as they did with a bare `aws`.
aws_run() {
  local what="$1" err note rc=0
  shift
  err="$(mktemp)"
  aws "$@" 2>"$err" || rc=$?
  if [ "$rc" -ne 0 ]; then
    note="$(aws_error_note "$err")"
    echo "$what failed${note:+: $note}." >&2
  fi
  rm -f "$err"
  return "$rc"
}

# require_aws_cli: the release store uses conditional writes (`s3api put-object --if-match`),
# which need AWS CLI v2 2.22.5 or later. Fails here, at the start of the job, with a clear
# message rather than part-way through a release. The version rule is lib/delivery/aws-cli-version.ts.
require_aws_cli() {
  local banner
  banner="$(aws --version 2>&1)" || {
    echo "The AWS CLI is not installed or does not run." >&2
    exit 1
  }
  echo "AWS CLI: ${banner%% *}"
  jq -n --arg v "$banner" '{versionOutput: $v}' >"$RUNNER_TEMP/aws-cli-version.json"
  if ! release_cli check-aws-cli --input "$RUNNER_TEMP/aws-cli-version.json" --output "$RUNNER_TEMP/aws-cli-check.json"; then
    jq -r '.message // "The AWS CLI is too old for the release store."' "$RUNNER_TEMP/aws-cli-check.json" >&2 || true
    exit 1
  fi
}

# store_get_optional <key> <file>: writes the object to <file> and sets STORE_ETAG.
# Returns 1 when the object does not exist. Any other failure stops the job.
store_get_optional() {
  local err note
  err="$(mktemp)"
  if STORE_ETAG="$(aws s3api get-object --bucket "$RELEASE_STORE" --key "$1" "$2" \
    --query ETag --output text 2>"$err")"; then
    rm -f "$err"
    return 0
  fi
  if grep -q 'NoSuchKey' "$err"; then
    rm -f "$err"
    STORE_ETAG=""
    return 1
  fi
  note="$(aws_error_note "$err")"
  rm -f "$err"
  echo "Reading a release store object failed${note:+: $note}." >&2
  exit 1
}

# store_put <key> <file> [etag]: with an etag the write succeeds only if the object is
# unchanged since it was read (S3 conditional write); without one, only if it is new.
# Sets STORE_ETAG to the ETag of the object just written, so the next conditional write can
# chain on it (record_put).
store_put() {
  local condition=(--if-none-match '*') etag err note
  if [ -n "${3:-}" ]; then condition=(--if-match "$3"); fi
  err="$(mktemp)"
  if ! etag="$(aws s3api put-object --bucket "$RELEASE_STORE" --key "$1" --body "$2" \
    --content-type application/json "${condition[@]}" --query ETag --output text 2>"$err")"; then
    note="$(aws_error_note "$err")"
    rm -f "$err"
    echo "Writing a release store object failed${note:+: $note} (a concurrent run may have won)." >&2
    exit 1
  fi
  rm -f "$err"
  require_value "the ETag of the object just written" "$etag"
  STORE_ETAG="$etag"
}

# record_put <file>: writes this run's record at releases/<id>/record.json. The first write is
# create-only; every later one is conditional on the ETag this run's previous write returned,
# never on a fresh read. Re-reading only to fetch an ETag would pick up another writer's
# change and then overwrite it, which defeats the conditional write (PR #125 review, finding 4).
record_put() {
  local etag_file="$RUNNER_TEMP/record.etag" etag=""
  if [ -s "$etag_file" ]; then etag="$(cat "$etag_file")"; fi
  store_put "releases/$RELEASE_ID/record.json" "$1" "$etag"
  printf '%s' "$STORE_ETAG" >"$etag_file"
}

# record_get <file>: reads this run's record, and stops the job unless it is the object this
# run last wrote, so a later step never builds on, and then replaces, a record someone else changed.
# Returns 1 when there is no record (nothing was written yet).
record_get() {
  local want=""
  if [ -s "$RUNNER_TEMP/record.etag" ]; then want="$(cat "$RUNNER_TEMP/record.etag")"; fi
  store_get_optional "releases/$RELEASE_ID/record.json" "$1" || return 1
  if [ -z "$want" ] || [ "$STORE_ETAG" != "$want" ]; then
    echo "The release record is not the one this run last wrote (a concurrent run may have won)." >&2
    exit 1
  fi
}

# read_baseline <known-good-release-id or empty>: what production looks like now, as the
# ProductionBaseline in specs/004-continuous-delivery/data-model.md. `drift` and
# `hardStopActive` are unused (tasks.md C9, C10).
read_baseline() {
  local status='{}' sha='{}' stack value template
  for stack in "${STACKS[@]}"; do
    value="$(aws_run "Reading the status of $stack" cloudformation describe-stacks --stack-name "$stack" \
      --query 'Stacks[0].StackStatus' --output text)"
    require_value "the status of $stack" "$value"
    status="$(jq -c --arg k "$stack" --arg v "$value" '. + {($k): $v}' <<<"$status")"
    # Each step is its own assignment so a failure stops the job; an empty template would
    # otherwise hash to the well-known digest of nothing and look like a real baseline.
    template="$(aws_run "Reading the template of $stack" cloudformation get-template --stack-name "$stack" --output json \
      --query TemplateBody)"
    require_value "the template of $stack" "$template"
    template="$(jq -S -c . <<<"$template")"
    require_value "the canonical template of $stack" "$template"
    value="$(sha256sum <<<"$template" | cut -d' ' -f1)"
    require_value "the template hash of $stack" "$value"
    sha="$(jq -c --arg k "$stack" --arg v "$value" '. + {($k): $v}' <<<"$sha")"
  done
  jq -n --arg known "${1:-}" --argjson status "$status" --argjson sha "$sha" '{
    knownGoodReleaseId: (if $known == "" then null else $known end),
    stackStatus: $status,
    deployedTemplateSha256: $sha,
    drift: [],
    hardStopActive: false
  }'
}

# release_cli <command> --input <file> [--output <file>]: the thin wrapper over lib/delivery/cli.ts.
release_cli() {
  pnpm --filter @max-height/infra exec tsx bin/release-cli.ts "$@"
}

# template_sha256 <file>: the hash recorded for a template (keys sorted, compact), so prepare
# and release compute it the same way.
template_sha256() {
  jq -S -c . "$1" | sha256sum | cut -d' ' -f1
}

# put_summary <record-file>: the job summary comes only from the sanitizer.
put_summary() {
  jq -n --slurpfile record "$1" --arg accountId "$ACCOUNT_ID" \
    '{record: $record[0], accountId: $accountId}' >"$RUNNER_TEMP/summary-input.json"
  release_cli summary --input "$RUNNER_TEMP/summary-input.json" --output "$RUNNER_TEMP/summary.json"
  jq -r .markdown "$RUNNER_TEMP/summary.json" >>"$GITHUB_STEP_SUMMARY"
}
