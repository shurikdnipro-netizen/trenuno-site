// Спільне для застосунку: підключення до Supabase, сервер Trenuno, фото, дати.
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { lang, locale, t } from './i18n';
import { native, siteUrl } from './platform';

export type Mode = 'both' | 'trainer' | 'nutri';
export interface Profile {
  id: string;
  full_name: string;
  role: 'specialist' | 'client';
  spec_mode: Mode;
}
export interface Link {
  id: string;
  specialist_id: string;
  client_id: string;
  created_at: string;
  spec_seen_at?: string | null;
  demo?: boolean;
  per_week?: number | null;
}
export interface Message {
  id: string;
  link_id: string;
  sender_id: string;
  body: string;
  photo_path: string | null;
  created_at: string;
  read_at: string | null;
}
export interface Exercise {
  name: string;
  sets: string;
  reps: string;
  kg: string;
  rest: string;
  note: string;
}
export interface WorkoutData {
  days: { name: string; items: Exercise[] }[];
  note?: string;
}
export interface MealItem {
  name: string;
  qty: string;
  kcal: number | null;
}
export interface MealData {
  target: number | null;
  showKcal: boolean;
  meals: { name: string; items: MealItem[] }[];
  tips: string[];
}
export interface Plan {
  id: string;
  link_id: string;
  kind: 'workout' | 'meal';
  title: string;
  data: WorkoutData | MealData;
  active: boolean;
  created_at: string;
  updated_at: string;
}
export interface Weight {
  id: string;
  client_id: string;
  day: string;
  kg: number;
  photo_path: string | null;
  note: string;
  created_at: string;
}
export interface FoodLog {
  id: string;
  client_id: string;
  meal: string;
  photo_path: string | null;
  note: string;
  comment: string;
  commented_by: string | null;
  created_at: string;
  kcal: FoodKcal | null;
}
export interface FoodKcal {
  dishes: { name: string; grams: number; kcal: number; protein: number; fat: number; carbs: number }[];
  total: { grams?: number; kcal: number; protein?: number; fat?: number; carbs?: number };
  note?: string;
  edited?: boolean;
}
export interface Payment {
  id: string;
  link_id: string;
  amount: number;
  currency: 'UAH' | 'USD' | 'EUR';
  due_date: string;
  title: string;
  pay_info: string;
  repeat_monthly: boolean;
  client_paid_at: string | null;
  paid_at: string | null;
  paid_amount?: number;
  created_at: string;
}
export interface SetLog {
  id: string;
  client_id: string;
  plan_id: string | null;
  day: string;
  exercise: string;
  set_no: number;
  kg: number | null;
  reps: number | null;
  created_at: string;
}
export interface Package {
  id: string;
  link_id: string;
  title: string;
  total: number;
  used: number;
  auto_deduct: boolean;
  active: boolean;
  created_at: string;
}
export interface Check {
  id: string;
  plan_id: string;
  client_id: string;
  day: string;
  item_key: string;
  created_at: string;
}

export interface AppConfig {
  ready: boolean;
  url?: string;
  key?: string;
  vapidPublicKey?: string | null;
  bot?: string | null;
  fcm?: boolean; // сервер уміє надсилати сповіщення в мобільний застосунок
}

export let sb: SupabaseClient;
export let config: AppConfig = { ready: false };

// Одразу після ввімкнення телефона чи виходу з метро мережа з'являється за кілька секунд,
// тож перші невдачі не показуємо, а пробуємо ще: через 1, 2 і 4 секунди.
async function fetchConfig(): Promise<Response> {
  for (const wait of [1000, 2000, 4000]) {
    try {
      return await fetch(siteUrl('/api/app/config'), { cache: 'no-store' });
    } catch {
      await new Promise((r) => setTimeout(r, wait));
    }
  }
  return fetch(siteUrl('/api/app/config'), { cache: 'no-store' });
}

export async function initSupabase(): Promise<AppConfig> {
  const res = await fetchConfig();
  config = res.ok ? await res.json() : { ready: false };
  if (config.ready && config.url && config.key) {
    sb = createClient(config.url, config.key, {
      auth: { persistSession: true, autoRefreshToken: true, storageKey: 'trenuno-auth', detectSessionInUrl: false, ...(native ? { storage: native.storage } : {}) },
    });
  }
  return config;
}

// Запит до сервера Trenuno (Cloudflare Worker) з токеном входу, якщо він є.
export async function api<T = any>(path: string, body: unknown = {}): Promise<T> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  const session = sb ? (await sb.auth.getSession()).data.session : null;
  if (session) headers.authorization = `Bearer ${session.access_token}`;
  const res = await fetch(siteUrl(`/api/app/${path}`), { method: 'POST', headers, body: JSON.stringify({ lang, ...(body as object) }) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ? t(data.error) : t("Помилка. Спробуйте ще раз."));
  return data as T;
}

// Сповістити іншу сторону (push + Telegram). Помилки не заважають роботі.
export function notify(type: string, id: string) {
  api('notify', { type, id }).catch((e) => console.warn('notify', e));
}

export function errText(e: unknown): string {
  const m = (e as { message?: string })?.message || String(e);
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return t("Немає з'єднання з інтернетом. Спробуйте ще раз.");
  if (/Invalid login credentials/i.test(m)) return t("Невірний email або пароль.");
  return m;
}

// ---------- Фото ----------

// Зменшує фото до 1600 px і стискає в JPEG, щоб швидко вантажилось з мобільного інтернету.
export async function compressImage(file: File, max = 1600): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' } as ImageBitmapOptions);
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const w = Math.round(bmp.width * scale);
    const h = Math.round(bmp.height * scale);
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    canvas.getContext('2d')!.drawImage(bmp, 0, 0, w, h);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.82));
    if (blob) return blob;
  } catch (e) {
    console.warn('compress', e);
  }
  return file;
}

// Завантажує фото в приватне сховище. Шлях завжди починається з id клієнта.
export async function uploadPhoto(clientId: string, folder: string, file: File): Promise<string> {
  const blob = await compressImage(file);
  const type = blob.type && blob.type !== 'image/heic' ? blob.type : 'image/jpeg';
  const ext = type === 'image/png' ? 'png' : type === 'image/webp' ? 'webp' : 'jpg';
  const path = `${clientId}/${folder}/${crypto.randomUUID()}.${ext}`;
  const { error } = await sb.storage.from('media').upload(path, blob, { contentType: type, upsert: false });
  if (error) throw new Error(t("Не вдалося завантажити фото: ") + error.message);
  return path;
}

const urlCache = new Map<string, { url: string; exp: number }>();

// Тимчасові посилання на приватні фото (на годину), з кешем.
export async function photoUrls(paths: (string | null | undefined)[]): Promise<Record<string, string>> {
  const now = Date.now();
  const out: Record<string, string> = {};
  const need: string[] = [];
  for (const p of new Set(paths.filter(Boolean) as string[])) {
    const c = urlCache.get(p);
    if (c && c.exp > now) out[p] = c.url;
    else need.push(p);
  }
  if (need.length) {
    const { data } = await sb.storage.from('media').createSignedUrls(need, 3600);
    for (const d of data || []) {
      if (d.signedUrl && d.path) {
        urlCache.set(d.path, { url: d.signedUrl, exp: now + 50 * 60 * 1000 });
        out[d.path] = d.signedUrl;
      }
    }
  }
  return out;
}

// ---------- Дати ----------

export function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function dayLabel(iso: string): string {
  const d = new Date(iso.length === 10 ? iso + 'T12:00:00' : iso);
  const now = new Date();
  const y = new Date(Date.now() - 864e5);
  if (d.toDateString() === now.toDateString()) return t("Сьогодні");
  if (d.toDateString() === y.toDateString()) return t("Вчора");
  return d.toLocaleDateString(locale(), { day: 'numeric', month: 'long' });
}

export function timeLabel(iso: string): string {
  return new Date(iso).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
}

export function whenLabel(iso: string): string {
  const d = new Date(iso);
  if (d.toDateString() === new Date().toDateString()) return timeLabel(iso);
  return `${dayLabel(iso)}, ${timeLabel(iso)}`;
}

export function firstName(n: string): string {
  return (n || '').trim().split(/\s+/)[0] || '';
}

// ---------- Пристрій ----------

export const isStandalone = () =>
  Boolean(native) ||
  window.matchMedia('(display-mode: standalone)').matches ||
  (navigator as unknown as { standalone?: boolean }).standalone === true;
export const isIOS = () =>
  /iphone|ipad|ipod/i.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

// ---------- Сповіщення на телефоні ----------

function keyToBytes(b64: string): Uint8Array {
  const s = atob(b64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64.length + 3) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

export function pushSupported(): boolean {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

export async function registerSW(): Promise<ServiceWorkerRegistration | null> {
  if (native || !('serviceWorker' in navigator)) return null;
  try {
    return await navigator.serviceWorker.register('/app/sw.js', { scope: '/app/' });
  } catch (e) {
    console.warn('sw', e);
    return null;
  }
}

export async function pushState(): Promise<'on' | 'off' | 'denied' | 'unsupported'> {
  if (native) {
    if (!config.fcm) return 'unsupported';
    const p = await native.pushPermission();
    if (p !== 'granted') return p === 'denied' ? 'denied' : 'off';
    return localStorage.getItem(PUSH_OFF) ? 'off' : 'on';
  }
  if (!pushSupported() || !config.vapidPublicKey) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  const reg = await navigator.serviceWorker.getRegistration('/app/');
  const sub = reg ? await reg.pushManager.getSubscription() : null;
  return sub && Notification.permission === 'granted' ? 'on' : 'off';
}

export async function enablePush(userId: string): Promise<void> {
  if (native) {
    if (!(await native.requestPush())) throw new Error(t("Сповіщення заборонені в налаштуваннях телефона."));
    localStorage.removeItem(PUSH_OFF);
    await registerNativePush();
    return;
  }
  if (!pushSupported() || !config.vapidPublicKey) throw new Error(t("Цей браузер не підтримує сповіщення."));
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') throw new Error(t("Сповіщення заборонені в налаштуваннях телефона."));
  const reg = (await registerSW()) || (await navigator.serviceWorker.ready);
  await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: keyToBytes(config.vapidPublicKey) as BufferSource,
    });
  }
  const j = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
  await sb.from('push_subs').delete().eq('endpoint', j.endpoint);
  const { error } = await sb
    .from('push_subs')
    .insert({ user_id: userId, endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth });
  if (error) throw new Error(error.message);
}

// Мобільний застосунок: сповіщення йдуть через Firebase (Android) і Firebase → Apple (iPhone).
const PUSH_OFF = 'trenuno-push-off';

async function registerNativePush(): Promise<void> {
  const token = await native!.pushToken();
  const { error } = await sb.rpc('register_device', { p_token: token, p_platform: native!.platform });
  if (error) throw new Error(error.message);
}

// Токен телефона час від часу змінюється, тож оновлюємо його при кожному запуску.
export async function refreshNativePush(): Promise<void> {
  if (!native) return;
  try {
    if ((await pushState()) === 'on') await registerNativePush();
  } catch (e) {
    console.warn('push refresh', e);
  }
}

export async function disablePushHere(): Promise<void> {
  if (native) {
    if ((await pushState()) !== 'on') return;
    const token = await native.pushToken();
    await sb.from('device_tokens').delete().eq('token', token);
    await native.deletePushToken();
    return;
  }
  const reg = await navigator.serviceWorker?.getRegistration('/app/');
  const sub = reg ? await reg.pushManager.getSubscription() : null;
  if (sub) {
    await sb.from('push_subs').delete().eq('endpoint', sub.endpoint);
    await sub.unsubscribe();
  }
}
