import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: false,
  },
  build: {
    outDir: 'dist',
    sourcemap: true,
    rollupOptions: {
      output: {
        // Split the vendors so a change to app code does not invalidate the cached
        // bundles, and so the charting library (by far the largest dependency) is
        // fetched separately from the shell that renders first.
        manualChunks(id) {
          if (/node_modules\/(react|react-dom|scheduler)\//.test(id))
            return 'react';
          if (id.includes('/node_modules/')) return 'charts';
        },
      },
    },
  },
});
