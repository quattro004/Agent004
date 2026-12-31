import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as cdk from 'aws-cdk-lib';
import { IConstruct } from 'constructs';
import { buildMaxHeightApp, publishSiteContext } from '../lib/max-height-app.js';
import {
  AGENT_EXECUTION_ROLE_LOGICAL_ID,
  RELEASE_ASSET_PREFIX,
  RELEASE_TAG_PREFIX,
} from '../lib/delivery-stack.js';
import { DEPLOY_CONTEXT, PUBLISH_CONTEXT } from './deploy-context.js';

const packageRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

const manifest = JSON.parse(readFileSync(join(packageRoot, 'package.json'), 'utf8')) as {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};

const declared = new Set([
  ...Object.keys(manifest.dependencies ?? {}),
  ...Object.keys(manifest.devDependencies ?? {}),
]);

function sourceFiles(dir: string): string[] {
  return readdirSync(join(packageRoot, dir), { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.ts'))
    .map((entry) => join(entry.parentPath, entry.name));
}

/** 'aws-cdk-lib/aws-iam' -> 'aws-cdk-lib', '@scope/pkg/sub' -> '@scope/pkg' */
function packageNameOf(specifier: string): string {
  const segments = specifier.split('/');
  return specifier.startsWith('@') ? segments.slice(0, 2).join('/') : segments[0];
}

function importedPackages(file: string): string[] {
  const source = readFileSync(file, 'utf8');
  const specifiers = [
    ...source.matchAll(/(?:^|\n)\s*import\s+(?:[^'"]*?from\s*)?['"]([^'"]+)['"]/g),
  ]
    .map((match) => match[1])
    .filter((specifier) => !specifier.startsWith('.') && !specifier.startsWith('node:'));

  return [...new Set(specifiers.map(packageNameOf))];
}

const imports = [...sourceFiles('bin'), ...sourceFiles('lib')].flatMap((file) =>
  importedPackages(file).map((pkg) => ({ file: file.slice(packageRoot.length + 1), pkg })),
);

describe('infra package dependency declarations', () => {
  test('finds bare imports to inspect', () => {
    expect(imports.length).toBeGreaterThan(0);
  });

  // pnpm does not link undeclared ("phantom") packages into the package's own
  // node_modules, so an import missing here fails at runtime under Node even
  // though the package may exist in the workspace store. That is what breaks
  // `cdk synth`, and Jest's lenient resolver will not catch it.
  test.each(imports)('$file declares a dependency on "$pkg"', ({ pkg }) => {
    const isDeclared = declared.has(pkg) || declared.has(`@types/${pkg}`);
    expect(isDeclared).toBe(true);
  });
});

// research § R-deploy (Region, cost-allocation tag) and § R-obs (14-day logs).
// Every property below must hold both when bootstrapping (no built site) and
// when publishing it (T170).
describe.each([
  ['bootstrap', DEPLOY_CONTEXT],
  ['publication', PUBLISH_CONTEXT],
])('Max Height app, %s deploy', (mode, context) => {
  const CERTIFICATE_STACK = 'MaxHeight-Certificate';
  let app: cdk.App;
  let stacks: cdk.Stack[];

  beforeAll(() => {
    app = new cdk.App({
      context: { ...context, 'aws:cdk:disable-asset-staging': true },
    });
    buildMaxHeightApp(app);
    app.synth();
    stacks = app.node.children.filter((c): c is cdk.Stack => cdk.Stack.isStack(c));
  });

  test('builds stacks to inspect', () => {
    expect(stacks.length).toBeGreaterThan(0);
  });

  // Deviation C32: Ops was unreachable until the pruner existed, which made
  // the hard stop unreachable with it — the one thing that must be deployed
  // before a friend can spend anything (contracts/spend-control.md).
  test('includes every stack, Ops among them', () => {
    expect(stacks.map((s) => s.stackName).sort()).toEqual([
      'MaxHeight-Agent',
      'MaxHeight-Budget',
      'MaxHeight-Certificate',
      'MaxHeight-Cognito',
      'MaxHeight-Data',
      'MaxHeight-Delivery',
      'MaxHeight-Frontend',
      'MaxHeight-Ops',
    ]);
  });

  test('Ops deploys after the stacks whose resources it acts on', () => {
    const ops = stacks.find((s) => s.stackName === 'MaxHeight-Ops');
    const dependencies = ops!.dependencies.map((s) => s.stackName).sort();
    expect(dependencies).toEqual(
      expect.arrayContaining(['MaxHeight-Agent', 'MaxHeight-Budget', 'MaxHeight-Data']),
    );
  });

  test('every stack except Certificate is pinned to us-west-2', () => {
    const regions = stacks
      .filter((s) => s.stackName !== CERTIFICATE_STACK)
      .map((s) => ({ stack: s.stackName, region: s.region }));
    expect(regions).toEqual(regions.map(({ stack }) => ({ stack, region: 'us-west-2' })));
  });

  test('every taggable resource carries project=max-height', () => {
    const untagged = app.node
      .findAll()
      .filter((c: IConstruct) => cdk.CfnResource.isCfnResource(c))
      .flatMap((c) => {
        const manager = cdk.TagManager.isTaggable(c)
          ? c.tags
          : cdk.TagManager.isTaggableV2(c)
            ? c.cdkTagManager
            : undefined;
        return manager && manager.tagValues().project !== 'max-height' ? [c.node.path] : [];
      });
    expect(untagged).toEqual([]);
  });

  // Lambda creates a missing /aws/lambda/<name> group on first invoke, and that
  // group never expires. CDK's own provider Lambdas included (SC-011).
  test('every Lambda function logs to a 14-day log group', () => {
    const offenders = stacks.flatMap((stack) => {
      const template = app.synth().getStackArtifact(stack.artifactId).template as {
        Resources: Record<string, { Type: string; Properties?: Record<string, unknown> }>;
      };
      return Object.entries(template.Resources)
        .filter(([, r]) => r.Type === 'AWS::Lambda::Function')
        .flatMap(([id, r]) => {
          const ref = (r.Properties?.LoggingConfig as { LogGroup?: { Ref?: string } } | undefined)
            ?.LogGroup?.Ref;
          const group = ref ? template.Resources[ref] : undefined;
          const ok =
            group?.Type === 'AWS::Logs::LogGroup' && group.Properties?.RetentionInDays === 14;
          return ok ? [] : [`${stack.stackName}/${id}`];
        });
    });
    expect(offenders).toEqual([]);
  });

  test('uploads the site only in a publishing deploy', () => {
    const frontend = stacks.find((s) => s.stackName === 'MaxHeight-Frontend')!;
    const template = app.synth().getStackArtifact(frontend.artifactId).template as {
      Resources: Record<string, { Type: string }>;
    };
    const uploads = Object.values(template.Resources).filter(
      (r) => r.Type === 'Custom::CDKBucketDeployment',
    );

    expect(uploads).toHaveLength(mode === 'publication' ? 1 : 0);
  });

  // The budget must deploy first, before anything that can spend, so it takes
  // nothing from another stack and needs no built site.
  test('the Budget stack depends on no other stack and imports nothing', () => {
    const budget = stacks.find((s) => s.stackName === 'MaxHeight-Budget')!;
    const template = JSON.stringify(app.synth().getStackArtifact(budget.artifactId).template);

    expect(budget.dependencies).toEqual([]);
    expect(template).not.toContain('Fn::ImportValue');
  });
});

// specs/004-continuous-delivery research R4: the two released stacks use the
// caller's credentials instead of the bootstrap roles, whose execution role is
// an administrator.
describe('released stacks use the CLI-credentials synthesizer', () => {
  function synthesize(options?: Parameters<typeof buildMaxHeightApp>[1]): cdk.App {
    const app = new cdk.App({
      context: { ...PUBLISH_CONTEXT, 'aws:cdk:disable-asset-staging': true },
    });
    buildMaxHeightApp(app, options);
    app.synth();
    return app;
  }

  function stackNamed(app: cdk.App, name: string): cdk.Stack {
    return app.node.children.find(
      (c): c is cdk.Stack => cdk.Stack.isStack(c) && c.stackName === name,
    )!;
  }

  function resourcesOf(app: cdk.App, name: string): unknown {
    const template = app.synth().getStackArtifact(stackNamed(app, name).artifactId).template as {
      Resources: unknown;
    };
    return template.Resources;
  }

  test.each(['MaxHeight-Agent', 'MaxHeight-Frontend'])('%s', (name) => {
    expect(stackNamed(synthesize(), name).synthesizer).toBeInstanceOf(
      cdk.CliCredentialsStackSynthesizer,
    );
  });

  test('no other stack changes its synthesizer', () => {
    const app = synthesize();
    const others = app.node.children
      .filter((c): c is cdk.Stack => cdk.Stack.isStack(c))
      .filter((s) => !['MaxHeight-Agent', 'MaxHeight-Frontend'].includes(s.stackName))
      .filter((s) => s.synthesizer instanceof cdk.CliCredentialsStackSynthesizer);
    expect(others.map((s) => s.stackName)).toEqual([]);
  });

  // Scaffolding for T011, the owner's first deploy: the switch must change how
  // the CLI deploys and nothing a stack contains. It expires with that deploy.
  // The baseline uses the same prefixes: they move where assets are stored (S1), which is
  // the one intended difference, and the owner's T011 diff shows exactly that.
  test.each(['MaxHeight-Agent', 'MaxHeight-Frontend'])(
    '%s has the same Resources as with the default synthesizer',
    (name) => {
      const switched = synthesize();
      const baseline = synthesize({
        releasedStackSynthesizer: new cdk.DefaultStackSynthesizer({
          bucketPrefix: RELEASE_ASSET_PREFIX,
          dockerTagPrefix: RELEASE_TAG_PREFIX,
        }),
      });

      expect(resourcesOf(switched, name)).toEqual(resourcesOf(baseline, name));
    },
  );

  // S1: `prepare` may write only under these prefixes, so every asset the two stacks
  // publish must live under them, or the release fails closed instead of working.
  describe('asset locations (S1)', () => {
    function manifestOf(
      app: cdk.App,
      name: string,
    ): {
      files?: Record<string, { destinations: Record<string, { objectKey: string }> }>;
      dockerImages?: Record<string, { destinations: Record<string, { imageTag: string }> }>;
    } {
      const assembly = app.synth();
      const artifact = assembly.getStackArtifact(stackNamed(app, name).artifactId);
      return JSON.parse(
        readFileSync(join(assembly.directory, `${artifact.id}.assets.json`), 'utf8'),
      );
    }

    test('every file asset of the released stacks is under md-release/', () => {
      const app = synthesize();
      const keys = ['MaxHeight-Agent', 'MaxHeight-Frontend'].flatMap((name) =>
        Object.values(manifestOf(app, name).files ?? {}).flatMap((file) =>
          Object.values(file.destinations).map((d) => d.objectKey),
        ),
      );
      expect(keys.length).toBeGreaterThan(0);
      expect(keys.filter((key) => !key.startsWith(RELEASE_ASSET_PREFIX))).toEqual([]);
    });

    test('the agent image tag carries the md-release- prefix', () => {
      const images = Object.values(manifestOf(synthesize(), 'MaxHeight-Agent').dockerImages ?? {});
      const tags = images.flatMap((image) =>
        Object.values(image.destinations).map((d) => d.imageTag),
      );
      expect(tags.length).toBeGreaterThan(0);
      expect(tags.filter((tag) => !tag.startsWith(RELEASE_TAG_PREFIX))).toEqual([]);
    });
  });

  // R5: the Delivery stack names the execution role by the Agent stack's own logical ID.
  test('the delivery policy names the Agent stack execution role by its real logical ID', () => {
    const app = synthesize();
    const agent = stackNamed(app, 'MaxHeight-Agent');
    const role = agent.node.findChild('ExecutionRole').node.defaultChild as cdk.CfnElement;
    expect(agent.getLogicalId(role)).toBe(AGENT_EXECUTION_ROLE_LOGICAL_ID);
  });
});

describe('publishSite context', () => {
  test('accepts the string the CLI passes for -c publishSite=true', () => {
    const app = new cdk.App({ context: { publishSite: 'true' } });
    expect(publishSiteContext(app)).toBe(true);
  });

  test('treats the string false as not publishing, even with no built site', () => {
    const app = new cdk.App({ context: { publishSite: 'false' } });
    expect(publishSiteContext(app)).toBe(false);
  });

  test('rejects a value it does not recognise instead of silently not publishing', () => {
    const app = new cdk.App({ context: { publishSite: 'yes' } });
    expect(() => publishSiteContext(app)).toThrow(/publishSite/);
  });
});
