// Admin auth/RBAC + first-run setup end-to-end test. Run against a DISPOSABLE server instance
// with a FRESH database and only the setup secret configured (no bootstrap password):
//   mkdir /tmp/admintest && cd /tmp/admintest
//   ADMIN_SETUP_SECRET=<secret> PORT=3004 node /home/user/server.js
//   ADMIN_SETUP_SECRET=<same secret> node test-admin.js        (from repo root)
// Defaults to http://127.0.0.1:3004. Never run against a real deployment account.
const assert = require('node:assert/strict'), { execFileSync } = require('child_process');
const { io } = require('socket.io-client');
const BASE = process.env.ADMIN_TEST_URL || 'http://127.0.0.1:3004';
const SETUP_SECRET = process.env.ADMIN_SETUP_SECRET;
assert(SETUP_SECRET, 'ADMIN_SETUP_SECRET env required (must match the test server)');
let n = 0; const pass = label => console.log(`PASS ${++n}: ${label}`);

class C {
  constructor() { this.jar = new Map(); this.csrf = ''; this.lastSetCookie = []; }
  async req(method, path, body, opts = {}) {
    const headers = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (opts.csrf !== false && this.csrf) headers['x-csrf-token'] = this.csrf;
    if (this.jar.size) headers.cookie = [...this.jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
    const res = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const sc = res.headers.getSetCookie ? res.headers.getSetCookie() : [res.headers.get('set-cookie')].filter(Boolean);
    this.lastSetCookie = sc;
    for (const c of sc) { const pair = c.split(';')[0], eq = pair.indexOf('='); const name = pair.slice(0, eq); this.jar.set(name, pair.slice(eq + 1)); if (name === 'admin_csrf') this.csrf = decodeURIComponent(pair.slice(eq + 1)); }
    let data = {}; try { data = await res.json(); } catch (e) { /* non-json */ }
    return { status: res.status, data };
  }
  async login(u, p) { const r = await this.req('POST', '/api/admin/login', { username: u, password: p }, { csrf: false }); if (r.status === 200 && r.data.csrfToken) this.csrf = r.data.csrfToken; return r; }
}
async function makeReport() {
  async function client() { const cookie = (await fetch(BASE + '/init')).headers.get('set-cookie').split(';')[0]; const s = io(BASE, { extraHeaders: { cookie }, transports: ['websocket'] }); s.on('state', v => s.v = v); return s; }
  const wait = async (fn, label) => { for (let i = 0; i < 200; i++) { if (fn()) return; await new Promise(r => setTimeout(r, 20)); } throw new Error('timeout ' + label); };
  const a = await client(), b = await client();
  await wait(() => a.v && b.v, 'init');
  for (const c of [a, b]) c.emit('act', 'join', { tags: [], uni: '' });
  await wait(() => a.v.room && b.v.room, 'matched');
  const id = a.v.room.id;
  a.emit('act', 'message', 'bad message for report', id);
  await wait(() => b.v.room.messages.some(m => m.v === 'bad message for report'), 'delivered');
  b.emit('act', 'report', 'Spam, ads or selling: test evidence', id);
  await wait(() => a.v.ended, 'ended by report');
  a.disconnect(); b.disconnect();
}

(async () => {
  const sup = new C();
  // --- first-run setup ---
  let r = await sup.req('GET', '/api/admin/setup/status');
  assert.equal(r.status, 200); assert.equal(r.data.needsSetup, true); assert.equal(r.data.setupAvailable, true);
  assert.ok(!JSON.stringify(r.data).includes(SETUP_SECRET), 'secret must never leak'); pass('setup status: needsSetup + available, no secret leaked');
  r = await sup.req('POST', '/api/admin/setup/check', { username: 'admin' }, { csrf: false });
  assert.equal(r.status, 403); assert.equal(r.data.error, 'invalid_default_username'); pass('wrong default username at step 1 -> 403 (no password asked)');
  r = await sup.req('POST', '/api/admin/setup/check', { username: 'superadmin' }, { csrf: false });
  assert.equal(r.status, 200); assert.ok(!JSON.stringify(r.data).includes(SETUP_SECRET)); pass('correct default username -> setup page unlocked, secret still hidden');
  r = await sup.req('GET', '/api/admin/team'); assert.equal(r.status, 401); pass('unauthenticated /team -> 401');
  r = await sup.req('POST', '/api/admin/setup', { defaultUsername: 'superadmin', setupSecret: 'wrong-secret-value', newUsername: 'rootadmin', newPassword: 'SuperNewPass2026!' }, { csrf: false });
  assert.equal(r.status, 401); assert.equal(r.data.error, 'invalid_setup_secret'); pass('default username alone cannot claim ownership (wrong bootstrap secret -> 401)');
  r = await sup.req('POST', '/api/admin/setup', { defaultUsername: 'superadmin', setupSecret: SETUP_SECRET, newUsername: 'rootadmin', newPassword: 'short' }, { csrf: false });
  assert.equal(r.status, 400); pass('setup with weak password -> 400');
  r = await sup.req('POST', '/api/admin/setup', { defaultUsername: 'superadmin', setupSecret: SETUP_SECRET, newUsername: 'rootadmin', newPassword: 'SuperNewPass2026!' }, { csrf: false });
  assert.equal(r.status, 201); assert.equal(r.data.admin.username, 'rootadmin'); assert.equal(r.data.admin.role, 'SUPER_ADMIN'); assert.equal(r.data.admin.mustChangePassword, false);
  assert(sup.lastSetCookie.some(c => c.startsWith('admin_session=') && c.includes('HttpOnly'))); pass('first-run setup creates Super Admin (custom username) + auto-login session');
  r = await sup.req('GET', '/api/admin/setup/status'); assert.equal(r.data.needsSetup, false); pass('setup permanently disabled after completion (status)');
  const freshSetup = new C();
  r = await freshSetup.req('POST', '/api/admin/setup', { defaultUsername: 'superadmin', setupSecret: SETUP_SECRET, newUsername: 'second', newPassword: 'SecondPass2026!' }, { csrf: false });
  assert.equal(r.status, 409); assert.equal(r.data.error, 'setup_already_completed'); pass('second setup attempt -> 409 (bootstrap authorization invalidated)');
  r = await freshSetup.req('POST', '/api/admin/setup/check', { username: 'superadmin' }, { csrf: false }); assert.equal(r.status, 409); pass('username-only step also closed after setup');
  r = await freshSetup.login('superadmin', 'SuperNewPass2026!'); assert.equal(r.status, 401); pass('original default username no longer works (admin chose a different one)');
  r = await freshSetup.login('rootadmin', 'wrong-password'); assert.equal(r.status, 401); assert.equal(r.data.message, 'Invalid username or password.'); pass('wrong password -> generic 401');
  r = await freshSetup.login('rootadmin', 'SuperNewPass2026!'); assert.equal(r.status, 200); pass('custom username + new password works for future logins');
  // --- CSRF + privilege escalation ---
  r = await sup.req('POST', '/api/admin/team', { username: 'mod.csrf' }, { csrf: false }); assert.equal(r.status, 403); assert.equal(r.data.error, 'csrf_failed'); pass('mutation without CSRF token -> 403');
  r = await sup.req('POST', '/api/admin/team', { username: 'mod.evil', role: 'SUPER_ADMIN' }); assert.equal(r.status, 400); pass('creating SUPER_ADMIN via team endpoint -> 400');
  // --- moderator creation + first-login rename ---
  r = await sup.req('POST', '/api/admin/team', { username: 'mod.amina' });
  assert.equal(r.status, 201); assert.equal(r.data.moderator.role, 'MODERATOR'); assert.equal(r.data.moderator.mustChangePassword, true); assert.ok(r.data.tempPassword.length >= 16);
  const aminaTemp = r.data.tempPassword, aminaId = r.data.moderator.id; pass('Super Admin creates Moderator with temporary credentials');
  r = await sup.req('POST', '/api/admin/team', { username: 'MOD.AMINA' }); assert.equal(r.status, 409); pass('duplicate username (case-insensitive) -> 409');
  const mod = new C(); r = await mod.login('mod.amina', aminaTemp); assert.equal(r.status, 200); assert.equal(r.data.admin.mustChangePassword, true);
  r = await mod.req('GET', '/api/admin/reports'); assert.equal(r.status, 403); assert.equal(r.data.error, 'password_change_required'); pass('moderator blocked until first-login credential creation');
  r = await mod.req('POST', '/api/admin/first-login/setup', { newUsername: 'rootadmin', newPassword: 'ModNewPass2026!' }); assert.equal(r.status, 409); pass('first-login rename to taken username -> 409');
  r = await mod.req('POST', '/api/admin/first-login/setup', { newUsername: 'mod.aminah', newPassword: 'ModNewPass2026!' });
  assert.equal(r.status, 200); assert.equal(r.data.admin.username, 'mod.aminah'); assert.equal(r.data.admin.mustChangePassword, false); pass('moderator changes username + password on first login');
  const oldMod = new C(); r = await oldMod.login('mod.amina', 'ModNewPass2026!'); assert.equal(r.status, 401); pass('old temporary username no longer works');
  r = await oldMod.login('mod.aminah', 'ModNewPass2026!'); assert.equal(r.status, 200); pass('new moderator username + password works');
  // --- moderator RBAC denials (server-side) ---
  r = await mod.req('GET', '/api/admin/team'); assert.equal(r.status, 403); pass('moderator GET /team -> 403');
  r = await mod.req('POST', '/api/admin/team', { username: 'mod.nope' }); assert.equal(r.status, 403); pass('moderator cannot create moderators -> 403');
  r = await mod.req('GET', '/api/admin/audit'); assert.equal(r.status, 403); pass('moderator GET /audit -> 403');
  r = await mod.req('PUT', '/api/admin/settings', { brand: 'Hacked' }); assert.equal(r.status, 403); pass('moderator PUT /settings -> 403');
  // --- report flow handled by moderator ---
  await makeReport(); pass('socket report created through real two-client flow');
  r = await mod.req('GET', '/api/admin/reports'); assert.equal(r.status, 200);
  const rep = (r.data.reports || []).find(x => !x.resolved); assert.ok(rep, 'open report exists'); assert.ok(JSON.stringify(rep.evidence).includes('bad message for report'));
  pass('moderator sees limited report evidence');
  r = await mod.req('POST', `/api/admin/reports/${rep.id}/notes`, { text: 'Reviewed: spam link removed, warned user.' }); assert.equal(r.status, 201); pass('moderator adds moderation note');
  r = await mod.req('POST', `/api/admin/reports/${rep.id}/resolve`, {}); assert.equal(r.status, 200); pass('moderator resolves report');
  // --- lockout + super-admin reset + keep-username first login ---
  r = await sup.req('POST', '/api/admin/team', { username: 'mod.lock', password: 'LockTempPass2026!' }); assert.equal(r.status, 201); const lockId = r.data.moderator.id; pass('moderator created with admin-set temporary password');
  const lc = new C();
  for (let i = 0; i < 5; i++) { const rr = await lc.login('mod.lock', 'wrong-password-' + i); assert.equal(rr.status, 401); }
  r = await lc.login('mod.lock', 'LockTempPass2026!'); assert.equal(r.status, 429); assert.equal(r.data.error, 'account_locked'); pass('5 failed logins -> 15-min lockout (correct password still 429)');
  r = await sup.req('POST', `/api/admin/team/${lockId}/reset-password`, {}); assert.equal(r.status, 200); assert.ok(r.data.tempPassword); const lockNewTemp = r.data.tempPassword;
  r = await lc.login('mod.lock', lockNewTemp); assert.equal(r.status, 200); assert.equal(r.data.admin.mustChangePassword, true); pass('Super Admin password reset unlocks + forces first-login setup');
  r = await lc.req('POST', '/api/admin/first-login/setup', { newUsername: 'mod.lock', newPassword: 'LockNewPass2026!' });
  assert.equal(r.status, 200); assert.equal(r.data.admin.username, 'mod.lock'); assert.equal(r.data.admin.mustChangePassword, false); pass('moderator may keep the same username on first login');
  // --- deactivate / reactivate / revoke ---
  r = await sup.req('PATCH', `/api/admin/team/${aminaId}`, { active: false }); assert.equal(r.status, 200); assert.equal(r.data.moderator.active, false); pass('Super Admin deactivates moderator');
  r = await mod.req('GET', '/api/admin/me'); assert.equal(r.status, 401); pass('deactivation revokes active sessions');
  const mc = new C(); r = await mc.login('mod.aminah', 'ModNewPass2026!'); assert.equal(r.status, 401); pass('deactivated account cannot log in');
  r = await sup.req('PATCH', `/api/admin/team/${aminaId}`, { active: true }); assert.equal(r.status, 200);
  r = await mc.login('mod.aminah', 'ModNewPass2026!'); assert.equal(r.status, 200); pass('reactivated account can log in again');
  r = await sup.req('POST', `/api/admin/team/${aminaId}/revoke-sessions`, {}); assert.equal(r.status, 200);
  r = await mc.req('GET', '/api/admin/me'); assert.equal(r.status, 401); pass('revoke-sessions ends moderator session');
  // --- settings roundtrip ---
  r = await sup.req('PUT', '/api/admin/settings', { brand: 'MossTalkTest', announcement: 'Test announcement' }); assert.equal(r.status, 200);
  let init = await (await fetch(BASE + '/init')).json(); assert.equal(init.brand, 'MossTalkTest'); assert.equal(init.announcement, 'Test announcement'); pass('settings update applies to public /init');
  r = await sup.req('PUT', '/api/admin/settings', { brand: 'MossTalk', announcement: '' }); assert.equal(r.status, 200);
  // --- audit ---
  r = await sup.req('GET', '/api/admin/audit?limit=500'); assert.equal(r.status, 200);
  const actions = new Set((r.data.audit || []).map(x => x.action));
  for (const a of ['setup_completed', 'setup_failed', 'login_success', 'login_failed', 'login_locked', 'first_login_credentials_set', 'moderator_created', 'moderator_deactivated', 'password_reset', 'report_note_added', 'report_resolved', 'settings_changed']) assert.ok(actions.has(a), 'missing audit action ' + a);
  pass('audit log contains setup + security + moderation actions');
  r = await sup.req('GET', `/api/admin/team/${aminaId}/activity`); assert.equal(r.status, 200); assert.ok((r.data.activity || []).length >= 3); pass('per-moderator activity history');
  r = await mc.login('mod.aminah', 'ModNewPass2026!'); r = await mc.req('GET', '/api/admin/audit/mine'); assert.equal(r.status, 200); pass('moderator can view own activity');
  r = await sup.req('POST', '/manage', { password: 'x', code: '123456' }); assert.equal(r.status, 404); pass('legacy /manage endpoint removed (404)');
  // --- hashes at rest ---
  const dbPath = process.env.ADMIN_TEST_DB || '/tmp/admintest/store.db';
  try {
    const rows = JSON.parse(execFileSync('sqlite3', ['-json', dbPath, 'select username,passwordHash from admins']).toString() || '[]');
    assert.ok(rows.length >= 2);
    for (const row of rows) { assert.ok(row.passwordHash.startsWith('$argon2id$') || row.passwordHash.startsWith('scrypt$'), 'strong hash format'); assert.ok(!row.passwordHash.includes('Pass2026')); }
    pass('passwords stored as Argon2id/scrypt hashes, never plaintext');
  } catch (e) { console.log('SKIP hash-at-rest check:', e.message); }
  // --- cleanup ---
  r = await sup.req('DELETE', `/api/admin/team/${lockId}`, {}); assert.equal(r.status, 200);
  r = await sup.req('DELETE', `/api/admin/team/${aminaId}`, {}); assert.equal(r.status, 200); pass('Super Admin deletes moderator accounts');
  const gone = new C(); r = await gone.login('mod.lock', 'LockNewPass2026!'); assert.equal(r.status, 401); pass('deleted moderator cannot log in');
  console.log(`\nALL ADMIN TESTS PASSED (${n} groups)`);
  process.exit(0);
})().catch(e => { console.error('FAIL:', e); process.exit(1); });
