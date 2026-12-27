// Cloudflare Worker для trenuno.com.
// Статичний сайт (папка dist) віддається як і раніше, а запити на /api/* обробляє цей код.
// /api/photo-kcal: фото їжі → страви, калорії, білки, жири, вуглеводи (Claude API).
// Ключ ANTHROPIC_API_KEY зберігається як секрет у Cloudflare і ніколи не потрапляє на сайт.
import { DurableObject } from 'cloudflare:workers';
import { Anthropic, analyzeFood, type KcalMedia } from './kcal';
import { handleApp, keepAlive, payReminders, measureReminders, type AppEnv } from './app';

interface Env extends Omit<AppEnv, 'LIMITER'> {
  ASSETS: Fetcher;
  LIMITER: DurableObjectNamespace<Limiter>;
  ANTHROPIC_API_KEY?: string;
  CLAUDE_MODEL: string;
  DAILY_PER_VISITOR: string; // фото на одного відвідувача за добу
  DAILY_TOTAL: string; // фото на весь сайт за добу (захист бюджету)
}

const ALLOWED_ORIGINS = ['https://trenuno.com', 'https://www.trenuno.com'];
const MAX_IMAGE_BYTES = 1_500_000; // сайт сам зменшує фото до ~1024 px, тож цього досить

// Лічильник фото за добу. Один екземпляр на весь сайт, дані в SQLite усередині Durable Object.
export class Limiter extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.storage.sql.exec(
      'CREATE TABLE IF NOT EXISTS uses (day TEXT, who TEXT, n INTEGER, PRIMARY KEY (day, who))',
    );
  }

  private count(day: string, who: string): number {
    const row = this.ctx.storage.sql
      .exec<{ n: number }>('SELECT n FROM uses WHERE day = ? AND who = ?', day, who)
      .toArray()[0];
    return row ? row.n : 0;
  }

  private add(day: string, who: string, delta: number) {
    this.ctx.storage.sql.exec(
      'INSERT INTO uses (day, who, n) VALUES (?, ?, ?) ON CONFLICT (day, who) DO UPDATE SET n = n + excluded.n',
      day, who, delta,
    );
  }

  // Бронює одне фото. Повертає, скільки лишилось відвідувачу, або причину відмови.
  reserve(day: string, who: string, perVisitor: number, total: number):
    { ok: true; left: number } | { ok: false; reason: 'visitor' | 'total' } {
    // Прибираємо старі дні, щоб база не росла.
    this.ctx.storage.sql.exec('DELETE FROM uses WHERE day < ?', day);
    if (this.count(day, '*') >= total) return { ok: false, reason: 'total' };
    const mine = this.count(day, who);
    if (mine >= perVisitor) return { ok: false, reason: 'visitor' };
    this.add(day, who, 1);
    this.add(day, '*', 1);
    return { ok: true, left: perVisitor - mine - 1 };
  }

  // Повертає фото назад, якщо розпізнати не вдалося з нашої вини.
  release(day: string, who: string) {
    this.add(day, who, -1);
    this.add(day, '*', -1);
  }
}


const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

async function visitorId(ip: string, day: string): Promise<string> {
  // Зберігаємо не IP, а його хеш, який щодня інший.
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${day}|${ip}|trenuno`));
  return [...new Uint8Array(buf).slice(0, 12)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function photoKcal(request: Request, env: Env): Promise<Response> {
  if (request.method !== 'POST') return json({ error: 'Метод не підтримується.' }, 405);

  const origin = request.headers.get('origin') || '';
  const local = origin.startsWith('http://localhost') || origin.startsWith('http://127.0.0.1');
  if (!ALLOWED_ORIGINS.includes(origin) && !local) return json({ error: 'Запит не з сайту Trenuno.' }, 403);

  if (!env.ANTHROPIC_API_KEY) {
    return json({ error: 'Функція ще налаштовується і запрацює найближчим часом.', code: 'not_configured' }, 503);
  }

  let body: { image?: string; mediaType?: string };
  try {
    body = await request.json();
  } catch {
    return json({ error: 'Не вдалося прочитати фото.' }, 400);
  }
  const mediaType = body.mediaType;
  const image = body.image || '';
  if (!image || !['image/jpeg', 'image/png', 'image/webp'].includes(mediaType || '')) {
    return json({ error: 'Потрібне фото у форматі JPG, PNG або WEBP.' }, 400);
  }
  if (image.length * 0.75 > MAX_IMAGE_BYTES) return json({ error: 'Фото завелике.' }, 413);

  const day = new Date().toISOString().slice(0, 10);
  const who = await visitorId(request.headers.get('cf-connecting-ip') || 'unknown', day);
  const limiter = env.LIMITER.get(env.LIMITER.idFromName('global'));
  const perVisitor = Number(env.DAILY_PER_VISITOR) || 3;
  const total = Number(env.DAILY_TOTAL) || 50;
  const slot = await limiter.reserve(day, who, perVisitor, total);
  if (!slot.ok) {
    const error = slot.reason === 'visitor'
      ? `Сьогодні ви вже спробували ${perVisitor} фото. Це демо-версія, тож поверніться завтра.`
      : 'Сьогодні демо вже спробувало дуже багато людей. Поверніться завтра.';
    return json({ error, code: 'limit' }, 429);
  }

  try {
    const r = await analyzeFood(env, image, mediaType as KcalMedia);
    if (r === 'refusal') return json({ error: 'Це фото не вдалося обробити. Спробуйте інше фото їжі.' }, 422);
    return json({ ...r, left: slot.left });
  } catch (err) {
    await limiter.release(day, who);
    if (err instanceof Anthropic.RateLimitError) {
      return json({ error: 'Сервіс зараз перевантажений. Спробуйте за хвилину.' }, 503);
    } else if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
      console.error('Ключ Anthropic не працює:', err.message);
      return json({ error: 'Функція тимчасово недоступна.', code: 'not_configured' }, 503);
    } else if (err instanceof Anthropic.APIError) {
      console.error(`Claude API ${err.status}:`, err.message);
      return json({ error: 'Функція тимчасово недоступна. Спробуйте пізніше.' }, 502);
    }
    console.error('Помилка розпізнавання:', err);
    return json({ error: 'Не вдалося розпізнати фото. Спробуйте ще раз.' }, 500);
  }
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/api/photo-kcal') return photoKcal(request, env);
    if (url.pathname.startsWith('/api/app/') || url.pathname.startsWith('/api/telegram')) {
      return handleApp(request, env as unknown as AppEnv, ctx, url.pathname);
    }
    if (url.pathname.startsWith('/api/')) return json({ error: 'Не знайдено.' }, 404);
    return env.ASSETS.fetch(request);
  },
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(keepAlive(env as unknown as AppEnv));
    ctx.waitUntil(payReminders(env as unknown as AppEnv).catch((e) => console.error('pay reminders:', e)));
    ctx.waitUntil(measureReminders(env as unknown as AppEnv).catch((e) => console.error('measure reminders:', e)));
  },
} satisfies ExportedHandler<Env>;
