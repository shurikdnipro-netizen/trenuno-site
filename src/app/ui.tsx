// Дрібні спільні елементи інтерфейсу: іконки, вікна знизу, повідомлення, фото.
import type { ComponentChildren } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { photoUrls, sb } from './lib';
import { lang, setLang, t } from './i18n';
import { LANGS } from './i18n-core';
import { native, onBack, siteUrl } from './platform';

// ---------- Маршрут у адресі після # ----------
export function useHash(): string[] {
  const [h, setH] = useState(location.hash.slice(1));
  useEffect(() => {
    const on = () => setH(location.hash.slice(1));
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  return h.split('/').filter(Boolean);
}
export const go = (path: string) => {
  location.hash = path;
};

// ---------- Коротке повідомлення внизу ----------
let toastFn: ((m: string) => void) | null = null;
export const toast = (m: string) => toastFn?.(m);
export function Toasts() {
  const [items, setItems] = useState<{ id: number; m: string }[]>([]);
  useEffect(() => {
    toastFn = (m) => {
      const id = Math.random();
      setItems((a) => [...a, { id, m }]);
      setTimeout(() => setItems((a) => a.filter((x) => x.id !== id)), 3200);
    };
  }, []);
  return (
    <div class="toasts" aria-live="polite">
      {items.map((x) => (
        <div class="toast" key={x.id}>
          {x.m}
        </div>
      ))}
    </div>
  );
}

// ---------- Вікно знизу ----------
export function Sheet(props: { title: string; onClose: () => void; children: ComponentChildren }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && props.onClose();
    addEventListener('keydown', k);
    const off = onBack(() => props.onClose());
    return () => {
      removeEventListener('keydown', k);
      off();
    };
  }, []);
  return (
    <div class="sheet-bg" onClick={(e) => e.target === e.currentTarget && props.onClose()}>
      <div class="sheet" role="dialog" aria-label={props.title}>
        <div class="sheet-hd">
          <h2>{props.title}</h2>
          <button class="icon-btn" aria-label={t("Закрити")} onClick={props.onClose}>
            <Icon n="x" />
          </button>
        </div>
        {props.children}
      </div>
    </div>
  );
}

// ---------- Фото з приватного сховища ----------
export function Photo(props: { path: string | null; alt?: string; class?: string; onOpen?: (url: string) => void }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!props.path) return;
    let live = true;
    photoUrls([props.path]).then((m) => live && setUrl(m[props.path!] || null));
    return () => {
      live = false;
    };
  }, [props.path]);
  if (!props.path) return null;
  return url ? (
    <img
      src={url}
      alt={props.alt || t("Фото")}
      class={props.class || 'photo'}
      loading="lazy"
      onClick={() => (props.onOpen ? props.onOpen(url) : setBig(url))}
    />
  ) : (
    <div class={(props.class || 'photo') + ' ph-wait'} />
  );
}

// Перегляд фото на весь екран
let bigFn: ((u: string | null) => void) | null = null;
const setBig = (u: string | null) => bigFn?.(u);
export function BigPhoto() {
  const [u, setU] = useState<string | null>(null);
  useEffect(() => {
    bigFn = setU;
  }, []);
  useEffect(() => (u ? onBack(() => setU(null)) : undefined), [u]);
  if (!u) return null;
  return (
    <div class="big-photo" onClick={() => setU(null)}>
      <img src={u} alt={t("Фото")} />
    </div>
  );
}

// ---------- Кнопка вибору фото ----------
// У мобільному застосунку: «Камера» або «Галерея» через системні вікна телефона.
let askFn: ((pick: (f: File) => void) => void) | null = null;
export function PhotoSource() {
  const [pick, setPick] = useState<{ fn: (f: File) => void } | null>(null);
  useEffect(() => {
    askFn = (fn) => setPick({ fn });
  }, []);
  if (!native || !pick) return null;
  const from = async (source: 'camera' | 'gallery') => {
    setPick(null);
    try {
      const f = await native!.pickPhoto(source);
      if (f) pick.fn(f);
    } catch (e) {
      console.warn('photo', e);
      toast(t("Немає доступу до фото. Дозвольте його в налаштуваннях телефона."));
    }
  };
  return (
    <Sheet title={t("Додати фото")} onClose={() => setPick(null)}>
      <div class="form">
        <button class="btn" onClick={() => from('camera')}>
          <Icon n="camera" /> {t("Сфотографувати")}
        </button>
        <button class="btn ghost" onClick={() => from('gallery')}>
          {t("Вибрати з галереї")}
        </button>
      </div>
    </Sheet>
  );
}

export function PhotoPick(props: { onPick: (f: File) => void; label?: string; class?: string; camera?: boolean }) {
  if (native)
    return (
      <button type="button" class={props.class || 'btn ghost'} aria-label={props.label || t("Фото")} onClick={() => askFn?.(props.onPick)}>
        <Icon n="camera" /> {props.label ?? t("Фото")}
      </button>
    );
  return (
    <label class={props.class || 'btn ghost'}>
      <Icon n="camera" /> {props.label ?? t("Фото")}
      <input
        type="file"
        accept="image/*"
        capture={props.camera ? 'environment' : undefined}
        hidden
        onChange={(e) => {
          const f = (e.currentTarget as HTMLInputElement).files?.[0];
          if (f) props.onPick(f);
          (e.currentTarget as HTMLInputElement).value = '';
        }}
      />
    </label>
  );
}

export function Empty(props: { icon?: string; children: ComponentChildren }) {
  return (
    <div class="empty">
      {props.icon && <div class="empty-ic">{props.icon}</div>}
      <div>{props.children}</div>
    </div>
  );
}

export function Spinner() {
  return <div class="spinner" aria-label={t("Завантаження")} />;
}

// ---------- Іконки (лінійні, як у демо) ----------
const P: Record<string, string> = {
  home: 'M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
  dumbbell: 'M6 7v10M3 9v6M18 7v10M21 9v6M6 12h12',
  food: 'M12 21a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM12 5V3',
  chart: 'M3 20h18M5 16l4-5 4 3 6-8',
  chat: 'M4 5h16v11H9l-5 4z',
  users: 'M16 19v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1M9 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM22 19v-1a4 4 0 0 0-3-3.9M16 4.1a3 3 0 0 1 0 5.8',
  feed: 'M4 6h16M4 12h16M4 18h10',
  user: 'M20 21v-1a6 6 0 0 0-6-6h-4a6 6 0 0 0-6 6v1M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
  x: 'M6 6l12 12M18 6L6 18',
  back: 'M15 5l-7 7 7 7',
  next: 'M9 5l7 7-7 7',
  camera: 'M4 8h3l2-3h6l2 3h3v11H4zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
  send: 'M4 12l16-8-6 16-3-7z',
  plus: 'M12 5v14M5 12h14',
  check: 'M5 12l5 5 9-10',
  bell: 'M6 16V11a6 6 0 0 1 12 0v5l2 2H4zM10 20a2 2 0 0 0 4 0',
  scale: 'M5 4h14l1 16H4zM9 9a3 3 0 0 1 6 0',
  share: 'M12 3v12M7 8l5-5 5 5M5 13v7h14v-7',
  copy: 'M8 8h12v12H8zM4 16V4h12',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  edit: 'M4 20h4L19 9l-4-4L4 16zM14 6l4 4',
  flag: 'M5 21V4h12l-2 4 2 4H5',
  file: 'M6 3h8l5 5v13H6zM14 3v5h5',
};
export function Icon(props: { n: string; size?: number }) {
  const s = props.size || 22;
  return (
    <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" class="ic">
      <path d={P[props.n] || ''} />
    </svg>
  );
}

export function Avatar(props: { name: string; size?: number }) {
  const n = (props.name || '?').trim();
  const letters = n
    .split(/\s+/)
    .filter((w) => /^\p{L}/u.test(w))
    .slice(0, 2)
    .map((w) => w[0] || '')
    .join('')
    .toUpperCase();
  let h = 0;
  for (const c of n) h = (h * 31 + c.charCodeAt(0)) % 360;
  const s = props.size || 44;
  return (
    <div class="avatar" style={{ width: `${s}px`, height: `${s}px`, fontSize: `${Math.round(s * 0.38)}px`, background: `hsl(${(h % 60) + 150} 45% 90%)`, color: `hsl(${(h % 60) + 150} 60% 28%)` }}>
      {letters || '?'}
    </div>
  );
}

// ---------- Простий графік ваги ----------
export function WeightChart(props: { points: { day: string; kg: number }[] }) {
  const pts = [...props.points].sort((a, b) => a.day.localeCompare(b.day)).slice(-30);
  if (pts.length < 2) return null;
  const W = 320;
  const H = 120;
  const min = Math.min(...pts.map((p) => p.kg)) - 0.5;
  const max = Math.max(...pts.map((p) => p.kg)) + 0.5;
  const x = (i: number) => 12 + (i * (W - 24)) / (pts.length - 1);
  const y = (kg: number) => 10 + (1 - (kg - min) / (max - min)) * (H - 28);
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.kg).toFixed(1)}`).join(' ');
  return (
    <svg viewBox={`0 0 ${W} ${H}`} class="wchart" role="img" aria-label={t("Графік ваги")}>
      <path d={d} fill="none" stroke="var(--teal)" stroke-width="2.5" stroke-linejoin="round" />
      {pts.map((p, i) => (
        <circle cx={x(i)} cy={y(p.kg)} r="3.5" fill="var(--teal)" />
      ))}
      <text x="12" y={H - 4} class="wlab">
        {pts[0].kg} {t("кг")}
      </text>
      <text x={W - 12} y={H - 4} text-anchor="end" class="wlab">
        {pts[pts.length - 1].kg} {t("кг")}
      </text>
    </svg>
  );
}

// Перемикач мови: УКР / РУС.
export function LangSwitch(props: { class?: string }) {
  return (
    <div class={'lang-switch ' + (props.class || '')} role="group" aria-label="Мова / Язык">
      {LANGS.map((l) => (
        <button class={l.id === lang ? 'on' : ''} aria-pressed={l.id === lang} onClick={() => l.id !== lang && setLang(l.id, sb)}>
          {l.id === 'uk' ? 'УКР' : 'РУС'}
        </button>
      ))}
    </div>
  );
}

export function privacyUrl(): string {
  return siteUrl(lang === 'ru' ? '/ru/konfidencialnost/' : '/pryvatnist/');
}
export function termsUrl(): string {
  return siteUrl(lang === 'ru' ? '/ru/usloviya/' : '/umovy/');
}

// Згода з політикою приватності (під час реєстрації фахівця і першого входу клієнта).
export function Consent(props: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label class="consent">
      <input type="checkbox" checked={props.checked} onChange={(e) => props.onChange((e.target as HTMLInputElement).checked)} required />
      <span>
        {t("Погоджуюся з")}{' '}
        <a href={privacyUrl()} target="_blank" rel="noopener">
          {t("Політикою приватності")}
        </a>
        {', '}
        <a href={termsUrl()} target="_blank" rel="noopener">
          {t("Умовами користування")}
        </a>{' '}
        {t("і обробкою моїх даних (фото, вага) для супроводу фахівцем.")}
      </span>
    </label>
  );
}
