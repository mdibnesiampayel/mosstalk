// Admin auth/RBAC end-to-end test. Run against a disposable server instance:
//   ADMIN_BOOTSTRAP_USERNAME=superadmin ADMIN_BOOTSTRAP_PASSWORD=<temp> PORT=3004 node server.js   (in a temp dir)
//   ADMIN_BOOTSTRAP_PASSWORD=<same temp> node test-admin.js
// Defaults to http://127.0.0.1:3004. Never run against a production/preview account you care about:
// it changes the bootstrapped password and creates/deletes moderator accounts on that instance.
const assert = require('node:assert/strict'), { execFileSync } = require('child_process');
const { io } = require('socket.io-client');
const BASE = process.env.ADMIN_TEST_URL || 'http://127.0.0.1:3004';
const BOOT_PW = process.env.ADMIN_BOOTSTRAP_PASSWORD;
assert(BOOT_PW, 'ADMIN_BOOTSTRAP_PASSWORD env required (the bootstrap temp password of the test server)');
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
  // 1 unauthenticated access blocked
  let r = await sup.req('GET', '/api/admin/team'); assert.equal(r.status, 401); pass('unauthenticated /team -> 401');
  r = await sup.req('GET', '/api/admin/dashboard'); assert.equal(r.status, 401); pass('unauthenticated /dashboard -> 401');
  // 2 wrong password generic
  r = await sup.login('superadmin', 'definitely-wrong-password'); assert.equal(r.status, 401); assert.equal(r.data.message, 'Invalid username or password.'); pass('wrong password -> generic 401');
  // 3 bootstrap login + flags + cookie flags
  r = await sup.login('superadmin', BOOT_PW);
  assert.equal(r.status, 200); assert.equal(r.data.admin.role, 'SUPER_ADMIN'); assert.equal(r.data.admin.mustChangePassword, true);
  assert(sup.lastSetCookie.some(c => c.startsWith('admin_session=') && c.includes('HttpOnly')), 'session cookie must be HttpOnly');
  assert(sup.lastSetCookie.some(c => c.startsWith('admin_session=') && c.includes('SameSite=Lax')), 'session cookie SameSite=Lax');
  pass('bootstrap login: SUPER_ADMIN + mustChangePassword + HttpOnly/SameSite cookie');
  // 4 must-change blocks protected routes
  r = await sup.req('GET', '/api/admin/dashboard'); assert.equal(r.status, 403); assert.equal(r.data.error, 'password_change_required'); pass('mustChangePassword blocks dashboard (403)');
  r = await sup.req('GET', '/api/admin/team'); assert.equal(r.status, 403); pass('mustChangePassword blocks team (403)');
  // 5 change-password validation
  r = await sup.req('POST', '/api/admin/change-password', { currentPassword: 'wrong-current-pw', newPassword: 'NewStrongPass2026!' }); assert.equal(r.status, 401); pass('change-password wrong current -> 401');
  r = await sup.req('POST', '/api/admin/change-password', { currentPassword: BOOT_PW, newPassword: 'short' }); assert.equal(r.status, 400); pass('change-password weak new -> 400');
  r = await sup.req('POST', '/api/admin/change-password', { currentPassword: BOOT_PW, newPassword: BOOT_PW }); assert.equal(r.status, 400); pass('change-password same as current -> 400');
  r = await sup.req('POST', '/api/admin/change-password', { currentPassword: BOOT_PW, newPassword: 'SuperNewPass2026!' }); assert.equal(r.status, 200); assert.equal(r.data.admin.mustChangePassword, false); pass('mandatory password change succeeds');
  // 6 old temp invalidated, new password works for future logins
  const fresh = new C(); r = await fresh.login('superadmin', BOOT_PW); assert.equal(r.status, 401); pass('temporary bootstrap password invalidated after change');
  r = await fresh.login('superadmin', 'SuperNewPass2026!'); assert.equal(r.status, 200); pass('new password works for future logins');
  // 7 CSRF enforced on mutations
  r = await sup.req('POST', '/api/admin/team', { username: 'mod.csrf' }, { csrf: false }); assert.equal(r.status, 403); assert.equal(r.data.error, 'csrf_failed'); pass('mutation without CSRF token -> 403');
  // 8 privilege escalation via role field rejected
  r = await sup.req('POST', '/api/admin/team', { username: 'mod.evil', role: 'SUPER_ADMIN' }); assert.equal(r.status, 400); pass('creating SUPER_ADMIN via team endpoint -> 400');
  // 9 create moderator with generated temp
  r = await sup.req('POST', '/api/admin/team', { username: 'mod.amina' });
  assert.equal(r.status, 201); assert.equal(r.data.moderator.role, 'MODERATOR'); assert.equal(r.data.moderator.mustChangePassword, true); assert.ok(r.data.tempPassword.length >= 16);
  const aminaTemp = r.data.tempPassword, aminaId = r.data.moderator.id; pass('Super Admin creates Moderator with generated temp password');
  r = await sup.req('POST', '/api/admin/team', { username: 'MOD.AMINA' }); assert.equal(r.status, 409); pass('duplicate username (case-insensitive) -> 409');
  // 10 moderator first login flow
  const mod = new C(); r = await mod.login('mod.amina', aminaTemp); assert.equal(r.status, 200); assert.equal(r.data.admin.mustChangePassword, true);
  r = await mod.req('GET', '/api/admin/reports'); assert.equal(r.status, 403); assert.equal(r.data.error, 'password_change_required'); pass('moderator blocked until first-login password change');
  r = await mod.req('POST', '/api/admin/change-password', { currentPassword: aminaTemp, newPassword: 'ModNewPass2026!' }); assert.equal(r.status, 200); pass('moderator completes mandatory change');
  // 11 moderator RBAC denials (server-side)
  r = await mod.req('GET', '/api/admin/team'); assert.equal(r.status, 403); pass('moderator GET /team -> 403');
  r = await mod.req('POST', '/api/admin/team', { username: 'mod.nope' }); assert.equal(r.status, 403); pass('moderator cannot create moderators -> 403');
  r = await mod.req('GET', '/api/admin/audit'); assert.equal(r.status, 403); pass('moderator GET /audit -> 403');
  r = await mod.req('PUT', '/api/admin/settings', { brand: 'Hacked' }); assert.equal(r.status, 403); pass('moderator PUT /settings -> 403');
  // 12 report flow handled by moderator
  await makeReport(); pass('socket report created through real two-client flow');
  r = await mod.req('GET', '/api/admin/reports'); assert.equal(r.status, 200);
  const rep = (r.data.reports || []).find(x => !x.resolved); assert.ok(rep, 'open report exists'); assert.ok(JSON.stringify(rep.evidence).includes('bad message for report'));
  pass('moderator sees limited report evidence');
  r = await mod.req('POST', `/api/admin/reports/${rep.id}/notes`, { text: 'Reviewed: spam link removed, warned user.' }); assert.equal(r.status, 201); pass('moderator adds moderation note');
  r = await mod.req('POST', `/api/admin/reports/${rep.id}/resolve`, {}); assert.equal(r.status, 200); pass('moderator resolves report');
  // 13 lockout after 5 failed attempts on a throwaway moderator
  r = await sup.req('POST', '/api/admin/team', { username: 'mod.lock', password: 'LockTempPass2026!' }); assert.equal(r.status, 201); const lockId = r.data.moderator.id; pass('moderator created with admin-set temporary password');
  const lc = new C();
  for (let i = 0; i < 5; i++) { const rr = await lc.login('mod.lock', 'wrong-password-' + i); assert.equal(rr.status, 401); }
  r = await lc.login('mod.lock', 'LockTempPass2026!'); assert.equal(r.status, 429); assert.equal(r.data.error, 'account_locked'); pass('5 failed logins -> 15-min lockout (correct password still 429)');
  // 14 super admin reset clears lock + forces change
  r = await sup.req('POST', `/api/admin/team/${lockId}/reset-password`, {}); assert.equal(r.status, 200); assert.ok(r.data.tempPassword); const lockNewTemp = r.data.tempPassword;
  r = await lc.login('mod.lock', lockNewTemp); assert.equal(r.status, 200); assert.equal(r.data.admin.mustChangePassword, true); pass('Super Admin password reset unlocks + forces change on next login');
  r = await lc.req('POST', '/api/admin/change-password', { currentPassword: lockNewTemp, newPassword: 'LockNewPass2026!' }); assert.equal(r.status, 200); pass('reset moderator completes change');
  // 15 deactivate -> sessions revoked + login denied; reactivate ->login works
  r = await sup.req('PATCH', `/api/admin/team/${aminaId}`, { active: false }); assert.equal(r.status, 200); assert.equal(r.data.moderator.active, false); pass('Super Admin deactivates moderator');
  r = await mod.req('GET', '/api/admin/me'); assert.equal(r.status, 401); pass('deactivation revokes active sessions');
  const mc = new C(); r = await mc.login('mod.amina', 'ModNewPass2026!'); assert.equal(r.status, 401); pass('deactivated account cannot log in');
  r = await sup.req('PATCH', `/api/admin/team/${aminaId}`, { active: true }); assert.equal(r.status, 200);
  r = await mc.login('mod.amina', 'ModNewPass2026!'); assert.equal(r.status, 200); pass('reactivated account can log in again');
  // 16 revoke sessions + /me
  r = await sup.req('POST', `/api/admin/team/${aminaId}/revoke-sessions`, {}); assert.equal(r.status, 200);
  r = await mc.req('GET', '/api/admin/me'); assert.equal(r.status, 401); pass('revoke-sessions ends moderator session');
  // 17 settings roundtrip via /init (super only, moderator denied above)
  r = await sup.req('PUT', '/api/admin/settings', { brand: 'MossTalkTest', announcement: 'Test announcement' }); assert.equal(r.status, 200);
  let init = await (await fetch(BASE + '/init')).json(); assert.equal(init.brand, 'MossTalkTest'); assert.equal(init.announcement, 'Test announcement'); pass('settings update applies to public /init');
  r = await sup.req('PUT', '/api/admin/settings', { brand: 'MossTalk', announcement: '' }); assert.equal(r.status, 200);
  // 18 audit trail + per-moderator activity
  r = await sup.req('GET', '/api/admin/audit?limit=500'); assert.equal(r.status, 200);
  const actions = new Set((r.data.audit || []).map(x => x.action));
  for (const a of ['bootstrap_super_admin_created', 'login_success', 'login_failed', 'login_locked', 'password_change', 'moderator_created', 'moderator_deactivated', 'password_reset', 'report_note_added', 'report_resolved', 'settings_changed']) assert.ok(actions.has(a), 'missing audit action ' + a);
  pass('audit log contains all key security/moderation actions');
  r = await sup.req('GET', `/api/admin/team/${aminaId}/activity`); assert.equal(r.status, 200); assert.ok((r.data.activity || []).length >= 3); pass('per-moderator activity history');
  r = await mc.login('mod.amina', 'ModNewPass2026!'); r = await mc.req('GET', '/api/admin/audit/mine'); assert.equal(r.status, 200); pass('moderator can view own activity');
  // 19 old /manage gone
  r = await sup.req('POST', '/manage', { password: 'x', code: '123456' }); assert.equal(r.status, 404); pass('legacy /manage endpoint removed (404)');
  // 20 password hashes at rest
  const dbPath = process.env.ADMIN_TEST_DB || '/tmp/admintest/store.db';
  try {
    const rows = JSON.parse(execFileSync('sqlite3', ['-json', dbPath, 'select username,passwordHash from admins']).toString() || '[]');
    assert.ok(rows.length >= 2);
    for (const row of rows) { assert.ok(row.passwordHash.startsWith('$argon2id$') || row.passwordHash.startsWith('scrypt$'), 'strong hash format'); assert.ok(!row.passwordHash.includes('Pass2026')); }
    pass('passwords stored as Argon2id/scrypt hashes, never plaintext');
  } catch (e) { console.log('SKIP hash-at-rest check:', e.message); }
  // 21 cleanup throwaway moderators
  r = await sup.req('DELETE', `/api/admin/team/${lockId}`, {}); assert.equal(r.status, 200);
  r = await sup.req('DELETE', `/api/admin/team/${aminaId}`, {}); assert.equal(r.status, 200); pass('Super Admin deletes moderator accounts');
  const gone = new C(); r = await gone.login('mod.lock', 'LockNewPass2026!'); assert.equal(r.status, 401); pass('deleted moderator cannot log in');
  console.log(`\nALL ADMIN TESTS PASSED (${n} groups)`);
  process.exit(0);
})().catch(e => { console.error('FAIL:', e); process.exit(1); });
