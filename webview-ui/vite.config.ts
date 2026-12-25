import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  root: path.resolve(__dirname),
  plugins: [react()],
  base: './',
  build: {
    outDir: path.resolve(__dirname, '../dist/webview'),
    emptyOutDir: true,
    cssCodeSplit: false,
    rollupOptions: {
      input: path.resolve(__dirname, 'index.html'),
      output: {
        entryFileNames: 'main.js',
        chunkFileNames: '[name].js',
        assetFileNames: (assetInfo) => {
          const isCss =
            (assetInfo.name?.endsWith('.css') ?? false) ||
            (assetInfo.names?.some((n) => n.endsWith('.css')) ?? false);
          return isCss ? 'main.css' : 'assets/[name][extname]';
        },
      },
    },
  },
});
