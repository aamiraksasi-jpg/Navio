import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.fibernexa.app',
  appName: 'NAVIO',
  webDir: 'dist',
  plugins: {
    NavioGoogleAuth: {
      // Public OAuth 2.0 Web Client ID from Google Cloud project lateral-store-q5zxv
      serverClientId:
        '343740744538-d3tpa588g0dlt1ts3v2juu5tam2ml1ui.apps.googleusercontent.com',
      scopes: ['https://www.googleapis.com/auth/drive.file'],
    },
  },
};

export default config;
