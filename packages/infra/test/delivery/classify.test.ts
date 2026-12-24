import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { classify, type ChangeSet } from '../../lib/delivery/classify.js';

const fixtureDir = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');

/** PROVISIONAL fixtures: T048 replaces them with captured change sets. */
function fixture(name: string): ChangeSet {
  return JSON.parse(readFileSync(join(fixtureDir, `${name}.json`), 'utf8')) as ChangeSet;
}

const noChanges = {
  'MaxHeight-Agent': fixture('agent-no-changes'),
  'MaxHeight-Frontend': fixture('frontend-no-changes'),
};
const anyPaths = ['packages/infra/lib/agent-stack.ts'];

describe('classify (classification.md, routine path)', () => {
  test('no change in either stack is a no-op', () => {
    const result = classify({ changeSets: noChanges, changedPaths: anyPaths });

    expect(result).toEqual({ class: 'no-op', components: [], reasons: [] });
  });

  test('R1: only the runtime container image is routine, component agent-image', () => {
    const result = classify({
      changeSets: { ...noChanges, 'MaxHeight-Agent': fixture('agent-image-only') },
      changedPaths: anyPaths,
    });

    expect(result).toEqual({ class: 'routine', components: ['agent-image'], reasons: [] });
  });

  test('R2: only the site bundle source is routine, component site-content', () => {
    const result = classify({
      changeSets: { ...noChanges, 'MaxHeight-Frontend': fixture('frontend-site-only') },
      changedPaths: anyPaths,
    });

    expect(result).toEqual({ class: 'routine', components: ['site-content'], reasons: [] });
  });

  test('both together are routine with both components', () => {
    const result = classify({
      changeSets: {
        'MaxHeight-Agent': fixture('agent-image-only'),
        'MaxHeight-Frontend': fixture('frontend-site-only'),
      },
      changedPaths: anyPaths,
    });

    expect(result).toEqual({
      class: 'routine',
      components: ['agent-image', 'site-content'],
      reasons: [],
    });
  });
});

describe('classify fails closed (FR-007)', () => {
  function withAgent(change: Record<string, unknown>): ChangeSet {
    const base = fixture('agent-image-only');
    return { ...base, Changes: [{ Type: 'Resource', ResourceChange: change }] } as ChangeSet;
  }

  function runtimeChange(overrides: Record<string, unknown>): Record<string, unknown> {
    const resourceChange = fixture('agent-image-only').Changes[0]
      .ResourceChange as unknown as Record<string, unknown>;
    return { ...resourceChange, ...overrides };
  }

  function result(agent: ChangeSet) {
    return classify({
      changeSets: { ...noChanges, 'MaxHeight-Agent': agent },
      changedPaths: anyPaths,
    });
  }

  test('an image change beside an environment variable change is not routine', () => {
    const response = classify({
      changeSets: { ...noChanges, 'MaxHeight-Agent': fixture('agent-image-and-env') },
      changedPaths: anyPaths,
    });

    expect(response.class).toBe('infrastructure');
    expect(response.reasons).toEqual([expect.stringContaining('MaxHeight-Agent: Runtime')]);
  });

  test('an added resource is infrastructure', () => {
    const response = classify({
      changeSets: { ...noChanges, 'MaxHeight-Frontend': fixture('frontend-added-resource') },
      changedPaths: anyPaths,
    });

    expect(response.class).toBe('infrastructure');
    expect(response.components).toEqual([]);
    expect(response.reasons).toEqual([expect.stringContaining('ExtraBucket')]);
  });

  test.each(['Remove', 'Import', 'Dynamic', 'Surprise'])('Action %s is not routine', (Action) => {
    expect(result(withAgent(runtimeChange({ Action }))).class).toBe('infrastructure');
  });

  test.each(['True', 'Conditional'])('Replacement %s is not routine', (Replacement) => {
    expect(result(withAgent(runtimeChange({ Replacement }))).class).toBe('infrastructure');
  });

  test('an unrecognized resource type is never routine, even with the image property path', () => {
    expect(result(withAgent(runtimeChange({ ResourceType: 'AWS::Lambda::Function' }))).class).toBe(
      'infrastructure',
    );
  });

  test('a scope beyond Properties is not routine', () => {
    expect(result(withAgent(runtimeChange({ Scope: ['Properties', 'Metadata'] }))).class).toBe(
      'infrastructure',
    );
  });

  test('a modify with no details to prove it is not routine', () => {
    expect(result(withAgent(runtimeChange({ Details: [] }))).class).toBe('infrastructure');
  });

  test('a non-resource change is not routine', () => {
    const agent = fixture('agent-image-only');
    agent.Changes[0] = { ...agent.Changes[0], Type: 'Hook' } as never;

    expect(result(agent).class).toBe('infrastructure');
  });

  test('a field the rules do not read cannot downgrade a result', () => {
    const agent = fixture('agent-image-and-env');
    (agent as unknown as Record<string, unknown>).Description = 'only the image changed';

    expect(result(agent).class).toBe('infrastructure');
  });

  test('a missing stack response is never a no-op', () => {
    const response = classify({
      changeSets: { 'MaxHeight-Agent': fixture('agent-no-changes') },
      changedPaths: anyPaths,
    });

    expect(response.class).toBe('infrastructure');
    expect(response.reasons).toEqual([expect.stringContaining('MaxHeight-Frontend')]);
  });

  test('a FAILED change set that is not "no changes" is not a no-op', () => {
    const failed = {
      ...fixture('agent-no-changes'),
      StatusReason: 'Template format error',
    } as ChangeSet;

    expect(result(failed).class).toBe('infrastructure');
  });

  test('an unparseable response is not a no-op', () => {
    const response = classify({
      changeSets: { ...noChanges, 'MaxHeight-Agent': 'nope' as unknown as ChangeSet },
      changedPaths: anyPaths,
    });

    expect(response.class).toBe('infrastructure');
  });

  // PR #125 review, finding 7: a change set that is not finished, not executable or only
  // partly read must not classify as routine, whatever its changes look like so far.
  describe('a change set that is not complete, executable and fully read', () => {
    const routineAgent = () => fixture('agent-image-only') as unknown as Record<string, unknown>;
    const classified = (overrides: Record<string, unknown>) =>
      classify({
        changeSets: {
          ...noChanges,
          'MaxHeight-Agent': { ...routineAgent(), ...overrides } as unknown as ChangeSet,
        },
        changedPaths: anyPaths,
      });

    test('the complete, available fixture is still routine', () => {
      expect(classified({}).class).toBe('routine');
    });

    test.each(['CREATE_PENDING', 'CREATE_IN_PROGRESS', 'DELETE_COMPLETE', 'SOMETHING_NEW', null])(
      'Status %s is not routine',
      (Status) => {
        const response = classified({ Status });

        expect(response.class).toBe('infrastructure');
        expect(response.components).toEqual([]);
        expect(response.reasons).toEqual(['MaxHeight-Agent: change set is not complete']);
      },
    );

    test.each([
      'UNAVAILABLE',
      'OBSOLETE',
      'EXECUTE_IN_PROGRESS',
      'EXECUTE_COMPLETE',
      'EXECUTE_FAILED',
      null,
    ])('ExecutionStatus %s is not routine', (ExecutionStatus) => {
      const response = classified({ ExecutionStatus });

      expect(response.class).toBe('infrastructure');
      expect(response.reasons).toEqual(['MaxHeight-Agent: change set cannot be executed']);
    });

    test('a NextToken means more changes exist than were read, so it is not routine', () => {
      const response = classified({ NextToken: 'opaque-page-token' });

      expect(response.class).toBe('infrastructure');
      expect(response.reasons).toEqual(['MaxHeight-Agent: change set has more changes than read']);
    });

    test('the page token is never repeated in a reason', () => {
      const response = classified({ NextToken: 'opaque-page-token' });

      expect(JSON.stringify(response)).not.toContain('opaque-page-token');
    });

    test('FAILED with the no-changes reason still means unchanged', () => {
      const response = classify({
        changeSets: noChanges,
        changedPaths: anyPaths,
      });

      expect(response).toEqual({ class: 'no-op', components: [], reasons: [] });
    });
  });

  // Rule E2: an unknown commit range cannot rule out a persona change, so a routine
  // result is released as a behavior change, which needs the owner's golden-set comment.
  describe('E2: an unknown commit range', () => {
    test('a routine image change is a behavior change with the reason "baseline commit unknown"', () => {
      const response = classify({
        changeSets: { ...noChanges, 'MaxHeight-Agent': fixture('agent-image-only') },
        changedPaths: 'unknown',
      });

      expect(response).toEqual({
        class: 'behavior-change',
        components: ['agent-image'],
        reasons: ['baseline commit unknown'],
      });
    });

    test('a routine site-only change keeps its component', () => {
      const response = classify({
        changeSets: { ...noChanges, 'MaxHeight-Frontend': fixture('frontend-site-only') },
        changedPaths: 'unknown',
      });

      expect(response.class).toBe('behavior-change');
      expect(response.components).toEqual(['site-content']);
    });

    test('a no-op stays a no-op', () => {
      expect(classify({ changeSets: noChanges, changedPaths: 'unknown' }).class).toBe('no-op');
    });

    test('an infrastructure change is never lowered to a behavior change', () => {
      const response = classify({
        changeSets: { ...noChanges, 'MaxHeight-Frontend': fixture('frontend-added-resource') },
        changedPaths: 'unknown',
      });

      expect(response.class).toBe('infrastructure');
    });
  });
});

describe('classify escalation E1: persona source (classification.md)', () => {
  const persona = ['packages/agent/src/personality/persona.ts', 'README.md'];

  test('a routine image change with a changed persona path is a behavior change', () => {
    const response = classify({
      changeSets: { ...noChanges, 'MaxHeight-Agent': fixture('agent-image-only') },
      changedPaths: persona,
    });

    expect(response).toEqual({
      class: 'behavior-change',
      components: ['agent-image'],
      reasons: ['system prompt or persona source changed'],
    });
  });

  test('a routine site-only change with a changed persona path is a behavior change too', () => {
    const response = classify({
      changeSets: { ...noChanges, 'MaxHeight-Frontend': fixture('frontend-site-only') },
      changedPaths: persona,
    });

    expect(response.class).toBe('behavior-change');
    expect(response.components).toEqual(['site-content']);
  });

  test('a no-op stays a no-op', () => {
    expect(classify({ changeSets: noChanges, changedPaths: persona }).class).toBe('no-op');
  });

  test('persona source changes never lower a more severe class', () => {
    const response = classify({
      changeSets: { ...noChanges, 'MaxHeight-Frontend': fixture('frontend-added-resource') },
      changedPaths: persona,
    });

    expect(response.class).toBe('infrastructure');
    expect(response.reasons.join()).not.toContain('persona');
  });

  test('a path that only resembles the persona directory does not escalate', () => {
    const response = classify({
      changeSets: { ...noChanges, 'MaxHeight-Agent': fixture('agent-image-only') },
      changedPaths: [
        'packages/agent/src/personality-notes.md',
        'docs/packages/agent/src/personality/x.md',
      ],
    });

    expect(response.class).toBe('routine');
  });

  // R1: git quotes a path with unusual bytes (`"a/caf\303\251"`), so a persona file could hide
  // behind a quote. The workflow reads NUL-separated paths; this is the second line of defense.
  test.each([
    ['a quoted, C-escaped path', '"packages/agent/src/personality/caf\\303\\251.ts"'],
    ['a path with a newline', 'packages/agent/src/personality/a\nb.ts'],
    ['a path with a tab', 'packages/agent/src/personality/a\tb.ts'],
    ['a path with a DEL', 'packages/agent/src/personality/a\u007fb.ts'],
    ['a path with a NUL', 'packages/agent/src/personality/a\u0000b.ts'],
    ['an empty path', ''],
  ])('%s fails closed, without repeating the path', (_name, unreadable) => {
    const response = classify({
      changeSets: { ...noChanges, 'MaxHeight-Agent': fixture('agent-image-only') },
      changedPaths: [unreadable, 'README.md'],
    });

    expect(response).toEqual({
      class: 'infrastructure',
      components: [],
      reasons: ['a changed path could not be read safely, so a persona change cannot be ruled out'],
    });
  });

  test.each([
    ['null', null],
    ['a path that is not a string', [1]],
    ['a string instead of a list', 'packages/agent/src/personality/x.ts'],
  ])('changedPaths that is %s fails closed', (_name, bad) => {
    const response = classify({
      changeSets: { ...noChanges, 'MaxHeight-Agent': fixture('agent-image-only') },
      changedPaths: bad as unknown as string[],
    });

    expect(response.class).toBe('infrastructure');
  });

  test('a no-op change set with unreadable paths stays a no-op', () => {
    expect(classify({ changeSets: noChanges, changedPaths: ['"x"'] }).class).toBe('no-op');
  });

  // The workflow lists renames as a delete and an add (`--no-renames`), so moving a persona
  // file out of its directory still names the old path.
  test('a persona file moved out of its directory still escalates', () => {
    const response = classify({
      changeSets: { ...noChanges, 'MaxHeight-Agent': fixture('agent-image-only') },
      changedPaths: ['packages/agent/src/personality/persona.ts', 'packages/agent/src/other.ts'],
    });

    expect(response.class).toBe('behavior-change');
  });

  // The stutter-to-SSML transform shapes how the character sounds, so it is persona source too.
  test('a change to the stutter-to-SSML transform is a persona change', () => {
    const response = classify({
      changeSets: { ...noChanges, 'MaxHeight-Agent': fixture('agent-image-only') },
      changedPaths: ['packages/agent/src/voice/ssml.ts'],
    });

    expect(response).toEqual({
      class: 'behavior-change',
      components: ['agent-image'],
      reasons: ['system prompt or persona source changed'],
    });
  });

  test('other voice files do not escalate', () => {
    const response = classify({
      changeSets: { ...noChanges, 'MaxHeight-Agent': fixture('agent-image-only') },
      changedPaths: [
        'packages/agent/src/voice/ssml.test.ts',
        'packages/agent/src/voice/ssml.tsx',
        'packages/agent/src/voice/index.ts',
      ],
    });

    expect(response.class).toBe('routine');
  });
});
