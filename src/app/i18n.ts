// Мова інтерфейсу: зберігається на пристрої, а для сповіщень — в акаунті (user_metadata.lang).
import { asLang, localeOf, translate, type Lang } from './i18n-core';

const KEY = 'trenuno-lang';

function initial(): Lang {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved) return asLang(saved);
  } catch {}
  return /^ru\b/i.test(navigator.language || '') ? 'ru' : 'uk';
}

export const lang: Lang = initial();
document.documentElement.lang = lang;

export function t(s: string, params?: Record<string, string | number>): string {
  return translate(lang, s, params);
}

export function locale(): string {
  return localeOf(lang);
}

// Змінюємо мову й перезавантажуємо застосунок (так усі тексти гарантовано оновляться).
export async function setLang(next: Lang, sb?: { auth: { updateUser: (a: { data: Record<string, unknown> }) => Promise<unknown> } } | null) {
  try {
    localStorage.setItem(KEY, next);
  } catch {}
  if (sb) await sb.auth.updateUser({ data: { lang: next } }).catch(() => {});
  location.reload();
}
