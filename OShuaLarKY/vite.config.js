import { defineConfig } from 'vite';

export default defineConfig({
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
