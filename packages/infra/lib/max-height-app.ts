import * as cdk from 'aws-cdk-lib';
import { LogRetention14Days } from './aspects/log-retention.js';
import { AgentStack } from './agent-stack.js';
import { CertificateStack } from './certificate-stack.js';
import { DataStack } from './data-stack.js';
import { DeliveryStack, RELEASE_ASSET_PREFIX, RELEASE_TAG_PREFIX } from './delivery-stack.js';
import { CognitoStack } from './cognito-stack.js';
import { BudgetStack } from './budget-stack.js';
import { FrontendStack } from './frontend-stack.js';
import { OpsStack } from './ops-stack.js';
import { SITE_DOMAIN } from './site-domain.js';

/** FR-031: every stack except the us-east-1 certificate stack. */
const env = { region: 'us-west-2' };

export { SITE_DOMAIN };

/** `-c publishSite=true` arrives as a string; anything unrecognised is an error, not "off". */
export function publishSiteContext(app: cdk.App): boolean {
  const value: unknown = app.node.tryGetContext('publishSite');
  if (value === undefined || value === false || value === 'false') return false;
  if (value === true || value === 'true') return true;
  throw new Error(`Context publishSite must be true or false, not ${JSON.stringify(value)}.`);
}

export interface MaxHeightAppOptions {
  /** The synthesizer of the two stacks the release pipeline deploys. Defaults to the CDK's own. */
  releasedStackSynthesizer?: cdk.IReusableStackSynthesizer;
}

/**
 * Adds every Max Height stack to `app`. Lives outside `bin/app.ts` so tests can
 * assert app-wide properties (Region, tags, log retention) on the real app.
 */
export function buildMaxHeightApp(app: cdk.App, options: MaxHeightAppOptions = {}): void {
  // research R4: the CLI deploys these two with the caller's credentials, so a
  // delivery role is never a principal on the bootstrap roles.
  // The prefixes confine what `prepare` may write into the shared bootstrap bucket and
  // repository to this release path (S1).
  const released =
    options.releasedStackSynthesizer ??
    new cdk.CliCredentialsStackSynthesizer({
      bucketPrefix: RELEASE_ASSET_PREFIX,
      dockerTagPrefix: RELEASE_TAG_PREFIX,
    });
  const certificateStack = new CertificateStack(app, 'MaxHeight-Certificate', {
    env: { region: 'us-east-1' },
    domainName: SITE_DOMAIN,
  });

  const data = new DataStack(app, 'MaxHeight-Data', { env });

  // Both are public values the builder owns, and neither is invented here:
  // cdk deploy -c cognitoDomainPrefix=<prefix> -c googleClientId=<id>
  // (quickstart.md Prerequisites rows 8 and 9, deviation C33).
  const cognitoStack = new CognitoStack(app, 'MaxHeight-Cognito', {
    env,
    controlTable: data.controlTable,
    domainPrefix: app.node.tryGetContext('cognitoDomainPrefix'),
    googleClientId: app.node.tryGetContext('googleClientId'),
  });

  const agent = new AgentStack(app, 'MaxHeight-Agent', {
    env,
    synthesizer: released,
    controlTable: data.controlTable,
    memory: { memoryId: data.memory.attrMemoryId, memoryArn: data.memory.attrMemoryArn },
    userPool: cognitoStack.userPool,
    userPoolClient: cognitoStack.userPoolClient,
  });

  const budget = new BudgetStack(app, 'MaxHeight-Budget', {
    env,
    // Never committed (public repo): cdk deploy -c budgetAlertEmail=<owner email>
    alertEmail: app.node.tryGetContext('budgetAlertEmail'),
  });

  // Last, because it acts on the others' resources: it denies spend on the
  // runtime role, writes HALT to the control table, and alarms on the pruner
  // (contracts/spend-control.md § Stack split; deviation C32).
  new OpsStack(app, 'MaxHeight-Ops', {
    env,
    hardStopTopic: budget.hardStopTopic,
    controlTable: data.controlTable,
    runtimeRole: agent.executionRole,
    prunerFunction: data.prunerFunction,
    alertEmail: app.node.tryGetContext('budgetAlertEmail'),
  });

  new FrontendStack(app, 'MaxHeight-Frontend', {
    env,
    synthesizer: released,
    domainName: SITE_DOMAIN,
    certificate: certificateStack.certificate,
    cognitoHost: cognitoStack.cognitoHost,
    // Bootstrap deploys leave this off, so no stack needs a built frontend:
    // cdk deploy MaxHeight-Frontend -c publishSite=true (quickstart.md § Deploy order).
    publishSite: publishSiteContext(app),
    // Defaults to packages/frontend/dist; the infra tests point it at a
    // fixture so they need no frontend build.
    siteContentPath: app.node.tryGetContext('siteContentPath'),
  });

  // The release pipeline's IAM and release store. Deployed by the owner, never
  // by the pipeline itself (specs/004-continuous-delivery, research R4).
  new DeliveryStack(app, 'MaxHeight-Delivery', {
    env,
    controlTable: data.controlTable,
    // Set only when the account already has a GitHub OIDC provider (it is unique per URL).
    existingOidcProviderArn: app.node.tryGetContext('githubOidcProviderArn'),
  });

  // research § R-deploy: the one cost-allocation tag.
  cdk.Tags.of(app).add('project', 'max-height');
  cdk.Aspects.of(app).add(new LogRetention14Days());
}
