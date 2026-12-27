import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.trenuno.app',
  appName: 'Trenuno',
  webDir: 'www',
  backgroundColor: '#ffffff',
  plugins: {
    SplashScreen: { launchAutoHide: true, launchShowDuration: 3000, backgroundColor: '#ffffff', showSpinner: false },
    SystemBars: { style: 'LIGHT' },
    Keyboard: { resize: 'native' },
    FirebaseMessaging: { presentationOptions: ['alert', 'badge', 'sound'] },
  },
};
export default config;
