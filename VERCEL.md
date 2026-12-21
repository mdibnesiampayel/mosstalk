# Publishing MossTalk on Vercel

## Read this first (important limits)

MossTalk was adapted for Vercel, but please understand what Vercel can and cannot do for this app:

- **Demo/testing deployment:** the homepage, matching, chat and games can run on Vercel using WebSocket connections (Fluid compute) [2](https://vercel.com/kb/guide/do-vercel-serverless-functions-support-websocket-connections).
- **Connections are temporary:** every WebSocket closes when the function reaches its maximum duration (300 seconds on the Hobby plan in this configuration). Clients reconnect automatically, but a chat can drop and you may need to press **New chat**.
- **Matching can occasionally fail:** sessions, queues and rooms are kept in server memory. If two visitors land on different function instances, they will not see each other. This works best for small tests (two browsers/devices at the same time), not busy public traffic. Vercel's own guidance says persistent state, rooms and presence need an external store such as Redis [3](https://vercel.com/docs/frameworks/backend).
- **Reports on Vercel are temporary:** when running on Vercel, reports are kept in memory and are lost when the instance restarts. Locally and in Docker they are stored in SQLite as before.
- **Production recommendation:** for a busy public launch, keep the realtime backend on a long-running Node host (Render, Railway, Fly.io or a VPS) and use Vercel only for static hosting, or move sessions/rooms to Redis. Do not present this Vercel deployment as production-proof.

## What was changed for Vercel

- `api/index.js` — Vercel entrypoint that exports the existing Express + Socket.IO HTTP server instead of calling `listen()`.
- `vercel.json` — rewrites `/init`, `/manage`, `/admin` and `/socket.io/*` to `api/index.js`; sets `maxDuration: 300`.
- `server.js` — listens only when run directly (`node server.js`); falls back to an in-memory report store on Vercel or when `sqlite3` is unavailable; secure cookie also enabled for `*.vercel.app`.
- `public/app.js` — Socket.IO client now uses the `websocket` transport only, as required for Socket.IO on Vercel Functions [2](https://vercel.com/kb/guide/do-vercel-serverless-functions-support-websocket-connections).
- `package.json` — `main` corrected to `server.js`.
- Local and Docker behaviour is unchanged: `npm start` still runs the same server on port 3000.

## Option A — Deploy from the updated ZIP with the Vercel CLI (fastest, no GitHub update needed)

1. Download `MossTalk-Vercel.zip` and extract it on your computer.
2. Open a terminal in the extracted folder.
3. Run: `npx vercel link` and sign in with your GitHub account in the browser.
4. Run: `npx vercel --prod`
5. Accept the defaults. If asked for the output directory, choose `public`.
6. When it finishes, Vercel prints your production URL (for example `https://mosstalk.vercel.app`).
7. Add the environment variables below in **Vercel Dashboard → your project → Settings → Environment Variables**, then redeploy from **Deployments → ⋯ → Redeploy**.

## Option B — Import from GitHub (after pushing the Vercel files to the repo)

First get the new files onto GitHub `mdibnesiampayel/mosstalk`:

1. On your computer, clone the repo: `git clone https://github.com/mdibnesiampayel/mosstalk.git`
2. Extract `MossTalk-Vercel.zip` over that folder (overwrite existing files, keep the new `api/` folder, `vercel.json` and this guide).
3. Run:
   `git add .`
   `git commit -m "Add Vercel deployment support"`
   `git push`

Then in Vercel:

1. Go to [vercel.com](https://vercel.com) and **Log in with GitHub** using the same account that owns the repo.
2. Click **Add New… → Project**.
3. Under **Import Git Repository**, choose **mosstalk** → **Import**. (If it is not listed, click **Continue with other accounts** / install the Vercel GitHub app and grant access to this repository.)
4. Configure the project:
   - **Framework Preset:** Other
   - **Root Directory:** `./` (default)
   - **Build Command:** leave empty (there is no build script)
   - **Install Command:** `npm install` (default)
   - **Output Directory:** `public`
5. Expand **Environment Variables** and add (Production):
   - `BRAND` = `MossTalk`
   - `SECURE` = `yes`
   - `ADMIN_SETUP_SECRET` = a long random one-time secret enabling first-run setup at `/admin` (set privately, never commit; permanently invalidated after setup)
- `ADMIN_BOOTSTRAP_USERNAME` = username for the initial Super Admin (created once, only if none exists; default: `superadmin`)
   - `ADMIN_BOOTSTRAP_PASSWORD` = a temporary password for that Super Admin, set privately here and never committed to GitHub (hashed with Argon2id; must be changed on first login). If you use the simple default `superadmin`, sign in and change it immediately after deploying
   - Do **not** set `PORT` (Vercel provides it) and leave `TRUST_REGION=no`.
6. Click **Deploy** and wait 1–2 minutes.
7. Open the generated `*.vercel.app` URL.
8. Every later `git push` to `main` will deploy automatically. You can also add a custom domain under **Settings → Domains**.

## Testing the live deployment

1. Open the Vercel URL in one browser.
2. Open it again in a second, separate browser profile/incognito window (or a second device).
3. In both: **Start chatting** → tick the 18+ checkbox → **Worldwide** → **Start chatting**.
4. Both should connect and be able to chat, invite each other to games, report/block, and use **Next**.
5. If matching takes long, you may have landed on different instances — close and retry, and test again quickly. This is the known in-memory limitation above, not fake users.

## Troubleshooting

- **Blank page:** Output Directory is probably not `public`, or `vercel.json` was not committed. Fix the setting/file and redeploy (Deployments → ⋯ → Redeploy, untick "Use existing Build Cache").
- **Stuck on "Finding a stranger…":** a second real person is required; also try two fresh incognito profiles at the same time (cross-instance limitation).
- **Disconnect after about 5 minutes:** expected on the 300-second function limit; the client reconnects, otherwise press **New chat**.
- **Cannot sign in to `/admin`:** on a fresh deployment set `ADMIN_SETUP_SECRET` (long random, private) before first deploy, visit `/admin`, enter the default username `superadmin`, then create your credentials; redeploy after env changes and check for lockout after 5 failed attempts (15 minutes). Admin accounts/sessions are in-memory on Vercel — changing a password lasts until the instance recycles; use persistent storage for production.
- **Old code still live:** push a new commit, or use Redeploy without build cache.

- **`ENOENT: no such file or directory, open 'migration.sql'` on every request:** the deployed `server.js` is the old pre-Vercel version (or an old deployment is still serving). The old code unconditionally read `migration.sql` with a working-directory-relative path at startup; inside a Vercel function (`/var/task`) that file/cwd does not exist, so the process died before answering anything. Fix: deploy the current ZIP — `server.js` now skips SQLite on Vercel, resolves `migration.sql`/`public` via `__dirname`, and falls back to in-memory reports instead of crashing. Verify on GitHub that `server.js` contains `memDB`, and redeploy without build cache.
