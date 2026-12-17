import { defineConfig } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  site: 'https://www.unitsdb.org',
  outDir: './dist',
  vite: {
    plugins: [tailwindcss()],
  },
});
