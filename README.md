# MossTalk — single-process development build

Node 20.20+ and sqlite3 CLI with JSON output are required. Run `npm ci`, copy `.env.example` to `.env`, and use `node --env-file=.env server.js` or export variables and run `npm start`. Open http://localhost:3000 in two independent browser profiles, not two tabs. Select Worldwide and accept the rules in each. For a game choose the same title or use the gamepad in chat. One active connection per cookie; a second tab takes over.

## Operations
`docker build -t mosstalk .` and `docker run --env-file .env -p 127.0.0.1:3000:3000 mosstalk` for a disposable local environment. SQLite store.db is local to the working directory and is not persisted across container replacement. migration.sql runs at startup. Stop before copying or restoring store.db; protect backups as report evidence and purge within the retention window. Use HTTPS, set SECURE=yes and forward the original Host and WebSocket upgrade headers through a trusted reverse proxy. Only enable TRUST_REGION=yes if direct origin access is blocked and a trusted gateway overwrites CF-IPCountry. Otherwise Bangladesh-only matching fails closed.

/admin requires ADMIN_PASSWORD and TOTP_SECRET (private random Base32 secret shared with your authenticator using SHA1, six digits, 30 seconds). Both are required on each request. Leave blank to disable. No default credentials. The panel lists session references, not cookies. Bans and blocks are session-only. Do not expose this development server publicly.

## Protocol and retention
GET /init issues HttpOnly cookie; Socket.IO uses same origin. Client sends `act(action,value,roomId)`; join takes {tags,uni,bd,game}, cancel and again need no room. In rooms: message(string), typing, seen, delivered, next, end, report(string), block, invite(index), accept, decline, move({rev,m}), rematch, leave. Server emits state snapshots, count, typing and notice. Game ids follow names in games.js. State is in memory, messages capped at 100, disconnect grace 20 seconds, reconnect consent 60 seconds, queue timeout 120 seconds, offline expiry 30 minutes. Reports retain six messages and expire on a minute sweep after seven days while running.

## Test report and remaining work
Run `npm test` with a fresh local server on port 3000 and no other visitors. Passed: eight deterministic game outcomes and postgame move rejection, two Socket.IO sessions matching, text delivery, invite acceptance, ending, mutual reconnect, block exit. No Android/browser, load, admin or security acceptance suite has run. Single process, full room snapshots, synchronous SQLite reports, no Redis queues, PostgreSQL/Prisma, role separation, audit trail, admin settings, durable bans, or historical analytics. No production capacity or security assurance. Frontend is static JS/CSS, not Next.js. Games are compact variants; social choices are unscored. Age agreement is client-side. Before public rollout add edge rate controls, durable moderation and access controls, privacy review, horizontal coordination, browser and operational testing.

## GitHub / deployment note

This repository contains one long-lived Node.js/Socket.IO process. Vercel can host GitHub import static assets only if the frontend is adapted; the live chat backend needs a persistent Node host (or a serverless-compatible realtime architecture) because sessions, queues, rooms, and sockets are in-memory.

## Vercel deployment

See VERCEL.md. The GitHub repo also needs the Vercel files (api/index.js, vercel.json, websocket-only client, memory report fallback) pushed before a dashboard import will run chat. Vercel is suitable for testing; production realtime needs Redis/shared state or a long-running backend host. Local/Docker startup is unchanged.
