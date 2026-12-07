import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';

function serveSimulationIndex(server) {
  server.middlewares.use((request, response, next) => {
    // Vite's SPA fallback does not resolve directory indexes in public/.
    request.url = request.url?.replace(/^\/(blackhole|aetherward)\/(?=\?|$)/, '/$1/index.html');
    next();
  });
}

export default defineConfig({
  base: './',
  plugins: [
    {
      name: 'simulation-directory-index',
      configureServer: serveSimulationIndex,
      configurePreviewServer: serveSimulationIndex,
    },
  ],
  build: {
    chunkSizeWarningLimit: 1600,
    rolldownOptions: {
      input: {
        launcher: fileURLToPath(new URL('./index.html', import.meta.url)),
        adventure: fileURLToPath(new URL('./mirror-signal.html', import.meta.url)),
      },
    },
  },
  server: { watch: { ignored: ['**/tools/**', '**/media/**', '**/ai/**'] } },
});
