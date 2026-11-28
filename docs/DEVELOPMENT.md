# Aurum — Development Guide

## Stack (Phase 2)

| Item | Version |
|---|---|
| Expo SDK | 58 (`expo ~58.1.0`) |
| React Native | 0.88.1 |
| React | 19.3.0 |
| TypeScript | ~6.0 (strict + `noUncheckedIndexedAccess`) |
| Navigation | Expo Router 58 (`src/app/`), guarded with `Stack.Protected` |
| State | Redux Toolkit 2 + React Redux 9 |
| Runtime | **Expo Development Build** (`expo-dev-client`) — not Expo Go |

All Expo/native packages are added with `npx expo install <pkg>` so versions match the SDK.

## Requirements

- Node.js 20+ (verified with Node 24.20 / npm 11.19)
- An Android phone with **Developer options → USB debugging** enabled (for USB installs)
- For local native builds only: JDK 17 and the Android SDK (`ANDROID_HOME`). Not needed for EAS cloud builds.
- For EAS cloud builds: a free Expo account.

## First-time setup

```powershell
npm install
```

## Getting the development build onto your phone (once)

A development build is Aurum's own native app with the Expo dev launcher inside.
Install it once; after that, JS/TS changes arrive over the dev server (Fast Refresh).

**Option A — EAS cloud build (no local Android tooling):**

```powershell
npx eas-cli@latest login
npx eas-cli@latest init
```
`eas init` prints a project ID. Because the config is `app.config.ts` (dynamic), set it as an env var
(or paste it into `app.config.ts` → `EAS_PROJECT_ID`):

```powershell
$env:EAS_PROJECT_ID = "<id printed by eas init>"
npx eas-cli@latest build --platform android --profile development
```
When the build finishes, open the link/QR code EAS prints on your phone and install the APK.

**Option B — local build over USB (uses JDK 17 + Android SDK on this PC):**

```powershell
npx expo run:android
```
With the phone connected (check with `adb devices`), this compiles and installs the dev build.

**Windows path-length fix (required for local builds on this PC).** The default Android CMake 3.22.1
bundles ninja 1.10.2, which fails with `Filename longer than 260 characters` on
react-native-gesture-handler's C++ sources. Windows long paths are already enabled
(`LongPathsEnabled=1`); the build must use CMake 4.1.2 (ninja 1.12.1, long-path aware), set in the
machine-local, git-ignored `android/local.properties`:

```
sdk.dir=C:/Users/DELL/AppData/Local/Android/Sdk
cmake.dir=C:/Users/DELL/AppData/Local/Android/Sdk/cmake/4.1.2
```
`npx expo prebuild --clean` deletes `android/` and this file — recreate it afterwards.
EAS cloud builds run on Linux and are not affected.

CMake 4 refuses projects declaring `cmake_minimum_required` below 3.5 (expo-sqlite does), so local
builds also need CMake's documented compatibility override for the build process:

Verified build (2026-11-27, Phase 3), arm64 only (covers current physical phones):

```powershell
cd android
$env:CMAKE_POLICY_VERSION_MINIMUM = '3.5'
.\gradlew.bat assembleDebug -PreactNativeArchitectures=arm64-v8a
```
Output: `android\app\build\outputs\apk\debug\app-debug.apk`. Install over USB:

```powershell
adb install -r android\app\build\outputs\apk\debug\app-debug.apk
```

## Daily development (QR workflow)

```powershell
npm start
```
(`expo start --dev-client`). Then on the phone:
1. Phone and PC on the **same Wi-Fi**.
2. Scan the QR code shown in the terminal with the phone's **Camera app / Google Lens**. It opens an
   `exp+aurum://` link that launches **Aurum (Dev)** connected to your dev server.
   Alternatively open Aurum (Dev) and tap the server listed under "Development servers",
   or enter the URL printed in the terminal (e.g. `http://192.168.x.x:8081`).
3. Edits to `.ts/.tsx` files reload instantly (Fast Refresh).

If the phone can't reach the PC (corporate Wi-Fi, firewall): `npx expo start --dev-client --tunnel`,
or USB: `adb reverse tcp:8081 tcp:8081` then `npm start`.

## When a native rebuild is required

Reinstall the development build (Option A or B) after:
- adding/removing a package with native code,
- changing `app.config.ts` native fields (package, permissions, plugins, icons),
- upgrading the Expo SDK.

Pure JS/TS changes never need a rebuild.

## Checks

```powershell
npm run check          # typecheck + lint + tests
npm run check:release  # check + verify:bundle (run before preview/production builds)
npm run typecheck      # tsc --noEmit
npm run lint           # expo lint (ESLint 9 flat config + Aurum import boundaries)
npm test               # jest (jest-expo preset; database tests use node:sqlite)
npm run verify:bundle  # production Android bundle must contain no test/dev-only code
npm run doctor         # expo-doctor
```

`node scripts/verify-bundle.mjs --dev` is the scanner's own self-check: it builds a development
bundle and expects the dev-only marker to be found.

## On-device database self-test (development builds only)

1. Install the development build and start the dev server (`npm start`).
2. On the Welcome screen tap **Run database self-test (dev only)**, then **Run self-test**.
3. Each check shows PASS/FAIL. The full report (no user data) is selectable text and is also
   printed to the Metro terminal as one line starting with `[AURUM_SELFTEST]`.

The self-test uses throwaway files in the app cache only. It never opens `aurum-data.db`.

## Build profiles (`eas.json`)

| Profile | Output | App name | Purpose |
|---|---|---|---|
| `development` | APK, dev client | Aurum (Dev) | Daily development with QR workflow |
| `preview` | APK, release JS | Aurum (Preview) | Internal testing without a dev server |
| `production` | AAB | Aurum | Google Play (signing key managed by EAS) |

`APP_VARIANT` is set per profile; the Android package is `com.aurum` for all of them, so only one
variant can be installed on a phone at a time.

## Native folders

`android/` and `ios/` are generated (Continuous Native Generation) and are git-ignored.
Never edit them by hand; configure through `app.config.ts` and config plugins.
`npx expo prebuild` may recreate `android/` — recreate `android/local.properties` afterwards
(see "Windows path-length fix").
