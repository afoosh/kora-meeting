# KORA Meeting — Full Stack (Render + Vercel + Socket.io + WebRTC + Firebase)

## Structure
- `kora-backend/server.js` — Express + Socket.io realtime sync, WebRTC audio signaling, self-mute + admin force-mute, optional Firestore persistence.
- `kora-backend/package.json` & `.env.example`
- `kora-frontend/admin.html` — Admin dashboard (PIN login, party toggle, maintenance, background, 18 seats lock/mute/remove, approval, audio recording).
- `kora-frontend/member.html` — Member portal (register -> name disappears after registration, Gmail+Password login, gate, 18 seats, self mute/unmute respecting admin force-mute, WebRTC audio).
- `kora-frontend/vercel.json` — Clean routing for `/admin` and `/member`.
- `render.yaml` — Render Blueprint configuration.

## Step 1: Deploy Backend on Render
1. Push this repo to GitHub.
2. On Render, click **New +** -> **Blueprint** (or **Web Service** with Root Directory `kora-backend`).
3. Build Command: `npm install`, Start Command: `npm start`.
4. (Optional) Add `FIREBASE_SERVICE_ACCOUNT_JSON` env var for persistent state across restarts.
5. Copy your live backend URL, e.g. `https://kora-meeting-backend.onrender.com`.

## Step 2: Connect Frontend & Deploy on Vercel
1. In `kora-frontend/admin.html` and `kora-frontend/member.html`, set:
   ```js
   window.KORA_BACKEND_URL = 'https://YOUR-RENDER-URL.onrender.com';
   ```
2. On Vercel, import the repo with Root Directory `kora-frontend`.
3. Open `https://YOUR-VERCEL-URL.vercel.app/admin.html` and `https://YOUR-VERCEL-URL.vercel.app/member.html`.
