import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.fibernexa.app',
  appName: 'NAVIO',
  webDir: 'dist',
  plugins: {
    NavioGoogleAuth: {
      // Public OAuth 2.0 Web Client ID from Google Cloud project navio-app (Android/native flow only)
      serverClientId:
        '1020200520534-vddsq0mgcr76hcr5munp6ijltebnpfcm.apps.googleusercontent.com',
      scopes: ['https://www.googleapis.com/auth/drive.file'],
    },
  },
};

export default config;
