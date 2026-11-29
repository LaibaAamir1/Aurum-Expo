import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * Aurum app configuration (Continuous Native Generation).
 *
 * The android/ folder is generated from this file by `expo prebuild` / EAS Build
 * and is never committed or edited by hand.
 *
 * APP_VARIANT is set per EAS build profile in eas.json:
 *   development | preview | production
 * The Android package stays `com.aurum` for every variant (as agreed in Phase 1).
 */
type AppVariant = 'development' | 'preview' | 'production';

const variant: AppVariant = (() => {
  const raw = process.env.APP_VARIANT;
  return raw === 'preview' || raw === 'production' ? raw : 'development';
})();

const NAME_BY_VARIANT: Record<AppVariant, string> = {
  development: 'Aurum (Dev)',
  preview: 'Aurum (Preview)',
  production: 'Aurum',
};

// Filled after running `npx eas-cli@latest init` (see docs/DEVELOPMENT.md).
const EAS_PROJECT_ID = process.env.EAS_PROJECT_ID;

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: NAME_BY_VARIANT[variant],
  slug: 'aurum',
  scheme: 'aurum',
  version: '0.1.0',
  orientation: 'portrait',
  // BRANDING PENDING: template icons below are Expo placeholders, to be replaced
  // with the original Aurum assets supplied by the owner. No substitute logo is created.
  icon: './assets/icon.png',
  userInterfaceStyle: 'automatic',
  android: {
    package: 'com.aurum',
    // Disable Android auto-backup: the database must never be backed up
    // separately from the device-bound keys that decrypt it.
    allowBackup: false,
    adaptiveIcon: {
      backgroundColor: '#FFFFFF',
      foregroundImage: './assets/android-icon-foreground.png',
      backgroundImage: './assets/android-icon-background.png',
      monochromeImage: './assets/android-icon-monochrome.png',
    },
    predictiveBackGestureEnabled: false,
    // Least privilege: approximate location only (weather), camera only for the mood check-in,
    // no microphone, no legacy storage access.
    permissions: ['android.permission.CAMERA', 'android.permission.ACCESS_COARSE_LOCATION', 'android.permission.USE_BIOMETRIC'],
    blockedPermissions: [
      'android.permission.ACCESS_FINE_LOCATION',
      'android.permission.ACCESS_BACKGROUND_LOCATION',
      'android.permission.RECORD_AUDIO',
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.WRITE_EXTERNAL_STORAGE',
      'android.permission.SYSTEM_ALERT_WINDOW',
    ],
  },
  plugins: [
    'expo-router',
    'expo-status-bar',
    // SQLCipher intentionally off (docs/ARCHITECTURE.md → SQLCipher decision).
    ['expo-sqlite', { useSQLCipher: false }],
    [
      'expo-camera',
      {
        cameraPermission: 'Aurum uses the front camera only when you choose the camera mood check-in. Photos are not saved.',
        microphonePermission: false,
        recordAudioAndroid: false,
        barcodeScannerEnabled: false,
      },
    ],
    ['expo-location', { locationWhenInUsePermission: 'Aurum uses your approximate location to show local weather.' }],
  ],
  experiments: {
    typedRoutes: true,
  },
  extra: {
    appVariant: variant,
    ...(EAS_PROJECT_ID ? { eas: { projectId: EAS_PROJECT_ID } } : {}),
  },
});
