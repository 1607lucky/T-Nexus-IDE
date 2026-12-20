import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@chat': path.resolve(__dirname, '../webview-ui/src'),
    },
  },
  server: {
    host: '127.0.0.1',
    port: 5178,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3847',
        ws: true,
      },
    },
  },
  build: {
    outDir: 'dist',
  },
});
