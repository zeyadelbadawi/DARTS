import { defineConfig } from 'vite'

/** Builds the phase 0 connectivity test into the Worker's static folder. */
export default defineConfig({
  root: new URL('./probe', import.meta.url).pathname,
  build: { outDir: '../server/public', emptyOutDir: true },
})
