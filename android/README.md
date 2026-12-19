# UniDrive Android

Native Android client (Kotlin + Jetpack Compose) for UniDrive, the self-hosted
pooled Google Drive file manager. The app talks to your own UniDrive server;
the server URL is configurable on the login screen and in Settings
(default `https://uni.testweb.cv`).

## Features

- Login with token refresh, logout
- Files: folder navigation with breadcrumbs, search, pull to refresh
- File actions: download to Downloads, preview in browser, copy public link,
  rename, move to trash, details
- Upload via the system file picker, multiple files, progress indicator;
  files over 8 MB use the resumable chunked upload path with per-chunk retries
- Trash: restore, permanent delete, empty trash
- Storage: pool usage bar and connected accounts
- Settings: server URL, account, light/dark theme (follows system by default)

## Build

Requires JDK 17 and the Android SDK (platform 34, build-tools 34).

```sh
export JAVA_HOME=/path/to/jdk17
export ANDROID_HOME=/path/to/android-sdk
./gradlew assembleDebug
```

The debug APK lands in `app/build/outputs/apk/debug/app-debug.apk`.
Package id: `app.unidrive.client`, minSdk 26, targetSdk 34.
