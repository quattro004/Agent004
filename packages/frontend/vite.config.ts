import { resolve } from 'node:path';
import { defineConfig, loadEnv, type PluginOption } from 'vite';
import react from '@vitejs/plugin-react';
import { assertBuildConfig, BUILD_MARKER_FILE, buildMarker } from './src/config/buildConfig.ts';
import { writeReleaseMarker } from './scripts/releaseMarker.ts';

/**
 * Writes `release.json` once the whole build, `public/` included, is on disk, so the
 * marker hashes what the site actually serves (PR #125 review, finding 17).
 */
function releaseMarker(): PluginOption {
  let dist = '';
  return {
    name: 'max-height-release-marker',
    apply: 'build',
    configResolved(config) {
      dist = resolve(config.root, config.build.outDir);
    },
    writeBundle() {
      writeReleaseMarker(dist);
    },
  };
}

/**
 * Fails a production build whose VITE_* configuration is incomplete, so a
 * broken client never reaches CloudFront (contracts/runtime-config.md), and
 * records whether the build is publishable for the infra publisher.
 */
function requireBuildConfig(mode: string): PluginOption {
  const buildEnv = () => ({ ...process.env, ...loadEnv(mode, process.cwd(), 'VITE_') });
  return {
    name: 'max-height-require-build-config',
    apply: 'build',
    configResolved() {
      assertBuildConfig(buildEnv(), buildMarker(buildEnv(), mode).deploy);
    },
    generateBundle() {
      // Not part of the site: the infra publisher reads it, then excludes it.
      this.emitFile({
        type: 'asset',
        fileName: BUILD_MARKER_FILE,
        source: JSON.stringify(buildMarker(buildEnv(), mode)),
      });
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), requireBuildConfig(mode), releaseMarker()],
  server: {
    port: 3000,
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
  },
}));
