import * as cdk from 'aws-cdk-lib';
import { Template } from 'aws-cdk-lib/assertions';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import { AGENT_EXECUTION_ROLE_LOGICAL_ID, DeliveryStack } from '../lib/delivery-stack.js';

const REPOSITORY = 'quattro004/Agent004';
const OIDC_HOST = 'token.actions.githubusercontent.com';

interface Statement {
  Effect: string;
  Action?: string | string[];
  NotAction?: string | string[];
  Resource?: unknown;
  Condition?: Record<string, Record<string, unknown>>;
}

type Resources = Record<
  string,
  { Type: string; Properties?: Record<string, unknown> & { RoleName?: string } }
>;

function buildStack(): { template: Template; resources: Resources } {
  const app = new cdk.App({ context: { 'aws:cdk:disable-asset-staging': true } });
  // A stand-in for MaxHeight-Data, so the test needs no Lambda bundling.
  const data = new cdk.Stack(app, 'Data', { env: { region: 'us-west-2' } });
  const controlTable = new dynamodb.Table(data, 'ControlTable', {
    partitionKey: { name: 'pk', type: dynamodb.AttributeType.STRING },
  });
  const stack = new DeliveryStack(app, 'MaxHeight-Delivery', {
    env: { region: 'us-west-2' },
    controlTable,
  });
  const template = Template.fromStack(stack);
  return { template, resources: template.toJSON().Resources as Resources };
}

function asArray<T>(value: T | T[] | undefined): T[] {
  return value === undefined ? [] : Array.isArray(value) ? value : [value];
}

/**
 * A resource ARN as readable text, with each intrinsic as a marker, so a test
 * can compare the whole pattern: `<acct>`, `<store>` for the release store's ARN
 * and `<GetAtt:Id.Attr>` for anything else.
 */
function arnText(value: unknown): string {
  if (typeof value === 'string') return value;
  const node = value as Record<string, unknown>;
  if ('Fn::Join' in node) {
    const [separator, parts] = node['Fn::Join'] as [string, unknown[]];
    return parts.map(arnText).join(separator);
  }
  if ('Ref' in node) return node.Ref === 'AWS::AccountId' ? '<acct>' : `<Ref:${node.Ref}>`;
  if ('Fn::GetAtt' in node) {
    const [id, attribute] = node['Fn::GetAtt'] as [string, string];
    return id.startsWith('ReleaseStore') && attribute === 'Arn'
      ? '<store>'
      : `<GetAtt:${id}.${attribute}>`;
  }
  throw new Error(`Unexpected intrinsic ${JSON.stringify(value)}`);
}

/** The logical ID of the role with this physical name. */
function roleId(resources: Resources, roleName: string): string {
  const found = Object.entries(resources).find(
    ([, r]) => r.Type === 'AWS::IAM::Role' && r.Properties?.RoleName === roleName,
  );
  if (!found) throw new Error(`No role named ${roleName} in the template.`);
  return found[0];
}

describe('MaxHeight-Delivery: permissions (delivery-iam.md properties 2-6 and 8)', () => {
  const { resources } = buildStack();
  const PREPARE = 'max-height-delivery-prepare';
  const RELEASE = 'max-height-delivery-release';
  const AGENT_DEPLOY = 'max-height-delivery-agent-deploy';
  const FRONTEND_DEPLOY = 'max-height-delivery-frontend-deploy';
  const ROLES = [PREPARE, RELEASE, AGENT_DEPLOY, FRONTEND_DEPLOY];

  /** Every statement of every identity policy attached to the role. */
  function statementsOf(roleName: string): Statement[] {
    const id = roleId(resources, roleName);
    return Object.values(resources)
      .filter((r) => r.Type === 'AWS::IAM::Policy')
      .filter((r) =>
        asArray(r.Properties!.Roles as { Ref: string }[]).some((ref) => ref.Ref === id),
      )
      .flatMap((r) => (r.Properties!.PolicyDocument as { Statement: Statement[] }).Statement);
  }

  const actionsOf = (statements: Statement[]): string[] =>
    statements.flatMap((s) => asArray(s.Action));
  const allStatements = (): { name: string; s: Statement }[] =>
    ROLES.flatMap((name) => statementsOf(name).map((s) => ({ name, s })));
  const json = (value: unknown): string => JSON.stringify(value);

  test('every role has a policy to inspect', () => {
    for (const name of ROLES) expect(statementsOf(name).length).toBeGreaterThan(0);
  });

  // Property 2.
  test('no role is granted an IAM action other than PassRole, and PassRole names a role', () => {
    const iamActions = allStatements().flatMap(({ s }) =>
      asArray(s.Action).filter((a) => a.toLowerCase().startsWith('iam:') || a === '*'),
    );
    expect(iamActions.every((a) => a === 'iam:PassRole')).toBe(true);

    const passRoles = allStatements().filter(({ s }) => asArray(s.Action).includes('iam:PassRole'));
    expect(passRoles.length).toBeGreaterThan(0);
    for (const { s } of passRoles) {
      for (const resource of asArray(s.Resource)) {
        expect(resource).not.toBe('*');
        // A role ARN: either spelled out, or the Arn of a role in this stack.
        const roleArn = (resource as { 'Fn::GetAtt'?: string[] })['Fn::GetAtt'];
        const named = roleArn
          ? resources[roleArn[0]]?.Type === 'AWS::IAM::Role' && roleArn[1] === 'Arn'
          : json(resource).includes(':role/');
        expect(named).toBe(true);
      }
      expect(s.Condition?.StringEquals?.['iam:PassedToService']).toBeDefined();
    }
  });

  // Property 3.
  test('nothing assumes a cdk-* role or passes the bootstrap cfn-exec role', () => {
    // Pattern-based, so `sts:*`, `*` and `sts:AssumeRole*` fail it as well as the exact action.
    const reachesAssumeRole = actionsOf(allStatements().map(({ s }) => s)).filter((a) =>
      /^(\*|sts:(\*|AssumeRole.*|\*AssumeRole.*))$/i.test(a),
    );
    expect(reachesAssumeRole).toEqual([]);
    const text = json(allStatements().map(({ s }) => s.Resource));
    expect(text).not.toContain('cdk-hnb659fds-deploy-role');
    expect(text).not.toContain('cdk-hnb659fds-file-publishing-role');
    expect(text).not.toContain('cdk-hnb659fds-image-publishing-role');
    expect(text).not.toContain('cfn-exec-role');
  });

  // Property 4: the narrow service role is the only one CloudFormation may be given.
  test('CreateChangeSet names the stack, the md-release prefix and its own service role', () => {
    const creates = statementsOf(PREPARE).filter((s) =>
      asArray(s.Action).includes('cloudformation:CreateChangeSet'),
    );
    expect(creates).toHaveLength(2);

    const [agent, frontend] = ['MaxHeight-Agent', 'MaxHeight-Frontend'].map((stackName) =>
      creates.find((s) => json(s.Resource).includes(`stack/${stackName}/`)),
    );
    for (const [statement, serviceRole] of [
      [agent, AGENT_DEPLOY],
      [frontend, FRONTEND_DEPLOY],
    ] as const) {
      expect(statement).toBeDefined();
      expect(statement!.Condition?.StringEquals?.['cloudformation:RoleArn']).toEqual({
        'Fn::GetAtt': [roleId(resources, serviceRole), 'Arn'],
      });
      expect(statement!.Condition?.StringLike?.['cloudformation:ChangeSetName']).toBe(
        'md-release-*',
      );
    }
  });

  test('every ExecuteChangeSet and DeleteChangeSet carries the md-release name condition', () => {
    const named = allStatements().filter(({ s }) =>
      asArray(s.Action).some((a) =>
        ['cloudformation:ExecuteChangeSet', 'cloudformation:DeleteChangeSet'].includes(a),
      ),
    );
    expect(named.map(({ name }) => name).sort()).toEqual([PREPARE, RELEASE]);
    for (const { name, s } of named) {
      const value = s.Condition?.StringLike?.['cloudformation:ChangeSetName'];
      // Release executes by change set ARN (PR #125 review, finding 3), and IAM's value for this
      // key when an ARN is passed is unverified until the pilot (T049), so the name and the ARN
      // form are both allowed, each only for an md-release-* change set.
      expect(asArray(value as string | string[]).map(arnText)).toEqual(
        name === RELEASE
          ? ['md-release-*', 'arn:aws:cloudformation:us-west-2:<acct>:changeSet/md-release-*/*']
          : ['md-release-*'],
      );
    }
  });

  // Property 5 (FR-020).
  test('nothing can write user data, spend controls or the runtime role', () => {
    const actions = actionsOf(allStatements().map(({ s }) => s));

    expect(actions.filter((a) => a.startsWith('dynamodb:'))).toEqual([
      'dynamodb:GetItem',
      'dynamodb:GetItem',
    ]);
    expect(
      actions.filter((a) => /^(cognito-idp|cognito-identity|budgets|sns|lambda):/.test(a)),
    ).toEqual(['lambda:InvokeFunction']);
    const agentCore = actions.filter((a) => a.startsWith('bedrock-agentcore:'));
    expect(new Set(agentCore)).toEqual(
      new Set(['bedrock-agentcore:GetAgentRuntime', 'bedrock-agentcore:UpdateAgentRuntime']),
    );
    const agentCoreResources = json(
      allStatements()
        .filter(({ s }) => asArray(s.Action).some((a) => a.startsWith('bedrock-agentcore:')))
        .map(({ s }) => s.Resource),
    );
    expect(agentCoreResources).not.toContain(':memory/');
    expect(agentCoreResources).toContain(':runtime/');
  });

  test('the halt key is the only control-table item the GitHub roles can read', () => {
    for (const name of [PREPARE, RELEASE]) {
      const reads = statementsOf(name).filter((s) =>
        asArray(s.Action).includes('dynamodb:GetItem'),
      );
      expect(reads).toHaveLength(1);
      expect(reads[0].Condition?.['ForAllValues:StringEquals']).toEqual({
        'dynamodb:LeadingKeys': ['CONTROL#HALT'],
      });
    }
  });

  // Property 6.
  test('only release can delete an image, and only from the bootstrap repository', () => {
    const deleters = allStatements().filter(({ s }) =>
      asArray(s.Action).some((a) => /^(s3|ecr):(Delete|BatchDelete)/.test(a)),
    );

    expect(deleters.map(({ name }) => name)).toEqual([RELEASE]);
    expect(actionsOf(deleters.map(({ s }) => s))).toEqual(['ecr:BatchDeleteImage']);
    expect(json(deleters[0].s.Resource)).toContain('cdk-hnb659fds-container-assets-');
  });

  // Property 8.
  test('every non-global statement is scoped to us-west-2', () => {
    const unscoped = allStatements()
      .filter(({ s }) => !asArray(s.Action).every((a) => a === 'iam:PassRole'))
      .filter(({ s }) => s.Condition?.StringEquals?.['aws:RequestedRegion'] !== 'us-west-2');
    expect(unscoped).toEqual([]);
  });

  test('the ECR authorization token is the only statement with a * resource', () => {
    const wildcard = allStatements().filter(({ s }) => asArray(s.Resource).includes('*'));
    expect(wildcard.map(({ s }) => asArray(s.Action))).toEqual([['ecr:GetAuthorizationToken']]);
  });

  // PR #125 review (second batch), finding 7: the CDK asset publisher resolves the repository URI
  // with DescribeRepositories before every image push (cdk-assets container-images handler,
  // `repositoryUri`), and rethrows any error but RepositoryNotFound, so without it staging the
  // agent image fails with AccessDenied.
  test('prepare can describe the bootstrap repository, and only that repository', () => {
    const describers = allStatements().filter(({ s }) =>
      asArray(s.Action).includes('ecr:DescribeRepositories'),
    );

    expect(describers.map(({ name }) => name)).toEqual([PREPARE]);
    expect(asArray(describers[0].s.Resource).map(arnText)).toEqual([
      'arn:aws:ecr:us-west-2:<acct>:repository/cdk-hnb659fds-container-assets-<acct>-us-west-2',
    ]);
  });

  // Property 4: `release` executes what `prepare` staged. It cannot stage anything or hand a
  // role to a service, so it cannot run a change set of its own making.
  test('the release role has no CreateChangeSet and no PassRole', () => {
    const actions = actionsOf(statementsOf(RELEASE));
    expect(
      actions.filter((a) => /^(cloudformation:CreateChangeSet|iam:PassRole)$/i.test(a)),
    ).toEqual([]);
    expect(
      actions.filter((a) => /^(\*|iam:\*|cloudformation:\*|cloudformation:Create\*)$/i.test(a)),
    ).toEqual([]);
  });

  // Property 2 (R5): the exact ARNs of a generated resource are not known to this stack, and
  // referencing the Agent stack would export its runtime and role (blocking their replacement).
  // So the narrowest pattern its own naming allows is pinned here, and the app test checks the
  // role's name prefix against the Agent stack's real logical ID.
  test('PassRole and runtime ARNs are the narrowest patterns, with no bare wildcard', () => {
    const passRoles = allStatements()
      .filter(({ s }) => asArray(s.Action).includes('iam:PassRole'))
      .flatMap(({ s }) => asArray(s.Resource).map(arnText));
    for (const resource of passRoles) {
      expect(resource).not.toBe('*');
      expect(resource).not.toMatch(/\/\*$/);
      expect(resource).not.toMatch(/:\*$/);
    }
    expect(passRoles).toContain(
      `arn:aws:iam::<acct>:role/MaxHeight-Agent-${AGENT_EXECUTION_ROLE_LOGICAL_ID}-*`,
    );

    const runtimes = allStatements()
      .filter(({ s }) => asArray(s.Action).some((a) => a.startsWith('bedrock-agentcore:')))
      .flatMap(({ s }) => asArray(s.Resource).map(arnText));
    expect(new Set(runtimes)).toEqual(
      new Set(['arn:aws:bedrock-agentcore:us-west-2:<acct>:runtime/MaxHeightAgent-??????????']),
    );
  });

  // research R6 / S1, S2: what `prepare` and `release` may write.
  describe('writes to the shared bootstrap bucket and to the release store', () => {
    const puts = (roleName: string): string[] =>
      statementsOf(roleName)
        .filter((s) => asArray(s.Action).includes('s3:PutObject'))
        .flatMap((s) => asArray(s.Resource).map(arnText))
        .sort();
    const BOOTSTRAP = 'arn:aws:s3:::cdk-hnb659fds-assets-<acct>-us-west-2';

    test('prepare publishes assets under md-release/ only, and writes its own candidates and pointer', () => {
      expect(puts(PREPARE)).toEqual(
        [
          `${BOOTSTRAP}/md-release/*`,
          '<store>/candidates/*',
          '<store>/pointers/latest-candidate.json',
        ].sort(),
      );
    });

    // PR #125 review, finding 6: a record under releases/ is written by release after approval,
    // and persona escalation and the cleanup keep-set trust it. prepare, which has no reviewer,
    // must not be able to rewrite one.
    test('prepare cannot write under releases/, where approved records live', () => {
      expect(puts(PREPARE).filter((r) => r.startsWith('<store>/releases/'))).toEqual([]);
      expect(puts(RELEASE)).toContain('<store>/releases/*');
    });

    test('only release can write the known-good pointer', () => {
      expect(puts(RELEASE)).toEqual(
        ['<store>/pointers/known-good.json', '<store>/releases/*'].sort(),
      );
      for (const name of [PREPARE, AGENT_DEPLOY, FRONTEND_DEPLOY]) {
        expect(puts(name).join()).not.toContain('known-good');
      }
    });

    // PR #125 review, finding 3: release re-hashes the site archive it is about to deploy, so a
    // bundle overwritten after approval is caught. It reads under the release prefix only.
    test('release reads the bootstrap bucket only under md-release/, and cannot write there', () => {
      const reads = statementsOf(RELEASE)
        .filter((s) => asArray(s.Action).includes('s3:GetObject'))
        .flatMap((s) => asArray(s.Resource).map(arnText))
        .filter((r) => r.startsWith(BOOTSTRAP));

      expect(reads).toEqual([`${BOOTSTRAP}/md-release/*`]);
      expect(puts(RELEASE).filter((r) => r.startsWith(BOOTSTRAP))).toEqual([]);
    });

    // PR #125 review, fourth batch, finding 2: prepare downloads the site archive by the object
    // version it recorded (`get-object --version-id`), which S3 authorizes as GetObjectVersion.
    test('prepare may read object versions under md-release/ only; release never needs to', () => {
      const versionReads = (roleName: string): string[] =>
        statementsOf(roleName)
          .filter((s) => asArray(s.Action).includes('s3:GetObjectVersion'))
          .flatMap((s) => asArray(s.Resource).map(arnText));

      expect(versionReads(PREPARE)).toEqual([`${BOOTSTRAP}/md-release/*`]);
      expect(versionReads(RELEASE)).toEqual([]);
    });

    test('prepare reads the bootstrap bucket only under md-release/, but may list it', () => {
      const reads = statementsOf(PREPARE).filter(
        (s) =>
          asArray(s.Action).includes('s3:GetObject') &&
          asArray(s.Resource)
            .map(arnText)
            .some((r) => r.startsWith(BOOTSTRAP)),
      );
      expect(reads.flatMap((s) => asArray(s.Resource).map(arnText))).toEqual([
        `${BOOTSTRAP}/md-release/*`,
      ]);
      const lists = statementsOf(PREPARE).filter(
        (s) =>
          asArray(s.Action).includes('s3:ListBucket') &&
          asArray(s.Resource).map(arnText).includes(BOOTSTRAP),
      );
      expect(lists).toHaveLength(1);
    });
  });

  test.each([
    [AGENT_DEPLOY, 'cloudformation.amazonaws.com'],
    [FRONTEND_DEPLOY, 'cloudformation.amazonaws.com'],
  ])('%s is a service role only CloudFormation in this account can assume', (name, service) => {
    const trust = resources[roleId(resources, name)].Properties!.AssumeRolePolicyDocument as {
      Statement: (Statement & { Principal: unknown })[];
    };
    expect(trust.Statement).toHaveLength(1);
    expect(trust.Statement[0].Principal).toEqual({ Service: service });
    expect(trust.Statement[0].Condition).toEqual({
      StringEquals: { 'aws:SourceAccount': { Ref: 'AWS::AccountId' } },
    });
  });

  test('the service roles hold only their contract permissions', () => {
    expect(new Set(actionsOf(statementsOf(AGENT_DEPLOY)))).toEqual(
      new Set([
        'bedrock-agentcore:UpdateAgentRuntime',
        'bedrock-agentcore:GetAgentRuntime',
        'iam:PassRole',
        'ssm:GetParameter',
        'ecr:BatchGetImage',
        'ecr:GetDownloadUrlForLayer',
        'ecr:BatchCheckLayerAvailability',
      ]),
    );
    expect(new Set(actionsOf(statementsOf(FRONTEND_DEPLOY)))).toEqual(
      new Set(['lambda:InvokeFunction', 'ssm:GetParameter']),
    );
  });
});

describe('MaxHeight-Delivery: identity and release store', () => {
  const { template, resources } = buildStack();

  test('registers the GitHub OIDC provider for the sts audience', () => {
    template.hasResourceProperties('AWS::IAM::OIDCProvider', {
      Url: `https://${OIDC_HOST}`,
      ClientIdList: ['sts.amazonaws.com'],
    });
  });

  // delivery-iam.md property 1: exactly one environment subject, the aud
  // condition, and no wildcard in sub.
  test.each([
    ['max-height-delivery-prepare', 'production-prepare'],
    ['max-height-delivery-release', 'production'],
  ])('%s trusts exactly the %s environment subject', (roleName, environment) => {
    const role = resources[roleId(resources, roleName)];
    const trust = role.Properties!.AssumeRolePolicyDocument as { Statement: Statement[] };

    expect(trust.Statement).toHaveLength(1);
    const [statement] = trust.Statement;
    expect(statement.Effect).toBe('Allow');
    expect(statement.Action).toBe('sts:AssumeRoleWithWebIdentity');
    // Only StringEquals: StringLike or ForAnyValue operators could carry a wildcard.
    expect(statement.Condition).toEqual({
      StringEquals: {
        [`${OIDC_HOST}:aud`]: 'sts.amazonaws.com',
        [`${OIDC_HOST}:sub`]: `repo:${REPOSITORY}:environment:${environment}`,
        // The environment subject does not carry the branch. Pinning the ref here makes AWS refuse
        // a job from any other branch even if the environment's branch policy is loosened.
        [`${OIDC_HOST}:ref`]: 'refs/heads/main',
      },
    });
  });

  test('both GitHub roles carry the permissions boundary and last at most an hour', () => {
    for (const name of ['max-height-delivery-prepare', 'max-height-delivery-release']) {
      const props = resources[roleId(resources, name)].Properties!;
      expect(props.PermissionsBoundary).toBeDefined();
      expect(props.MaxSessionDuration).toBe(3600);
    }
  });

  test('the boundary admits no IAM action except PassRole, and no org, account or AssumeRole', () => {
    const boundary = Object.values(resources).find(
      (r) =>
        r.Type === 'AWS::IAM::ManagedPolicy' &&
        r.Properties?.ManagedPolicyName === 'max-height-delivery-boundary',
    );
    const statements = (boundary!.Properties!.PolicyDocument as { Statement: Statement[] })
      .Statement;

    const excluded = statements.flatMap((s) => asArray(s.NotAction));
    expect(excluded).toEqual(
      expect.arrayContaining(['iam:*', 'organizations:*', 'account:*', 'sts:AssumeRole']),
    );
    const allowedIam = statements
      .filter((s) => s.Effect === 'Allow')
      .flatMap((s) => asArray(s.Action))
      .filter((a) => a.startsWith('iam:') || a === '*');
    expect(allowedIam).toEqual(['iam:PassRole']);
  });

  // delivery-iam.md property 7.
  test('the release store blocks public access, enforces TLS and has versioning enabled', () => {
    template.hasResourceProperties('AWS::S3::Bucket', {
      PublicAccessBlockConfiguration: {
        BlockPublicAcls: true,
        BlockPublicPolicy: true,
        IgnorePublicAcls: true,
        RestrictPublicBuckets: true,
      },
      VersioningConfiguration: { Status: 'Enabled' },
      BucketEncryption: {
        ServerSideEncryptionConfiguration: [
          { ServerSideEncryptionByDefault: { SSEAlgorithm: 'AES256' } },
        ],
      },
    });
    template.hasResourceProperties('AWS::S3::BucketPolicy', {
      PolicyDocument: {
        Statement: [
          {
            Effect: 'Deny',
            Action: 's3:*',
            Condition: { Bool: { 'aws:SecureTransport': 'false' } },
          },
        ],
      },
    });
  });
});
