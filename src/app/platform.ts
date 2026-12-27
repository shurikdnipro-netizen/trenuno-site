// Міст до мобільного застосунку (App Store / Google Play, папка mobile/).
// У браузері native === null і все працює як раніше. У мобільному застосунку
// mobile/src/main.ts створює цей об'єкт ДО завантаження інтерфейсу.
export interface Native {
  platform: 'ios' | 'android';
  version: string;
  /** Сервер Trenuno: у застосунку сторінка відкрита не з trenuno.com, тож адреси мають бути повні. */
  origin: string;
  /** Надійне сховище для входу (клієнт не має пароля, тож втрачати вхід не можна). */
  storage: {
    getItem(k: string): Promise<string | null>;
    setItem(k: string, v: string): Promise<void>;
    removeItem(k: string): Promise<void>;
  };
  pushPermission(): Promise<'granted' | 'denied' | 'prompt'>;
  requestPush(): Promise<boolean>;
  pushToken(): Promise<string>;
  deletePushToken(): Promise<void>;
  /** null — людина закрила камеру або галерею без вибору. */
  pickPhoto(source: 'camera' | 'gallery'): Promise<File | null>;
  share(text: string): Promise<void>;
}

export const native: Native | null = (globalThis as { __trenunoNative?: Native }).__trenunoNative ?? null;

/** Повна адреса сторінки чи API на trenuno.com. */
export const siteUrl = (path: string) => (native ? native.origin + path : path);
/** Де живе застосунок: /app/ на сайті, / у мобільному застосунку. */
export const HOME = native ? '/' : '/app/';

// Кнопка «Назад» на Android спершу закриває відкрите вікно, а вже потім іде назад.
const backStack: (() => void)[] = [];
export function onBack(fn: () => void): () => void {
  backStack.push(fn);
  return () => {
    const i = backStack.lastIndexOf(fn);
    if (i >= 0) backStack.splice(i, 1);
  };
}
export function handleBack(): boolean {
  const fn = backStack[backStack.length - 1];
  fn?.();
  return Boolean(fn);
}
