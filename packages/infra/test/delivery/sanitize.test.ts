import { renderSummary, type SummaryInput } from '../../lib/delivery/sanitize.js';

const accountId = '123456789012';
const candidate = 'a'.repeat(40);
const deployed = 'b'.repeat(40);

function input(overrides: Partial<SummaryInput> = {}): SummaryInput {
  return {
    releaseId: '20261218T101500Z-abc1234',
    commit: candidate,
    deployedCommitBefore: deployed,
    classification: { class: 'routine', components: ['agent-image'], reasons: [] },
    state: 'prepared',
    ...overrides,
  };
}

const render = (overrides: Partial<SummaryInput> = {}) =>
  renderSummary(input(overrides), { accountId });

describe('public job summary (research R13, release-workflow.md)', () => {
  test('renders only the allowlisted fields for a prepared routine candidate', () => {
    expect(render()).toBe(
      [
        '### Max Height release candidate 20261218T101500Z-abc1234',
        '',
        '| Field | Value |',
        '| --- | --- |',
        `| Candidate | ${candidate} |`,
        `| Deployed now | ${deployed} |`,
        `| Commits | https://github.com/quattro004/Agent004/compare/${deployed}...${candidate} |`,
        '| Classification | routine |',
        '| Components | agent image |',
        '| Outcome | awaiting approval |',
        '',
      ].join('\n'),
    );
  });

  test('both components carry the not-atomic warning', () => {
    const text = render({
      classification: {
        class: 'routine',
        components: ['agent-image', 'site-content'],
        reasons: [],
      },
    });

    expect(text).toContain('| Components | agent image, site content |');
    expect(text).toContain('Frontend and agent are not released atomically');
  });

  test('an unknown deployed commit is shown as the pilot, with no compare link', () => {
    const text = render({ deployedCommitBefore: 'unknown' });

    expect(text).toContain('| Deployed now | unknown (pilot) |');
    expect(text).not.toContain('compare');
    expect(text).toContain('Hold a short signed-in conversation');
  });

  test('a refusal lists the readable reasons, using logical IDs only', () => {
    const text = render({
      classification: {
        class: 'infrastructure',
        components: [],
        reasons: ['MaxHeight-Agent: Runtime is not on the routine allowlist'],
      },
      state: 'refused',
      refusal: { reason: 'infrastructure', details: [] },
    });

    expect(text).toContain('| Classification | infrastructure |');
    expect(text).toContain('| Outcome | refused: infrastructure |');
    expect(text).toContain('- MaxHeight-Agent: Runtime is not on the routine allowlist');
  });

  describe('a refusal that names a long CDK logical ID (PR #125 review, finding 16)', () => {
    // CDK appends an 8-character hash to the construct path, so a logical ID is often longer
    // than 32 characters. Refusing it would crash the most common refusal, an infrastructure one.
    const logicalId = 'ExecutionRoleDefaultPolicy1234ABCD';
    const refusal = (reason: string) =>
      render({
        classification: { class: 'infrastructure', components: [], reasons: [reason] },
        state: 'refused',
        refusal: { reason: 'infrastructure', details: [] },
      });

    test('is rendered when it comes from the classifier, as a stack and a logical ID', () => {
      expect(logicalId.length).toBeGreaterThanOrEqual(32);

      const text = refusal(`MaxHeight-Agent: ${logicalId} is not on the routine allowlist`);

      expect(text).toContain(`- MaxHeight-Agent: ${logicalId} is not on the routine allowlist`);
    });

    test('still refuses a secret-shaped token in free text', () => {
      expect(() => refusal(`the key ${logicalId} changed`)).toThrow('secret-shaped');
    });

    test('still refuses a long token that merely follows a stack name in other words', () => {
      expect(() => refusal(`MaxHeight-Agent: changed ${logicalId}`)).toThrow('secret-shaped');
    });

    test('still refuses a sensitive value placed where a logical ID would be', () => {
      expect(() => refusal('MaxHeight-Agent: AKIAABCDEFGHIJKLMNOP is not on the routine')).toThrow(
        'sensitive',
      );
    });
  });

  test.each([
    ['verified', {}, 'verified'],
    ['failed', { failureReason: 'change-set-failed' as const }, 'failed: change-set-failed'],
    [
      'failed',
      {
        failureReason: 'verification-failed' as const,
        verification: {
          result: 'fail' as const,
          checks: [
            { name: 'runtime', result: 'pass' as const },
            { name: 'security', result: 'fail' as const },
          ],
        },
      },
      'failed: security',
    ],
  ])('outcome for a %s record', (state, extra, outcome) => {
    expect(render({ state: state as 'verified' | 'failed', ...extra })).toContain(
      `| Outcome | ${outcome} |`,
    );
  });

  test('a behavior change says checks cannot see it and asks for the golden-set comment (T042)', () => {
    const text = render({
      classification: {
        class: 'behavior-change',
        components: ['agent-image'],
        reasons: ['system prompt or persona source changed'],
      },
    });

    expect(text).toContain('| Classification | behavior change |');
    expect(text).toContain(
      "Automated checks cannot detect a change to the character's behavior. Approve only after reviewing the golden set, and put `golden-set reviewed` in your approval comment.",
    );
    expect(text).toContain('Hold a short signed-in conversation');
  });

  // PR #125 review, third batch, finding 6: the reason a candidate was escalated is what the
  // owner needs in order to know why the golden set matters, and every reason is scanned.
  test('a behavior change shows why it was escalated', () => {
    const text = render({
      deployedCommitBefore: 'unknown',
      classification: {
        class: 'behavior-change',
        components: ['agent-image'],
        reasons: ['production does not match the known-good release'],
      },
    });

    expect(text).toContain('- production does not match the known-good release');
    expect(text).toContain('| Deployed now | unknown (pilot) |');
  });

  test('a routine candidate carries no golden-set request', () => {
    expect(render()).not.toContain('golden-set');
  });

  test('a rollback is labelled and prompts the human check', () => {
    const text = render({ kind: 'rollback' });

    expect(text).toContain('Hold a short signed-in conversation');
  });

  describe('refuses sensitive content', () => {
    test.each([
      ['the account ID', `Runtime in ${accountId} changed`],
      ['an ARN', 'Runtime arn:aws:iam::0:role/x changed'],
      ['an email address', 'notify owner@example.com'],
      ['an AWS access key', 'key AKIAABCDEFGHIJKLMNOP'],
      ['a GitHub token', 'token ghp_abcdefghijklmnopqrstuvwxyz0123456789'],
      ['a JWT', 'token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abcdefghij'],
      ['a non-GitHub URL', 'see https://example.com/x'],
      ['a physical bucket name', 'bucket max-height-site-123456789012-us-west-2'],
      ['any 12-digit number', 'id 999999999999 changed'],
      // PR #125 review, third batch, finding 7: a hex neighbour is not a commit SHA.
      ['an account ID next to a hex letter', `MaxHeight-Agent: Bucket${accountId}a changed`],
      ['an account ID inside a longer word', `Bucket${accountId}f is not on the allowlist`],
      ['any 12-digit number next to hex letters', 'id ab999999999999cd changed'],
    ])('throws on %s in a reason', (_name, reason) => {
      expect(() =>
        render({ classification: { class: 'infrastructure', components: [], reasons: [reason] } }),
      ).toThrow('sensitive');
    });

    test('names what was refused without echoing it', () => {
      const secret = 'owner@example.com';
      try {
        render({ classification: { class: 'infrastructure', components: [], reasons: [secret] } });
        throw new Error('expected render to throw');
      } catch (error) {
        expect(String(error)).not.toContain(secret);
      }
    });

    test('throws on a malformed release ID, commit or check name', () => {
      expect(() => render({ releaseId: 'not-an-id' })).toThrow('releaseId');
      expect(() => render({ commit: 'abc' })).toThrow('commit');
      expect(() =>
        render({
          state: 'failed',
          failureReason: 'verification-failed',
          verification: { result: 'fail', checks: [{ name: 'owner@example.com', result: 'fail' }] },
        }),
      ).toThrow('check name');
    });
  });

  describe('a commit SHA that contains digits', () => {
    // About 4% of SHAs contain 12 decimal digits in a row. A naive \d{12} would
    // refuse those summaries at random.
    const digitsInSha = `ab${'123456789012'}${'c'.repeat(26)}`;

    test('is rendered, not mistaken for an account ID', () => {
      expect(digitsInSha).toHaveLength(40);
      expect(render({ commit: digitsInSha })).toContain(`| Candidate | ${digitsInSha} |`);
    });

    test('is rendered when the 12 digits begin the SHA', () => {
      const leading = `123456789012${'d'.repeat(28)}`;

      expect(render({ commit: leading })).toContain(leading);
    });

    test('is rendered next to an unrelated reason', () => {
      const text = render({
        commit: digitsInSha,
        classification: {
          class: 'infrastructure',
          components: [],
          reasons: ['a resource changed'],
        },
      });

      expect(text).toContain(`| Candidate | ${digitsInSha} |`);
    });

    test('is rendered even when the session account ID is exactly those digits', () => {
      expect(
        renderSummary(input({ commit: digitsInSha }), { accountId: '123456789012' }),
      ).toContain(digitsInSha);
    });
  });
});
