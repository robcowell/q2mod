import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    port: 3000
  },
  preview: {
    port: 3000,
    host: '0.0.0.0',
    allowedHosts: [
      '.herokuapp.com' // Allow all Heroku subdomains
    ]
  }
});

