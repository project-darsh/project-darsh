import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const server = process.env.DARSH_SERVER ?? 'http://127.0.0.1:8000';

export default defineConfig({
  plugins: [react()],
  server: { proxy: { '/api': server, '/django-admin': server, '/static': server } },
});
