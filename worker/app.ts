// Сервер для бети застосунку trenuno.com/app/.
// Застосунок сам читає й пише дані в Supabase (доступи захищені правилами RLS у supabase/beta.sql).
// Тут лише те, що потребує секретного ключа: реєстрація, вхід за кодом, сповіщення, Telegram-бот.
//
// Секрети Cloudflare (Worker «trenuno» → Settings → Variables and Secrets):
//   SUPABASE_URL          https://xxxx.supabase.co
//   SUPABASE_ANON_KEY     publishable key (sb_publishable_...) — публічний
//   SUPABASE_SECRET_KEY   secret key (sb_secret_...) — лише тут, ніколи не на сайті
//   TELEGRAM_BOT_TOKEN    токен бота від @BotFather (необов'язково)
//   FIREBASE_SERVICE_ACCOUNT  JSON-ключ Firebase для сповіщень у мобільному застосунку (необов'язково)
import { asLang, localeOf, mealName, money, translate, type Lang } from '../src/app/i18n-core';
import { Anthropic, analyzeFood, type KcalMedia } from './kcal';
import { fcmReady, sendFcm } from './fcm';
import { generateVapidKeys, sendPush, type PushSub, type VapidKeys } from './webpush';

export interface AppEnv {
  LIMITER: DurableObjectNamespace<{
    reserve(day: string, who: string, perVisitor: number, total: number):
      { ok: true; left: number } | { ok: false; reason: 'visitor' | 'total' };
    release(day: string, who: string): void;
  }>;
  SUPABASE_URL?: string;
  SUPABASE_ANON_KEY?: string;
  SUPABASE_SECRET_KEY?: string;
  TELEGRAM_BOT_TOKEN?: string;
  FIREBASE_SERVICE_ACCOUNT?: string; // JSON сервісного акаунта Firebase: сповіщення в мобільний застосунок
  ANTHROPIC_API_KEY?: string;
  CLAUDE_MODEL?: string;
  APP_KCAL_PER_CLIENT?: string; // підрахунків калорій на одного клієнта за добу (фото тарілок — без ліміту)
  APP_KCAL_TOTAL?: string; // підрахунків на весь застосунок за добу (захист бюджету)
}

const SITE = 'https://trenuno.com';
const PUSH_SUBJECT = 'mailto:hello@trenuno.com';
const CLIENT_EMAIL_DOMAIN = 'clients.trenuno.com'; // технічні адреси клієнтів, листи на них не надсилаються

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
const fail = (error: string, status = 400) => json({ error }, status);

function configured(env: AppEnv): env is AppEnv & Required<Pick<AppEnv, 'SUPABASE_URL' | 'SUPABASE_ANON_KEY' | 'SUPABASE_SECRET_KEY'>> {
  return Boolean(env.SUPABASE_URL && env.SUPABASE_ANON_KEY && env.SUPABASE_SECRET_KEY);
}

// Запит до Supabase із секретним ключем (обходить RLS, тому лише для перевірених дій).
async function sb(env: AppEnv, path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('apikey', env.SUPABASE_SECRET_KEY!);
  headers.set('Authorization', `Bearer ${env.SUPABASE_SECRET_KEY}`);
  if (init.body && !headers.has('content-type')) headers.set('content-type', 'application/json');
  return fetch(`${env.SUPABASE_URL!.replace(/\/$/, '')}${path}`, { ...init, headers });
}

async function sbJson<T>(env: AppEnv, path: string, init: RequestInit = {}): Promise<T> {
  const res = await sb(env, path, init);
  const text = await res.text();
  if (!res.ok) throw new Error(`Supabase ${res.status} ${path.split('?')[0]}: ${text.slice(0, 300)}`);
  return (text ? JSON.parse(text) : null) as T;
}

// Хто робить запит: перевіряємо токен входу користувача в Supabase.
async function currentUser(request: Request, env: AppEnv): Promise<{ id: string } | null> {
  const token = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token) return null;
  const res = await fetch(`${env.SUPABASE_URL!.replace(/\/$/, '')}/auth/v1/user`, {
    headers: { apikey: env.SUPABASE_ANON_KEY!, Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return null;
  const u = (await res.json()) as { id?: string };
  return u.id ? { id: u.id } : null;
}

// Обмеження частоти (реєстрації, спроби кодів) — щоб ніхто не перебирав коди.
async function allow(request: Request, env: AppEnv, bucket: string, perIp: number, total: number) {
  const day = new Date().toISOString().slice(0, 13); // година
  const ip = request.headers.get('cf-connecting-ip') || 'local';
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${day}|${ip}|app`));
  const who = `${bucket}:${[...new Uint8Array(hash).slice(0, 10)].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
  const limiter = env.LIMITER.get(env.LIMITER.idFromName(`app-${bucket}`));
  const r = await limiter.reserve(day, who, perIp, total);
  return r.ok;
}

function randomPassword(): string {
  const b = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...b));
}

// Створює одноразовий «ключ входу» для користувача (без листа на пошту).
async function sessionToken(env: AppEnv, email: string): Promise<string> {
  const r = await sbJson<{ hashed_token?: string; properties?: { hashed_token?: string } }>(
    env,
    '/auth/v1/admin/generate_link',
    { method: 'POST', body: JSON.stringify({ type: 'magiclink', email }) },
  );
  const t = r.properties?.hashed_token || r.hashed_token;
  if (!t) throw new Error('generate_link без hashed_token');
  return t;
}

async function getUserEmail(env: AppEnv, id: string): Promise<string> {
  const u = await sbJson<{ email?: string }>(env, `/auth/v1/admin/users/${id}`);
  if (!u.email) throw new Error('У користувача немає email');
  return u.email;
}

// ---------- /api/app/config ----------
let vapidCache: VapidKeys | null = null;

async function vapid(env: AppEnv): Promise<VapidKeys> {
  if (vapidCache) return vapidCache;
  const rows = await sbJson<{ value: string }[]>(env, '/rest/v1/app_secrets?key=eq.vapid&select=value');
  if (rows[0]) return (vapidCache = JSON.parse(rows[0].value));
  // Перший запуск: створюємо ключі для сповіщень і зберігаємо в базі.
  const keys = await generateVapidKeys();
  await sb(env, '/rest/v1/app_secrets', {
    method: 'POST',
    headers: { Prefer: 'resolution=ignore-duplicates' },
    body: JSON.stringify({ key: 'vapid', value: JSON.stringify(keys) }),
  });
  const again = await sbJson<{ value: string }[]>(env, '/rest/v1/app_secrets?key=eq.vapid&select=value');
  return (vapidCache = JSON.parse(again[0].value));
}

let botNameCache: string | null = null;
async function botName(env: AppEnv): Promise<string | null> {
  if (!env.TELEGRAM_BOT_TOKEN) return null;
  if (botNameCache) return botNameCache;
  const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/getMe`);
  const j = (await r.json()) as { ok: boolean; result?: { username: string } };
  return (botNameCache = j.ok && j.result ? j.result.username : null);
}

async function config(env: AppEnv): Promise<Response> {
  if (!configured(env)) return json({ ready: false });
  let vapidPublicKey: string | null = null;
  try {
    vapidPublicKey = (await vapid(env)).publicKey;
  } catch (e) {
    console.error('VAPID:', e);
  }
  let bot: string | null = null;
  try {
    bot = await botName(env);
  } catch (e) {
    console.error('Telegram getMe:', e);
  }
  return json({ ready: true, url: env.SUPABASE_URL, key: env.SUPABASE_ANON_KEY, vapidPublicKey, bot, fcm: fcmReady(env.FIREBASE_SERVICE_ACCOUNT) });
}

// ---------- /api/app/register: реєстрація фахівця ----------
async function register(request: Request, env: AppEnv): Promise<Response> {
  const b = (await request.json().catch(() => ({}))) as Record<string, string>;
  const email = String(b.email || '').trim().toLowerCase();
  const password = String(b.password || '');
  const name = String(b.name || '').trim().slice(0, 80);
  const mode = ['both', 'trainer', 'nutri'].includes(b.mode) ? b.mode : 'both';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail('Перевірте email.');
  if (email.endsWith(`@${CLIENT_EMAIL_DOMAIN}`)) return fail('Цей email не підходить.');
  if (password.length < 8) return fail('Пароль має бути щонайменше 8 символів.');
  if (!name) return fail('Вкажіть ім\'я.');
  if ((b as Record<string, unknown>).privacy !== true) return fail('Позначте згоду з Політикою приватності.');
  if (!(await allow(request, env, 'register', 10, 300))) return fail('Забагато спроб. Спробуйте за годину.', 429);

  const res = await sb(env, '/auth/v1/admin/users', {
    method: 'POST',
    body: JSON.stringify({
      email,
      password,
      email_confirm: true,
      user_metadata: { full_name: name, spec_mode: mode, lang: asLang(b.lang), privacy_at: new Date().toISOString() },
      app_metadata: { role: 'specialist' },
    }),
  });
  if (!res.ok) {
    const t = await res.text();
    if (res.status === 422 || /already|exists|registered/i.test(t)) {
      return fail('Такий email уже зареєстровано. Спробуйте увійти.', 409);
    }
    console.error('register:', res.status, t.slice(0, 300));
    return fail('Не вдалося зареєструватися. Спробуйте ще раз.', 500);
  }
  return json({ ok: true });
}

// ---------- /api/app/code: код запрошення або код входу ----------
async function enterCode(request: Request, env: AppEnv): Promise<Response> {
  const b = (await request.json().catch(() => ({}))) as Record<string, string>;
  const raw = String(b.code || '').toUpperCase().replace(/[\s-]/g, '');
  if (!(await allow(request, env, 'code', 30, 2000))) return fail('Забагато спроб. Спробуйте за годину.', 429);

  // Код входу на новому пристрої: 8 цифр.
  if (/^\d{8}$/.test(raw)) {
    const rows = await sbJson<{ user_id: string; expires_at: string }[]>(
      env,
      `/rest/v1/login_codes?code=eq.${raw}&select=user_id,expires_at`,
    );
    const row = rows[0];
    if (!row || new Date(row.expires_at) < new Date()) return fail('Код входу не знайдено або він застарів.', 404);
    await sb(env, `/rest/v1/login_codes?code=eq.${raw}`, { method: 'DELETE' });
    const token = await sessionToken(env, await getUserEmail(env, row.user_id));
    return json({ kind: 'login', token });
  }

  // Код запрошення від фахівця: 6 символів.
  if (!/^[A-Z0-9]{6}$/.test(raw)) return fail('Перевірте код: у запрошенні 6 символів, у коді входу 8 цифр.');
  const invites = await sbJson<{ code: string; client_name: string; expires_at: string; used_by: string | null }[]>(
    env,
    `/rest/v1/invites?code=eq.${raw}&select=code,client_name,expires_at,used_by`,
  );
  const inv = invites[0];
  if (!inv || new Date(inv.expires_at) < new Date()) return fail('Код запрошення не знайдено або він застарів.', 404);

  // Уже увійшов (наприклад, клієнт додає другого фахівця) — новий акаунт не потрібен.
  const me = await currentUser(request, env);
  if (me) return json({ kind: 'invite', code: raw });

  if (inv.used_by) {
    return fail('Цей код уже використано. Відкрийте застосунок на телефоні, де ви вже увійшли, або попросіть у фахівця новий код.', 409);
  }
  if ((b as Record<string, unknown>).privacy !== true) return fail('Позначте згоду з Політикою приватності.');
  const name = String(b.name || inv.client_name || '').trim().slice(0, 80);
  const email = `c-${crypto.randomUUID()}@${CLIENT_EMAIL_DOMAIN}`;
  const created = await sb(env, '/auth/v1/admin/users', {
    method: 'POST',
    body: JSON.stringify({
      email,
      password: randomPassword(),
      email_confirm: true,
      user_metadata: { full_name: name, lang: asLang(b.lang), privacy_at: new Date().toISOString() },
      app_metadata: { role: 'client' },
    }),
  });
  if (!created.ok) {
    console.error('client create:', created.status, (await created.text()).slice(0, 300));
    return fail('Не вдалося створити акаунт. Спробуйте ще раз.', 500);
  }
  const token = await sessionToken(env, email);
  return json({ kind: 'invite', code: raw, token });
}

// ---------- /api/app/login-code: код для входу на іншому телефоні ----------
async function loginCode(request: Request, env: AppEnv): Promise<Response> {
  const me = await currentUser(request, env);
  if (!me) return fail('Увійдіть ще раз.', 401);
  await sb(env, `/rest/v1/login_codes?user_id=eq.${me.id}`, { method: 'DELETE' });
  await sb(env, `/rest/v1/login_codes?expires_at=lt.${new Date().toISOString()}`, { method: 'DELETE' });
  for (let i = 0; i < 5; i++) {
    const n = crypto.getRandomValues(new Uint32Array(1))[0] % 100_000_000;
    const code = String(n).padStart(8, '0');
    const expires = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
    const res = await sb(env, '/rest/v1/login_codes', {
      method: 'POST',
      body: JSON.stringify({ code, user_id: me.id, expires_at: expires }),
    });
    if (res.ok) return json({ code, expires });
  }
  return fail('Не вдалося створити код. Спробуйте ще раз.', 500);
}

// ---------- Сповіщення ----------
type Note = { title: string; body: string; url: string; tag: string };
type L = (s: string, params?: Record<string, string | number>) => string;
type MakeNote = (L: L, lang: Lang) => Note;

// Мова отримувача (обирається в застосунку) і вимкнені ним види сповіщень — усе в user_metadata.
// Види: chat, food, weight, workout, plan, comment, pay. Чат вимкнути не можна.
export type NoteKind = 'chat' | 'food' | 'weight' | 'workout' | 'plan' | 'comment' | 'pay';
async function prefsOf(env: AppEnv, uid: string): Promise<{ lang: Lang; off: string[] }> {
  try {
    const u = await sbJson<{ user_metadata?: { lang?: string; notify_off?: unknown } }>(env, `/auth/v1/admin/users/${uid}`);
    const off = Array.isArray(u.user_metadata?.notify_off) ? (u.user_metadata!.notify_off as unknown[]).map(String) : [];
    return { lang: asLang(u.user_metadata?.lang), off };
  } catch {
    return { lang: 'uk', off: [] };
  }
}

async function deliver(env: AppEnv, userIds: string[], make: MakeNote, kind: NoteKind) {
  await Promise.all(
    userIds.map(async (uid) => {
      const { lang, off } = await prefsOf(env, uid);
      if (kind !== 'chat' && off.includes(kind)) return;
      await deliverOne(env, uid, make((s, p) => translate(lang, s, p), lang), lang);
    }),
  );
}

async function deliverOne(env: AppEnv, uid: string, note: Note, lang: Lang) {
  const ids = uid;
  const [subs, tgs, devices] = await Promise.all([
    sbJson<(PushSub & { id: string })[]>(env, `/rest/v1/push_subs?user_id=in.(${ids})&select=id,endpoint,p256dh,auth`),
    sbJson<{ chat_id: number | null }[]>(env, `/rest/v1/tg_links?user_id=in.(${ids})&chat_id=not.is.null&select=chat_id`),
    // Таблиці може ще не бути, доки не запустили оновлений beta.sql: решта сповіщень має працювати.
    sbJson<{ id: string; token: string }[]>(env, `/rest/v1/device_tokens?user_id=in.(${ids})&select=id,token`).catch(() => []),
  ]);
  const jobs: Promise<unknown>[] = [];
  if (subs.length) {
    const keys = await vapid(env);
    for (const s of subs) {
      jobs.push(
        sendPush(s, note, keys, PUSH_SUBJECT)
          .then((status) => {
            if (status === 404 || status === 410) return sb(env, `/rest/v1/push_subs?id=eq.${s.id}`, { method: 'DELETE' });
            if (status >= 400) console.error('push status', status);
          })
          .catch((e) => console.error('push:', e)),
      );
    }
  }
  if (fcmReady(env.FIREBASE_SERVICE_ACCOUNT)) {
    for (const d of devices) {
      jobs.push(
        sendFcm(env.FIREBASE_SERVICE_ACCOUNT!, d.token, note)
          .then((r) => (r === 'gone' ? sb(env, `/rest/v1/device_tokens?id=eq.${d.id}`, { method: 'DELETE' }) : null))
          .catch((e) => console.error('fcm:', e)),
      );
    }
  }
  if (env.TELEGRAM_BOT_TOKEN) {
    for (const t of tgs) {
      jobs.push(
        tg(env, 'sendMessage', {
          chat_id: t.chat_id,
          text: `🔔 ${note.title}\n${note.body}`,
          reply_markup: { inline_keyboard: [[{ text: translate(lang, 'Відкрити Trenuno'), url: SITE + note.url }]] },
        }).catch((e) => console.error('tg:', e)),
      );
    }
  }
  await Promise.all(jobs);
}

const short = (s: string, n = 120) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

async function notify(request: Request, env: AppEnv, ctx: ExecutionContext): Promise<Response> {
  const me = await currentUser(request, env);
  if (!me) return fail('Увійдіть ще раз.', 401);
  const b = (await request.json().catch(() => ({}))) as { type?: string; id?: string };
  const id = String(b.id || '');
  if (!/^[0-9a-f-]{36}$/.test(id)) return fail('Немає id.');

  const name = async (uid: string) =>
    (await sbJson<{ full_name: string }[]>(env, `/rest/v1/profiles?id=eq.${uid}&select=full_name`))[0]?.full_name ||
    'Trenuno';
  const specialistsOf = async (cid: string) =>
    (await sbJson<{ specialist_id: string }[]>(env, `/rest/v1/links?client_id=eq.${cid}&select=specialist_id`)).map(
      (l) => l.specialist_id,
    );

  let to: string[] = [];
  let note: MakeNote | null = null;
  const KIND: Record<string, NoteKind> = { message: 'chat', food: 'food', weight: 'weight', plan: 'plan', comment: 'comment', workout_done: 'workout', payment_new: 'pay', payment_confirmed: 'pay', payment_marked: 'pay' };

  if (b.type === 'message') {
    const m = (await sbJson<{ sender_id: string; body: string; photo_path: string | null; link_id: string; links: { specialist_id: string; client_id: string } }[]>(
      env,
      `/rest/v1/messages?id=eq.${id}&select=sender_id,body,photo_path,link_id,links(specialist_id,client_id)`,
    ))[0];
    if (!m || m.sender_id !== me.id) return fail('Немає доступу.', 403);
    const other = m.links.specialist_id === me.id ? m.links.client_id : m.links.specialist_id;
    to = [other];
    const title = await name(me.id);
    note = (L) => ({
      title,
      body: m.body ? short(m.body) : L('📷 Фото'),
      url: `/app/#chat/${m.link_id}`,
      tag: `chat-${m.link_id}`,
    });
  } else if (b.type === 'food') {
    const f = (await sbJson<{ client_id: string; meal: string; note: string; photo_path: string | null }[]>(
      env,
      `/rest/v1/food_logs?id=eq.${id}&select=client_id,meal,note,photo_path`,
    ))[0];
    if (!f || f.client_id !== me.id) return fail('Немає доступу.', 403);
    to = await specialistsOf(me.id);
    const title = await name(me.id);
    note = (L, lang) => ({
      title,
      body:
        (f.photo_path ? L('🍽 Фото тарілки') : '📝 ' + short(f.note, 80)) +
        (f.meal ? ` (${mealName(lang, f.meal).toLowerCase()})` : ''),
      url: `/app/#client/${me.id}/food`,
      tag: `food-${me.id}`,
    });
  } else if (b.type === 'weight') {
    const w = (await sbJson<{ client_id: string; kg: number }[]>(env, `/rest/v1/weights?id=eq.${id}&select=client_id,kg`))[0];
    if (!w || w.client_id !== me.id) return fail('Немає доступу.', 403);
    to = await specialistsOf(me.id);
    const title = await name(me.id);
    note = (L) => ({ title, body: L('⚖️ Вага {kg} кг', { kg: w.kg }), url: `/app/#client/${me.id}/progress`, tag: `weight-${me.id}` });
  } else if (b.type === 'plan') {
    const p = (await sbJson<{ kind: string; title: string; links: { specialist_id: string; client_id: string } }[]>(
      env,
      `/rest/v1/plans?id=eq.${id}&select=kind,title,links(specialist_id,client_id)`,
    ))[0];
    if (!p || p.links.specialist_id !== me.id) return fail('Немає доступу.', 403);
    to = [p.links.client_id];
    const title = await name(me.id);
    note = (L) => ({
      title,
      body: L(p.kind === 'workout' ? '🏋️ Нова програма тренувань' : '🥗 Нове меню') + (p.title ? `: ${short(p.title, 60)}` : ''),
      url: p.kind === 'workout' ? '/app/#workout' : '/app/#food',
      tag: `plan-${id}`,
    });
  } else if (b.type === 'comment') {
    const f = (await sbJson<{ client_id: string; comment: string; commented_by: string }[]>(
      env,
      `/rest/v1/food_logs?id=eq.${id}&select=client_id,comment,commented_by`,
    ))[0];
    if (!f || f.commented_by !== me.id) return fail('Немає доступу.', 403);
    to = [f.client_id];
    const title = await name(me.id);
    note = (L) => ({ title, body: L('💬 Коментар до тарілки: {text}', { text: short(f.comment, 100) }), url: '/app/#food', tag: `comment-${id}` });
  } else if (b.type === 'workout_done') {
    // id = plan id
    const p = (await sbJson<{ title: string; link_id: string; links: { specialist_id: string; client_id: string } }[]>(
      env,
      `/rest/v1/plans?id=eq.${id}&select=title,link_id,links(specialist_id,client_id)`,
    ))[0];
    if (!p || p.links.client_id !== me.id) return fail('Немає доступу.', 403);
    to = [p.links.specialist_id];
    const title = await name(me.id);
    const pkg = (await sbJson<{ total: number; used: number }[]>(
      env,
      `/rest/v1/packages?link_id=eq.${p.link_id}&active=is.true&select=total,used`,
    ))[0];
    note = (L) => ({
      title,
      body:
        L('✅ Тренування виконано') +
        (pkg ? ' · ' + L('у пакеті залишилось {left} з {total}', { left: Math.max(0, pkg.total - pkg.used), total: pkg.total }) : ''),
      url: `/app/#client/${me.id}/workout`,
      tag: `done-${id}`,
    });
  } else if (b.type === 'payment_new' || b.type === 'payment_confirmed' || b.type === 'payment_marked') {
    const pay = await loadPayment(env, id);
    if (!pay) return fail('Немає доступу.', 403);
    const { specialist_id: spec, client_id: client } = pay.links;
    const title = await name(me.id);
    if (b.type === 'payment_marked') {
      if (client !== me.id || !pay.client_paid_at) return fail('Немає доступу.', 403);
      to = [spec];
      note = (L, lang) => ({
        title,
        body: L('💳 Відмітив(-ла) оплату {sum}. Перевірте надходження.', { sum: money(pay.amount, pay.currency, lang) }),
        url: `/app/#client/${client}/pay`,
        tag: `pay-${id}`,
      });
    } else {
      if (spec !== me.id) return fail('Немає доступу.', 403);
      if (b.type === 'payment_confirmed' && !pay.paid_at) return fail('Немає доступу.', 403);
      to = [client];
      note = (L, lang) => ({
        title,
        body:
          b.type === 'payment_new'
            ? L('💳 Оплата {sum} до {date}', { sum: money(pay.amount, pay.currency, lang), date: dateLabel(pay.due_date, lang) })
            : L('✅ Оплату {sum} отримано. Дякую!', { sum: money(pay.amount, pay.currency, lang) }),
        url: '/app/#pay',
        tag: `pay-${id}`,
      });
    }
  } else {
    return fail('Невідомий тип.');
  }

  // Надсилаємо у фоні, щоб застосунок не чекав.
  ctx.waitUntil(deliver(env, to, note, KIND[b.type!] || 'chat').catch((e) => console.error('deliver:', e)));
  return json({ ok: true });
}

// ---------- /api/app/food-kcal: калорії по фото тарілки (лише за натисканням кнопки) ----------
function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function foodKcal(request: Request, env: AppEnv): Promise<Response> {
  const me = await currentUser(request, env);
  if (!me) return fail('Увійдіть ще раз.', 401);
  const b = (await request.json().catch(() => ({}))) as { id?: string; lang?: string };
  const id = String(b.id || '');
  if (!/^[0-9a-f-]{36}$/.test(id)) return fail('Немає id.');
  const f = (await sbJson<{ client_id: string; photo_path: string | null; kcal: unknown }[]>(
    env,
    `/rest/v1/food_logs?id=eq.${id}&select=client_id,photo_path,kcal`,
  ))[0];
  if (!f) return fail('Немає доступу.', 403);
  if (f.client_id !== me.id) {
    const l = await sbJson<unknown[]>(env, `/rest/v1/links?client_id=eq.${f.client_id}&specialist_id=eq.${me.id}&select=id`);
    if (!l.length) return fail('Немає доступу.', 403);
  }
  if (f.kcal) return json({ kcal: f.kcal }); // уже пораховано — вдруге не платимо
  if (!f.photo_path) return fail('Немає фото.');
  if (!env.ANTHROPIC_API_KEY) return json({ error: 'Підрахунок калорій ще налаштовується. Спробуйте пізніше.', code: 'not_configured' }, 503);

  const day = new Date().toISOString().slice(0, 10);
  const limiter = env.LIMITER.get(env.LIMITER.idFromName('app-kcal'));
  const perClient = Number(env.APP_KCAL_PER_CLIENT) || 3;
  const total = Number(env.APP_KCAL_TOTAL) || 150;
  const slot = await limiter.reserve(day, f.client_id, perClient, total);
  if (!slot.ok) {
    return json({ error: slot.reason === 'visitor' ? 'На сьогодні ліміт підрахунків калорій вичерпано. Він оновиться завтра, а фото тарілок можна надсилати й далі.' : 'Сьогодні вже дуже багато підрахунків. Спробуйте завтра.', code: 'limit' }, 429);
  }
  const release = async () => {
    await limiter.release(day, f.client_id);
  };

  try {
    const img = await sb(env, `/storage/v1/object/media/${f.photo_path.split('/').map(encodeURIComponent).join('/')}`);
    if (!img.ok) throw new Error(`storage ${img.status}`);
    const type = (img.headers.get('content-type') || 'image/jpeg').split(';')[0];
    const media: KcalMedia = type === 'image/png' || type === 'image/webp' ? type : 'image/jpeg';
    const buf = await img.arrayBuffer();
    if (buf.byteLength > 3_500_000) {
      await release();
      return fail('Фото завелике для підрахунку.', 413);
    }
    const r = await analyzeFood(env, toBase64(buf), media, b.lang === 'ru' ? 'ru' : 'uk');
    if (r === 'refusal' || !r.isFood) {
      await release();
      return fail('На фото не вдалося розпізнати їжу.', 422);
    }
    const kcal = { ...r, by: me.id, at: new Date().toISOString() };
    await sbJson(env, `/rest/v1/food_logs?id=eq.${id}`, { method: 'PATCH', body: JSON.stringify({ kcal }) });
    return json({ kcal });
  } catch (err) {
    await release().catch(() => {});
    if (err instanceof Anthropic.RateLimitError) return fail('Сервіс зараз перевантажений. Спробуйте за хвилину.', 503);
    if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
      console.error('Ключ Anthropic не працює:', err.message);
      return json({ error: 'Підрахунок калорій ще налаштовується. Спробуйте пізніше.', code: 'not_configured' }, 503);
    }
    if (err instanceof Anthropic.APIError) {
      console.error(`Claude API ${err.status}:`, err.message);
      return fail('Підрахунок тимчасово недоступний. Спробуйте пізніше.', 502);
    }
    console.error('food-kcal:', err);
    return fail('Не вдалося порахувати. Спробуйте ще раз.', 500);
  }
}

// ---------- Telegram-бот ----------
async function tg(env: AppEnv, method: string, body: unknown) {
  const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return r.json();
}

async function tgSecret(env: AppEnv): Promise<string> {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`tg|${env.TELEGRAM_BOT_TOKEN}`));
  return [...new Uint8Array(h).slice(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Відкрити один раз trenuno.com/api/telegram/setup після додавання токена бота.
async function telegramSetup(env: AppEnv): Promise<Response> {
  if (!env.TELEGRAM_BOT_TOKEN) return fail('Токен бота ще не додано.', 503);
  const r = await tg(env, 'setWebhook', {
    url: `${SITE}/api/telegram`,
    secret_token: await tgSecret(env),
    allowed_updates: ['message'],
  });
  const desc = 'Сповіщення Trenuno: нові повідомлення від тренера чи нутриціолога, програми й меню.';
  await tg(env, 'setMyDescription', { description: desc });
  await tg(env, 'setMyDescription', { description: translate('ru', desc), language_code: 'ru' });
  return json({ ok: (r as { ok: boolean }).ok, telegram: r });
}

async function telegramWebhook(request: Request, env: AppEnv): Promise<Response> {
  if (!env.TELEGRAM_BOT_TOKEN || !configured(env)) return json({ ok: true });
  if (request.headers.get('x-telegram-bot-api-secret-token') !== (await tgSecret(env))) return fail('no', 403);
  const u = (await request.json().catch(() => ({}))) as { message?: { chat: { id: number }; text?: string; from?: { language_code?: string } } };
  const msg = u.message;
  if (!msg?.text) return json({ ok: true });
  // Відповідаємо мовою Telegram користувача: російська або українська (за замовчуванням).
  const lang: Lang = /^ru/i.test(msg.from?.language_code || '') ? 'ru' : 'uk';
  const L = (s: string) => translate(lang, s);
  const chat = msg.chat.id;
  const m = msg.text.match(/^\/start\s+([a-f0-9]{24})$/);
  if (m) {
    const rows = await sbJson<{ user_id: string }[]>(
      env,
      `/rest/v1/tg_links?link_code=eq.${m[1]}&select=user_id`,
      { method: 'PATCH', headers: { Prefer: 'return=representation' }, body: JSON.stringify({ chat_id: chat, connected_at: new Date().toISOString() }) },
    );
    await tg(env, 'sendMessage', {
      chat_id: chat,
      text: rows.length
        ? L('✅ Готово! Сюди приходитимуть сповіщення Trenuno: нові повідомлення, програми й меню.')
        : L('Посилання застаріло. Відкрийте Trenuno → Профіль → «Сповіщення в Telegram» ще раз.'),
    });
  } else if (msg.text === '/stop') {
    await sb(env, `/rest/v1/tg_links?chat_id=eq.${chat}`, {
      method: 'PATCH',
      body: JSON.stringify({ chat_id: null, connected_at: null }),
    });
    await tg(env, 'sendMessage', { chat_id: chat, text: L('Сповіщення вимкнено. Увімкнути знову можна в Trenuno → Профіль.') });
  } else {
    await tg(env, 'sendMessage', {
      chat_id: chat,
      text: L('Я надсилаю сповіщення Trenuno. Щоб підключити, відкрийте застосунок → Профіль → «Сповіщення в Telegram».') + '\n' + L('Відповідати тренеру можна в самому застосунку:') + ' ' + SITE + '/app/',
    });
  }
  return json({ ok: true });
}

// ---------- Оплати: нагадування ----------
interface PayRow {
  id: string;
  amount: number;
  currency: string;
  due_date: string;
  title: string;
  client_paid_at: string | null;
  paid_at: string | null;
  remind_stage: number;
  link_id: string;
  links: { specialist_id: string; client_id: string };
}
const PAY_SELECT = 'id,link_id,amount,currency,due_date,title,client_paid_at,paid_at,remind_stage,links(specialist_id,client_id)';

async function loadPayment(env: AppEnv, id: string): Promise<PayRow | null> {
  return (await sbJson<PayRow[]>(env, `/rest/v1/payments?id=eq.${id}&select=${PAY_SELECT}`))[0] || null;
}

function dateLabel(iso: string, lang: Lang): string {
  return new Date(iso + 'T12:00:00Z').toLocaleDateString(localeOf(lang), { day: 'numeric', month: 'long', timeZone: 'UTC' });
}

function kyivDay(offsetDays = 0): string {
  const d = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv' }).format(new Date());
  const x = new Date(d + 'T12:00:00Z');
  x.setUTCDate(x.getUTCDate() + offsetDays);
  return x.toISOString().slice(0, 10);
}

// Щоранку (cron): клієнту — за день до оплати і в день оплати (або одразу, якщо дата вже минула);
// фахівцю — наступного дня після дати, якщо клієнт так і не відмітив оплату.
export async function payReminders(env: AppEnv): Promise<void> {
  if (!configured(env)) return;
  const today = kyivDay();
  const tomorrow = kyivDay(1);
  const rows = await sbJson<PayRow[]>(
    env,
    `/rest/v1/payments?paid_at=is.null&remind_stage=lt.3&due_date=lte.${tomorrow}&select=${PAY_SELECT}&limit=500`,
  );
  const names = new Map<string, string>();
  const nameOf = async (uid: string) => {
    if (!names.has(uid)) {
      const r = await sbJson<{ full_name: string }[]>(env, `/rest/v1/profiles?id=eq.${uid}&select=full_name`);
      names.set(uid, r[0]?.full_name || 'Trenuno');
    }
    return names.get(uid)!;
  };
  // Заморожений тариф — нагадування на паузі. Таблиці може ще не бути до запуску beta.sql.
  const frozen = new Set(
    (await sbJson<{ link_id: string }[]>(env, `/rest/v1/tariffs?active=is.true&frozen_from=not.is.null&select=link_id`).catch(() => [])).map((x) => x.link_id),
  );
  let sent = 0;
  for (const p of rows) {
    if (frozen.has(p.link_id)) continue;
    const { specialist_id: spec, client_id: client } = p.links;
    let stage = p.remind_stage;
    let to: string | null = null;
    let make: MakeNote | null = null;
    const extra = p.title ? ` (${p.title})` : '';
    if (p.client_paid_at) {
      continue; // клієнт уже відмітив, чекаємо підтвердження фахівця
    } else if (p.due_date < today && stage >= 2) {
      const who = await nameOf(client);
      to = spec;
      stage = 3;
      make = (L, lang) => ({
        title: who,
        body: L('💳 Оплата {sum} за {date} ще не відмічена.', { sum: money(p.amount, p.currency, lang), date: dateLabel(p.due_date, lang) }) + extra,
        url: `/app/#client/${client}/pay`,
        tag: `pay-${p.id}`,
      });
    } else if (p.due_date <= today && stage < 2) {
      const who = await nameOf(spec);
      to = client;
      stage = 2;
      const overdue = p.due_date < today;
      make = (L, lang) => ({
        title: who,
        body:
          (overdue
            ? L('💳 Нагадування: оплата {sum}, термін був {date}.', { sum: money(p.amount, p.currency, lang), date: dateLabel(p.due_date, lang) })
            : L('💳 Сьогодні день оплати: {sum}.', { sum: money(p.amount, p.currency, lang) })) + extra,
        url: '/app/#pay',
        tag: `pay-${p.id}`,
      });
    } else if (p.due_date === tomorrow && stage < 1) {
      const who = await nameOf(spec);
      to = client;
      stage = 1;
      make = (L, lang) => ({
        title: who,
        body: L('💳 Завтра оплата {sum}.', { sum: money(p.amount, p.currency, lang) }) + extra,
        url: '/app/#pay',
        tag: `pay-${p.id}`,
      });
    }
    if (!to || !make) continue;
    // Спершу позначаємо, щоб при збої не надіслати двічі.
    await sb(env, `/rest/v1/payments?id=eq.${p.id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ remind_stage: stage }),
    });
    await deliver(env, [to], make, 'pay').catch((e) => console.error('pay remind:', e));
    sent++;
  }
  console.log('payment reminders sent:', sent);
}

// Щотижневе нагадування клієнту про заміри (день обирає фахівець у «Що міряємо»).
export async function measureReminders(env: AppEnv): Promise<void> {
  if (!configured(env)) return;
  const dow = ((new Date(kyivDay() + 'T12:00:00Z').getUTCDay() + 6) % 7) + 1; // 1 — понеділок
  const rows = await sbJson<{ client_id: string }[]>(env, `/rest/v1/measure_prefs?remind_dow=eq.${dow}&select=client_id&limit=1000`).catch(() => []);
  for (const r of rows) {
    await deliver(
      env,
      [r.client_id],
      (L) => ({ title: 'Trenuno', body: L('📏 Час для замірів: вага й обхвати. Це займе дві хвилини.'), url: '/app/#progress', tag: `measure-${kyivDay()}` }),
      'weight',
    ).catch((e) => console.error('measure remind:', e));
  }
  console.log('measure reminders sent:', rows.length);
}

// ---------- /api/app/support: допомога і скарги ----------
const TEAM_FORM = 'https://formsubmit.co/ajax/trenuno.team@gmail.com';

async function support(request: Request, env: AppEnv, ctx: ExecutionContext): Promise<Response> {
  const me = await currentUser(request, env);
  if (!me) return fail('Увійдіть ще раз.', 401);
  const b = (await request.json().catch(() => ({}))) as Record<string, string>;
  const kind = b.kind === 'report' ? 'report' : 'help';
  const text = String(b.text || '').trim().slice(0, 4000);
  if (!text) return fail('Опишіть, що сталося.');
  if (!(await allow(request, env, 'support', 20, 500))) return fail('Забагато спроб. Спробуйте за годину.', 429);
  let link: string | null = null;
  if (/^[0-9a-f-]{36}$/.test(String(b.link_id || ''))) {
    const l = await sbJson<{ id: string }[]>(env, `/rest/v1/links?id=eq.${b.link_id}&or=(client_id.eq.${me.id},specialist_id.eq.${me.id})&select=id`);
    link = l[0]?.id || null;
  }
  const row = {
    kind,
    user_id: me.id,
    link_id: link,
    body: text,
    contact: String(b.contact || '').slice(0, 200),
    shot: String(b.shot || '').slice(0, 2000),
    device: String(b.device || '').slice(0, 400),
  };
  // Спершу в базу, щоб звернення не загубилося, навіть якщо лист не дійде.
  await sbJson(env, '/rest/v1/support_requests', { method: 'POST', body: JSON.stringify(row) });
  ctx.waitUntil(
    fetch(TEAM_FORM, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', origin: SITE, referer: `${SITE}/app/` },
      body: JSON.stringify({
        _subject: kind === 'report' ? '⚠️ Trenuno: СКАРГА (відповісти за 24 години)' : 'Trenuno: потрібна допомога (мобільний застосунок)',
        _template: 'table',
        _captcha: 'false',
        Повідомлення: text,
        Контакт: row.contact || '—',
        Скриншот: row.shot || '—',
        'ID користувача': me.id,
        "Зв'язок": link || '—',
        Пристрій: row.device,
      }),
    })
      .then(async (r) => {
        if (!r.ok) console.error('support mail:', r.status, (await r.text()).slice(0, 200));
      })
      .catch((e) => console.error('support mail:', e)),
  );
  return json({ ok: true });
}

// ---------- /api/app/delete-account: видалення акаунта з усіма даними ----------
async function listFiles(env: AppEnv, prefix: string): Promise<string[]> {
  const out: string[] = [];
  for (let offset = 0; ; offset += 1000) {
    const items = await sbJson<{ name: string; id: string | null }[]>(env, '/storage/v1/object/list/media', {
      method: 'POST',
      body: JSON.stringify({ prefix, limit: 1000, offset }),
    });
    for (const i of items) {
      // id === null — це підпапка (food, weight, chat…)
      if (i.id === null) out.push(...(await listFiles(env, `${prefix}${i.name}/`)));
      else out.push(prefix + i.name);
    }
    if (items.length < 1000) return out;
  }
}

async function deleteAccount(request: Request, env: AppEnv): Promise<Response> {
  const me = await currentUser(request, env);
  if (!me) return fail('Увійдіть ще раз.', 401);
  const b = (await request.json().catch(() => ({}))) as { confirm?: boolean };
  if (b.confirm !== true) return fail('Підтвердьте видалення.');
  // Фото лежать у папці з id користувача. Фото, які фахівець надсилав у чат, — у папках клієнтів.
  const files = await listFiles(env, `${me.id}/`);
  const sent = await sbJson<{ photo_path: string }[]>(env, `/rest/v1/messages?sender_id=eq.${me.id}&photo_path=not.is.null&select=photo_path`);
  const all = [...new Set([...files, ...sent.map((m) => m.photo_path)])];
  for (let i = 0; i < all.length; i += 500) {
    await sbJson(env, '/storage/v1/object/media', { method: 'DELETE', body: JSON.stringify({ prefixes: all.slice(i, i + 500) }) });
  }
  // Демо-клієнти фахівця — вигадані акаунти, їх видаляємо разом із ним.
  const demos = await sbJson<{ client_id: string }[]>(env, `/rest/v1/links?specialist_id=eq.${me.id}&demo=is.true&select=client_id`);
  for (const d of demos) await sbJson(env, `/auth/v1/admin/users/${d.client_id}`, { method: 'DELETE' });
  // Решта (профіль, зв'язки, чати, плани, вага, оплати, підписки) видаляється каскадом.
  await sbJson(env, `/auth/v1/admin/users/${me.id}`, { method: 'DELETE' });
  return json({ ok: true });
}

// ---------- /api/app/demo: демо-клієнт з вигаданими даними, щоб фахівець роздивився застосунок ----------
async function demoClient(request: Request, env: AppEnv): Promise<Response> {
  const me = await currentUser(request, env);
  if (!me) return fail('Увійдіть ще раз.', 401);
  const role = (await sbJson<{ role: string }[]>(env, `/rest/v1/profiles?id=eq.${me.id}&select=role`))[0]?.role;
  if (role !== 'specialist') return fail('Немає доступу.', 403);
  const b = (await request.json().catch(() => ({}))) as { remove?: boolean; lang?: string };
  const existing = await sbJson<{ id: string; client_id: string }[]>(env, `/rest/v1/links?specialist_id=eq.${me.id}&demo=is.true&select=id,client_id`);
  if (b.remove) {
    for (const l of existing) await sbJson(env, `/auth/v1/admin/users/${l.client_id}`, { method: 'DELETE' });
    return json({ ok: true });
  }
  if (existing.length) return json({ ok: true, client_id: existing[0].client_id });
  if (!(await allow(request, env, 'demo', 5, 3600))) return fail('Забагато спроб. Спробуйте за годину.', 429);

  const ru = b.lang === 'ru';
  const name = ru ? 'Елена' : 'Олена';
  const created = await sbJson<{ id: string }>(env, '/auth/v1/admin/users', {
    method: 'POST',
    body: JSON.stringify({
      email: `c-demo-${crypto.randomUUID()}@${CLIENT_EMAIL_DOMAIN}`,
      password: randomPassword(),
      email_confirm: true,
      user_metadata: { full_name: name, lang: ru ? 'ru' : 'uk' },
      app_metadata: { role: 'client', demo: true },
    }),
  });
  const cid = created.id;
  const link = (await sbJson<{ id: string }[]>(env, '/rest/v1/links', {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({ specialist_id: me.id, client_id: cid, demo: true }),
  }))[0];
  const day = (d: number) => new Date(Date.now() - d * 864e5).toISOString();
  const date = (d: number) => day(d).slice(0, 10);
  // Програма тренувань і кілька виконаних тренувань, щоб «Огляд» і активність не були порожні.
  const plan = (await sbJson<{ id: string }[]>(env, '/rest/v1/plans', {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({
      link_id: link.id,
      kind: 'workout',
      title: ru ? 'Фулбоди 3 раза в неделю' : 'Фулбоді 3 рази на тиждень',
      data: {
        days: [
          { name: ru ? 'День 1' : 'День 1', items: [{ name: ru ? 'Приседания' : 'Присідання', sets: '3', reps: '12' }, { name: ru ? 'Отжимания' : 'Віджимання', sets: '3', reps: '10' }] },
          { name: ru ? 'День 2' : 'День 2', items: [{ name: ru ? 'Выпады' : 'Випади', sets: '3', reps: '10' }, { name: ru ? 'Планка' : 'Планка', sets: '3', reps: '40 с' }] },
        ],
      },
    }),
  }))[0];
  const post = (table: string, rows: unknown) => sbJson(env, `/rest/v1/${table}`, { method: 'POST', body: JSON.stringify(rows) });
  const kc = (kcal: number, p: number, f: number, c: number) => ({ total: { kcal, protein: p, fat: f, carbs: c }, items: [], isFood: true, demo: true });
  await Promise.all([
    post('weights', [
      { client_id: cid, day: date(14), kg: 71.4, created_at: day(14) },
      { client_id: cid, day: date(7), kg: 70.6, created_at: day(7) },
      { client_id: cid, day: date(1), kg: 69.9, created_at: day(1) },
    ]),
    post('food_logs', [
      { client_id: cid, meal: 'Сніданок', note: ru ? 'Овсянка с бананом и орехами' : 'Вівсянка з бананом і горіхами', kcal: kc(420, 12, 14, 62), created_at: day(1) },
      { client_id: cid, meal: 'Обід', note: ru ? 'Борщ, гречка с курицей' : 'Борщ, гречка з куркою', kcal: kc(640, 38, 18, 78), created_at: day(1) },
      { client_id: cid, meal: 'Вечеря', note: ru ? 'Запечённый хек, картофель, салат' : 'Запечений хек, картопля, салат', kcal: kc(480, 36, 12, 52), created_at: day(1) },
      { client_id: cid, meal: 'Сніданок', note: ru ? 'Сырники со сметаной' : 'Сирники зі сметаною', kcal: kc(450, 28, 18, 40), created_at: day(3) },
      { client_id: cid, meal: 'Обід', note: ru ? 'Куриная грудка, рис, салат' : 'Куряча грудка, рис, салат', kcal: kc(540, 52, 10, 58), created_at: day(3) },
      { client_id: cid, meal: 'Вечеря', note: ru ? 'Творог, ягоды' : 'Сир кисломолочний, ягоди', kcal: kc(320, 30, 9, 24), created_at: day(3) },
      { client_id: cid, meal: 'Обід', note: ru ? 'Паста с тунцом' : 'Паста з тунцем', kcal: kc(610, 34, 16, 80), created_at: day(4) },
      { client_id: cid, meal: 'Сніданок', note: ru ? 'Омлет из двух яиц, тост' : 'Омлет з двох яєць, тост', kcal: kc(380, 22, 20, 28), created_at: day(0) },
    ]),
    // Заміри, ціль, тариф і заповнена анкета (до запуску нового beta.sql таблиць може не бути).
    post(
      'measures',
      Object.entries({ chest: [92, 91], waist: [78, 75], belly: [86, 83], hips: [100, 98], biceps_l: [28, 27.5], biceps_r: [28.5, 28], thigh_l: [58, 57], thigh_r: [58.5, 57.5] }).flatMap(
        ([kind, [a, b]]) => [
          { client_id: cid, day: date(14), kind, value: a, created_by: cid },
          { client_id: cid, day: date(1), kind, value: b, created_by: cid },
        ],
      ),
    ).catch(() => null),
    post('measure_prefs', { client_id: cid, goal_kg: 66 }).catch(() => null),
    post('tariffs', { link_id: link.id, title: ru ? 'Полное сопровождение' : 'Повний супровід', price: 3000, currency: 'UAH', starts_on: date(14), months: 1, valid_until: date(-17), auto_renew: true }).catch(() => null),
    post('questionnaires', {
      link_id: link.id,
      title: ru ? 'Тренировки и здоровье' : "Тренування і здоров'я",
      questions: ru
        ? [{ q: 'Какой у вас опыт тренировок?' }, { q: 'Есть ли травмы или ограничения?' }, { q: 'Сколько часов обычно спите?' }]
        : [{ q: 'Який у вас досвід тренувань?' }, { q: 'Чи є травми, болі або обмеження від лікаря?' }, { q: 'Скільки годин зазвичай спите?' }],
      answers: ru ? ['до года', 'Иногда болит колено после бега', '6–7'] : ['до року', 'Іноді болить коліно після бігу', '6–7'],
      sent_at: day(10),
      answered_at: day(9),
    }).catch(() => null),
    // До повторного запуску beta.sql таблиці норм може ще не бути — демо все одно створюється.
    post('client_norms', { client_id: cid, kcal: 1700, protein: 110, fat: 55, carbs: 190, water_ml: 2000, updated_by: me.id }).catch(() => null),
    post('checks', [20, 17, 13, 10, 6, 3, 1].map((d) => ({ plan_id: plan.id, client_id: cid, day: date(d), item_key: `d${d % 2}:done`, created_at: day(d) }))),
    // Вага й повтори в підходах, щоб «Статистика» й рекорди не були порожні.
    post(
      'set_logs',
      [20, 17, 13, 10, 6, 3, 1].flatMap((d, i) => {
        const ex = d % 2 === 0 ? [ru ? 'приседания' : 'присідання', 40 + i * 2.5, 12] : [ru ? 'выпады' : 'випади', 8 + i, 10];
        return [1, 2, 3].map((n) => ({ client_id: cid, plan_id: plan.id, day: date(d), exercise: ex[0], set_no: n, kg: ex[1], reps: (ex[2] as number) - (n === 3 ? 2 : 0), created_at: day(d) }));
      }),
    ).catch(() => null),
    post('water_days', [
      { client_id: cid, day: date(2), ml: 2000 },
      { client_id: cid, day: date(1), ml: 1500 },
      { client_id: cid, day: date(0), ml: 750 },
    ]),
    post('client_info', {
      client_id: cid,
      goal: 'Схуднути',
      goal_note: ru ? 'Минус 5 кг к лету' : 'Мінус 5 кг до літа',
      health: ru ? 'Иногда болит колено после бега' : 'Іноді болить коліно після бігу',
      sex: 'f',
      birth_year: 1993,
      height_cm: 167,
      activity: 'light',
      kcal_suggest: 1650,
      onboarded_at: day(14),
    }),
    post('messages', [
      { link_id: link.id, sender_id: cid, body: ru ? 'Здравствуйте! Это демо-клиент: так выглядит чат с клиентом.' : 'Добрий день! Це демо-клієнт: так виглядає чат із клієнтом.', created_at: day(1) },
      { link_id: link.id, sender_id: cid, body: ru ? 'Записала вес и завтрак, посмотрите, пожалуйста 🙂' : 'Записала вагу і сніданок, подивіться, будь ласка 🙂', created_at: day(0) },
    ]),
  ]);
  return json({ ok: true, client_id: cid });
}

// Мобільний застосунок відкриває сторінку зі свого пристрою, тож його запити приходять з цих адрес.
const NATIVE_ORIGINS = ['https://localhost', 'capacitor://localhost'];

export async function handleApp(request: Request, env: AppEnv, ctx: ExecutionContext, path: string): Promise<Response> {
  const origin = request.headers.get('origin') || '';
  if (!path.startsWith('/api/app/') || !NATIVE_ORIGINS.includes(origin)) return route(request, env, ctx, path);
  const cors = {
    'access-control-allow-origin': origin,
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'authorization, content-type',
    'access-control-max-age': '86400',
    vary: 'Origin',
  };
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  const res = await route(request, env, ctx, path);
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(cors)) out.headers.set(k, v);
  return out;
}

// ---------- Маршрути ----------
async function route(request: Request, env: AppEnv, ctx: ExecutionContext, path: string): Promise<Response> {
  try {
    if (path === '/api/app/config') return await config(env);
    if (path === '/api/telegram/setup') return await telegramSetup(env);
    if (path === '/api/telegram' && request.method === 'POST') return await telegramWebhook(request, env);
    if (!configured(env)) return fail('Бета ще налаштовується.', 503);
    if (request.method !== 'POST') return fail('Метод не підтримується.', 405);
    if (path === '/api/app/register') return await register(request, env);
    if (path === '/api/app/code') return await enterCode(request, env);
    if (path === '/api/app/login-code') return await loginCode(request, env);
    if (path === '/api/app/notify') return await notify(request, env, ctx);
    if (path === '/api/app/food-kcal') return await foodKcal(request, env);
    if (path === '/api/app/support') return await support(request, env, ctx);
    if (path === '/api/app/delete-account') return await deleteAccount(request, env);
    if (path === '/api/app/demo') return await demoClient(request, env);
    return fail('Не знайдено.', 404);
  } catch (e) {
    console.error('app api:', e);
    return fail('Помилка сервера. Спробуйте ще раз.', 500);
  }
}

// Щоденний запит до бази, щоб безкоштовний проєкт Supabase не призупинявся
// через тиждень без активності (запускається за розкладом із wrangler.jsonc).
export async function keepAlive(env: AppEnv): Promise<void> {
  if (!configured(env)) return;
  const res = await sb(env, '/rest/v1/profiles?select=id&limit=1');
  console.log('Supabase keep-alive:', res.status);
}
