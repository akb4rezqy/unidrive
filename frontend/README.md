# UniDrive Frontend

React + Vite + TypeScript, memakai token desain Cloudflare (DESIGN.md).

```bash
cp .env.example .env     # sesuaikan VITE_API_URL
npm install
npm run dev              # http://localhost:5173
```

Di backend, set `FRONTEND_URL=http://localhost:5173` (untuk CORS dan redirect OAuth Google).
Route yang dipakai backend: `/google-auth`, `/google-connected`, `/public/files/:token`.
