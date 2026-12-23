import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const workflow = readFileSync(join(repoRoot, '.github', 'workflows', 'release.yml'), 'utf8');
const lib = readFileSync(join(repoRoot, '.github', 'scripts', 'release-lib.sh'), 'utf8');

interface Step {
  name: string;
  workingDirectory: string | null;
  /** The shell of the step with comment lines removed. */
  script: string;
}

/** release.yml has no YAML parser in the repo, so steps are cut at their `- name:` lines. */
function steps(): Step[] {
  const blocks = workflow.split(/^ {6}- name: /m).slice(1);

  return blocks.map((block) => {
    const [name] = block.split('\n');
    const run = block.split(/^ {8}run: \|\n/m)[1] ?? '';

    return {
      name,
      workingDirectory: /^ {8}working-directory: (.+)$/m.exec(block)?.[1] ?? null,
      script: run
        .split('\n')
        .filter((line) => !/^\s*#/.test(line))
        .join('\n'),
    };
  });
}

/** Every function and the STACKS array that release-lib.sh defines, which a step must source to use. */
function libNames(): string[] {
  const functions = [...lib.matchAll(/^([a-z_]+)\(\) \{/gm)].map((match) => match[1]);

  return [...functions, 'STACKS'];
}

// A step that calls a lib function without sourcing the lib fails with exit 127 (command not
// found) at the moment it matters: the staging step's failure path called aws_run unsourced
// and so ended before it archived the log (PR #125 review, second batch, finding 9).
describe('release.yml shell steps', () => {
  test('finds the steps and the lib functions it checks against', () => {
    expect(steps().length).toBeGreaterThan(20);
    expect(libNames()).toEqual(expect.arrayContaining(['aws_run', 'record_put', 'release_cli']));
  });

  test('every step that uses a release-lib.sh function sources it', () => {
    const names = libNames();
    const unsourced = steps()
      .filter(({ script }) => names.some((fn) => new RegExp(`\\b${fn}\\b`).test(script)))
      .filter(({ script }) => !/^\s*source \S*release-lib\.sh/m.test(script))
      .map(({ name }) => name);

    expect(unsourced).toEqual([]);
  });

  test('a step with a working-directory sources the lib from the workspace root', () => {
    const relative = steps()
      .filter(({ workingDirectory }) => workingDirectory !== null)
      .filter(({ script }) => /^\s*source \.github\/scripts\/release-lib\.sh/m.test(script))
      .map(({ name }) => name);

    expect(relative).toEqual([]);
  });
});

// `errexit` is off for a command that feeds a loop through process substitution, so a failed
// `jq` there leaves the loop empty and the step carries on as if nothing had been listed. A
// list is written to a file at the top level (where `errexit` applies) and read on a dedicated
// descriptor, so nothing inside the loop can consume it (PR #125 review, second batch,
// finding 5; AGENTS.md, "Releases and manual deploys").
describe('release.yml read loops', () => {
  test('no loop is fed by process substitution', () => {
    const offenders = steps().flatMap(({ name, script }) =>
      script
        .split('\n')
        .filter((line) => /<\(/.test(line))
        .map((line) => `${name}: ${line.trim()}`),
    );

    expect(offenders).toEqual([]);
  });

  test('every while-read loop reads its list from a dedicated descriptor', () => {
    const loops = steps().flatMap(({ name, script }) =>
      script
        .split('\n')
        .filter((line) => /\bwhile\b.*\bread\b/.test(line))
        .map((line) => ({ name, line: line.trim() })),
    );

    expect(loops.length).toBeGreaterThanOrEqual(4);
    expect(loops.filter(({ line }) => !/<&[3-9]\s*;/.test(line))).toEqual([]);
  });
});
