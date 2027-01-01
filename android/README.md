# UniDrive for Android

The phone app for a self-hosted UniDrive server. The screens are React Native (TypeScript, in `src/`), drawn with real Android views. Uploads, downloads, the file viewer, notifications, the encrypted sign-in and the app lock are Kotlin (in `android/app/src/main/java`, below this folder).

- Needs Android 10 or later.
- `npm ci && npm run check` checks the TypeScript.
- Every change to this folder on `main` is built on GitHub Actions and tested on Android 10 and 15 against the made-up server in `ci/mock.js`. A new `versionName` is published as a release.

The build needs the repository secrets `SIGNING_KEYSTORE_BASE64` and `SIGNING_PASSWORD`, and the variable `SIGNING_CERT` (SHA-256 of the signing certificate).

Google sign-in can only return to an app that was built for one server: set `UNIDRIVE_HOST` to its host name when building, and serve an `assetlinks.json` for your signing certificate there. Email and password work with any server.
