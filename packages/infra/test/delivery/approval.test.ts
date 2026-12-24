import { checkApproval, type Approval } from '../../lib/delivery/approval.js';

const owner = 'quattro004';
const approval = (overrides: Partial<Approval> = {}): Approval => ({
  state: 'approved',
  user: { login: owner },
  comment: '',
  environments: [{ name: 'production' }],
  ...overrides,
});

describe('release approval (FR-011, FR-014)', () => {
  test('the owner approving the production environment is accepted', () => {
    expect(checkApproval([approval()], owner)).toEqual({ approved: true, approver: owner });
  });

  test('the owner may approve their own run (self-review is allowed)', () => {
    expect(checkApproval([approval({ user: { login: owner } })], owner).approved).toBe(true);
  });

  test('logins compare case-insensitively, as GitHub does', () => {
    expect(checkApproval([approval({ user: { login: 'Quattro004' } })], owner).approved).toBe(true);
  });

  test('no approval refuses as rejected', () => {
    expect(checkApproval([], owner)).toEqual({ approved: false, reason: 'rejected' });
  });

  test('another approver refuses as rejected', () => {
    expect(checkApproval([approval({ user: { login: 'someone-else' } })], owner)).toEqual({
      approved: false,
      reason: 'rejected',
    });
  });

  test('a rejection refuses as rejected', () => {
    expect(checkApproval([approval({ state: 'rejected' })], owner)).toEqual({
      approved: false,
      reason: 'rejected',
    });
  });

  test('an approval for a different environment does not count', () => {
    expect(
      checkApproval([approval({ environments: [{ name: 'production-prepare' }] })], owner).approved,
    ).toBe(false);
  });

  test('a rejection by the owner outweighs an approval by the owner', () => {
    expect(checkApproval([approval(), approval({ state: 'rejected' })], owner).approved).toBe(
      false,
    );
  });

  test('an approval by someone else beside the owner approval is ignored, not accepted', () => {
    const result = checkApproval([approval({ user: { login: 'x' } }), approval()], owner);

    expect(result).toEqual({ approved: true, approver: owner });
  });

  test('an unreadable response fails closed', () => {
    expect(checkApproval('nope' as unknown as Approval[], owner).approved).toBe(false);
    expect(checkApproval([{} as Approval], owner).approved).toBe(false);
  });
});

describe('golden-set confirmation (FR-011)', () => {
  const reviewed = approval({ comment: 'golden-set reviewed, ship it' });

  test('a behavior change needs the owner’s approval comment to say golden-set reviewed', () => {
    expect(checkApproval([reviewed], owner, 'behavior-change')).toEqual({
      approved: true,
      approver: owner,
      goldenSet: true,
    });
  });

  test.each([
    ['no comment', approval()],
    ['an unrelated comment', approval({ comment: 'looks fine' })],
    ['a null comment', approval({ comment: null as unknown as string })],
  ])('a behavior change with %s is refused', (_name, approvalWithoutPhrase) => {
    expect(checkApproval([approvalWithoutPhrase], owner, 'behavior-change')).toEqual({
      approved: false,
      reason: 'rejected',
    });
  });

  test('the phrase from someone other than the owner does not count', () => {
    const other = approval({ user: { login: 'x' }, comment: 'golden-set reviewed' });

    expect(checkApproval([other, approval()], owner, 'behavior-change').approved).toBe(false);
  });

  test('the phrase is matched case-insensitively', () => {
    expect(
      checkApproval([approval({ comment: 'Golden-Set Reviewed' })], owner, 'behavior-change')
        .approved,
    ).toBe(true);
  });

  test.each(['routine', 'no-op'] as const)('a %s candidate needs no comment', (releaseClass) => {
    expect(checkApproval([approval()], owner, releaseClass)).toEqual({
      approved: true,
      approver: owner,
    });
  });
});
