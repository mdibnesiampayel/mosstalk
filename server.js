const app=require('express')(),http=require('http').createServer(app),io=new(require('socket.io').Server)(http,{maxHttpBufferSize:8192,allowRequest:(r,cb)=>cb(null,!r.headers.origin||['https://','http://'].some(x=>r.headers.origin===x+r.headers.host))}),{randomUUID:uuid}=require('crypto'),{names,start,view,move}=require('./games'),db=q=>JSON.parse(require('child_process').execFileSync('sqlite3',['-json','store.db',q]).toString()||'[]'),sql=x=>"'"+String(x).replaceAll("'","''")+"'",now=Date.now,S=new Map(),online=p=>p.s?.connected,active=()=>[...S.values()].filter(online),cookie=r=>r.headers.cookie?.match(/(?:^|; )anon=([\da-f-]+)/)?.[1],brand=process.env.BRAND||'MossTalk';const cp=require('child_process');let memDB=!!process.env.VERCEL||!!process.env.VERCEL_ENV||process.env.MEMORY_DB==='yes'||cp.spawnSync('sqlite3',['--version']).status!==0;const memReports=[];function insertReport(r){if(memDB)memReports.push(r);else db(`insert into reports values(${sql(r.id)},${r.time},${sql(r.target)},${sql(r.reason)},${sql(r.evidence)},${r.resolved})`)}function allReports(){return memDB?memReports.map(r=>({...r})):db('select * from reports')}function resolveReport(id){if(memDB){let r=memReports.find(x=>x.id===id);if(r)r.resolved=1}else db('update reports set resolved=1 where id='+sql(id))}function pruneReports(cut){if(memDB){for(let i=memReports.length-1;i>=0;i--)if(memReports[i].time<cut)memReports.splice(i,1)}else db('delete from reports where time<'+cut)}
if(!memDB){try{db(require('fs').readFileSync(require('path').join(__dirname,'migration.sql'),'utf8'))}catch(e){console.error('SQLite unavailable; using in-memory reports.',e.message);memDB=true}}app.get('/init',(r,res)=>{let key=cookie(r),p=S.get(key);if(!p){key=uuid();p={id:uuid(),born:now(),last:now(),blocks:new Set(),bd:process.env.TRUST_REGION==='yes'&&r.headers['cf-ipcountry']==='BD'};S.set(key,p)}res.cookie('anon',key,{httpOnly:true,sameSite:r.headers.host.endsWith('.e2b.app')?'none':'lax',partitioned:r.headers.host.endsWith('.e2b.app'),secure:r.headers.host.endsWith('.e2b.app')||r.headers.host.endsWith('.vercel.app')||r.headers['x-forwarded-proto']==='https'||process.env.SECURE==='yes'}).set('Cache-Control','no-store').json({brand:brandNow(),announcement:getSetting('announcement'),names})});app.get(['/admin','/admin/setup'],(r,s)=>{s.set('Cache-Control','no-store');s.sendFile(__dirname+'/public/admin.html')});app.use(require('express').static(require('path').join(__dirname,'public')));
function send(p){let r=p.r,i=r?.players.indexOf(p);p.s?.emit('state',{count:active().length,waiting:p.q?.game??(p.q?-1:null),ended:p.ended,again:p.again,banned:p.ban,room:r&&{id:r.id,i,messages:r.messages,invite:r.invite,connected:!!online(r.players[1-i]),game:r.g&&view(r.g,i),rematch:p.rematch}})}
function pair(p,h,g){let r={players:[p,h],id:uuid(),messages:[],g:g!=null?start(g):null};for(let x of r.players){Object.assign(x,{q:null,r,ended:false,again:false,old:null,rematch:false});send(x)}}
function end(r){for(let p of r.players){p.old=r.players.find(x=>x!==p);p.exp=now()+60000;p.r=null;p.ended=true;p.again=false;send(p)}}
function match(){let list=active().filter(p=>p.q);for(let p of list){if(!p.q)continue;let a=p.q,best,score=-1;for(let h of list){let b=h.q;if(!b||h===p||p.blocks.has(h.id)||h.blocks.has(p.id)||a.game!==b.game||a.bd&&!h.bd||b.bd&&!p.bd||p.skip===h.id||h.skip===p.id)continue;let common=a.tags.filter(t=>b.tags.includes(t)).length,u=a.uni&&a.uni===b.uni;if(now()-Math.min(a.time,b.time)<30000&&((a.tags.length||b.tags.length)&&!common||(a.uni||b.uni)&&!u))continue;let n=common+(u?7:0);if(n>score){best=h;score=n}}if(best)pair(p,best,a.game)}}
io.on('connection',s=>{let p=S.get(cookie(s.request));if(!p)return s.disconnect();p.s?.disconnect();p.s=s;p.last=now();send(p);p.r?.players.filter(x=>x!==p).forEach(send);let tokens=20,t=now();s.on('disconnect',()=>{p.last=now();p.r?.players.filter(x=>x!==p).forEach(send)});s.on('act',(k,v,rid)=>{tokens=Math.min(20,tokens+(now()-t)/250);t=now();if(tokens<1||p.ban||p.s!==s)return;tokens--;p.last=t;let r=p.r,i=r?.players.indexOf(p),h=r?.players[1-i],valid=x=>Number.isInteger(x)&&!!names[x],err=x=>s.emit('notice',x);if(!r){if(k==='join'&&!p.q&&v&&Array.isArray(v.tags)&&(!v.tags.length||v.tags.length>=3&&v.tags.length<=6)&&v.tags.every(x=>typeof x==='string'&&x.length<40)&&typeof v.uni==='string'&&(v.game==null||valid(v.game))){if(v.bd&&!p.bd)return err('Bangladesh network could not be verified. Choose Worldwide.');p.q={time:t,tags:[...new Set(v.tags)],uni:v.uni.slice(0,80),bd:!!v.bd,game:v.game??null};p.ended=false;p.old=null;match()}if(k==='cancel'){p.q=null;p.ended=false;p.old=null}if(k==='again'&&p.old?.old===p&&p.exp>t&&!p.blocks.has(p.old.id)&&!p.old.blocks.has(p.id)&&online(p.old)&&!p.old.ban){p.again=true;if(p.old.again)pair(p,p.old)}else if(k==='again')err('Reconnection unavailable');return send(p)}if(rid!==r.id)return;
if(k==='typing')return h.s.emit('typing');if(k==='message'&&typeof v==='string'&&v.trim()&&v.length<=1000){r.messages.push({i,v,t,status:0});if(r.messages.length>100)r.messages.shift()}
else if(k==='seen'||k==='delivered'){for(let m of r.messages)if(m.i!==i)m.status=Math.max(m.status,k==='seen'?2:1)}
else if(['end','block','report','next'].includes(k)){if(k==='report'){if(typeof v!=='string'||v.length>600||t-p.report<30000)return err('Please wait before reporting again');p.report=t;insertReport({id:uuid(),time:t,target:h.id,reason:v.replaceAll('\0',''),evidence:JSON.stringify(r.messages.slice(-6).map(m=>({...m,i:m.i===i?'Reporter':'Reported'}))),resolved:0})}if(k==='block'||k==='report')p.blocks.add(h.id);if(k==='next')p.skip=h.id;return end(r)}
else if(k==='invite'&&!r.g&&!r.invite&&valid(v))r.invite={i,v};else if(k==='accept'&&r.invite?.i===1-i){r.g=start(r.invite.v);r.invite=null}else if(k==='decline')r.invite=null;else if(k==='leave'){r.g=null;p.rematch=h.rematch=false}else if(k==='move'&&r.g&&v?.rev===r.g.rev){if(!['string','number'].includes(typeof v.m)&&!(r.g.id===5&&i===0&&Array.isArray(v.m)&&v.m.every(y=>typeof y==='string'))||!move(r.g,i,v.m))return err('Invalid move')}else if(k==='rematch'&&r.g?.result!=null){p.rematch=true;if(h.rematch){r.g=start(r.g.id,r.g.score);p.rematch=h.rematch=false}}else return;send(p);send(h)})});
setInterval(()=>{for(let [key,p] of S){if(online(p))p.last=now();else if(now()-p.last>20000){p.q=null;if(p.r)end(p.r);if(now()-p.last>1800000)S.delete(key)}if(p.banUntil&&now()>p.banUntil){p.ban=false;p.banUntil=0;send(p)}if(p.old&&now()>p.exp)p.old=null;if(p.q&&now()-p.q.time>120000){p.q=null;p.s.emit('notice','Search timed out')}let g=p.r?.g;if(g&&g.result==null&&now()>g.until){g.result=[1,4,7].includes(g.id)?g.answers.findIndex(x=>x!=null):1-g.turn;if(g.result<0)g.result=2;if(g.result<2)g.score[g.result]++;p.r.players.forEach(send)}}match();io.emit('count',active().length)},2000).unref();
/* ================= Admin authentication, RBAC & team management =================
   Replaces the former shared-password management endpoint. Accounts persist in
   SQLite (local/Docker); on Vercel (memDB) they live in memory and the Super
   Admin is re-bootstrapped from environment variables on each cold start. */
let argon2 = null;
try { argon2 = require('argon2'); } catch (e) { console.error('argon2 unavailable, using scrypt fallback:', e.message); }
const { scryptSync, randomBytes: admRandomBytes, timingSafeEqual: admTimingSafeEqual, createHash: admCreateHash } = require('crypto');
app.set('trust proxy', 1);
const admMem = { admins: [], sessions: [], audit: [], notes: [], settings: { brand: process.env.BRAND || 'MossTalk', announcement: '' } };
const ipAttempts = new Map();
let dummyHash = null;

const ALL_PERMS = ['dashboard.view', 'reports.view', 'reports.resolve', 'reports.notes', 'users.view', 'users.warn', 'users.ban', 'team.manage', 'settings.manage', 'audit.view', 'audit.mine', 'analytics.view'];
const ROLE_PERMS = {
  SUPER_ADMIN: ['*'],
  MODERATOR: ['dashboard.view', 'reports.view', 'reports.resolve', 'reports.notes', 'users.view', 'users.warn', 'users.ban', 'audit.mine', 'analytics.view']
};
function canDo(admin, perm) { if (!admin) return false; const p = ROLE_PERMS[admin.role] || []; return p.includes('*') || p.includes(perm); }
function sha256hex(x) { return admCreateHash('sha256').update(String(x)).digest('hex'); }
function newAdmToken() { return admRandomBytes(32).toString('base64url'); }
function reqIp(req) { return String(req.ip || (req.headers['x-forwarded-for'] || '').split(',')[0] || 'unknown').trim().slice(0, 64); }
function sqlVal(v) { return v == null ? 'NULL' : typeof v === 'number' ? String(Math.trunc(v)) : sql(String(v)); }
function isSecureReq(req) { const h = req.headers.host || ''; return process.env.SECURE === 'yes' || h.endsWith('.vercel.app') || h.endsWith('.e2b.app') || req.headers['x-forwarded-proto'] === 'https' || !!req.secure; }
function publicAdmin(a) { return a ? { id: a.id, username: a.username, role: a.role, active: !!a.active, mustChangePassword: !!a.mustChangePassword, createdAt: a.createdAt, createdBy: a.createdBy || null, lastLoginAt: a.lastLoginAt || 0 } : null; }

/* ---- storage layer: SQLite via admMem when memDB (Vercel) ---- */
function admAllAdmins() { return memDB ? admMem.admins.map(a => ({ ...a })) : db('select * from admins'); }
function getAdminById(id) { return admAllAdmins().find(a => a.id === id) || null; }
function getAdminByUsername(u) { const admins = admAllAdmins(), lu = String(u).toLowerCase(); return admins.find(a => String(a.username).toLowerCase() === lu) || null; }
function insertAdmin(a) {
  if (memDB) { admMem.admins.push({ ...a }); return; }
  db(`insert into admins(id,username,passwordHash,role,active,mustChangePassword,createdAt,createdBy,lastLoginAt,failedLogins,lockedUntil) values(${sqlVal(a.id)},${sqlVal(a.username)},${sqlVal(a.passwordHash)},${sqlVal(a.role)},${sqlVal(a.active)},${sqlVal(a.mustChangePassword)},${sqlVal(a.createdAt)},${sqlVal(a.createdBy)},${sqlVal(a.lastLoginAt)},${sqlVal(a.failedLogins)},${sqlVal(a.lockedUntil)})`);
}
const ADM_UPDATABLE = ['username', 'passwordHash', 'active', 'mustChangePassword', 'lastLoginAt', 'failedLogins', 'lockedUntil'];
function updateAdmin(id, patch) {
  if (memDB) { const a = admMem.admins.find(x => x.id === id); if (a) Object.assign(a, patch); return; }
  const parts = ADM_UPDATABLE.filter(k => k in patch).map(k => `${k}=${sqlVal(patch[k])}`);
  if (parts.length) db(`update admins set ${parts.join(',')} where id=${sqlVal(id)}`);
}
function deleteAdmin(id) {
  if (memDB) { admMem.admins = admMem.admins.filter(a => a.id !== id); admMem.sessions = admMem.sessions.filter(s => s.adminId !== id); return; }
  db(`delete from admin_sessions where adminId=${sqlVal(id)}`); db(`delete from admins where id=${sqlVal(id)}`);
}
function createAdminSession(s) {
  if (memDB) { admMem.sessions.push({ ...s }); return; }
  db(`insert into admin_sessions(tokenHash,adminId,csrfHash,expiresAt,createdAt,ip,userAgent) values(${sqlVal(s.tokenHash)},${sqlVal(s.adminId)},${sqlVal(s.csrfHash)},${sqlVal(s.expiresAt)},${sqlVal(s.createdAt)},${sqlVal(s.ip)},${sqlVal(s.userAgent)})`);
}
function getAdminSession(h) {
  if (memDB) return admMem.sessions.find(s => s.tokenHash === h) || null;
  return db(`select * from admin_sessions where tokenHash=${sqlVal(h)}`)[0] || null;
}
function updateSessionCsrf(h, ch) {
  if (memDB) { const s = admMem.sessions.find(x => x.tokenHash === h); if (s) s.csrfHash = ch; return; }
  db(`update admin_sessions set csrfHash=${sqlVal(ch)} where tokenHash=${sqlVal(h)}`);
}
function deleteAdminSession(h) {
  if (memDB) { admMem.sessions = admMem.sessions.filter(s => s.tokenHash !== h); return; }
  db(`delete from admin_sessions where tokenHash=${sqlVal(h)}`);
}
function deleteAdminSessions(adminId, exceptHash) {
  if (memDB) { admMem.sessions = admMem.sessions.filter(s => s.adminId !== adminId || (exceptHash && s.tokenHash === exceptHash)); return; }
  db(`delete from admin_sessions where adminId=${sqlVal(adminId)}${exceptHash ? ` and tokenHash<>${sqlVal(exceptHash)}` : ''}`);
}
function countAdminSessions(adminId) {
  if (memDB) return admMem.sessions.filter(s => s.adminId === adminId && s.expiresAt > now()).length;
  const r = db(`select count(*) as c from admin_sessions where adminId=${sqlVal(adminId)} and expiresAt>${now()}`); return r[0]?.c || 0;
}
function pruneAdminSessions() {
  const t = now();
  if (memDB) { admMem.sessions = admMem.sessions.filter(s => s.expiresAt > t); }
  else { try { db(`delete from admin_sessions where expiresAt<${t}`); } catch (e) { /* table may not exist yet */ } }
  for (const [k, v] of ipAttempts) if (t - v.windowStart > 900000) ipAttempts.delete(k);
}
function admAudit(actor, action, targetId, targetUsername, ip, details) {
  const rec = { id: uuid(), time: now(), actorId: actor?.id || null, actorUsername: actor?.username || 'system', action, targetId: targetId || null, targetUsername: targetUsername || null, ip: ip || null, details: String(details || '').slice(0, 300) };
  if (memDB) { admMem.audit.push(rec); if (admMem.audit.length > 5000) admMem.audit.splice(0, admMem.audit.length - 5000); return rec; }
  try { db(`insert into audit_logs(id,time,actorId,actorUsername,action,targetId,targetUsername,ip,details) values(${sqlVal(rec.id)},${sqlVal(rec.time)},${sqlVal(rec.actorId)},${sqlVal(rec.actorUsername)},${sqlVal(rec.action)},${sqlVal(rec.targetId)},${sqlVal(rec.targetUsername)},${sqlVal(rec.ip)},${sqlVal(rec.details)})`); } catch (e) { console.error('audit write failed:', e.message); }
  return rec;
}
function listAudit() {
  const rows = memDB ? [...admMem.audit].sort((a, b) => b.time - a.time) : db('select * from audit_logs order by time desc limit 1000');
  return rows;
}
function addReportNote(rec) {
  if (memDB) { admMem.notes.push({ ...rec }); return; }
  db(`insert into report_notes(id,reportId,adminId,username,time,text) values(${sqlVal(rec.id)},${sqlVal(rec.reportId)},${sqlVal(rec.adminId)},${sqlVal(rec.username)},${sqlVal(rec.time)},${sqlVal(rec.text)})`);
}
function notesForReport(id) {
  return memDB ? admMem.notes.filter(n => n.reportId === id) : db(`select * from report_notes where reportId=${sqlVal(id)} order by time asc`);
}
function getSetting(k) {
  if (memDB) return admMem.settings[k] !== undefined ? admMem.settings[k] : (k === 'brand' ? brand : '');
  try { const r = db(`select value from settings where key=${sqlVal(k)}`); return r[0]?.value ?? (k === 'brand' ? brand : ''); } catch (e) { return k === 'brand' ? brand : ''; }
}
function setSetting(k, v) {
  if (memDB) { admMem.settings[k] = v; return; }
  db(`insert into settings(key,value) values(${sqlVal(k)},${sqlVal(v)}) on conflict(key) do update set value=excluded.value`);
}
function brandNow() { return getSetting('brand') || brand; }

/* ---- password hashing: Argon2id primary, scrypt fallback ---- */
async function hashPassword(pw) {
  if (argon2) return argon2.hash(pw, { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 });
  const salt = admRandomBytes(16), d = scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$16384$8$1$${salt.toString('base64')}$${d.toString('base64')}`;
}
async function verifyPassword(pw, stored) {
  try {
    if (!stored || typeof pw !== 'string') return false;
    if (stored.startsWith('scrypt$')) {
      const [_, n, r, p, saltB64, hashB64] = stored.split('$');
      const expected = Buffer.from(hashB64, 'base64'), d = scryptSync(pw, Buffer.from(saltB64, 'base64'), expected.length, { N: +n, r: +r, p: +p });
      return d.length === expected.length && admTimingSafeEqual(d, expected);
    }
    if (argon2) return await argon2.verify(stored, pw);
    return false;
  } catch (e) { return false; }
}
function validateUsername(u) { return typeof u === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{2,31}$/.test(u); }
function passwordError(pw, username) {
  if (typeof pw !== 'string' || pw.length < 12) return 'Password must be at least 12 characters.';
  if (pw.length > 128) return 'Password is too long.';
  if (username && pw.toLowerCase() === String(username).toLowerCase()) return 'Password must differ from your username.';
  return null;
}
function genTempPassword() {
  const up = 'ABCDEFGHJKLMNPQRSTUVWXYZ', lo = 'abcdefghijkmnpqrstuvwxyz', di = '23456789', sy = '!@#$%^&*', all = up + lo + di + sy;
  const pick = s => s[admRandomBytes(1)[0] % s.length];
  const chars = [pick(up), pick(lo), pick(di), pick(sy)];
  while (chars.length < 16) chars.push(pick(all));
  for (let i = chars.length - 1; i > 0; i--) { const j = admRandomBytes(1)[0] % (i + 1); [chars[i], chars[j]] = [chars[j], chars[i]]; }
  return chars.join('');
}

/* ---- bootstrap: exactly one initial Super Admin, only when none exists ---- */
async function bootstrapAdmin() {
  try {
    const admins = admAllAdmins();
    if (admins.some(a => a.role === 'SUPER_ADMIN')) return;
    if (process.env.ADMIN_SETUP_SECRET) { if (process.env.ADMIN_SETUP_SECRET.length < 16) console.warn('ADMIN_SETUP_SECRET is shorter than 16 characters; use a long random secret.'); console.log('First-run setup pending: complete setup at /admin (env bootstrap skipped).'); return; }
    const u = (process.env.ADMIN_BOOTSTRAP_USERNAME || '').trim(), p = process.env.ADMIN_BOOTSTRAP_PASSWORD || '';
    if (!u || !p) { console.log('Admin bootstrap skipped: ADMIN_BOOTSTRAP_USERNAME / ADMIN_BOOTSTRAP_PASSWORD not set. No admin accounts exist.'); return; }
    if (!validateUsername(u)) { console.error('Admin bootstrap skipped: ADMIN_BOOTSTRAP_USERNAME is invalid.'); return; }
    const rec = { id: uuid(), username: u, passwordHash: await hashPassword(p), role: 'SUPER_ADMIN', active: 1, mustChangePassword: 1, createdAt: now(), createdBy: null, lastLoginAt: 0, failedLogins: 0, lockedUntil: 0 };
    insertAdmin(rec);
    admAudit(null, 'bootstrap_super_admin_created', rec.id, u, null, 'Initial Super Admin created from environment (temporary password, change required on first login)');
    console.log('Initial Super Admin bootstrapped:', u);
  } catch (e) { console.error('Admin bootstrap failed:', e.message); }
}
const admReady = bootstrapAdmin();

/* ---- session / CSRF helpers ---- */
function adminCookieToken(req) { const m = (req.headers.cookie || '').match(/(?:^|; )admin_session=([^;]+)/); return m ? m[1] : null; }
function loadAdminSession(req) {
  const t = adminCookieToken(req); if (!t) return null;
  const tokenHash = sha256hex(t), sess = getAdminSession(tokenHash);
  if (!sess) return null;
  if (sess.expiresAt < now()) { deleteAdminSession(tokenHash); return null; }
  const admin = getAdminById(sess.adminId);
  if (!admin || !admin.active) { deleteAdminSession(tokenHash); return null; }
  return { admin, sess, tokenHash };
}
function setAdminCookies(req, res, token, csrf) {
  const secure = isSecureReq(req);
  res.cookie('admin_session', token, { httpOnly: true, sameSite: 'lax', secure, path: '/', maxAge: 8 * 3600 * 1000 });
  res.cookie('admin_csrf', csrf, { httpOnly: false, sameSite: 'lax', secure, path: '/', maxAge: 8 * 3600 * 1000 });
}
function clearAdminCookies(req, res) {
  const secure = isSecureReq(req);
  res.clearCookie('admin_session', { httpOnly: true, sameSite: 'lax', secure, path: '/' });
  res.clearCookie('admin_csrf', { httpOnly: false, sameSite: 'lax', secure, path: '/' });
}
function rotateCsrf(req, res) {
  const csrf = newAdmToken();
  updateSessionCsrf(req.admTokenHash, sha256hex(csrf));
  res.cookie('admin_csrf', csrf, { httpOnly: false, sameSite: 'lax', secure: isSecureReq(req), path: '/', maxAge: 8 * 3600 * 1000 });
  return csrf;
}
function admOriginOk(req) { const o = req.headers.origin; if (!o) return true; try { return new URL(o).host === req.headers.host; } catch (e) { return false; } }
function ipLocked(ip) { const e = ipAttempts.get(ip); return !!(e && e.count >= 20 && now() - e.windowStart < 900000); }
function recordIpFail(ip) { const t = now(), e = ipAttempts.get(ip); if (!e || t - e.windowStart > 900000) ipAttempts.set(ip, { count: 1, windowStart: t }); else e.count++; }

async function admAuth(req, res, next) {
  await admReady;
  const loaded = loadAdminSession(req);
  if (!loaded) return res.status(401).json({ error: 'unauthorized', message: 'Please sign in.' });
  req.admin = loaded.admin; req.admSession = loaded.sess; req.admTokenHash = loaded.tokenHash;
  next();
}
function admChanged(req, res, next) {
  if (req.admin.mustChangePassword) return res.status(403).json({ error: 'password_change_required', message: 'You must change your temporary password before using the Admin Panel.' });
  next();
}
function admPerm(perm) {
  return (req, res, next) => {
    if (canDo(req.admin, perm)) return next();
    admAudit(req.admin, 'permission_denied', null, null, reqIp(req), perm);
    return res.status(403).json({ error: 'forbidden', message: 'You do not have permission to perform this action.' });
  };
}
function admSuperOnly(req, res, next) {
  if (req.admin.role === 'SUPER_ADMIN') return next();
  admAudit(req.admin, 'permission_denied', null, null, reqIp(req), 'team/settings/audit require SUPER_ADMIN');
  return res.status(403).json({ error: 'forbidden', message: 'Only the Super Admin can perform this action.' });
}
function admCsrf(req, res, next) {
  const tok = req.headers['x-csrf-token'];
  if (!tok || sha256hex(String(tok)) !== req.admSession.csrfHash) return res.status(403).json({ error: 'csrf_failed', message: 'Security check failed. Refresh the page and try again.' });
  next();
}
function liveCounts() {
  const a = active();
  return { online: a.length, rooms: a.filter(x => x.r?.players[0] === x).length, waiting: a.filter(x => x.q).length, games: a.filter(x => x.r?.g && x.r.players[0] === x).length };
}

/* ---- routes ---- */
app.use('/api/admin', (req, res, next) => admOriginOk(req) ? next() : res.status(403).json({ error: 'bad_origin', message: 'Request origin not allowed.' }));
app.use('/api/admin', require('express').json({ limit: '2kb' }));


/* ---- first-run setup (username-only step, then credentials; gated by one-time ADMIN_SETUP_SECRET) ---- */
const setupAttempts = new Map();
function setupLocked(ip) { const e = setupAttempts.get(ip); return !!(e && e.count >= 10 && now() - e.windowStart < 900000); }
function recordSetupFail(ip) { const t = now(), e = setupAttempts.get(ip); if (!e || t - e.windowStart > 900000) setupAttempts.set(ip, { count: 1, windowStart: t }); else e.count++; }
function defaultAdminUsername() { return (process.env.ADMIN_DEFAULT_USERNAME || 'superadmin').trim(); }
function adminInitialized() { return admAllAdmins().some(a => a.role === 'SUPER_ADMIN') || getSetting('setup_initialized') === '1'; }
function setupSecretOk(given) { const exp = process.env.ADMIN_SETUP_SECRET || ''; if (!exp || !given) return false; return admTimingSafeEqual(Buffer.from(sha256hex(given)), Buffer.from(sha256hex(exp))); }
function setupUnavailable(res) { return res.status(503).json({ error: 'setup_not_configured', message: 'First-run setup is not enabled on this deployment. Set ADMIN_SETUP_SECRET in the server environment.' }); }
function setupDone(res) { return res.status(409).json({ error: 'setup_already_completed', message: 'Administrator setup is already complete. Please sign in.' }); }
app.get('/api/admin/setup/status', async (req, res) => { await admReady; const needs = !adminInitialized(); res.json({ needsSetup: needs, setupAvailable: needs && !!process.env.ADMIN_SETUP_SECRET }); });
app.post('/api/admin/setup/check', async (req, res) => {
  await admReady; const ip = reqIp(req);
  if (adminInitialized()) return setupDone(res);
  if (!process.env.ADMIN_SETUP_SECRET) return setupUnavailable(res);
  if (setupLocked(ip)) return res.status(429).json({ error: 'rate_limited', message: 'Too many setup attempts. Please try again later.' });
  const u = String(req.body?.username || '').trim();
  if (u !== defaultAdminUsername()) { recordSetupFail(ip); admAudit(null, 'setup_username_failed', null, u.slice(0, 64) || null, ip, ''); return res.status(403).json({ error: 'invalid_default_username', message: 'That is not the default username for this deployment.' }); }
  res.json({ ok: true });
});
app.post('/api/admin/setup', async (req, res) => {
  await admReady; const ip = reqIp(req);
  if (adminInitialized()) return setupDone(res);
  if (!process.env.ADMIN_SETUP_SECRET) return setupUnavailable(res);
  if (setupLocked(ip)) return res.status(429).json({ error: 'rate_limited', message: 'Too many setup attempts. Please try again later.' });
  const du = String(req.body?.defaultUsername || '').trim(), secret = String(req.body?.setupSecret || '');
  if (du !== defaultAdminUsername()) { recordSetupFail(ip); admAudit(null, 'setup_failed', null, du.slice(0, 64) || null, ip, 'invalid_default_username'); return res.status(403).json({ error: 'invalid_default_username', message: 'That is not the default username for this deployment.' }); }
  if (!setupSecretOk(secret)) { recordSetupFail(ip); admAudit(null, 'setup_failed', null, du.slice(0, 64), ip, 'invalid_setup_secret'); return res.status(401).json({ error: 'invalid_setup_secret', message: 'Bootstrap authorization secret is incorrect.' }); }
  const newUsername = String(req.body?.newUsername || '').trim(), newPassword = String(req.body?.newPassword || '').slice(0, 256);
  if (!validateUsername(newUsername)) return res.status(400).json({ error: 'invalid_username', message: 'Username must be 3–32 characters: letters, numbers, . _ -' });
  if (getAdminByUsername(newUsername)) return res.status(409).json({ error: 'username_taken', message: 'That username is already in use.' });
  const perr = passwordError(newPassword, newUsername); if (perr) return res.status(400).json({ error: 'weak_password', message: perr });
  const rec = { id: uuid(), username: newUsername, passwordHash: await hashPassword(newPassword), role: 'SUPER_ADMIN', active: 1, mustChangePassword: 0, createdAt: now(), createdBy: null, lastLoginAt: now(), failedLogins: 0, lockedUntil: 0 };
  insertAdmin(rec);
  setSetting('setup_initialized', '1'); // permanently invalidates first-run setup + bootstrap authorization
  const token = newAdmToken(), csrf = newAdmToken();
  createAdminSession({ tokenHash: sha256hex(token), adminId: rec.id, csrfHash: sha256hex(csrf), expiresAt: now() + 8 * 3600 * 1000, createdAt: now(), ip, userAgent: String(req.headers['user-agent'] || '').slice(0, 160) });
  setAdminCookies(req, res, token, csrf);
  admAudit(rec, 'setup_completed', rec.id, newUsername, ip, 'Initial Super Admin created via first-run setup; bootstrap permanently disabled');
  res.status(201).json({ admin: publicAdmin(rec), csrfToken: csrf });
});

app.post('/api/admin/login', async (req, res) => {
  await admReady;
  const ip = reqIp(req), username = String(req.body?.username || '').trim().slice(0, 64), password = String(req.body?.password || '').slice(0, 256);
  const fail = msg => res.status(401).json({ error: 'invalid_credentials', message: msg || 'Invalid username or password.' });
  if (!username || !password) return fail();
  if (ipLocked(ip)) { admAudit(null, 'login_rate_limited', null, username, ip, 'Too many attempts from IP'); return res.status(429).json({ error: 'rate_limited', message: 'Too many failed attempts. Please try again later.' }); }
  const admin = getAdminByUsername(username);
  if (admin && admin.lockedUntil > now()) {
    admAudit(admin, 'login_locked', admin.id, admin.username, ip, 'Login attempted while account locked');
    return res.status(429).json({ error: 'account_locked', message: `Account temporarily locked. Try again in ${Math.max(1, Math.ceil((admin.lockedUntil - now()) / 60000))} minute(s).` });
  }
  let ok = false;
  if (admin && admin.active) ok = await verifyPassword(password, admin.passwordHash);
  else { if (!dummyHash) dummyHash = await hashPassword('timing-equalization-dummy-password'); await verifyPassword(password, dummyHash); }
  if (!ok) {
    recordIpFail(ip);
    admAudit(admin, 'login_failed', admin?.id || null, username, ip, admin && !admin.active ? 'Inactive account' : 'Invalid password');
    if (admin) {
      let f = (admin.failedLogins || 0) + 1, locked = 0;
      if (f >= 5) { locked = now() + 15 * 60 * 1000; f = 0; admAudit(admin, 'login_locked', admin.id, admin.username, ip, 'Locked 15 minutes after 5 failed attempts'); }
      updateAdmin(admin.id, { failedLogins: f, lockedUntil: locked });
    }
    return fail();
  }
  updateAdmin(admin.id, { failedLogins: 0, lockedUntil: 0, lastLoginAt: now() });
  const token = newAdmToken(), csrf = newAdmToken();
  createAdminSession({ tokenHash: sha256hex(token), adminId: admin.id, csrfHash: sha256hex(csrf), expiresAt: now() + 8 * 3600 * 1000, createdAt: now(), ip, userAgent: String(req.headers['user-agent'] || '').slice(0, 160) });
  setAdminCookies(req, res, token, csrf);
  admAudit(admin, 'login_success', admin.id, admin.username, ip, '');
  res.json({ admin: publicAdmin({ ...admin, lastLoginAt: now() }), csrfToken: csrf });
});

app.get('/api/admin/me', async (req, res) => {
  await admReady;
  const loaded = loadAdminSession(req);
  if (!loaded) return res.status(401).json({ authenticated: false });
  req.admin = loaded.admin; req.admSession = loaded.sess; req.admTokenHash = loaded.tokenHash;
  const csrf = rotateCsrf(req, res);
  res.json({ authenticated: true, admin: publicAdmin(loaded.admin), perms: ROLE_PERMS[loaded.admin.role] || [], csrfToken: csrf });
});

app.post('/api/admin/logout', admAuth, admCsrf, (req, res) => {
  admAudit(req.admin, 'logout', req.admin.id, req.admin.username, reqIp(req), '');
  deleteAdminSession(req.admTokenHash);
  clearAdminCookies(req, res);
  res.json({ ok: true });
});

app.post('/api/admin/change-password', admAuth, admCsrf, async (req, res) => {
  const current = String(req.body?.currentPassword || '').slice(0, 256), nextPw = String(req.body?.newPassword || '').slice(0, 256);
  const admin = req.admin, wasTemp = !!admin.mustChangePassword;
  if (!(await verifyPassword(current, admin.passwordHash))) { admAudit(admin, 'login_failed', admin.id, admin.username, reqIp(req), 'Password change: wrong current password'); return res.status(401).json({ error: 'invalid_current_password', message: 'Current password is incorrect.' }); }
  const err = passwordError(nextPw, admin.username); if (err) return res.status(400).json({ error: 'weak_password', message: err });
  if (await verifyPassword(nextPw, admin.passwordHash)) return res.status(400).json({ error: 'same_password', message: 'New password must differ from your current password.' });
  updateAdmin(admin.id, { passwordHash: await hashPassword(nextPw), mustChangePassword: 0 });
  deleteAdminSessions(admin.id, req.admTokenHash);
  admAudit(admin, 'password_change', admin.id, admin.username, reqIp(req), wasTemp ? 'First-login mandatory change completed' : 'Password changed');
  const fresh = getAdminById(admin.id), csrf = rotateCsrf(req, res);
  res.json({ admin: publicAdmin(fresh), csrfToken: csrf });
});


app.post('/api/admin/first-login/setup', admAuth, admCsrf, async (req, res) => {
  const admin = req.admin;
  if (!admin.mustChangePassword) return res.status(403).json({ error: 'not_required', message: 'Your credentials are already set. Use Change Password to update your password.' });
  const newUsername = String(req.body?.newUsername || '').trim(), newPassword = String(req.body?.newPassword || '').slice(0, 256);
  if (!validateUsername(newUsername)) return res.status(400).json({ error: 'weak_username', message: 'Username must be 3–32 characters: letters, numbers, . _ -' });
  const existing = getAdminByUsername(newUsername);
  if (existing && existing.id !== admin.id) return res.status(409).json({ error: 'username_taken', message: 'That username is already in use.' });
  const perr = passwordError(newPassword, newUsername); if (perr) return res.status(400).json({ error: 'weak_password', message: perr });
  if (await verifyPassword(newPassword, admin.passwordHash)) return res.status(400).json({ error: 'same_password', message: 'New password must differ from your temporary password.' });
  const renamed = newUsername.toLowerCase() !== String(admin.username).toLowerCase();
  updateAdmin(admin.id, { username: newUsername, passwordHash: await hashPassword(newPassword), mustChangePassword: 0 });
  deleteAdminSessions(admin.id, req.admTokenHash);
  admAudit(admin, 'first_login_credentials_set', admin.id, newUsername, reqIp(req), renamed ? 'Username changed and password set on first login' : 'Password set on first login (username kept)');
  const fresh = getAdminById(admin.id), csrf = rotateCsrf(req, res);
  res.json({ admin: publicAdmin(fresh), csrfToken: csrf });
});

app.get('/api/admin/dashboard', admAuth, admChanged, admPerm('dashboard.view'), (req, res) => {
  const reports = allReports();
  res.json({ admin: publicAdmin(req.admin), perms: ROLE_PERMS[req.admin.role] || [], counts: liveCounts(), openReports: reports.filter(r => !r.resolved).length, totalReports: reports.length });
});

app.get('/api/admin/reports', admAuth, admChanged, admPerm('reports.view'), (req, res) => {
  const rows = allReports().sort((a, b) => b.time - a.time).slice(0, 200).map(r => {
    let evidence = [];
    try { evidence = JSON.parse(r.evidence || '[]'); } catch (e) { /* keep empty */ }
    return { ...r, evidence, notes: notesForReport(r.id) };
  });
  res.json({ reports: rows });
});
app.post('/api/admin/reports/:id/notes', admAuth, admChanged, admPerm('reports.notes'), admCsrf, (req, res) => {
  const report = allReports().find(r => r.id === req.params.id);
  if (!report) return res.status(404).json({ error: 'not_found', message: 'Report not found.' });
  const text = String(req.body?.text || '').trim().slice(0, 1000);
  if (!text) return res.status(400).json({ error: 'empty_note', message: 'Note text is required.' });
  const note = { id: uuid(), reportId: report.id, adminId: req.admin.id, username: req.admin.username, time: now(), text };
  addReportNote(note);
  admAudit(req.admin, 'report_note_added', report.id, report.target, reqIp(req), text.slice(0, 120));
  res.status(201).json({ note });
});
app.post('/api/admin/reports/:id/resolve', admAuth, admChanged, admPerm('reports.resolve'), admCsrf, (req, res) => {
  const report = allReports().find(r => r.id === req.params.id);
  if (!report) return res.status(404).json({ error: 'not_found', message: 'Report not found.' });
  resolveReport(report.id);
  admAudit(req.admin, 'report_resolved', report.id, report.target, reqIp(req), '');
  res.json({ ok: true });
});

app.get('/api/admin/users', admAuth, admChanged, admPerm('users.view'), (req, res) => {
  const users = [...S.values()].map(p => ({ id: p.id, born: p.born, online: !!online(p), banned: !!p.ban, banUntil: p.banUntil || 0, warns: p.warns || 0, inRoom: !!p.r, waiting: !!p.q }));
  res.json({ users });
});
app.post('/api/admin/users/:id/warn', admAuth, admChanged, admPerm('users.warn'), admCsrf, (req, res) => {
  const p = [...S.values()].find(x => x.id === req.params.id);
  if (!p) return res.status(404).json({ error: 'not_found', message: 'Session not found.' });
  const reason = String(req.body?.reason || '').trim().slice(0, 300);
  if (!reason) return res.status(400).json({ error: 'reason_required', message: 'A warning reason is required.' });
  p.warns = (p.warns || 0) + 1;
  p.s?.emit('notice', 'Moderator warning: ' + reason);
  admAudit(req.admin, 'user_warned', p.id, null, reqIp(req), reason);
  res.json({ ok: true, warns: p.warns });
});
app.post('/api/admin/users/:id/ban', admAuth, admChanged, admPerm('users.ban'), admCsrf, (req, res) => {
  const p = [...S.values()].find(x => x.id === req.params.id);
  if (!p) return res.status(404).json({ error: 'not_found', message: 'Session not found.' });
  const reason = String(req.body?.reason || '').trim().slice(0, 300);
  let minutes = Math.trunc(Number(req.body?.minutes || 0)); if (!Number.isFinite(minutes) || minutes < 0) minutes = 0; minutes = Math.min(minutes, 10080);
  p.ban = true; p.banUntil = minutes ? now() + minutes * 60000 : 0; p.q = null;
  if (p.r) end(p.r); send(p);
  admAudit(req.admin, 'user_banned', p.id, null, reqIp(req), `${reason}${minutes ? ` (${minutes} min)` : ' (permanent for session)'}`);
  res.json({ ok: true, banned: true, banUntil: p.banUntil });
});
app.post('/api/admin/users/:id/unban', admAuth, admChanged, admPerm('users.ban'), admCsrf, (req, res) => {
  const p = [...S.values()].find(x => x.id === req.params.id);
  if (!p) return res.status(404).json({ error: 'not_found', message: 'Session not found.' });
  p.ban = false; p.banUntil = 0; send(p);
  admAudit(req.admin, 'user_unbanned', p.id, null, reqIp(req), '');
  res.json({ ok: true, banned: false });
});

app.get('/api/admin/team', admAuth, admChanged, admSuperOnly, (req, res) => {
  const q = String(req.query.search || '').toLowerCase().trim(), st = String(req.query.status || 'all');
  let rows = admAllAdmins().filter(a => a.role === 'MODERATOR');
  if (q) rows = rows.filter(a => a.username.toLowerCase().includes(q));
  if (st === 'active') rows = rows.filter(a => a.active); else if (st === 'inactive') rows = rows.filter(a => !a.active);
  rows.sort((a, b) => b.createdAt - a.createdAt);
  res.json({ moderators: rows.map(a => ({ ...publicAdmin(a), sessionCount: countAdminSessions(a.id) })) });
});
app.post('/api/admin/team', admAuth, admChanged, admSuperOnly, admCsrf, async (req, res) => {
  if (req.body?.role && req.body.role !== 'MODERATOR') return res.status(400).json({ error: 'invalid_role', message: 'Only MODERATOR accounts can be created here.' });
  const username = String(req.body?.username || '').trim();
  if (!validateUsername(username)) return res.status(400).json({ error: 'invalid_username', message: 'Username must be 3–32 characters: letters, numbers, . _ -' });
  if (getAdminByUsername(username)) return res.status(409).json({ error: 'username_taken', message: 'That username is already in use.' });
  let temp = String(req.body?.password || '');
  if (temp) { const e = passwordError(temp, username); if (e) return res.status(400).json({ error: 'weak_password', message: e }); }
  else temp = genTempPassword();
  const rec = { id: uuid(), username, passwordHash: await hashPassword(temp), role: 'MODERATOR', active: req.body?.active === false ? 0 : 1, mustChangePassword: 1, createdAt: now(), createdBy: req.admin.id, lastLoginAt: 0, failedLogins: 0, lockedUntil: 0 };
  insertAdmin(rec);
  admAudit(req.admin, 'moderator_created', rec.id, username, reqIp(req), 'Temporary password issued; change required on first login');
  res.status(201).json({ moderator: publicAdmin(rec), tempPassword: temp });
});
function moderatorTarget(req, res) {
  const t = getAdminById(req.params.id);
  if (!t) { res.status(404).json({ error: 'not_found', message: 'Moderator not found.' }); return null; }
  if (t.role === 'SUPER_ADMIN') { res.status(403).json({ error: 'forbidden', message: 'The Super Admin account cannot be managed here.' }); return null; }
  return t;
}
app.patch('/api/admin/team/:id', admAuth, admChanged, admSuperOnly, admCsrf, (req, res) => {
  const t = moderatorTarget(req, res); if (!t) return;
  if (typeof req.body?.active !== 'boolean') return res.status(400).json({ error: 'active_required', message: 'Provide active: true or false.' });
  updateAdmin(t.id, { active: req.body.active ? 1 : 0 });
  if (!req.body.active) deleteAdminSessions(t.id);
  admAudit(req.admin, req.body.active ? 'moderator_activated' : 'moderator_deactivated', t.id, t.username, reqIp(req), '');
  res.json({ moderator: publicAdmin(getAdminById(t.id)) });
});
app.delete('/api/admin/team/:id', admAuth, admChanged, admSuperOnly, admCsrf, (req, res) => {
  const t = moderatorTarget(req, res); if (!t) return;
  if (t.id === req.admin.id) return res.status(400).json({ error: 'cannot_delete_self', message: 'You cannot delete your own account.' });
  deleteAdmin(t.id);
  admAudit(req.admin, 'moderator_deleted', t.id, t.username, reqIp(req), '');
  res.json({ ok: true });
});
app.post('/api/admin/team/:id/reset-password', admAuth, admChanged, admSuperOnly, admCsrf, async (req, res) => {
  const t = moderatorTarget(req, res); if (!t) return;
  let temp = String(req.body?.password || '');
  if (temp) { const e = passwordError(temp, t.username); if (e) return res.status(400).json({ error: 'weak_password', message: e }); }
  else temp = genTempPassword();
  updateAdmin(t.id, { passwordHash: await hashPassword(temp), mustChangePassword: 1, failedLogins: 0, lockedUntil: 0 });
  deleteAdminSessions(t.id);
  admAudit(req.admin, 'password_reset', t.id, t.username, reqIp(req), 'Reset by Super Admin; change required on next login');
  res.json({ moderator: publicAdmin(getAdminById(t.id)), tempPassword: temp });
});
app.post('/api/admin/team/:id/revoke-sessions', admAuth, admChanged, admSuperOnly, admCsrf, (req, res) => {
  const t = moderatorTarget(req, res); if (!t) return;
  deleteAdminSessions(t.id);
  admAudit(req.admin, 'sessions_revoked', t.id, t.username, reqIp(req), '');
  res.json({ ok: true });
});
app.get('/api/admin/team/:id/activity', admAuth, admChanged, admSuperOnly, (req, res) => {
  const t = getAdminById(req.params.id);
  if (!t) return res.status(404).json({ error: 'not_found', message: 'Account not found.' });
  res.json({ username: t.username, activity: listAudit().filter(r => r.actorId === t.id || r.targetId === t.id).slice(0, 200) });
});

app.get('/api/admin/audit', admAuth, admChanged, admSuperOnly, (req, res) => {
  const action = String(req.query.action || '').trim(), limit = Math.min(Math.max(parseInt(req.query.limit || '200', 10) || 200, 1), 500);
  let rows = listAudit();
  if (action) rows = rows.filter(r => r.action.includes(action) || r.actorUsername?.includes(action) || r.targetUsername?.includes(action));
  res.json({ audit: rows.slice(0, limit) });
});
app.get('/api/admin/audit/mine', admAuth, admChanged, (req, res) => {
  res.json({ audit: listAudit().filter(r => r.actorId === req.admin.id).slice(0, 200) });
});

app.get('/api/admin/analytics', admAuth, admChanged, admPerm('analytics.view'), (req, res) => {
  const reports = allReports(), byReason = {}, byGame = {};
  for (const r of reports) { const k = String(r.reason || 'Other').split(':')[0].trim() || 'Other'; byReason[k] = (byReason[k] || 0) + 1; }
  const seenRooms = new Set();
  for (const p of S.values()) if (p.r?.g && !seenRooms.has(p.r.id)) { seenRooms.add(p.r.id); const n = names[p.r.g.id] || 'Game'; byGame[n] = (byGame[n] || 0) + 1; }
  res.json({ counts: liveCounts(), totalReports: reports.length, openReports: reports.filter(r => !r.resolved).length, reportsByReason: byReason, activeGames: byGame, knownSessions: S.size });
});

app.get('/api/admin/settings', admAuth, admChanged, admSuperOnly, (req, res) => {
  res.json({ brand: getSetting('brand'), announcement: getSetting('announcement'), secureCookies: isSecureReq(req), trustRegion: process.env.TRUST_REGION === 'yes', persistence: memDB ? 'memory (temporary — set a database store for production)' : 'SQLite database', superAdminExists: admAllAdmins().some(a => a.role === 'SUPER_ADMIN') });
});
app.put('/api/admin/settings', admAuth, admChanged, admSuperOnly, admCsrf, (req, res) => {
  const brandName = String(req.body?.brand ?? getSetting('brand')).trim().slice(0, 40);
  const announcement = String(req.body?.announcement ?? getSetting('announcement')).trim().slice(0, 200);
  if (!brandName) return res.status(400).json({ error: 'brand_required', message: 'Brand name cannot be empty.' });
  setSetting('brand', brandName); setSetting('announcement', announcement);
  admAudit(req.admin, 'settings_changed', null, null, reqIp(req), `brand=${brandName}`);
  res.json({ brand: brandName, announcement });
});
/* ================= end admin system ================= */

setInterval(()=>{pruneAdminSessions();pruneReports(now()-604800000)},60000);if(require.main===module)http.listen(process.env.PORT||3000,'0.0.0.0');module.exports=http;
