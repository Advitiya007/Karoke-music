import { defineConfig } from 'vite';
export default defineConfig({ base: '', build: { rollupOptions: {
  input: { offscreen: 'offscreen.html', background: 'src/background.js' },
  output: { entryFileNames: '[name].js' } } } });
