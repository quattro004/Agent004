#!/usr/bin/env tsx
// Thin entry point for .github/workflows/release.yml; the logic is in lib/delivery/cli.ts.
import { readFileSync, writeFileSync } from 'node:fs';
import { runCli } from '../lib/delivery/cli.js';

process.exitCode = runCli(process.argv.slice(2), {
  readFile: (path) => readFileSync(path, 'utf8'),
  writeFile: (path, text) => writeFileSync(path, text, 'utf8'),
  stdout: (text) => process.stdout.write(text),
  stderr: (text) => process.stderr.write(text),
});
