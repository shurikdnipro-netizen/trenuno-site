# Сайт Trenuno

Astro, статичний сайт. Хостинг: Cloudflare Pages.

- `npm install` — встановити
- `npm run dev` — локальний перегляд
- `npm run build` — зібрати в папку `dist/`

Що замінити перед запуском:
- домен у `astro.config.mjs` і `public/robots.txt`
- назву бренду в `src/layouts/Base.astro` (BRAND)
- адресу для заявок у `src/config.ts` (FORM_ACTION), поки форми в демо-режимі

Публікація на Cloudflare Pages: Build command `npm run build`, Output directory `dist`.
Або без git: Workers & Pages → Create → Pages → Upload assets → перетягнути папку `dist`.
