import type { AgentCoreMemoryClient } from '../../src/memory/agentCoreMemoryClient.js';

/** A memory store with nothing in it, for tests that are not about memory. */
export function emptyMemoryClient(): AgentCoreMemoryClient {
  return {
    createEvent: () => Promise.resolve(),
    listRecords: () => Promise.resolve([]),
    retrieveRecords: () => Promise.resolve([]),
    getRecord: () => Promise.resolve(undefined),
    deleteRecord: () => Promise.resolve(),
    batchDeleteRecords: () => Promise.resolve({ successfulRecords: [], failedRecords: [] }),
    listSessions: () => Promise.resolve([]),
    listEvents: () => Promise.resolve([]),
    deleteEvent: () => Promise.resolve(),
  };
}
