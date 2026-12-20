import { defineConfig } from 'vite';
export default defineConfig({
  esbuild: { jsx: 'automatic' },
  server: { port: 5173, strictPort: true },
  build: { sourcemap: false },
});
