/// <reference types="@testing-library/jest-dom" />
import '@testing-library/jest-dom/vitest';

// React logs an unwrapped state update and carries on, so the assertion that
// follows can read a screen the friend never sees. Fail the test instead.
// The usual cause is `vi.waitFor`, which polls outside act; use RTL's
// `waitFor` or `findBy*`.
const actWarnings: string[] = [];
const consoleError = console.error.bind(console);
console.error = (...args: unknown[]) => {
  if (typeof args[0] === 'string' && args[0].includes('not wrapped in act(')) {
    actWarnings.push(String(args[1] ?? 'a component'));
  }
  consoleError(...args);
};

afterEach(() => {
  if (actWarnings.length === 0) return;
  const components = [...new Set(actWarnings)].join(', ');
  actWarnings.length = 0;
  throw new Error(
    `React state update outside act(...) in ${components}. Await RTL's waitFor or findBy* instead of vi.waitFor.`,
  );
});
