import * as cdk from 'aws-cdk-lib';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as s3 from 'aws-cdk-lib/aws-s3';
import { Construct } from 'constructs';

/** contracts/delivery-iam.md. Owner-deployed only (constitution P11). */
export const GITHUB_REPOSITORY = 'quattro004/Agent004';
const OIDC_HOST = 'token.actions.githubusercontent.com';

export const PREPARE_ENVIRONMENT = 'production-prepare';
export const RELEASE_ENVIRONMENT = 'production';

/**
 * Where the two released stacks' assets live inside the shared bootstrap bucket and
 * repository. `prepare` may write nowhere else (S1), so a compromised run cannot plant
 * an object another stack's administrator deploy later consumes.
 */
export const RELEASE_ASSET_PREFIX = 'md-release/';
export const RELEASE_TAG_PREFIX = 'md-release-';

/**
 * The logical ID CloudFormation gives the Agent stack's execution role; its physical name is
 * `MaxHeight-Agent-<this>-<random>`. A test pins it to the real stack (R5).
 */
export const AGENT_EXECUTION_ROLE_LOGICAL_ID = 'ExecutionRole605A040B';

const REGION = 'us-west-2';
const QUALIFIER = cdk.DefaultStackSynthesizer.DEFAULT_QUALIFIER;
const AGENT_STACK = 'MaxHeight-Agent';
const FRONTEND_STACK = 'MaxHeight-Frontend';
const COGNITO_STACK = 'MaxHeight-Cognito';
const DATA_STACK = 'MaxHeight-Data';
/** Only `prepare` names change sets this way, so `release` can execute nothing else. */
const CHANGE_SET_PREFIX = 'md-release-*';
const HALT_KEY = 'CONTROL#HALT';

export interface DeliveryStackProps extends cdk.StackProps {
  /** Read-only here: `prepare` and `release` may `GetItem` the halt key and nothing else. */
  controlTable: dynamodb.ITable;
  /**
   * The ARN of a GitHub OIDC provider the account already has. An account can
   * hold only one provider per URL, so an existing one is imported, not
   * duplicated (`-c githubOidcProviderArn=<arn>`).
   */
  existingOidcProviderArn?: string;
}

/**
 * The identity and release store behind continuous delivery: the GitHub OIDC
 * trust, the two roles GitHub assumes, the narrow CloudFormation service roles,
 * and the private bucket that holds release records. Deployed by the owner with
 * temporary credentials, never by the pipeline it creates.
 */
export class DeliveryStack extends cdk.Stack {
  public readonly releaseStore: s3.Bucket;
  public readonly prepareRole: iam.Role;
  public readonly releaseRole: iam.Role;

  constructor(scope: Construct, id: string, props: DeliveryStackProps) {
    super(scope, id, props);

    const provider = props.existingOidcProviderArn
      ? iam.OidcProviderNative.fromOidcProviderArn(
          this,
          'GitHubOidcProvider',
          props.existingOidcProviderArn,
        )
      : new iam.OidcProviderNative(this, 'GitHubOidcProvider', {
          url: `https://${OIDC_HOST}`,
          clientIds: ['sts.amazonaws.com'],
        });

    // A permissions boundary only intersects with the identity policies, so an
    // allow-list written as "everything except" is the exact equivalent of a
    // deny list, without guessing at every IAM verb prefix a deny would need.
    const boundary = new iam.ManagedPolicy(this, 'Boundary', {
      managedPolicyName: 'max-height-delivery-boundary',
      statements: [
        new iam.PolicyStatement({
          effect: iam.Effect.ALLOW,
          notActions: ['iam:*', 'organizations:*', 'account:*', 'sts:AssumeRole'],
          resources: ['*'],
        }),
        new iam.PolicyStatement({ actions: ['iam:PassRole'], resources: ['*'] }),
      ],
    });

    // The warning targets identity policies, where NotAction silently widens
    // access. In a boundary it narrows it: whatever it excludes is out of reach
    // however generous the role's own policy is.
    cdk.Validations.of(this).acknowledge({
      id: 'CloudFormation-Validate::W2512',
      reason: 'The permissions boundary excludes IAM, organizations, account and AssumeRole.',
    });

    this.releaseStore = new s3.Bucket(this, 'ReleaseStore', {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      versioned: true,
      // The records are the audit trail (research R9): never deleted with the stack.
      removalPolicy: cdk.RemovalPolicy.RETAIN,
    });

    this.prepareRole = this.githubRole(
      'PrepareRole',
      'max-height-delivery-prepare',
      provider,
      PREPARE_ENVIRONMENT,
      boundary,
    );
    this.releaseRole = this.githubRole(
      'ReleaseRole',
      'max-height-delivery-release',
      provider,
      RELEASE_ENVIRONMENT,
      boundary,
    );

    const agentDeploy = this.serviceRole('AgentDeployRole', 'max-height-delivery-agent-deploy');
    const frontendDeploy = this.serviceRole(
      'FrontendDeployRole',
      'max-height-delivery-frontend-deploy',
    );
    this.grantServiceRoles(agentDeploy, frontendDeploy);
    this.grantPrepare(agentDeploy, frontendDeploy, props.controlTable);
    this.grantRelease(props.controlTable);

    new cdk.CfnOutput(this, 'ReleaseStoreName', { value: this.releaseStore.bucketName });
    new cdk.CfnOutput(this, 'PrepareRoleArn', { value: this.prepareRole.roleArn });
    new cdk.CfnOutput(this, 'ReleaseRoleArn', { value: this.releaseRole.roleArn });
  }

  /**
   * One statement, scoped to the one Region (property 8). `equals` and `like`
   * add to the conditions; a statement on a global action passes `global`.
   */
  private statement(spec: {
    actions: string[];
    resources: string[];
    equals?: Record<string, string>;
    like?: Record<string, string | string[]>;
    forAllValues?: Record<string, string[]>;
    global?: boolean;
  }): iam.PolicyStatement {
    const conditions: Record<string, Record<string, unknown>> = {};
    const equals = { ...(spec.global ? {} : { 'aws:RequestedRegion': REGION }), ...spec.equals };
    if (Object.keys(equals).length > 0) conditions.StringEquals = equals;
    if (spec.like) conditions.StringLike = spec.like;
    if (spec.forAllValues) conditions['ForAllValues:StringEquals'] = spec.forAllValues;
    return new iam.PolicyStatement({
      actions: spec.actions,
      resources: spec.resources,
      conditions,
    });
  }

  private stackArn(stackName: string): string {
    return `arn:aws:cloudformation:${this.region}:${this.account}:stack/${stackName}/*`;
  }

  private get bootstrapRepositoryArn(): string {
    return `arn:aws:ecr:${this.region}:${this.account}:repository/cdk-${QUALIFIER}-container-assets-${this.account}-${this.region}`;
  }

  private get bootstrapBucketArn(): string {
    return `arn:aws:s3:::cdk-${QUALIFIER}-assets-${this.account}-${this.region}`;
  }

  // The runtime's ID (<name>- plus ten characters) and its execution role's name
  // (MaxHeight-Agent-<logical id>-<random>) are generated, and naming the Agent stack's
  // resources here would export them and block their replacement. So each is matched by the
  // narrowest pattern its own stack's naming allows (accepted exception to property 2:
  // delivery-iam.md). Tests pin both patterns, and the role's logical ID to the real stack.
  private get runtimeArn(): string {
    return `arn:aws:bedrock-agentcore:${this.region}:${this.account}:runtime/MaxHeightAgent-??????????`;
  }

  private get executionRoleArn(): string {
    return `arn:aws:iam::${this.account}:role/MaxHeight-Agent-${AGENT_EXECUTION_ROLE_LOGICAL_ID}-*`;
  }

  private get bootstrapVersionParameterArn(): string {
    return `arn:aws:ssm:${this.region}:${this.account}:parameter/cdk-bootstrap/${QUALIFIER}/version`;
  }

  /** `prepare` stages change sets and publishes assets; it never executes one (property 4). */
  private grantPrepare(
    agentDeploy: iam.Role,
    frontendDeploy: iam.Role,
    controlTable: dynamodb.ITable,
  ): void {
    const role = this.prepareRole;
    const released = [this.stackArn(AGENT_STACK), this.stackArn(FRONTEND_STACK)];

    role.addToPolicy(
      this.statement({
        actions: [
          'cloudformation:DescribeStacks',
          'cloudformation:GetTemplate',
          'cloudformation:DescribeChangeSet',
          'cloudformation:ListChangeSets',
          'cloudformation:DescribeStackEvents',
        ],
        resources: [...released, this.stackArn(COGNITO_STACK), this.stackArn(DATA_STACK)],
      }),
    );

    // CloudFormation reuses a stack's stored service role when the caller names
    // none, and both stacks were last deployed with the administrator one. The
    // RoleArn condition fails closed on an absent key (research R4).
    for (const [stackName, serviceRole] of [
      [AGENT_STACK, agentDeploy],
      [FRONTEND_STACK, frontendDeploy],
    ] as const) {
      role.addToPolicy(
        this.statement({
          actions: ['cloudformation:CreateChangeSet'],
          resources: [this.stackArn(stackName)],
          equals: { 'cloudformation:RoleArn': serviceRole.roleArn },
          like: { 'cloudformation:ChangeSetName': CHANGE_SET_PREFIX },
        }),
      );
    }
    role.addToPolicy(
      this.statement({
        actions: ['cloudformation:DeleteChangeSet'],
        resources: released,
        like: { 'cloudformation:ChangeSetName': CHANGE_SET_PREFIX },
      }),
    );
    role.addToPolicy(
      this.statement({
        actions: ['iam:PassRole'],
        resources: [agentDeploy.roleArn, frontendDeploy.roleArn],
        equals: { 'iam:PassedToService': 'cloudformation.amazonaws.com' },
        global: true,
      }),
    );

    // Publishing assets: with the CLI-credentials synthesizer the caller pushes
    // them (research R6).
    role.addToPolicy(this.statement({ actions: ['ecr:GetAuthorizationToken'], resources: ['*'] }));
    role.addToPolicy(
      this.statement({
        actions: [
          'ecr:BatchCheckLayerAvailability',
          'ecr:InitiateLayerUpload',
          'ecr:UploadLayerPart',
          'ecr:CompleteLayerUpload',
          'ecr:PutImage',
          'ecr:BatchGetImage',
          'ecr:DescribeImages',
          // The asset publisher resolves the repository URI before each push.
          'ecr:DescribeRepositories',
        ],
        resources: [this.bootstrapRepositoryArn],
      }),
    );
    // S1: objects only under the release prefix. Listing and the location stay bucket-wide so
    // a missing key answers 404 rather than 403 (the asset publisher probes for existing
    // objects); that exposes key names, never contents.
    // `prepare` downloads the site archive by the object version it recorded, and S3 authorizes
    // `get-object --version-id` as GetObjectVersion, not GetObject (PR #125 review, fourth batch,
    // finding 2). `release` never reads by version.
    role.addToPolicy(
      this.statement({
        actions: ['s3:PutObject', 's3:GetObject', 's3:GetObjectVersion'],
        resources: [`${this.bootstrapBucketArn}/${RELEASE_ASSET_PREFIX}*`],
      }),
    );
    role.addToPolicy(
      this.statement({
        actions: ['s3:ListBucket', 's3:GetBucketLocation'],
        resources: [this.bootstrapBucketArn],
      }),
    );

    // S2: `prepare` writes candidates and the candidate pointer. It cannot write releases/*,
    // where `release` keeps a record only after approval (PR #125 review, finding 6), nor the
    // known-good pointer.
    role.addToPolicy(
      this.statement({
        actions: ['s3:PutObject'],
        resources: [
          this.releaseStore.arnForObjects('candidates/*'),
          this.releaseStore.arnForObjects('pointers/latest-candidate.json'),
        ],
      }),
    );
    this.grantReadsForChecks(role, controlTable);
    // The synthesizer's bootstrap-version rule reads this (T011 records what it emits).
    role.addToPolicy(
      this.statement({
        actions: ['ssm:GetParameter'],
        resources: [this.bootstrapVersionParameterArn],
      }),
    );
  }

  /** `release` executes what `prepare` staged under a narrow service role (property 4). */
  private grantRelease(controlTable: dynamodb.ITable): void {
    const role = this.releaseRole;
    const released = [this.stackArn(AGENT_STACK), this.stackArn(FRONTEND_STACK)];

    // Release executes by change set ARN, so a recreated change set of the same name cannot be
    // run (PR #125 review, finding 3). What `cloudformation:ChangeSetName` holds when an ARN is
    // passed is not documented, so the name and the ARN form are both allowed, each only for an
    // md-release-* change set; the pilot (T049) confirms which one IAM evaluates.
    role.addToPolicy(
      this.statement({
        actions: ['cloudformation:ExecuteChangeSet'],
        resources: released,
        like: {
          'cloudformation:ChangeSetName': [
            CHANGE_SET_PREFIX,
            `arn:aws:cloudformation:${this.region}:${this.account}:changeSet/${CHANGE_SET_PREFIX}/*`,
          ],
        },
      }),
    );
    role.addToPolicy(
      this.statement({
        actions: [
          'cloudformation:DescribeStacks',
          'cloudformation:GetTemplate',
          'cloudformation:DescribeChangeSet',
          'cloudformation:DescribeStackEvents',
        ],
        resources: released,
      }),
    );

    // Re-hashing the site archive before it is deployed: read-only, and only under the release
    // prefix `prepare` publishes to.
    role.addToPolicy(
      this.statement({
        actions: ['s3:GetObject'],
        resources: [`${this.bootstrapBucketArn}/${RELEASE_ASSET_PREFIX}*`],
      }),
    );

    // ECR cleanup (research R10): the one delete in the whole stack (property 6).
    role.addToPolicy(
      this.statement({
        actions: ['ecr:DescribeImages'],
        resources: [this.bootstrapRepositoryArn],
      }),
    );
    role.addToPolicy(
      this.statement({
        actions: ['ecr:BatchDeleteImage'],
        resources: [this.bootstrapRepositoryArn],
      }),
    );

    // S2: only `release` advances the known-good pointer, and it records its transitions.
    role.addToPolicy(
      this.statement({
        actions: ['s3:PutObject'],
        resources: [
          this.releaseStore.arnForObjects('releases/*'),
          this.releaseStore.arnForObjects('pointers/known-good.json'),
        ],
      }),
    );
    this.grantReadsForChecks(role, controlTable);
  }

  /** What both roles read to re-check a candidate, and the release store they share (read only; each grants its own writes). */
  private grantReadsForChecks(role: iam.Role, controlTable: dynamodb.ITable): void {
    role.addToPolicy(
      this.statement({
        actions: ['bedrock-agentcore:GetAgentRuntime'],
        resources: [this.runtimeArn],
      }),
    );
    // Only the halt key, and only to read it: no write reaches the control table (FR-020).
    role.addToPolicy(
      this.statement({
        actions: ['dynamodb:GetItem'],
        resources: [controlTable.tableArn],
        forAllValues: { 'dynamodb:LeadingKeys': [HALT_KEY] },
      }),
    );
    role.addToPolicy(
      this.statement({
        actions: ['s3:GetObject', 's3:ListBucket'],
        resources: [this.releaseStore.bucketArn, this.releaseStore.arnForObjects('*')],
      }),
    );
  }

  /**
   * A role CloudFormation assumes to run one stack's change sets. It is not
   * assumable by GitHub, and holds no IAM write (research R5).
   */
  private serviceRole(id: string, roleName: string): iam.Role {
    return new iam.Role(this, id, {
      roleName,
      assumedBy: new iam.ServicePrincipal('cloudformation.amazonaws.com', {
        conditions: { StringEquals: { 'aws:SourceAccount': this.account } },
      }),
    });
  }

  /** Permissions are the contract's list; every guess is marked for T049. */
  private grantServiceRoles(agentDeploy: iam.Role, frontendDeploy: iam.Role): void {
    agentDeploy.addToPolicy(
      this.statement({
        actions: ['bedrock-agentcore:UpdateAgentRuntime', 'bedrock-agentcore:GetAgentRuntime'],
        resources: [this.runtimeArn],
      }),
    );
    agentDeploy.addToPolicy(
      this.statement({
        actions: ['iam:PassRole'],
        resources: [this.executionRoleArn],
        equals: { 'iam:PassedToService': 'bedrock-agentcore.amazonaws.com' },
        global: true,
      }),
    );
    // T049: confirm AgentCore validates the image with the caller's rights;
    // remove this statement if the pilot shows it does not.
    agentDeploy.addToPolicy(
      this.statement({
        actions: [
          'ecr:BatchGetImage',
          'ecr:GetDownloadUrlForLayer',
          'ecr:BatchCheckLayerAvailability',
        ],
        resources: [this.bootstrapRepositoryArn],
      }),
    );

    // T049: the handler's ARN is generated; its name prefix is the stack's.
    frontendDeploy.addToPolicy(
      this.statement({
        actions: ['lambda:InvokeFunction'],
        resources: [
          `arn:aws:lambda:${this.region}:${this.account}:function:${FRONTEND_STACK}-CustomCDKBucketDeployment*`,
        ],
      }),
    );

    // T049: whether CloudFormation resolves the bootstrap-version parameter
    // with the service role (research R5) is confirmed by the pilot.
    for (const role of [agentDeploy, frontendDeploy]) {
      role.addToPolicy(
        this.statement({
          actions: ['ssm:GetParameter'],
          resources: [this.bootstrapVersionParameterArn],
        }),
      );
    }
  }

  /** A role GitHub assumes for one environment, and only that one (property 1). */
  private githubRole(
    id: string,
    roleName: string,
    provider: iam.IOidcProvider,
    environment: string,
    boundary: iam.IManagedPolicy,
  ): iam.Role {
    return new iam.Role(this, id, {
      roleName,
      assumedBy: new iam.WebIdentityPrincipal(provider.oidcProviderArn, {
        StringEquals: {
          [`${OIDC_HOST}:aud`]: 'sts.amazonaws.com',
          [`${OIDC_HOST}:sub`]: `repo:${GITHUB_REPOSITORY}:environment:${environment}`,
          // The environment subject omits the branch. Both release triggers run from main.
          [`${OIDC_HOST}:ref`]: 'refs/heads/main',
        },
      }),
      permissionsBoundary: boundary,
      maxSessionDuration: cdk.Duration.hours(1),
    });
  }
}
