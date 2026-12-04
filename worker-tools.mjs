import { unzipSync } from './frontend/unpack.mjs';
import { RequestError, json } from './worker-auth.mjs';

const maxBytes = 20 * 1024 * 1024;
const assetTypes = {
  html: 'text/html; charset=utf-8', htm: 'text/html; charset=utf-8',
  js: 'text/javascript', mjs: 'text/javascript', css: 'text/css',
  json: 'application/json', txt: 'text/plain; charset=utf-8', csv: 'text/csv; charset=utf-8',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  webp: 'image/webp', svg: 'image/svg+xml', ico: 'image/x-icon',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', wasm: 'application/wasm',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};
const documentTypes = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  txt: 'text/plain; charset=utf-8',
  csv: 'text/csv; charset=utf-8',
};
const officeMarkers = {
  docx: 'word/document.xml',
  xlsx: 'xl/workbook.xml',
  pptx: 'ppt/presentation.xml',
};

function extensionOf(name) {
  return name.split('.').at(-1).toLowerCase();
}

function typeOf(name) {
  const extension = extensionOf(name);
  return Object.hasOwn(assetTypes, extension) ? assetTypes[extension] : undefined;
}

function documentType(name) {
  const extension = extensionOf(name);
  return Object.hasOwn(documentTypes, extension) ? documentTypes[extension] : undefined;
}

function safePath(name) {
  return name.length <= 300 && !/[\\%?#\x00-\x1f]/.test(name)
    && name.split('/').every(part => part && part !== '.' && part !== '..');
}

function unpack(file, bytes) {
  if (/\.html?$/i.test(file.name)) return { 'index.html': bytes };
  if (!/\.zip$/i.test(file.name)) throw new RequestError(400, '在线应用请选择 HTML 或 ZIP 文件');
  let total = 0;
  let count = 0;
  let files;
  try {
    files = unzipSync(bytes, { filter(entry) {
      if (entry.name.endsWith('/')) return false;
      if (!safePath(entry.name) || !typeOf(entry.name) || ++count > 150) throw new Error('Invalid ZIP entries');
      total += entry.originalSize;
      if (total > maxBytes) throw new Error('Expanded ZIP exceeds limit');
      return true;
    } });
  } catch {
    throw new RequestError(400, 'ZIP 无法读取、含不支持的文件或解压后超出 20 MB');
  }
  if (!files['index.html']) {
    const entry = Object.keys(files).find(name => /^[^/]+\/index\.html$/.test(name));
    const directory = entry?.slice(0, entry.lastIndexOf('/') + 1);
    if (!directory || !Object.keys(files).every(name => name.startsWith(directory))) {
      throw new RequestError(400, 'ZIP 中需要包含 index.html');
    }
    files = Object.fromEntries(Object.entries(files).map(([key, value]) => [key.slice(directory.length), value]));
  }
  if (Object.values(files).reduce((sum, entry) => sum + entry.byteLength, 0) > maxBytes) {
    throw new RequestError(413, 'ZIP 解压后超出 20 MB');
  }
  return files;
}

function validateDocument(document, bytes) {
  const extension = extensionOf(document.name);
  if (!safePath(document.name) || document.name.includes('/') || !documentType(document.name)) {
    throw new RequestError(400, '产品文档仅支持 PDF、Word、Excel、PowerPoint、TXT 或 CSV');
  }
  if (extension === 'pdf') {
    const decoder = new TextDecoder();
    if (!/^%PDF-[12]\.\d/.test(decoder.decode(bytes.slice(0, 12)))
      || !decoder.decode(bytes.slice(-1024)).trimEnd().endsWith('%%EOF')) {
      throw new RequestError(400, '上传的 PDF 文件无效');
    }
    return;
  }
  if (Object.hasOwn(officeMarkers, extension)) {
    let expanded = 0;
    let entries = 0;
    let archive;
    const marker = officeMarkers[extension];
    try {
      archive = unzipSync(new Uint8Array(bytes), { filter(entry) {
        entries += 1;
        expanded += entry.originalSize;
        if (entries > 1000 || expanded > 25 * 1024 * 1024) throw new Error('Invalid Office archive');
        return entry.name === '[Content_Types].xml' || entry.name === marker;
      } });
    } catch {
      throw new RequestError(400, '上传的 Office 文档无效');
    }
    if (!archive['[Content_Types].xml'] || !archive[marker]) {
      throw new RequestError(400, '上传的 Office 文档类型与扩展名不匹配');
    }
    return;
  }
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new RequestError(400, 'TXT 或 CSV 文档必须使用 UTF-8 编码');
  }
  if (bytes.includes(0)) throw new RequestError(400, 'TXT 或 CSV 文档不能包含二进制内容');
}

export async function createTool(request, env, session) {
  if (!env.FILES) throw new RequestError(503, '产品文件存储暂未就绪');
  if (Number(request.headers.get('Content-Length')) > maxBytes + 65536) {
    throw new RequestError(413, '上传文件合计不能超过 20 MB');
  }
  const reader = request.body?.getReader();
  const chunks = [];
  let size = 0;
  if (!reader) throw new RequestError(400, '请选择产品文档');
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes + 65536) {
      await reader.cancel();
      throw new RequestError(413, '上传文件合计不能超过 20 MB');
    }
    chunks.push(value);
  }
  const form = await new Response(new Blob(chunks), {
    headers: { 'Content-Type': request.headers.get('Content-Type') ?? '' },
  }).formData().catch(() => { throw new RequestError(400, '无法读取上传表单'); });
  const title = String(form.get('title') ?? '').trim();
  const category = String(form.get('category') ?? '').trim() || '未分类';
  const description = String(form.get('description') ?? '').trim();
  const appFile = form.get('file');
  const hasApp = appFile instanceof File && Boolean(appFile.name) && appFile.size > 0;
  const documents = form.getAll('documents').filter(item => item instanceof File && item.name && item.size > 0);
  if (!title || title.length > 200 || category.length > 100 || description.length > 4000) {
    throw new RequestError(400, '请检查产品名称、分类和简介长度');
  }
  if (!documents.length) throw new RequestError(400, '请至少上传一份产品文档');
  const appBytes = hasApp ? appFile.size : 0;
  if (appBytes + documents.reduce((sum, item) => sum + item.size, 0) > maxBytes || documents.length > 12) {
    throw new RequestError(413, '文件合计限 20 MB，产品文档最多 12 份');
  }
  const id = crypto.randomUUID();
  const updatedAt = new Date().toISOString();
  const files = hasApp ? unpack(appFile, new Uint8Array(await appFile.arrayBuffer())) : {};
  const records = [];
  for (const document of documents) {
    const bytes = new Uint8Array(await document.arrayBuffer());
    validateDocument(document, bytes);
    records.push({ id: crypto.randomUUID(), name: document.name, bytes });
  }

  const db = env.DB;
  const keys = [];
  const appRoot = hasApp ? 'tools/' + id : '';
  try {
    for (const [name, bytes] of Object.entries(files)) {
      const key = appRoot + '/' + name;
      await env.FILES.put(key, bytes);
      keys.push(key);
    }
    for (const record of records) {
      const key = 'documents/' + record.id;
      await env.FILES.put(key, record.bytes);
      keys.push(key);
    }
    await db.batch([
      db.prepare(`INSERT INTO tools
        (id,slug,title,description,category,tags,icon,sort_order,published,auth_version,version,updated_at,file,owner_id,review_status)
        VALUES (?,?,?,?,?,'[]','code',0,1,1,1,?,?,?,'approved')`)
        .bind(id, id, title, description, category, updatedAt, appRoot, session.user_id ?? null),
      ...records.map(record => db.prepare(
        'INSERT INTO tool_documents(id,tool_id,name,file,created_at,created_by) VALUES (?,?,?,?,?,?)',
      ).bind(record.id, id, record.name, 'documents/' + record.id, updatedAt, session.user_id ?? null)),
    ]);
  } catch (error) {
    if (keys.length) {
      const saved = await db.prepare('SELECT id FROM tools WHERE id=?').bind(id).first().catch(() => undefined);
      if (!saved && saved !== undefined) await env.FILES.delete(keys).catch(console.error);
    }
    throw error;
  }
  return json({ tool: { id, slug: id, title, description, category, published: true, has_app: hasApp } }, 201);
}

const visibleTool = "published=1 AND review_status='approved' AND password IS NULL";

export async function publishedToolRoute(env, method, path) {
  const tool = /^\/api\/tools\/([a-f0-9-]+)\/(open|documents)$/.exec(path);
  if (tool && ((tool[2] === 'open' && method === 'POST') || (tool[2] === 'documents' && method === 'GET'))) {
    const item = await env.DB.prepare('SELECT id,file FROM tools WHERE id=? AND ' + visibleTool).bind(tool[1]).first();
    if (!item) throw new RequestError(404, '产品不存在');
    if (tool[2] === 'open') {
      if (!item.file) throw new RequestError(409, '该产品未附带在线应用');
      if (item.file !== 'tools/' + item.id) throw new RequestError(404, '在线应用文件不在预览存储中');
      return json({ url: '/api/tool-content/' + item.id + '/index.html' });
    }
    const { results } = await env.DB.prepare('SELECT id,name FROM tool_documents WHERE tool_id=? ORDER BY created_at')
      .bind(item.id).all();
    return json({ documents: results.map(row => ({ ...row, url: '/api/documents/' + row.id })) });
  }

  const content = /^\/api\/tool-content\/([a-f0-9-]+)\/(.+)$/.exec(path);
  const document = /^\/api\/documents\/([a-f0-9-]+)$/.exec(path);
  if (method !== 'GET' || (!content && !document)) return null;
  if (!env.FILES) throw new RequestError(503, '产品文件存储暂未就绪');
  let key;
  let type;
  let disposition;
  if (content) {
    const item = await env.DB.prepare('SELECT id,file FROM tools WHERE id=? AND ' + visibleTool).bind(content[1]).first();
    let name;
    try { name = decodeURIComponent(content[2]); } catch { throw new RequestError(404, '文件不存在'); }
    type = typeOf(name);
    if (!item || item.file !== 'tools/' + item.id || !safePath(name) || !type) throw new RequestError(404, '文件不存在');
    key = item.file + '/' + name;
  } else {
    const row = await env.DB.prepare('SELECT d.name,d.file FROM tool_documents d JOIN tools t ON d.tool_id=t.id WHERE d.id=? AND ' + visibleTool)
      .bind(document[1]).first();
    if (!row || row.file !== 'documents/' + document[1]) throw new RequestError(404, '文档不存在');
    key = row.file;
    type = documentType(row.name);
    if (!type) throw new RequestError(404, '文档类型不受支持');
    disposition = "attachment; filename*=UTF-8''" + encodeURIComponent(row.name).replace(/'/g, '%27');
  }
  const object = await env.FILES.get(key);
  if (!object) throw new RequestError(404, '文件不存在');
  const headers = {
    'Content-Type': type,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': "sandbox allow-scripts allow-downloads; default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob: https:; style-src 'unsafe-inline' https:; img-src https: data: blob:; font-src https: data:; worker-src blob:; base-uri 'none'; form-action 'none'",
    'Access-Control-Allow-Origin': '*',
  };
  if (disposition) headers['Content-Disposition'] = disposition;
  return new Response(object.body, { headers });
}
