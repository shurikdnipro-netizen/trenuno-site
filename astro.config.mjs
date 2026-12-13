import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';

// Замініть на справжній домен, коли його оберемо
export default defineConfig({
  site: 'https://trenuno.com',
  trailingSlash: 'always',
  integrations: [sitemap()],
});
