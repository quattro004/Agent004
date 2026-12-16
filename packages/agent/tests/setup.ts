import { BedrockAgentCoreClient } from '@aws-sdk/client-bedrock-agentcore';
import { BedrockRuntimeClient } from '@aws-sdk/client-bedrock-runtime';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { PollyClient } from '@aws-sdk/client-polly';
import { SSMClient } from '@aws-sdk/client-ssm';
import { afterEach } from 'vitest';

// Unit tests must never reach AWS: with live credentials an unmocked client
// would spend money or touch real data. aws-sdk-client-mock and vi.mock both
// shadow the shared smithy base `send`, so only a real call lands here.
// Production code often swallows AWS failures (memory writes are best-effort),
// so the violation is recorded and fails the test in afterEach as well.
interface SendableBase {
  send: (this: object, command: object) => Promise<never>;
}

const unmockedCalls: string[] = [];

const bases = new Set<SendableBase>(
  [BedrockAgentCoreClient, BedrockRuntimeClient, DynamoDBClient, PollyClient, SSMClient].map(
    (client) => Object.getPrototypeOf(client.prototype) as SendableBase,
  ),
);

for (const base of bases) {
  base.send = function guardedSend(this: object, command: object): Promise<never> {
    const call = `${this.constructor.name}.send(${command.constructor.name})`;
    unmockedCalls.push(call);
    return Promise.reject(new Error(`Unit tests must not call AWS: ${call}`));
  };
}

afterEach(() => {
  if (unmockedCalls.length === 0) return;
  const calls = [...new Set(unmockedCalls.splice(0))].join(', ');
  throw new Error(
    `Unmocked AWS SDK call(s): ${calls}. Mock the client module with vi.mock or aws-sdk-client-mock.`,
  );
});
