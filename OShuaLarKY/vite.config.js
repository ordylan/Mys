import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

export default defineConfig({
  plugins: [vue()],
  base: '/OShuaLarKY/',
  server: {
    port: 5173,
    proxy: {
      '/OShuaLarKY/api': {
        //换上你自己的api
        target: 'https://your-api-domain.com',
        changeOrigin: true
      }
    }
  }
});
