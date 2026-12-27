// Переклади застосунку. Ключ — український текст, тож українська працює без словника.
// Щоб додати мову (напр. англійську), створіть словник як ru.ts і додайте його в DICTS.
import { RU } from './ru';

export type Lang = 'uk' | 'ru';
export const LANGS: { id: Lang; label: string }[] = [
  { id: 'uk', label: 'Українська' },
  { id: 'ru', label: 'Русский' },
];
const DICTS: Record<Lang, Record<string, string> | null> = { uk: null, ru: RU };

export function asLang(v: unknown): Lang {
  return v === 'ru' ? 'ru' : 'uk';
}

export function translate(lang: Lang, s: string, params?: Record<string, string | number>): string {
  let out = (s && DICTS[lang]?.[s]) || s;
  if (params) for (const [k, v] of Object.entries(params)) out = out.split(`{${k}}`).join(String(v));
  return out;
}

export function localeOf(lang: Lang): string {
  return lang === 'ru' ? 'ru-RU' : 'uk-UA';
}

// Сума з валютою: «1 500 грн», «$50», «€50».
export function money(amount: number, currency: string, lang: Lang): string {
  const n = Number(amount).toLocaleString(localeOf(lang), { maximumFractionDigits: 2 });
  if (currency === 'USD') return `$${n}`;
  if (currency === 'EUR') return `€${n}`;
  return `${n} грн`;
}

// Назва прийому їжі: «Перекус 2» зберігається українською, показуємо мовою користувача.
export function mealName(lang: Lang, m: string): string {
  const x = /^Перекус (\d+)$/.exec(m || '');
  return x ? `${translate(lang, 'Перекус')} ${x[1]}` : translate(lang, m);
}
