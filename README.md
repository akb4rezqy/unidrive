<p align="center">
  <img src="docs/logo.svg" alt="UniDrive logo" width="96" height="96" />
</p>

<h1 align="center">UniDrive</h1>

<p align="center">
  <b>All your cloud storage, in one drive.</b>
</p>

<p align="center">
  <a href="LICENSE"><img alt="License: Apache 2.0" src="https://img.shields.io/badge/license-Apache%202.0-1b4dd8" /></a>
  <img alt="Docker ready" src="https://img.shields.io/badge/docker-ready-2496ED?logo=docker&logoColor=white" />
  <img alt="Node.js 20+" src="https://img.shields.io/badge/node-20%2B-339933?logo=node.js&logoColor=white" />
  <img alt="MySQL 8+" src="https://img.shields.io/badge/mysql-8%2B-4479A1?logo=mysql&logoColor=white" />
  <img alt="React 18" src="https://img.shields.io/badge/react-18-61DAFB?logo=react&logoColor=black" />
  <img alt="TypeScript" src="https://img.shields.io/badge/typescript-5-3178C6?logo=typescript&logoColor=white" />
</p>

UniDrive pools several Google Drive accounts (and S3-compatible buckets) behind one self-hosted file manager. Connect the accounts, and uploads are routed to whichever account still has space. The quotas are not merged on Google's side: each file is stored whole on a single account, so the largest file you can upload is 5 GB, and a file always lives on exactly one connected account.

Only the contents of the app folder (`unidrive` in the root of each connected account) are shown in the web UI. Files that already exist elsewhere in a connected Drive do not appear, although their space still counts against that account's quota. Move a file into the app folder and run Sync to make it show up.

## Features

- Pool multiple Google Drive accounts and S3 buckets, with upload routing to the account with room
- Admin panel: open/close registration, a registration quota (how many new accounts may sign up), and per-user storage quotas
- Shared pool: let regular users upload into the admin's connected accounts instead of connecting their own, capped by their storage quota
- Invite sharing: pick a registered user from a list and give them read-only access to a file or folder; it appears directly in their file list, no link needed
- Public share links per file, revocable from the Shared page
- Resumable chunked uploads for large files, with per-chunk retries
- Move files between folders, or between connected Google accounts, one at a time or in bulk from the selection bar
- List or grid view with thumbnails of photos and videos
- Filter files by type, upload date and size, including the folders inside the open one
- Extract ZIP, TAR and TAR.GZ archives on the server, into a new folder
- Pin up to 4 folders to a grid at the top of the file list
- Notes page: personal notes with autosave, stored per user
- Chat page: direct messages between registered users, with timestamps
- Trash with restore and permanent delete (mirrored to Google Drive's trash)
- Database backup and restore from the Admin panel (JSON export of every table, validated and restored in one transaction)
- API keys for scripted uploads, plus an activity log
- Light and dark themes, switched under Settings → Appearance

## Screenshots

![Files](docs/screenshots/files.webp)

<p align="center"><i>All files with pinned folders on top, pooled from every connected account.</i></p>

![Files as a grid](docs/screenshots/files-grid.webp)

<p align="center"><i>The same page as a grid, with thumbnails and the filter open.</i></p>

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/storage.webp" alt="Storage page" /></td>
    <td width="50%"><img src="docs/screenshots/admin.webp" alt="Admin panel" /></td>
  </tr>
  <tr>
    <td align="center"><i>Connected accounts and upload routing.</i></td>
    <td align="center"><i>Admin panel: registration, shared pool, quotas.</i></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/notes.webp" alt="Notes page" /></td>
    <td width="50%"><img src="docs/screenshots/chat.webp" alt="Chat page" /></td>
  </tr>
  <tr>
    <td align="center"><i>Personal notes with autosave.</i></td>
    <td align="center"><i>Direct messages between users.</i></td>
  </tr>
</table>

<p align="center">
  <img src="docs/screenshots/mobile.webp" alt="UniDrive on a phone" width="280" />
</p>

<p align="center"><i>Mobile layout with bottom navigation.</i></p>

## Quick start (Docker Compose)

```sh
cp .env.docker.example .env
```

Edit `.env` and replace every default secret: `MYSQL_ROOT_PASSWORD`, `MYSQL_PASSWORD`, `JWT_ACCESS_SECRET`, and `TOKEN_ENCRYPTION_KEY` (a 32-byte value). Then:

```sh
docker compose up -d --build
```

Open http://localhost:5173 and create an account. The first account on a fresh install becomes the admin. After that, registration can be opened or closed from the Admin panel.

The frontend container serves the web UI and proxies `/api` to the backend, so everything runs on one origin (port 5173). By default both ports bind to `127.0.0.1` only.

## Android app

[Download the APK](https://github.com/akb4rezqy/unidrive/releases) (Android 10 or later), install it and enter your server's address. The source is in [`android/`](android).

<p align="center">
  <img src="docs/screenshots/android-grid.webp" alt="Files as a grid" width="230" />
  <img src="docs/screenshots/android-menu.webp" alt="Actions for a file" width="230" />
  <img src="docs/screenshots/android-dark.webp" alt="Dark mode" width="230" />
</p>

## Google OAuth setup

UniDrive needs your own Google OAuth client to connect Drive accounts:

1. In [Google Cloud Console](https://console.cloud.google.com/), create a project and enable the **Google Drive API**.
2. Configure the OAuth consent screen: user type **External**, and add these scopes:
   - `https://www.googleapis.com/auth/drive`
   - `https://www.googleapis.com/auth/userinfo.email`
   - `https://www.googleapis.com/auth/userinfo.profile`
3. Publish the consent screen to **Production**. In Testing mode, Google expires refresh tokens after 7 days and connected accounts keep disconnecting. The "unverified app" warning during sign-in is expected for a personal deployment; you do not need to submit the verification form.
4. Create an OAuth client ID (type: Web application) with:
   - Authorized JavaScript origin: `http://localhost:5173` (or your public URL)
   - Authorized redirect URI: `http://localhost:5173/api/connected-accounts/google/callback` (adjust the host to your public URL)
5. Enter the client ID and client secret in UniDrive under **Admin → Google OAuth** (or set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `GOOGLE_REDIRECT_URI` in `.env` before first start).

Then connect accounts from the Storage page. The Google account that owns the Cloud project does not have to be one of the pooled accounts; pick whichever account you want to add at the Google sign-in step.

## Reverse proxy

Publish only the frontend port (5173). The backend port (4000) does not need to be reachable from outside: the frontend's nginx proxies `/api` to it over the internal Docker network. Point your reverse proxy (Caddy, nginx, a Cloudflare Tunnel, …) at `127.0.0.1:5173`, keep `BIND_ADDRESS=127.0.0.1`, and set `FRONTEND_URL` and `GOOGLE_REDIRECT_URI` in `.env` to your public URL.

Note that if you publish through Cloudflare's proxy, requests are capped at 100 MB on the free plan. Uploads larger than 8 MB already go through the resumable endpoint in 8 MB chunks, so this does not limit file size.

## Security notes

- UniDrive requests the full Drive scope (`auth/drive`). That means the server can technically access every file on a connected account, not just the app folder it displays. Only connect accounts you are comfortable with, and only run UniDrive on a server you control.
- Google refresh tokens are stored encrypted at rest (AES-256-GCM) using `TOKEN_ENCRYPTION_KEY`. Losing or changing that key disconnects every connected account.
- Change all default secrets in `.env` before exposing the instance. The defaults in `.env.docker.example` are public knowledge.
- With the shared pool enabled, users' files physically live in the admin's Drive accounts. The admin can see them from Google Drive directly, and deleting them there deletes them for the user. Set a per-user storage quota so nobody can fill the pool.

## License

Apache License 2.0; see the [LICENSE](LICENSE) and [NOTICE](NOTICE) files.
