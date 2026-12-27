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

## Бета застосунку (/app/)

Робоча бета для фахівців і клієнтів: `trenuno.com/app/` (PWA, встановлюється на телефон з браузера).

- Інтерфейс: `src/app/` (Preact), сторінка `src/pages/app/index.astro`, service worker і manifest у `public/app/`.
- База даних: Supabase. Уся схема з правилами доступу (RLS) і сховищем фото: `supabase/beta.sql`
  (Supabase → SQL Editor → вставити файл → Run; можна запускати повторно).
- Сервер: `worker/app.ts` — реєстрація фахівця, вхід клієнта за кодом запрошення (без пароля),
  код входу на іншому пристрої, сповіщення (web push `worker/webpush.ts` + Telegram-бот).
- Запрошення: `trenuno.com/j/КОД` → `/app/?join=КОД` (`public/_redirects`).

Секрети Cloudflare (Worker «trenuno» → Settings → Variables and Secrets, тип Secret):
`SUPABASE_URL`, `SUPABASE_ANON_KEY` (publishable key), `SUPABASE_SECRET_KEY` (secret key),
необов'язково `TELEGRAM_BOT_TOKEN` (після додавання один раз відкрити `trenuno.com/api/telegram/setup`).
Ключі для push-сповіщень (VAPID) сервер створює сам і зберігає в таблиці `app_secrets`.
Без секретів `/app/` показує «налаштовуємо».

Локально: `npx supabase start`, `psql … -f supabase/beta.sql`, файл `.dev.vars` з тими ж змінними,
`npm run build && npx wrangler dev`.

## Мобільний застосунок (App Store, Google Play)

Папка `mobile/`, див. `mobile/README.md`. Інтерфейс спільний із `/app/`, тож у `src/app/` адреси сервера й сторінок
беріть через `siteUrl()` / `HOME` з `src/app/platform.ts`, а можливості телефона через `native`.
