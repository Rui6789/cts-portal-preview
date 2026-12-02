const encoder = new TextEncoder();
const lifetime = 86400;

export class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function hex(bytes) {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

function randomToken() {
  return hex(crypto.getRandomValues(new Uint8Array(32)));
}

function equal(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string' || left.length !== right.length) return false;
  let difference = 0;
  for (let i = 0; i < left.length; i++) difference |= left.charCodeAt(i) ^ right.charCodeAt(i);
  return difference === 0;
}

export async function hashPassword(password, salt = randomToken()) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: encoder.encode(salt), iterations: 100000 }, key, 256,
  );
  return 'pbkdf2-sha256:' + salt + ':' + hex(new Uint8Array(bits));
}

export async function checkPassword(password, stored) {
  if (typeof password !== 'string' || password.length < 1 || password.length > 1024) return false;
  const salt = /^pbkdf2-sha256:([a-f0-9]{64}):[a-f0-9]{64}$/.exec(stored ?? '')?.[1];
  return salt ? equal(await hashPassword(password, salt), stored) : false;
}

async function sessionId(token) {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(token))));
}

export function json(body, status = 200, cookie) {
  const headers = {
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  };
  if (cookie !== undefined) {
    headers['Set-Cookie'] = '__Host-cts=' + cookie + '; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=' + (cookie ? lifetime : 0);
  }
  return Response.json(body, { status, headers });
}

export async function readSession(request, db) {
  const token = /(?:^|;\s*)__Host-cts=([a-f0-9]{64})(?:;|$)/.exec(request.headers.get('Cookie') ?? '')?.[1];
  if (!token) return null;
  return db.prepare(
    'SELECT s.*, u.username FROM sessions s LEFT JOIN users u ON s.user_id=u.id AND u.active=1 WHERE s.id=? AND s.expires>? AND (s.user_id IS NULL OR u.id IS NOT NULL)',
  ).bind(await sessionId(token), Date.now() / 1000).first();
}

export function requireMutation(request, session) {
  if (request.headers.get('Origin') !== new URL(request.url).origin || !session
      || !equal(request.headers.get('X-CSRF-Token'), session.csrf)) {
    throw new RequestError(403, 'Invalid request origin or session token');
  }
}

function sessionBody(session) {
  return {
    admin: Boolean(session.admin),
    authenticated: Boolean(session.admin || session.username),
    username: session.admin ? '管理员' : session.username ?? null,
    csrf: session.csrf,
  };
}

async function rotateSession(db, previous, admin = 0, userId = null) {
  const token = randomToken();
  const csrf = randomToken();
  const now = Date.now() / 1000;
  const operations = [
    db.prepare('DELETE FROM sessions WHERE expires<=?').bind(now),
    db.prepare('INSERT INTO sessions(id,csrf,admin,expires,user_id) VALUES (?,?,?,?,?)')
      .bind(await sessionId(token), csrf, admin, now + lifetime, userId),
  ];
  if (previous) operations.push(db.prepare('DELETE FROM sessions WHERE id=?').bind(previous.id));
  await db.batch(operations);
  return { token, csrf };
}

export async function sessionResponse(db, session) {
  if (session) return json(sessionBody(session));
  const { token, csrf } = await rotateSession(db, null);
  return json(sessionBody({ csrf }), 200, token);
}

async function limitLogin(request, db, administrator) {
  const now = Math.floor(Date.now() / 1000);
  const scope = administrator ? 'admin-login' : 'user-login';
  const key = scope + ':' + (request.headers.get('CF-Connecting-IP') ?? 'local');
  const row = await db.prepare(`
    INSERT INTO limits(key,count,reset) VALUES (?,1,?)
    ON CONFLICT(key) DO UPDATE SET count=CASE WHEN reset<=? THEN 1 ELSE count+1 END,
      reset=CASE WHEN reset<=? THEN excluded.reset ELSE reset END
    RETURNING count
  `).bind(key, now + 300, now, now).first();
  if (row.count > 12) throw new RequestError(429, 'Too many login attempts');
}

export async function readJson(request) {
  let data;
  try {
    data = await request.json();
  } catch {
    throw new RequestError(400, 'Invalid JSON');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new RequestError(400, 'Expected a JSON object');
  return data;
}

export async function login(request, env, session, administrator) {
  requireMutation(request, session);
  await limitLogin(request, env.DB, administrator);
  const { username, password } = await readJson(request);
  const user = !administrator && typeof username === 'string'
    ? await env.DB.prepare('SELECT id,username,password FROM users WHERE username=? AND active=1').bind(username.trim()).first()
    : null;
  const stored = administrator
    ? (await env.DB.prepare("SELECT value FROM settings WHERE key='admin_password'").first())?.value ?? env.ADMIN_PASSWORD_HASH
    : user?.password;
  const configuredSecret = env.ADMIN_PASSWORD;
  if (administrator && !stored && (typeof configuredSecret !== 'string' || configuredSecret.length < 12)) {
    throw new RequestError(503, '管理员密码尚未配置，请检查 Cloudflare 生产环境的 ADMIN_PASSWORD 密钥。');
  }
  const canUseSecret = administrator && !stored && typeof configuredSecret === 'string'
    && configuredSecret.length >= 12 && typeof password === 'string' && password.length <= 1024;
  const valid = canUseSecret
    ? equal(await sessionId(password), await sessionId(configuredSecret))
    : await checkPassword(password, stored);
  if (!valid) throw new RequestError(401, 'Invalid username or password');
  const { token, csrf } = await rotateSession(env.DB, session, administrator ? 1 : 0, user?.id);
  return json({ ok: true, ...sessionBody({ admin: administrator, username: user?.username, csrf }) }, 200, token);
}

export async function logout(db, session) {
  await db.prepare('DELETE FROM sessions WHERE id=?').bind(session.id).run();
  return json({ ok: true }, 200, '');
}
