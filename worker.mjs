import { createTool, publishedToolRoute } from './worker-tools.mjs';
import initialSchema from './migrations/0001_initial.sql';
import {
  RequestError, json, readSession, requireMutation, sessionResponse, login, logout,
  readJson, hashPassword,
} from './worker-auth.mjs';

const initialized = new WeakMap();

function initializeDatabase(db) {
  if (!initialized.has(db)) {
    const statements = initialSchema.replace(/^--.*$/gm, '').split(';')
      .map(statement => statement.trim()).filter(Boolean);
    const result = db.batch(statements.map(statement => db.prepare(statement)))
      .catch(error => {
        initialized.delete(db);
        throw error;
      });
    initialized.set(db, result);
  }
  return initialized.get(db);
}

function serializeTool(row) {
  const { password, file, auth_version, ...tool } = row;
  return {
    ...tool,
    published: Boolean(tool.published),
    protected: Boolean(password),
    has_app: Boolean(file),
    tags: JSON.parse(tool.tags),
  };
}

async function tools(db, condition, values = []) {
  const { results } = await db.prepare(
    'SELECT * FROM tools ' + condition + ' ORDER BY sort_order,title,id',
  ).bind(...values).all();
  return json({ tools: results.map(serializeTool) });
}

function validatePassword(value) {
  if (typeof value !== 'string' || value.length < 12 || value.length > 1024) {
    throw new RequestError(400, '密码须为 12–1024 个字符');
  }
}

async function users(request, db, session, id) {
  if (request.method === 'GET' && !id) {
    const { results } = await db.prepare('SELECT id, username, active, created_at FROM users ORDER BY created_at DESC').all();
    return json({ users: results.map(row => ({ ...row, active: Boolean(row.active) })) });
  }
  const data = await readJson(request);
  if (request.method === 'POST' && !id) {
    const username = typeof data.username === 'string' ? data.username.trim() : '';
    if (!/^[A-Za-z0-9_.-]{3,32}$/.test(username)) throw new RequestError(400, '用户名格式无效');
    validatePassword(data.password);
    const userId = crypto.randomUUID();
    const { meta } = await db.prepare(
      'INSERT INTO users(id,username,password,created_at,created_by) VALUES (?,?,?,?,?) ON CONFLICT(username) DO NOTHING',
    ).bind(userId, username, await hashPassword(data.password), new Date().toISOString(), session.id).run();
    if (!meta.changes) throw new RequestError(409, '用户名已存在');
    return json({ user: { id: userId, username, active: true } }, 201);
  }
  if (request.method === 'PATCH' && id) {
    const row = await db.prepare('SELECT id FROM users WHERE id=?').bind(id).first();
    if (!row) throw new RequestError(404, 'User not found');
    const updates = [];
    if (typeof data.active === 'boolean') {
      updates.push(db.prepare('UPDATE users SET active=? WHERE id=?').bind(Number(data.active), id));
    }
    if ('password' in data) {
      validatePassword(data.password);
      updates.push(db.prepare('UPDATE users SET password=? WHERE id=?').bind(await hashPassword(data.password), id));
    }
    if (data.active === false || 'password' in data) {
      updates.push(db.prepare('DELETE FROM sessions WHERE user_id=?').bind(id));
    }
    if (updates.length) await db.batch(updates);
    return json({ ok: true });
  }
  throw new RequestError(405, 'Method not allowed');
}

async function api(request, env, path) {
  if (!env.DB) throw new RequestError(503, 'Portal database is unavailable');
  const db = env.DB;
  await initializeDatabase(db);
  if (request.method === 'GET' && path === '/healthz') {
    const loginConfigured = Boolean(env.ADMIN_PASSWORD_HASH || env.ADMIN_PASSWORD?.length >= 12);
    const adminSecretStatus = loginConfigured ? 'ready'
      : env.ADMIN_PASSWORD === undefined ? 'missing' : 'invalid';
    return json({ ok: true, loginConfigured, adminSecretStatus });
  }
  const method = request.method;
  if (method === 'GET' && path === '/api/tools') {
    return tools(db, "WHERE published=1 AND review_status='approved'");
  }
  const session = await readSession(request, db);
  if (method === 'GET' && path === '/api/session') return sessionResponse(db, session);
  if (method === 'POST' && path === '/api/admin/login') return login(request, env, session, true);
  if (method === 'POST' && path === '/api/user/login') return login(request, env, session, false);
  if (method !== 'GET') requireMutation(request, session);
  if (path.startsWith('/api/admin/') && !session?.admin) throw new RequestError(401, 'Administrator required');
  if (path.startsWith('/api/user/') && !session?.user_id && !(session?.admin && method === 'POST' && path === '/api/user/tools')) throw new RequestError(401, 'User login required');
  if (method === 'POST' && ['/api/admin/logout', '/api/user/logout'].includes(path)) return logout(db, session);
  const account = /^\/api\/admin\/users(?:\/([a-f0-9-]+))?$/.exec(path);
  if (account) return users(request, db, session, account[1]);
  if (method === 'POST' && path === '/api/user/tools') {
    return createTool(request, env, session);
  }
  const published = await publishedToolRoute(env, method, path);
  if (published) return published;
  if (method === 'GET' && path === '/api/admin/tools') return tools(db, '');
  if (method === 'GET' && path === '/api/admin/reviews') return tools(db, "WHERE review_status='pending'");
  if (method === 'GET' && path === '/api/user/tools') return tools(db, 'WHERE owner_id=?', [session.user_id]);
  throw new RequestError(404, 'API endpoint not available');
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === '/robots.txt') {
      return new Response('User-agent: *\nDisallow: /admin\nDisallow: /account\n', {
        headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' },
      });
    }
    if (pathname === '/favicon.ico') return new Response(null, { status: 404 });
    if (pathname !== '/healthz' && !pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    try {
      return await api(request, env, pathname);
    } catch (error) {
      if (error instanceof RequestError) return json({ error: error.message }, error.status);
      console.error(error);
      return json({ error: 'Internal server error' }, 500);
    }
  },
};
