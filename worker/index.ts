// Cloudflare Worker для trenuno.com.
// Статичний сайт (папка dist) віддається як і раніше, а запити на /api/* обробляє цей код.
// /api/photo-kcal: фото їжі → страви, калорії, білки, жири, вуглеводи (Claude API).
// Ключ ANTHROPIC_API_KEY зберігається як секрет у Cloudflare і ніколи не потрапляє на сайт.
import Anthropic from '@anthropic-ai/sdk';
import { DurableObject } from 'cloudflare:workers';
import { UKR_DISHES } from './ukr-dishes';
import { handleApp, keepAlive, type AppEnv } from './app';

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

const SYSTEM_PROMPT = `Ти нутриціолог, який оцінює їжу на фото для українського фітнес-застосунку.
Визнач кожну страву чи продукт на фото, оціни вагу порції в грамах за розміром тарілки, приборів і рук, і порахуй калорії, білки, жири й вуглеводи для цієї порції.
Добре знай українську кухню: борщ (зі сметаною, з пампушками), вареники (з картоплею, сиром, вишнею), деруни, голубці, сирники, котлети, пюре, гречка, оселедець під шубою, олів'є, сало, налисники, банош, юшка.
Назви пиши українською, коротко і зрозуміло (наприклад «Борщ зі сметаною», «Вареники з картоплею, 8 шт.»).
Соуси, олію для смаження й сметану враховуй у калорійності страви.
Якщо на фото немає їжі, постав is_food = false і залиш dishes порожнім.
У полі note дай одну коротку пораду українською (до 140 символів): наприклад, чого бракує для балансу або що найкалорійніше в тарілці. Без медичних діагнозів.

Довідник типових українських страв (порція | ккал / білки / жири / вуглеводи на 100 г). Якщо страва з фото є в довіднику, бери ці значення на 100 г і множ на оцінену вагу порції. Для інших страв користуйся своїми знаннями.
${UKR_DISHES}`;

const RESULT_SCHEMA = {
  type: 'object',
  properties: {
    is_food: { type: 'boolean' },
    dishes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          grams: { type: 'number' },
          kcal: { type: 'number' },
          protein: { type: 'number' },
          fat: { type: 'number' },
          carbs: { type: 'number' },
        },
        required: ['name', 'grams', 'kcal', 'protein', 'fat', 'carbs'],
        additionalProperties: false,
      },
    },
    note: { type: 'string' },
  },
  required: ['is_food', 'dishes', 'note'],
  additionalProperties: false,
} as const;

type Dish = { name: string; grams: number; kcal: number; protein: number; fat: number; carbs: number };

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

  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 1 });
  try {
    const response = await client.beta.messages.create({
      model: env.CLAUDE_MODEL || 'claude-opus-5-5',
      max_tokens: 4000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: {
        effort: 'low',
        format: { type: 'json_schema', schema: RESULT_SCHEMA },
      },
      // Довідник однаковий для всіх запитів, тому кешується і коштує в ~10 разів дешевше.
      system: [{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
      messages: [
        {
          role: 'user',
          content: [
            {
              type: 'image',
              source: { type: 'base64', media_type: mediaType as 'image/jpeg' | 'image/png' | 'image/webp', data: image },
            },
            { type: 'text', text: 'Що на фото і скільки тут калорій, білків, жирів і вуглеводів?' },
          ],
        },
      ],
    });

    if (response.stop_reason === 'refusal') {
      return json({ error: 'Це фото не вдалося обробити. Спробуйте інше фото їжі.' }, 422);
    }
    const text = response.content.find((b) => b.type === 'text');
    if (!text || text.type !== 'text') throw new Error('Порожня відповідь');
    const parsed = JSON.parse(text.text) as { is_food: boolean; dishes: Dish[]; note: string };

    const r1 = (n: number) => Math.max(0, Math.round(Number(n) || 0));
    const dishes = parsed.dishes.map((d) => ({
      name: String(d.name).slice(0, 80),
      grams: r1(d.grams), kcal: r1(d.kcal), protein: r1(d.protein), fat: r1(d.fat), carbs: r1(d.carbs),
    }));
    const sum = (k: keyof Omit<Dish, 'name'>) => dishes.reduce((s, d) => s + d[k], 0);
    return json({
      isFood: Boolean(parsed.is_food) && dishes.length > 0,
      dishes,
      total: { grams: sum('grams'), kcal: sum('kcal'), protein: sum('protein'), fat: sum('fat'), carbs: sum('carbs') },
      note: String(parsed.note || '').slice(0, 200),
      left: slot.left,
    });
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
  },
} satisfies ExportedHandler<Env>;
