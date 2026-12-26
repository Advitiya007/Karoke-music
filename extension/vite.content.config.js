import { defineConfig } from 'vite';
export default defineConfig({
  publicDir: false, esbuild: { jsx: 'automatic' },
  define: { 'process.env.NODE_ENV': '"production"' },
  build: { emptyOutDir: false, rollupOptions: { input: 'src/content.jsx',
    output: { format: 'iife', entryFileNames: 'content.js' } } } });
