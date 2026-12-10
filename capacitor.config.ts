import type { CapacitorConfig } from '@capacitor/cli';

const devServerUrl = (process.env.CAPACITOR_DEV_SERVER_URL || '').trim();
const isLocalDevServer = Boolean(devServerUrl);

const config: CapacitorConfig = {
  appId: 'ai.nova.personal',
  appName: 'NOVA AI',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    hostname: isLocalDevServer ? 'localhost' : 'app.nova.personal',
    ...(isLocalDevServer
      ? {
          url: devServerUrl,
          cleartext: devServerUrl.startsWith('http://'),
        }
      : {}),
  },
  android: {
    allowMixedContent: false,
    backgroundColor: '#0B0F19',
  },
};

export default config;
