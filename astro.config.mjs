import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import preact from '@astrojs/preact';

// Замініть на справжній домен, коли його оберемо
export default defineConfig({
  site: 'https://trenuno.com',
  trailingSlash: 'always',
  integrations: [
    // /app/ — бета застосунку, не для пошуку
    sitemap({ filter: (page) => !page.includes('/app/') }),
    preact({ include: ['**/src/app/**/*.tsx'] }),
  ],
});
