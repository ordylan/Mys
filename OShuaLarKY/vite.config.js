import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

export default defineConfig(({ mode }) => {
  const android = mode === 'android';
  return {
    plugins: [vue()],
    base: android ? './' : '/OShuaLarKY/',
    build: android ? { outDir: 'QT-android/www', emptyOutDir: true } : undefined,
    define: {
      'import.meta.env.VITE_ANDROID_APP': JSON.stringify(android ? 'true' : 'false'),
      'import.meta.env.VITE_API_BASE_URL': JSON.stringify(process.env.VITE_API_BASE_URL || 'path-to/api'),
      'import.meta.env.VITE_SYNC_SCRIPT_URL': JSON.stringify(process.env.VITE_SYNC_SCRIPT_URL || (android ? 'path-to/sync.js' : ''))
    },
    server: {
      port: 5173,
      proxy: {
        '/OShuaLarKY/api': {
          //换上你自己的api
          target: 'https://your-api-domain.com',
          changeOrigin: true
        }
      },
      allowedHosts: ['']
    }
  };
});
