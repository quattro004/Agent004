/**
 * Classifies the two stacks' change sets (contracts/classification.md).
 *
 * MVP scope: only rules R1 and R2 can make a candidate releasable, and E1
 * (persona source) raises a routine result to `behavior-change`. Everything
 * else, including what the contract calls `unsafe`, is `infrastructure` here,
 * which is refused. B1 and the finer classes come with US3 (T016, deviation C8).
 */

import type { Classification, Component } from './record.js';

export interface PropertyChange {
  Target?: {
    Attribute?: string;
    Name?: string;
    Path?: string;
  };
  Evaluation?: string;
}

export interface ResourceChange {
  Action?: string;
  LogicalResourceId?: string;
  ResourceType?: string;
  Replacement?: string;
  Scope?: string[];
  Details?: PropertyChange[];
}

/** The parts of a DescribeChangeSet response the rules read; anything else is ignored. */
export interface ChangeSet {
  Status?: string;
  ExecutionStatus?: string;
  StatusReason?: string;
  /** Present when DescribeChangeSet returned only the first page of changes. */
  NextToken?: string;
  Changes: { Type?: string; ResourceChange?: ResourceChange }[];
}

export type StackName = 'MaxHeight-Agent' | 'MaxHeight-Frontend';
const STACKS: readonly StackName[] = ['MaxHeight-Agent', 'MaxHeight-Frontend'];

export interface ClassifyInput {
  /** A stack that is absent from this map is never read as "no changes". */
  changeSets: Partial<Record<StackName, ChangeSet>>;
  /** Repository paths changed since the deployed commit, or `unknown` (pilot). */
  changedPaths: readonly string[] | 'unknown';
  /** Why `changedPaths` is `unknown`, when it is not simply that no release has happened yet. */
  unknownReason?: string;
}

// Provisional until the pilot's first real change sets confirm the names (T048).
const RUNTIME = 'AWS::BedrockAgentCore::Runtime';
const IMAGE_URI_PATH = '/Properties/AgentRuntimeArtifact/ContainerConfiguration/ContainerUri';
const SITE_DEPLOYMENT = 'Custom::CDKBucketDeployment';
const SITE_PROPERTIES = new Set(['SourceObjectKeys', 'SourceMarkers']);
const PERSONA_PATHS = [
  'packages/agent/src/personality/',
  // The stutter-to-SSML transform shapes how the character sounds.
  'packages/agent/src/voice/ssml.ts',
];
const NO_CHANGES_REASON = /didn't contain changes|No updates are to be performed/i;

/** Logical IDs reach a public summary, so only a plain identifier is repeated. */
function label(stack: string, change: ResourceChange | undefined): string {
  const id = change?.LogicalResourceId;
  const safe = typeof id === 'string' && /^[A-Za-z0-9]+$/.test(id) ? id : '(unnamed resource)';
  return `${stack}: ${safe}`;
}

/** The component a change is allowed to release as, or undefined if no rule allows it. */
function routineComponent(change: ResourceChange): Component | undefined {
  if (change.Action !== 'Modify' || change.Replacement !== 'False') return undefined;
  if (
    !Array.isArray(change.Scope) ||
    change.Scope.length !== 1 ||
    change.Scope[0] !== 'Properties'
  ) {
    return undefined;
  }
  const details = change.Details;
  if (!Array.isArray(details) || details.length === 0) return undefined;
  if (!details.every((d) => d.Evaluation === 'Static' && d.Target?.Attribute === 'Properties')) {
    return undefined;
  }
  if (change.ResourceType === RUNTIME && details.every((d) => d.Target?.Path === IMAGE_URI_PATH)) {
    return 'agent-image';
  }
  if (
    change.ResourceType === SITE_DEPLOYMENT &&
    details.every((d) => typeof d.Target?.Name === 'string' && SITE_PROPERTIES.has(d.Target.Name))
  ) {
    return 'site-content';
  }
  return undefined;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A plain, unquoted path: no leading quote and no control character (0x00-0x1f, 0x7f). */
function isReadablePath(path: unknown): path is string {
  // eslint-disable-next-line no-control-regex -- control characters are exactly what is refused
  return typeof path === 'string' && path !== '' && !/^"|[\u0000-\u001f\u007f]/.test(path);
}

export function classify(input: ClassifyInput): Classification {
  const components = new Set<Component>();
  const reasons: string[] = [];

  for (const stack of STACKS) {
    const changeSet: unknown = input.changeSets[stack];
    if (changeSet === undefined) {
      reasons.push(`${stack}: change set is missing`);
      continue;
    }
    if (!isObject(changeSet) || !Array.isArray(changeSet.Changes)) {
      reasons.push(`${stack}: change set could not be read`);
      continue;
    }
    if (changeSet.Status === 'FAILED') {
      // CloudFormation reports "no changes" as a FAILED change set; any other reason is a real failure.
      const reason = changeSet.StatusReason;
      if (!(typeof reason === 'string' && NO_CHANGES_REASON.test(reason))) {
        reasons.push(`${stack}: change set failed`);
      }
      continue;
    }
    // Changes read from a change set that is still being created, that cannot be executed, or
    // that was only partly read say nothing certain about what an execute would do.
    if (changeSet.Status !== 'CREATE_COMPLETE') {
      reasons.push(`${stack}: change set is not complete`);
      continue;
    }
    if (changeSet.ExecutionStatus !== 'AVAILABLE') {
      reasons.push(`${stack}: change set cannot be executed`);
      continue;
    }
    if (changeSet.NextToken !== undefined) {
      reasons.push(`${stack}: change set has more changes than read`);
      continue;
    }
    for (const entry of changeSet.Changes as ChangeSet['Changes']) {
      const change = entry.Type === 'Resource' ? entry.ResourceChange : undefined;
      const component = change ? routineComponent(change) : undefined;
      if (component) components.add(component);
      else reasons.push(`${label(stack, change)} is not on the routine allowlist`);
    }
  }

  if (reasons.length > 0) return { class: 'infrastructure', components: [], reasons };
  if (components.size === 0) return { class: 'no-op', components: [], reasons: [] };

  const routineComponents = (['agent-image', 'site-content'] as const).filter((c) =>
    components.has(c),
  );

  // E2: an unknown range cannot rule out a persona change, so a routine result is released
  // as a behavior change and needs the owner's golden-set approval, not a refusal.
  if (input.changedPaths === 'unknown') {
    return {
      class: 'behavior-change',
      components: routineComponents,
      reasons: [input.unknownReason ?? 'baseline commit unknown'],
    };
  }
  // E1: escalation only ever raises the class, and it is reached only for a routine result.
  // A path that cannot be read with certainty could hide a persona file, so it is refused too
  // (R1): git quotes unusual names, and the workflow asks for NUL-separated ones, so a quote
  // or a control character here means something went wrong upstream.
  const paths: unknown = input.changedPaths;
  if (!Array.isArray(paths) || !paths.every(isReadablePath)) {
    return {
      class: 'infrastructure',
      components: [],
      reasons: ['a changed path could not be read safely, so a persona change cannot be ruled out'],
    };
  }
  if (
    paths.some((path) =>
      PERSONA_PATHS.some((persona) =>
        persona.endsWith('/') ? path.startsWith(persona) : path === persona,
      ),
    )
  ) {
    return {
      class: 'behavior-change',
      components: routineComponents,
      reasons: ['system prompt or persona source changed'],
    };
  }
  return { class: 'routine', components: routineComponents, reasons: [] };
}
