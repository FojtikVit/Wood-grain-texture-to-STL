import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';

// The built site is a distribution of the app, so its licence travels with it.
const shipLicense = {
  name: 'ship-license',
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: 'LICENSE.txt', source: readFileSync(new URL('./LICENSE', import.meta.url)) });
  },
};

// `base: './'` keeps every asset URL relative, so the build works unchanged
// on https://<user>.github.io/<repo>/, on a custom domain, or from any folder.
export default defineConfig({
  base: './',
  plugins: [shipLicense],
  build: { target: 'es2022', chunkSizeWarningLimit: 800 },
  worker: { format: 'es' },
});
