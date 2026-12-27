// Вхід мобільного застосунку. Спершу вмикаємо можливості телефона, потім завантажуємо
// той самий інтерфейс, що й на trenuno.com/app/ (../../src/app).
import '@fontsource-variable/onest';
import '../../src/app/app.css';
import './native.css';
import { FirebaseMessaging } from '@capacitor-firebase/messaging';
import { App } from '@capacitor/app';
import { Camera, MediaTypeSelection } from '@capacitor/camera';
import { Capacitor } from '@capacitor/core';
import { Keyboard } from '@capacitor/keyboard';
import { Preferences } from '@capacitor/preferences';
import { Share } from '@capacitor/share';
import { SplashScreen } from '@capacitor/splash-screen';
import type { Native } from '../../src/app/platform';

const ORIGIN = 'https://trenuno.com';
const isCancel = (e: unknown) => /cancel|OS-PLUG-CAMR-(0006|0020|0013)/i.test(String((e as Error)?.message) + String((e as { code?: string })?.code));

const native: Native = {
  platform: Capacitor.getPlatform() as 'ios' | 'android',
  version: '',
  origin: ORIGIN,
  storage: {
    getItem: async (key) => (await Preferences.get({ key })).value,
    setItem: (key, value) => Preferences.set({ key, value }),
    removeItem: (key) => Preferences.remove({ key }),
  },
  async pushPermission() {
    const { receive } = await FirebaseMessaging.checkPermissions();
    return receive === 'granted' || receive === 'denied' ? receive : 'prompt';
  },
  async requestPush() {
    return (await FirebaseMessaging.requestPermissions()).receive === 'granted';
  },
  async pushToken() {
    if (Capacitor.getPlatform() === 'android')
      await FirebaseMessaging.createChannel({ id: 'trenuno', name: 'Trenuno', importance: 4, vibration: true });
    return (await FirebaseMessaging.getToken()).token;
  },
  deletePushToken: () => FirebaseMessaging.deleteToken(),
  async pickPhoto(source) {
    try {
      const r =
        source === 'camera'
          ? await Camera.takePhoto({ quality: 85, targetWidth: 1600, targetHeight: 1600, correctOrientation: true })
          : (await Camera.chooseFromGallery({ mediaType: MediaTypeSelection.Photo, limit: 1, quality: 85, targetWidth: 1600, targetHeight: 1600, correctOrientation: true })).results[0];
      const url = r?.webPath || (r?.uri && Capacitor.convertFileSrc(r.uri));
      if (!url) return null;
      const blob = await (await fetch(url)).blob();
      return new File([blob], 'photo.jpg', { type: blob.type.startsWith('image/') ? blob.type : 'image/jpeg' });
    } catch (e) {
      if (isCancel(e)) return null;
      throw e;
    }
  },
  async share(text) {
    await Share.share({ text });
  },
};
(globalThis as { __trenunoNative?: Native }).__trenunoNative = native;

// Посилання-запрошення (trenuno.com/j/КОД) або сповіщення (/app/#chat/…) → потрібний екран.
function openUrl(raw: string) {
  const u = new URL(raw, ORIGIN);
  if (u.hostname.replace(/^www\./, '') !== 'trenuno.com') return;
  const code = u.pathname.match(/^\/j\/([A-Za-z0-9]+)/)?.[1] || u.searchParams.get('join');
  if (code) location.replace(`/?join=${encodeURIComponent(code)}`);
  else if (u.hash) location.hash = u.hash;
}

async function start() {
  native.version = (await App.getInfo().catch(() => null))?.version || '';
  const { handleBack } = await import('../../src/app/platform');
  await import('../../src/app/main');

  App.addListener('appUrlOpen', ({ url }) => openUrl(url));
  // Застосунок запустили саме з посилання: обробляємо його лише раз (openUrl перезавантажує сторінку).
  const launch = (await App.getLaunchUrl().catch(() => undefined))?.url;
  if (launch && sessionStorage.getItem('launch') !== launch) {
    sessionStorage.setItem('launch', launch);
    openUrl(launch);
  }
  FirebaseMessaging.addListener('notificationActionPerformed', ({ notification }) => {
    const url = (notification.data as { url?: string } | undefined)?.url;
    if (url) openUrl(url);
  });
  App.addListener('backButton', () => {
    if (handleBack()) return;
    if (location.hash.length > 1) history.back();
    else App.minimizeApp();
  });
  Keyboard.addListener('keyboardWillShow', () => document.body.classList.add('kb'));
  Keyboard.addListener('keyboardWillHide', () => document.body.classList.remove('kb'));
  await SplashScreen.hide();
}
start();
