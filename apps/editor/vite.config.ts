import { build, defineConfig, normalizePath, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

function keepExportRuntimeFresh(): Plugin {
  const runtimeRoot = fileURLToPath(new URL('../../packages/ograf-runtime', import.meta.url));
  const runtimeSource = normalizePath(
    fileURLToPath(new URL('../../packages/ograf-runtime/src', import.meta.url)),
  );
  let rebuilding = false;
  let pending = false;
  const rebuild = async () => {
    if (rebuilding) {
      pending = true;
      return;
    }
    rebuilding = true;
    try {
      await build({ root: runtimeRoot, logLevel: 'warn' });
    } finally {
      rebuilding = false;
      if (pending) {
        pending = false;
        void rebuild();
      }
    }
  };

  return {
    name: 'keep-export-runtime-fresh',
    configureServer(server) {
      server.watcher.add(runtimeSource);
      server.watcher.on('change', (file) => {
        if (normalizePath(file).startsWith(`${runtimeSource}/`)) void rebuild();
      });
    },
  };
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  // Export embeds the runtime distribution as raw source. Rebuild it whenever its source changes
  // so a long-running editor dev session cannot preview newer code than it packages.
  plugins: [react(), keepExportRuntimeFresh()],
  // `--mode embed`: static build with relative asset URLs, servable from any sub-path and
  // embeddable in an iframe (see docs/HOST_BRIDGE.md). OGRAF_EMBED_OUT_DIR overrides the output.
  ...(mode === 'embed'
    ? {
        base: './',
        build: { outDir: process.env.OGRAF_EMBED_OUT_DIR || 'dist-embed', emptyOutDir: true },
      }
    : {}),
}));
