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

## Калорії по фото (/kalorii-po-foto/)

Сторінка `src/pages/kalorii-po-foto.astro` надсилає зменшене фото на `/api/photo-kcal`.
Цей запит обробляє Worker `worker/index.ts`: викликає Claude API і рахує ліміти
(3 фото на відвідувача і 50 на весь сайт за добу, змінюються у `wrangler.jsonc` → `vars`).
Ключ API зберігається лише як секрет Cloudflare `ANTHROPIC_API_KEY` (Worker «trenuno» → Settings → Variables and Secrets).
Без ключа сторінка показує «функція ще налаштовується».
Довідник українських страв: `worker/ukr-dishes.ts` (можна дописувати рядки).
