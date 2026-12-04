"""CTS portal. Run with gunicorn 'app:create_app()'."""
import hashlib
import hmac
import json
import os
from pathlib import Path
import secrets
import io
import re
import stat
import zipfile
import zlib
import shutil
import mimetypes
from pathlib import PurePosixPath
import sqlite3
import time
from urllib.parse import urlsplit
from flask import Flask, request, g, jsonify, make_response, send_from_directory
from werkzeug.exceptions import HTTPException


def password_hash(value):
    salt = secrets.token_bytes(16)
    key = hashlib.scrypt(value.encode(), salt=salt, n=16384, r=8, p=1)
    return salt.hex() + ':' + key.hex()


def password_check(value, encoded):
    try:
        if not isinstance(value,str) or len(value)>1024: return False
        salt, key = encoded.split(':')
        actual = hashlib.scrypt(value.encode(), salt=bytes.fromhex(salt), n=16384, r=8, p=1)
        return hmac.compare_digest(actual.hex(), key)
    except (ValueError, AttributeError):
        return False


def digest(value):
    return hashlib.sha256(value.encode()).hexdigest()


def create_app(config=None):
    app = Flask(__name__, static_folder=None)
    app.config.update(DATA_DIR=os.getenv('DATA_DIR', '/data'), ADMIN_PASSWORD=os.getenv('ADMIN_PASSWORD'),
                      PORTAL_ORIGIN=os.getenv('PORTAL_ORIGIN', 'https://cts.aesc.ai'),
                      PORTAL_ORIGINS=os.getenv('PORTAL_ORIGINS'),
                      CONTENT_SUFFIX=os.getenv('CONTENT_SUFFIX', 'aesc.ai'), MAX_CONTENT_LENGTH=21*1024*1024)
    app.config.update(config or {})
    configured_origins = app.config['PORTAL_ORIGINS']
    if configured_origins is None:
        configured_origins = app.config['PORTAL_ORIGIN']
    portal_origins = tuple(dict.fromkeys(origin.strip() for origin in configured_origins.split(',')))
    # Only serialized HTTPS origins: never permit wildcards, URL paths or CSP syntax.
    for origin in portal_origins:
        if not re.fullmatch(r'https://[a-z0-9]+(?:[.-][a-z0-9]+)*(?::[0-9]{1,5})?', origin):
            raise ValueError('PORTAL_ORIGINS must contain exact HTTPS origins')
        parsed = urlsplit(origin)
        if parsed.port is not None and not 1 <= parsed.port <= 65535:
            raise ValueError('Invalid portal origin port')
    portal_hosts = {urlsplit(origin).netloc for origin in portal_origins}
    root = Path(app.config['DATA_DIR'])
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    os.chmod(root, 0o700)
    (root / 'content').mkdir(mode=0o700, exist_ok=True)
    database = root / 'portal.sqlite3'

    def connect():
        db = sqlite3.connect(database, timeout=30, isolation_level=None)
        db.row_factory = sqlite3.Row
        db.execute('PRAGMA foreign_keys=ON')
        db.execute('PRAGMA busy_timeout=30000')
        return db

    # Protect newly-created WAL/SHM files too, without changing process-wide umask.
    fd = os.open(database, os.O_CREAT | os.O_RDWR, 0o600)
    os.close(fd)
    os.chmod(database, 0o600)
    db = connect()
    db.execute('PRAGMA journal_mode=WAL')
    db.executescript('''
    CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY,csrf TEXT NOT NULL,admin INTEGER NOT NULL DEFAULT 0,expires REAL NOT NULL,user_id TEXT);
    CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,username TEXT UNIQUE NOT NULL,password TEXT NOT NULL,active INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL,created_by TEXT);
    CREATE TABLE IF NOT EXISTS tool_documents(id TEXT PRIMARY KEY,tool_id TEXT NOT NULL REFERENCES tools(id) ON DELETE CASCADE,name TEXT NOT NULL,file TEXT NOT NULL,created_at TEXT NOT NULL,created_by TEXT);
    CREATE TABLE IF NOT EXISTS tools(id TEXT PRIMARY KEY,slug TEXT UNIQUE NOT NULL,title TEXT NOT NULL,description TEXT NOT NULL,category TEXT NOT NULL,tags TEXT NOT NULL,icon TEXT NOT NULL,sort_order INTEGER NOT NULL,published INTEGER NOT NULL,password TEXT,auth_version INTEGER NOT NULL,version INTEGER NOT NULL,updated_at TEXT NOT NULL,file TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS versions(tool_id TEXT NOT NULL,version INTEGER NOT NULL,snapshot TEXT NOT NULL,created_at TEXT NOT NULL,PRIMARY KEY(tool_id,version));
    CREATE TABLE IF NOT EXISTS grants(session_id TEXT NOT NULL,tool_id TEXT NOT NULL,auth_version INTEGER NOT NULL,PRIMARY KEY(session_id,tool_id));
    CREATE TABLE IF NOT EXISTS tickets(token TEXT PRIMARY KEY,tool_id TEXT NOT NULL,auth_version INTEGER NOT NULL,preview INTEGER NOT NULL,expires REAL NOT NULL);
    CREATE TABLE IF NOT EXISTS views(token TEXT PRIMARY KEY,tool_id TEXT NOT NULL,auth_version INTEGER NOT NULL,preview INTEGER NOT NULL,expires REAL NOT NULL);
    CREATE TABLE IF NOT EXISTS shares(id TEXT PRIMARY KEY,token_digest TEXT UNIQUE NOT NULL,tool_id TEXT NOT NULL REFERENCES tools(id) ON DELETE CASCADE,password TEXT NOT NULL,auth_version INTEGER NOT NULL,max_visits INTEGER NOT NULL CHECK(max_visits>=0 AND max_visits<=100000),used INTEGER NOT NULL DEFAULT 0 CHECK(used>=0 AND (max_visits=0 OR used<=max_visits)),revoked INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY,action TEXT NOT NULL,tool_id TEXT,created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS limits(key TEXT PRIMARY KEY,count INTEGER NOT NULL,reset REAL NOT NULL);
    ''')
    # Additive account/document migrations; existing admin sessions and tools remain valid.
    session_cols = {r['name'] for r in db.execute('PRAGMA table_info(sessions)')}
    if 'user_id' not in session_cols: db.execute('ALTER TABLE sessions ADD COLUMN user_id TEXT')
    tool_cols = {r['name'] for r in db.execute('PRAGMA table_info(tools)')}
    if 'owner_id' not in tool_cols: db.execute('ALTER TABLE tools ADD COLUMN owner_id TEXT')
    if 'review_status' not in tool_cols: db.execute("ALTER TABLE tools ADD COLUMN review_status TEXT NOT NULL DEFAULT 'approved'")
    db.execute('BEGIN IMMEDIATE')
    # Serialize migration across workers and retain every existing share row.
    share_schema = db.execute("SELECT sql FROM sqlite_master WHERE name='shares'").fetchone()[0]
    if 'max_visits>0' in ''.join(share_schema.split()):
        db.execute('CREATE TABLE shares_unlimited(id TEXT PRIMARY KEY,token_digest TEXT UNIQUE NOT NULL,tool_id TEXT NOT NULL REFERENCES tools(id) ON DELETE CASCADE,password TEXT NOT NULL,auth_version INTEGER NOT NULL,max_visits INTEGER NOT NULL CHECK(max_visits>=0 AND max_visits<=100000),used INTEGER NOT NULL DEFAULT 0 CHECK(used>=0 AND (max_visits=0 OR used<=max_visits)),revoked INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL)')
        db.execute('INSERT INTO shares_unlimited SELECT * FROM shares')
        db.execute('DROP TABLE shares')
        db.execute('ALTER TABLE shares_unlimited RENAME TO shares')
    if not db.execute("SELECT 1 FROM settings WHERE key='admin_password'").fetchone():
        initial = app.config['ADMIN_PASSWORD']
        if not initial or len(initial) < 12:
            db.rollback(); db.close()
            raise RuntimeError('ADMIN_PASSWORD of at least 12 characters required on first initialization')
        db.execute('INSERT INTO settings VALUES (?,?)', ('admin_password', password_hash(initial)))
    db.commit(); db.close()

    def getdb():
        if 'db' not in g: g.db = connect()
        return g.db

    @app.teardown_appcontext
    def close_db(error):
        if 'db' in g: g.db.close()

    def fail(message, status=400):
        from werkzeug.exceptions import abort
        abort(status, description=message)

    @app.errorhandler(HTTPException)
    def http_error(error):
        return jsonify(error=error.description), error.code

    @app.errorhandler(Exception)
    def unexpected(error):
        app.logger.exception('Request failed')
        return jsonify(error='Internal server error'), 500

    @app.before_request
    def boundary():
        g.content_host = False
        if request.host not in portal_hosts:
            suffix = '.' + app.config['CONTENT_SUFFIX']
            host = request.host
            if not host.startswith('cts-') or not host.endswith(suffix): fail('Unknown host', 404)
            slug = host[4:-len(suffix)]
            tool = getdb().execute('SELECT * FROM tools WHERE slug=?', (slug,)).fetchone()
            if not tool or request.method != 'GET': fail('Not found', 404)
            if request.path.startswith('/public-vendor/'):
                g.content_host = True
                return public_vendor(request.path[len('/public-vendor/'):])
            if tool['file'].endswith('.html') and '/' not in tool['file'] and request.path.startswith('/vendor/'):
                g.content_host = True
                return vendor(request.path[len('/vendor/'):])
            if tool['file'].endswith('.html') and '/' not in tool['file'] and request.path not in ('/', '/launch'): fail('Not found', 404)
            if request.path.startswith('/api/'): fail('Not found', 404)
            if request.path != '/launch' and (any(p in ('.', '..') for p in request.path.split('/')) or '\\' in request.path): fail('Not found', 404)
            g.content_host = True
            db = getdb()
            db.execute('BEGIN IMMEDIATE')
            if request.path == '/launch':
                token = request.args.get('ticket', '')
                access = db.execute('SELECT * FROM tickets WHERE token=?', (digest(token),)).fetchone()
                if access: db.execute('DELETE FROM tickets WHERE token=?', (digest(token),))
            else:
                access = db.execute('SELECT * FROM views WHERE token=?', (digest(request.cookies.get('__Host-view', '')),)).fetchone()
            if not access or access['expires'] <= time.time() or access['tool_id'] != tool['id'] or access['auth_version'] != tool['auth_version'] or (not tool['published'] and not access['preview']):
                db.commit(); fail('Authorization required', 401)
            if request.path == '/launch':
                raw = secrets.token_urlsafe(32)
                db.execute('DELETE FROM views WHERE expires<?', (time.time(),))
                db.execute('INSERT INTO views VALUES (?,?,?,?,?)', (digest(raw), tool['id'], tool['auth_version'], access['preview'], time.time()+3600))
                db.commit()
                response = make_response('', 303)
                response.headers['Location'] = '/'
                response.set_cookie('__Host-view', raw, secure=True, httponly=True, samesite='None', partitioned=True, path='/', max_age=3600)
                return response
            db.commit()
            stored = root / 'content' / tool['file']
            if stored.suffix == '.pdf':
                # Viewer and every bundled asset stay behind the same views check.
                static = Path(app.root_path) / 'static'
                if request.path == '/':
                    return send_from_directory(static, 'pdf-viewer.html')
                if request.path == '/document.pdf':
                    return send_from_directory(stored.parent, stored.name, mimetype='application/pdf')
                if request.path.startswith('/assets/'):
                    return send_from_directory(static / 'assets', request.path[len('/assets/'):])
                fail('Not found', 404)
            if stored.name == 'index.html':
                relative = request.path.lstrip('/') or 'index.html'
                target = stored.parent / relative
                if target.is_dir():
                    if not request.path.endswith('/'):
                        from urllib.parse import quote
                        response = make_response('', 308)
                        response.headers['Location'] = quote(request.path, safe='/')+'/' + ('?'+request.query_string.decode('latin-1') if request.query_string else '')
                        return response
                    target = target / 'index.html'
                if not target.resolve().is_relative_to(stored.parent.resolve()) or not target.is_file(): fail('Not found', 404)
                response = make_response(target.read_bytes())
                response.headers['Content-Type'] = mimetypes.guess_type(str(target))[0] or 'application/octet-stream'
                if target.suffix.lower() in ('.html', '.htm'):
                    response.headers['Content-Type'] = 'text/html; charset=utf-8'
                return response
            if request.path != '/': fail('Not found', 404)
            response = make_response(stored.read_bytes())
            response.headers['Content-Type'] = 'text/html; charset=utf-8'
            return response
        g.session = None
        raw = request.cookies.get('__Host-cts', '')
        if raw:
            g.session = getdb().execute('SELECT * FROM sessions WHERE id=? AND expires>?', (digest(raw), time.time())).fetchone()
        if request.method not in ('GET', 'HEAD', 'OPTIONS'):
            origin = request.headers.get('Origin')
            if origin not in portal_origins or origin != 'https://' + request.host or not g.session or not hmac.compare_digest(request.headers.get('X-CSRF-Token', '').encode(), g.session['csrf'].encode()):
                fail('Invalid CSRF token or origin', 403)

    @app.after_request
    def security(response):
        response.headers['Cache-Control'] = 'no-store'
        # Only trusted public-file handlers opt in, after a successful lookup.
        if response.status_code in (200, 206, 304):
            response.headers['Cache-Control'] = g.get('public_cache', 'no-store')
        response.headers['Referrer-Policy'] = 'no-referrer'
        response.headers['X-Content-Type-Options'] = 'nosniff'
        response.headers['Content-Security-Policy'] = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; frame-src https://*." + app.config['CONTENT_SUFFIX']
        if g.get('content_host'):
            response.headers['Content-Security-Policy'] = 'sandbox allow-scripts allow-same-origin allow-forms allow-downloads allow-modals; frame-ancestors ' + ' '.join(portal_origins) + "; base-uri 'none'"
        return response

    def admin():
        if not g.session or not g.session['admin']: fail('Administrator required', 401)

    @app.get('/api/session')
    def session():
        if g.session:
            username = None
            if g.session['user_id']:
                user = getdb().execute('SELECT username FROM users WHERE id=? AND active=1',(g.session['user_id'],)).fetchone()
                username = user['username'] if user else None
            return jsonify(admin=bool(g.session['admin']), authenticated=bool(g.session['admin'] or username), username=username or ('管理员' if g.session['admin'] else None), csrf=g.session['csrf'])
        token, csrf = secrets.token_urlsafe(32), secrets.token_urlsafe(32)
        getdb().execute('DELETE FROM sessions WHERE expires<?', (time.time(),))
        getdb().execute('INSERT INTO sessions(id,csrf,admin,expires) VALUES (?,?,0,?)', (digest(token), csrf, time.time()+86400))
        response = jsonify(admin=False, authenticated=False, username=None, csrf=csrf)
        response.set_cookie('__Host-cts', token, secure=True, httponly=True, samesite='Lax', path='/', max_age=86400)
        return response

    @app.post('/api/admin/login')
    def login():
        limit('login')
        data = json_body()
        stored = getdb().execute("SELECT value FROM settings WHERE key='admin_password'").fetchone()[0]
        if not password_check(data.get('password', ''), stored): fail('Invalid password', 401)
        db=getdb(); db.execute('BEGIN IMMEDIATE')
        raw=secrets.token_urlsafe(32)
        db.execute('UPDATE grants SET session_id=? WHERE session_id=?',(digest(raw),g.session['id']))
        db.execute('DELETE FROM sessions WHERE id=?',(g.session['id'],))
        db.execute('INSERT INTO sessions(id,csrf,admin,expires) VALUES (?,?,1,?)',(digest(raw),g.session['csrf'],time.time()+86400))
        audit('login'); db.commit()
        response=jsonify(ok=True,admin=True,csrf=g.session['csrf'])
        response.set_cookie('__Host-cts',raw,secure=True,httponly=True,samesite='Lax',path='/',max_age=86400)
        return response

    def user_required():
        if not g.session or (not g.session['admin'] and not g.session['user_id']):
            fail('Login required', 401)
        if g.session['admin']:
            fail('Ordinary user account required', 403)
        if g.session['user_id']:
            row = getdb().execute('SELECT * FROM users WHERE id=? AND active=1',(g.session['user_id'],)).fetchone()
            if not row: fail('Account disabled', 403)
            return row
        return None

    @app.post('/api/user/login')
    def user_login():
        limit('user-login')
        data = json_body()
        username = data.get('username','')
        password = data.get('password','')
        if not g.session: fail('Session initialization required',403)
        if not isinstance(username,str) or not isinstance(password,str): fail('Invalid credentials',401)
        row = getdb().execute('SELECT * FROM users WHERE username=? AND active=1',(username.strip(),)).fetchone()
        if not row or not password_check(password,row['password']): fail('Invalid username or password',401)
        db=getdb(); db.execute('BEGIN IMMEDIATE')
        raw=secrets.token_urlsafe(32)
        db.execute('DELETE FROM sessions WHERE id=?',(g.session['id'],))
        db.execute('INSERT INTO sessions(id,csrf,admin,expires,user_id) VALUES (?,?,0,?,?)',
                   (digest(raw),g.session['csrf'],time.time()+86400,row['id']))
        db.commit()
        response=jsonify(ok=True,username=row['username'],admin=False,csrf=g.session['csrf'])
        response.set_cookie('__Host-cts',raw,secure=True,httponly=True,samesite='Lax',path='/',max_age=86400)
        return response

    @app.post('/api/admin/users')
    def create_user():
        admin(); data=json_body()
        username=data.get('username','').strip() if isinstance(data.get('username'),str) else ''
        password=data.get('password','')
        if not re.fullmatch(r'[A-Za-z0-9_.-]{3,32}',username): fail('用户名须为 3–32 位字母、数字、点、下划线或短横线')
        if not isinstance(password,str) or len(password)<12 or len(password)>1024: fail('初始密码至少 12 位')
        user_id=secrets.token_hex(16)
        try:
            getdb().execute('INSERT INTO users(id,username,password,created_at,created_by) VALUES (?,?,?,?,?)',
                            (user_id,username,password_hash(password),now(),g.session['id']))
        except sqlite3.IntegrityError: fail('用户名已存在',409)
        audit('user-create')
        return jsonify(user=dict(id=user_id,username=username,active=True)),201

    @app.get('/api/admin/users')
    def list_users():
        admin()
        return jsonify(users=[dict(id=r['id'],username=r['username'],active=bool(r['active']),created_at=r['created_at'])
                              for r in getdb().execute('SELECT * FROM users ORDER BY created_at DESC')])

    @app.patch('/api/admin/users/<user_id>')
    def update_user(user_id):
        admin(); data=json_body()
        row=getdb().execute('SELECT * FROM users WHERE id=?',(user_id,)).fetchone()
        if not row: fail('User not found',404)
        if 'active' in data and type(data['active']) is bool:
            getdb().execute('UPDATE users SET active=? WHERE id=?',(int(data['active']),user_id))
            if not data['active']: getdb().execute('DELETE FROM sessions WHERE user_id=?',(user_id,))
        if 'password' in data:
            pw=data['password']
            if not isinstance(pw,str) or len(pw)<12 or len(pw)>1024: fail('密码至少 12 位')
            getdb().execute('UPDATE users SET password=? WHERE id=?',(password_hash(pw),user_id))
            getdb().execute('DELETE FROM sessions WHERE user_id=?',(user_id,))
        return jsonify(ok=True)

    @app.get('/api/user/tools')
    def user_tools():
        user=user_required()
        return jsonify(tools=[serialize(r) for r in getdb().execute(
            'SELECT * FROM tools WHERE owner_id=? ORDER BY updated_at DESC',(user['id'],))])

    @app.post('/api/user/tools')
    def user_create_tool():
        user=user_required()
        values=form_values()
        values['published']=0
        values['owner_id']=user['id']
        values['review_status']='pending'
        db=getdb(); db.execute('BEGIN IMMEDIATE')
        save(values,'user-submit',True); db.commit()
        return jsonify(tool=serialize(values),review_status='pending'),201

    @app.patch('/api/user/tools/<tool_id>')
    def user_update_tool(tool_id):
        user=user_required()
        old=tool_row(tool_id)
        if old.get('owner_id') != user['id']: fail('You can only edit your own tools',403)
        if old.get('published'): fail('Published tools require administrator review for changes',403)
        db=getdb(); db.execute('BEGIN IMMEDIATE')
        values=form_values(old); values['review_status']='pending'; values['published']=0
        values['version']+=1; values['updated_at']=now()
        save(values,'user-resubmit'); db.commit()
        return jsonify(tool=serialize(values),review_status='pending')

    @app.delete('/api/user/tools/<tool_id>')
    def user_delete_tool(tool_id):
        user=user_required(); old=tool_row(tool_id)
        if old.get('owner_id') != user['id']: fail('You can only delete your own tools',403)
        db=getdb(); db.execute('BEGIN IMMEDIATE')
        revoke(tool_id); db.execute('DELETE FROM versions WHERE tool_id=?',(tool_id,))
        db.execute('DELETE FROM tools WHERE id=?',(tool_id,)); db.commit()
        return jsonify(ok=True)

    @app.post('/api/user/tools/<tool_id>/documents')
    def user_upload_documents(tool_id):
        user=user_required(); item=tool_row(tool_id)
        if item.get('owner_id') != user['id']: fail('You can only add documents to your own tools',403)
        files=request.files.getlist('documents')
        if not files: fail('请选择至少一个 PDF')
        added=[]
        for f in files:
            name=f.filename or ''
            if not name.lower().endswith('.pdf') or '/' in name or '\\' in name: fail('仅支持 PDF 文件')
            content=f.stream.read(20*1024*1024+1)
            if len(content)>20*1024*1024: fail('PDF 超过 20MB',413)
            if not re.match(rb'%PDF-[12]\.[0-9](?:\r\n|\r|\n)',content) or not content.rstrip(b' \t\r\n\f\x00').endswith(b'%%EOF'):
                fail('PDF 文件格式无效')
            doc_id=secrets.token_hex(16); stored=doc_id+'.pdf'
            fd=os.open(root/'content'/stored,os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o600)
            with os.fdopen(fd,'wb') as out: out.write(content)
            getdb().execute('INSERT INTO tool_documents(id,tool_id,name,file,created_at,created_by) VALUES (?,?,?,?,?,?)',
                            (doc_id,tool_id,name,stored,now(),user['id']))
            added.append(dict(id=doc_id,name=name))
        audit('user-documents-upload',tool_id)
        return jsonify(documents=added),201

    @app.post('/api/user/logout')
    def user_logout():
        if not g.session: return jsonify(ok=True)
        getdb().execute('DELETE FROM sessions WHERE id=?',(g.session['id'],))
        response=jsonify(ok=True)
        response.delete_cookie('__Host-cts',path='/')
        return response

    @app.get('/api/admin/reviews')
    def pending_reviews():
        admin()
        return jsonify(tools=[serialize(r) for r in getdb().execute(
            "SELECT * FROM tools WHERE review_status='pending' ORDER BY updated_at")])

    @app.post('/api/admin/reviews/<tool_id>/approve')
    def approve_review(tool_id):
        admin(); db=getdb(); db.execute('BEGIN IMMEDIATE')
        item=tool_row(tool_id)
        db.execute("UPDATE tools SET published=1,review_status='approved',updated_at=? WHERE id=?",(now(),tool_id))
        audit('review-approve',tool_id); db.commit()
        return jsonify(ok=True)

    @app.post('/api/admin/reviews/<tool_id>/reject')
    def reject_review(tool_id):
        admin(); data=json_body(); reason=data.get('reason','')
        if not isinstance(reason,str) or len(reason)>1000: fail('Invalid review reason')
        db=getdb(); db.execute('BEGIN IMMEDIATE'); item=tool_row(tool_id)
        db.execute("UPDATE tools SET published=0,review_status='rejected',updated_at=? WHERE id=?",(now(),tool_id))
        audit('review-reject',tool_id); db.commit()
        return jsonify(ok=True)

    def now():
        from datetime import datetime, timezone
        return datetime.now(timezone.utc).isoformat()

    def audit(action, tool_id=None):
        getdb().execute('INSERT INTO audit(action,tool_id,created_at) VALUES (?,?,?)', (action, tool_id, now()))

    def tool_row(tool_id):
        row = getdb().execute('SELECT * FROM tools WHERE id=?', (tool_id,)).fetchone()
        if not row: fail('Tool not found', 404)
        return dict(row)

    def serialize(row):
        item = dict(row)
        item['protected'] = bool(item.pop('password'))
        item.pop('file'); item.pop('auth_version')
        item['published'] = bool(item['published'])
        item['tags'] = json.loads(item['tags'])
        return item

    @app.get('/api/tools')
    def tools():
        return jsonify(tools=[serialize(r) for r in getdb().execute("SELECT * FROM tools WHERE published=1 AND review_status='approved' ORDER BY sort_order,title,id")])

    @app.get('/api/admin/tools')
    def admin_tools():
        admin()
        return jsonify(tools=[serialize(r) for r in getdb().execute('SELECT * FROM tools ORDER BY sort_order,title,id')])

    def share_summary(row):
        return dict(id=row['id'], remaining=None if row['max_visits'] == 0 else row['max_visits']-row['used'],
                    max_visits=row['max_visits'], used=row['used'],
                    revoked=bool(row['revoked']), created_at=row['created_at'])

    @app.route('/api/admin/tools/<tool_id>/shares', methods=['GET', 'POST'])
    def admin_shares(tool_id):
        admin()
        db = getdb()
        if request.method == 'GET':
            tool_row(tool_id)
            return jsonify(shares=[share_summary(row) for row in db.execute(
                'SELECT * FROM shares WHERE tool_id=? ORDER BY created_at DESC,id', (tool_id,))])
        data = json_body()
        password, maximum = data.get('password'), data.get('max_visits')
        if not isinstance(password, str) or not 8 <= len(password) <= 1024:
            fail('Share password must be 8 to 1024 characters')
        if type(maximum) is not int or not 0 <= maximum <= 100000:
            fail('max_visits must be an integer from 0 to 100000 (0 means unlimited)')
        encoded = password_hash(password)
        db.execute('BEGIN IMMEDIATE')
        tool = tool_row(tool_id)
        raw, share_id = secrets.token_urlsafe(32), secrets.token_hex(16)
        db.execute('INSERT INTO shares VALUES (?,?,?,?,?,?,0,0,?)',
                   (share_id, digest(raw), tool_id, encoded, tool['auth_version'], maximum, now()))
        row = db.execute('SELECT * FROM shares WHERE id=?', (share_id,)).fetchone()
        audit('share-create', tool_id)
        db.commit()
        return jsonify(share=share_summary(row), url='/share/'+raw), 201

    @app.delete('/api/admin/shares/<share_id>')
    def revoke_share(share_id):
        admin()
        db = getdb(); db.execute('BEGIN IMMEDIATE')
        row = db.execute('SELECT * FROM shares WHERE id=?', (share_id,)).fetchone()
        if not row: fail('Share not found', 404)
        db.execute('UPDATE shares SET revoked=1 WHERE id=?', (share_id,))
        audit('share-revoke', row['tool_id'])
        db.commit()
        return jsonify(ok=True)

    def available_share(token):
        row = getdb().execute('SELECT shares.*,tools.title,tools.slug,tools.published,tools.auth_version AS current_auth_version FROM shares JOIN tools ON tools.id=shares.tool_id WHERE token_digest=?', (digest(token),)).fetchone()
        if not row: fail('Share not found', 404)
        if row['revoked'] or not row['published'] or row['auth_version'] != row['current_auth_version']:
            fail('Share unavailable', 410)
        return row

    @app.get('/api/shares/<token>')
    def public_share(token):
        row = available_share(token)
        return jsonify(title=row['title'], remaining=None if row['max_visits'] == 0 else row['max_visits']-row['used'])

    @app.post('/api/shares/<token>/open')
    def open_share(token):
        limit('share-open', digest(token))
        data = json_body()
        db = getdb()
        # The write lock covers eligibility, consumption, and ticket creation.
        # Tickets/views intentionally do not re-check remaining: the final visit works.
        db.execute('BEGIN IMMEDIATE')
        row = available_share(token)
        if row['max_visits'] != 0 and row['used'] >= row['max_visits']: fail('Share exhausted', 410)
        if not password_check(data.get('password'), row['password']): fail('Invalid password', 401)
        db.execute('UPDATE shares SET used=used+1 WHERE id=?', (row['id'],))
        raw = secrets.token_urlsafe(32)
        db.execute('DELETE FROM tickets WHERE expires<?', (time.time(),))
        db.execute('INSERT INTO tickets VALUES (?,?,?,?,?)',
                   (digest(raw), row['tool_id'], row['auth_version'], 0, time.time()+60))
        db.commit()
        return jsonify(url='https://cts-'+row['slug']+'.'+app.config['CONTENT_SUFFIX']+'/launch?ticket='+raw)

    def store_bundle(content):
        """Validate the entire archive before writing a new immutable version directory."""
        allowed = {'.html', '.htm', '.css', '.js', '.mjs', '.json', '.map', '.txt', '.csv', '.svg', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.avif', '.woff', '.woff2', '.ttf', '.otf', '.eot', '.wasm', '.mp3', '.mp4', '.ogg', '.webm', '.pdf', '.xml'}
        payloads = {}
        try:
            with zipfile.ZipFile(io.BytesIO(content)) as bundle:
                entries = bundle.infolist()
                if not entries or len(entries) > 500: fail('ZIP must contain 1 to 500 entries')
                seen = set(); total = 0
                for entry in entries:
                    name = entry.filename
                    parts = name.rstrip('/').split('/')
                    if not name or name.startswith('/') or chr(92) in entry.orig_filename or '\x00' in entry.orig_filename or any(p in ('', '.', '..') or ':' in p for p in parts):
                        fail('Unsafe ZIP path')
                    if name.casefold().rstrip('/') in seen: fail('Duplicate ZIP paths')
                    seen.add(name.casefold().rstrip('/'))
                    kind = stat.S_IFMT(entry.external_attr >> 16)
                    if kind not in (0, stat.S_IFREG, stat.S_IFDIR) or entry.flag_bits & 1:
                        fail('ZIP links, special files and encryption are not supported')
                    if entry.is_dir(): continue
                    if PurePosixPath(name).suffix.lower() not in allowed: fail('Unsupported static resource type')
                    total += entry.file_size
                    if total > 50*1024*1024 or entry.file_size > 10*1024*1024 or entry.file_size > max(entry.compress_size, 1)*200:
                        fail('ZIP expansion limit exceeded', 413)
                    payloads[name] = bundle.read(entry)
        except (zipfile.BadZipFile, NotImplementedError, RuntimeError, EOFError, ValueError, zlib.error):
            fail('Invalid or unsupported ZIP archive')
        if 'index.html' in payloads:
            prefix = ''
        else:
            candidates = [n for n in payloads if n.endswith('/index.html') and len(n.split('/')) == 2]
            if len(candidates) != 1: fail('ZIP requires root index.html or one wrapper folder/index.html')
            prefix = candidates[0].split('/')[0]+'/'
            if any(not n.startswith(prefix) for n in payloads): fail('ZIP has ambiguous entry folders')
        try: text = payloads[prefix+'index.html'].decode('utf-8')
        except UnicodeError: fail('HTML must be UTF-8')
        if not re.search(r'<html(?:\s|>)', text, re.I): fail('HTML tag required')
        # Reserve launch for the one-time-ticket endpoint, never user content.
        names = [n[len(prefix):] for n in payloads]
        if any(n.split('/')[0] in ('launch', 'api') for n in names): fail('Reserved ZIP resource path')
        import uuid
        directory = root/'content'/uuid.uuid4().hex
        directory.mkdir(mode=0o700)
        try:
            for name, data in payloads.items():
                target = directory/name[len(prefix):]
                target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
                fd = os.open(target, os.O_CREAT|os.O_EXCL|os.O_WRONLY, 0o600)
                with os.fdopen(fd, 'wb') as out: out.write(data)
        except (OSError, ValueError):
            shutil.rmtree(directory)
            fail('Invalid conflicting ZIP paths')
        return directory.name+'/index.html'

    def form_values(old=None):
        import re
        import uuid
        values = dict(old) if old else dict(id=uuid.uuid4().hex, slug=secrets.token_hex(8), title='', description='', category='', tags='[]', icon='code', sort_order=0, published=0, password=None, auth_version=1, version=1, updated_at=now(), file='')
        for key in ('title', 'description', 'category', 'icon'):
            if key in request.form:
                values[key] = request.form[key].strip()
                if len(values[key]) > (10000 if key == 'description' else 200): fail('Field too long')
        if not values['title']: fail('Title is required')
        if 'sort_order' in request.form:
            try: values['sort_order'] = int(request.form['sort_order'])
            except ValueError: fail('Invalid sort order')
            if abs(values['sort_order']) > 1000000: fail('Invalid sort order')
        if 'tags' in request.form:
            try: tags = json.loads(request.form['tags'])
            except ValueError: fail('Invalid tags')
            if not isinstance(tags, list) or len(tags)>50 or any(not isinstance(t, str) or len(t)>100 for t in tags): fail('Invalid tags')
            values['tags'] = json.dumps(tags, ensure_ascii=False)
        for key in ('published', 'public'):
            if key in request.form and request.form[key] not in ('true','false'): fail('Invalid boolean')
        if 'published' in request.form: values['published'] = int(request.form['published']=='true')
        password = request.form.get('password', '')
        if password:
            if not 8 <= len(password) <= 1024: fail('Password must be 8 to 1024 characters')
            values['password'] = password_hash(password)
        if request.form.get('public') == 'true': values['password'] = None
        elif not values['password'] and (not old or request.form.get('public')=='false'): fail('Password required unless explicitly public')
        upload = request.files.get('file')
        if upload:
            name = upload.filename or ''
            if '/' in name or '\\' in name or not name.lower().endswith(('.html', '.zip', '.pdf')): fail('Only safe .html, .zip or .pdf filenames allowed')
            content = upload.stream.read(20*1024*1024+1)
            if len(content)>20*1024*1024: fail('Upload exceeds 20MB',413)
            if name.lower().endswith('.zip'):
                values['file'] = store_bundle(content)
                return values
            if name.lower().endswith('.pdf'):
                if not re.match(rb'%PDF-[12]\.[0-9](?:\r\n|\r|\n)', content) or not content.rstrip(b' \t\r\n\f\x00').endswith(b'%%EOF'):
                    fail('PDF header and EOF marker required')
                values['file'] = uuid.uuid4().hex + '.pdf'
                fd = os.open(root/'content'/values['file'], os.O_CREAT|os.O_EXCL|os.O_WRONLY, 0o600)
                with os.fdopen(fd, 'wb') as out: out.write(content)
                return values
            try: text = content.decode('utf-8')
            except UnicodeError: fail('HTML must be UTF-8')
            if not re.search(r'<html(?:\s|>)', text, re.I): fail('HTML tag required')
            values['file'] = uuid.uuid4().hex + '.html'
            fd = os.open(root/'content'/values['file'], os.O_CREAT|os.O_EXCL|os.O_WRONLY, 0o600)
            with os.fdopen(fd, 'wb') as out: out.write(content)
        if not values['file']: fail('HTML file required')
        return values

    def save(values, action, insert=False):
        db = getdb()
        if insert:
            columns = list(values)
            db.execute('INSERT INTO tools ('+','.join(columns)+') VALUES ('+','.join('?' for _ in columns)+')', tuple(values.values()))
        else:
            db.execute('UPDATE tools SET '+','.join(k+'=?' for k in values if k!='id')+' WHERE id=?', tuple(v for k,v in values.items() if k!='id')+(values['id'],))
        db.execute('INSERT INTO versions VALUES (?,?,?,?)', (values['id'],values['version'],json.dumps(values),now()))
        audit(action,values['id'])

    @app.route('/api/admin/tools/<tool_id>/documents', methods=['GET','POST'])
    def admin_documents(tool_id):
        admin(); tool_row(tool_id)
        db=getdb()
        if request.method=='GET':
            return jsonify(documents=[dict(id=r['id'],name=r['name'],created_at=r['created_at'])
                for r in db.execute('SELECT * FROM tool_documents WHERE tool_id=? ORDER BY created_at DESC',(tool_id,))])
        files=request.files.getlist('documents')
        if not files: fail('请选择至少一个 PDF')
        added=[]
        for f in files:
            name=f.filename or ''
            if not name.lower().endswith('.pdf') or '/' in name or '\\\\' in name: fail('仅支持 PDF 文件')
            content=f.stream.read(20*1024*1024+1)
            if len(content)>20*1024*1024: fail('PDF 超过 20MB',413)
            if not re.match(rb'%PDF-[12]\\.[0-9](?:\\r\\n|\\r|\\n)',content) or not content.rstrip(b' \\t\\r\\n\\f\\x00').endswith(b'%%EOF'):
                fail('PDF 文件格式无效')
            doc_id=secrets.token_hex(16); stored=doc_id+'.pdf'
            fd=os.open(root/'content'/stored,os.O_CREAT|os.O_EXCL|os.O_WRONLY,0o600)
            with os.fdopen(fd,'wb') as out: out.write(content)
            db.execute('INSERT INTO tool_documents(id,tool_id,name,file,created_at,created_by) VALUES (?,?,?,?,?,?)',
                       (doc_id,tool_id,name,stored,now(),g.session['id']))
            added.append(dict(id=doc_id,name=name))
        audit('documents-upload',tool_id)
        return jsonify(documents=added),201

    @app.get('/api/tools/<tool_id>/documents')
    def public_documents(tool_id):
        item=tool_row(tool_id)
        if not item['published']: fail('Tool not found',404)
        return jsonify(documents=[dict(id=r['id'],name=r['name'],url='/api/documents/'+r['id'])
            for r in getdb().execute('SELECT * FROM tool_documents WHERE tool_id=? ORDER BY created_at',(tool_id,))])

    @app.get('/api/documents/<doc_id>')
    def document_file(doc_id):
        row=getdb().execute('SELECT d.*,t.published FROM tool_documents d JOIN tools t ON t.id=d.tool_id WHERE d.id=?',(doc_id,)).fetchone()
        if not row or not row['published']: fail('Document not found',404)
        response=send_from_directory(root/'content',row['file'],mimetype='application/pdf',as_attachment=False)
        response.headers['Content-Disposition']="inline; filename*=UTF-8''"+__import__('urllib.parse').parse.quote(row['name'])
        return response

    @app.post('/api/admin/tools')
    def create_tool():
        admin()
        values = form_values()
        db = getdb(); db.execute('BEGIN IMMEDIATE')
        save(values, 'create', True); db.commit()
        return jsonify(tool=serialize(values)),201

    @app.post('/api/tools/<tool_id>/unlock')
    def unlock(tool_id):
        limit('unlock',tool_id)
        data=json_body()
        db=getdb(); db.execute('BEGIN IMMEDIATE')
        item = tool_row(tool_id)
        if not item['published']: fail('Tool not found',404)
        if not item['password'] or not password_check(data.get('password',''), item['password']): fail('Invalid password',401)
        db.execute('INSERT OR REPLACE INTO grants VALUES (?,?,?)', (g.session['id'],tool_id,item['auth_version']))
        db.commit()
        return jsonify(ok=True)

    @app.post('/api/tools/<tool_id>/open')
    def open_tool(tool_id):
        item = tool_row(tool_id)
        preview = bool(g.session and g.session['admin'])
        if not item['published'] and not preview: fail('Tool not found',404)
        if item['password'] and not preview:
            grant = getdb().execute('SELECT * FROM grants WHERE session_id=? AND tool_id=? AND auth_version=?', (g.session['id'],tool_id,item['auth_version'])).fetchone()
            if not grant: fail('Unlock required',403)
        token = secrets.token_urlsafe(32)
        db = getdb(); db.execute('DELETE FROM tickets WHERE expires<?',(time.time(),))
        db.execute('INSERT INTO tickets VALUES (?,?,?,?,?)',(digest(token),tool_id,item['auth_version'],int(preview),time.time()+60))
        return jsonify(url='https://cts-'+item['slug']+'.'+app.config['CONTENT_SUFFIX']+'/launch?ticket='+token)

    def limit(scope, tool_id=''):
        db = getdb(); current = time.time()
        keys = [(scope+':global',200),(scope+':ip:'+digest(request.remote_addr or ''),40),
                (scope+':session:'+g.session['id'],8)]
        if tool_id: keys.append((scope+':tool:'+tool_id,40))
        db.execute('BEGIN IMMEDIATE')
        db.execute('DELETE FROM limits WHERE reset<?',(current,))
        blocked = False
        for key, maximum in keys:
            row = db.execute('SELECT count FROM limits WHERE key=?',(key,)).fetchone()
            if row and row['count'] >= maximum: blocked = True
            db.execute('INSERT INTO limits VALUES (?,1,?) ON CONFLICT(key) DO UPDATE SET count=count+1', (key,current+300))
        # Bound attacker-created keys independently of expiry.
        db.execute('DELETE FROM limits WHERE key IN (SELECT key FROM limits ORDER BY reset DESC LIMIT -1 OFFSET 4096)')
        db.commit()
        if blocked: fail('Too many attempts. Try again later.',429)

    def json_body():
        data = request.get_json(silent=True)
        if not isinstance(data,dict): fail('JSON object required')
        return data

    def revoke(tool_id):
        for table in ('grants','tickets','views'):
            getdb().execute('DELETE FROM '+table+' WHERE tool_id=?',(tool_id,))

    @app.patch('/api/admin/tools/<tool_id>')
    def update_tool(tool_id):
        admin()
        db = getdb(); db.execute('BEGIN IMMEDIATE')
        old = tool_row(tool_id)
        values = form_values(old)
        if values['password'] != old['password'] or values['published'] != old['published']:
            values['auth_version'] += 1
            revoke(tool_id)
        values['version'] += 1; values['updated_at'] = now()
        save(values,'update'); db.commit()
        return jsonify(tool=serialize(values))

    @app.delete('/api/admin/tools/<tool_id>')
    def delete_tool(tool_id):
        admin()
        db = getdb(); db.execute('BEGIN IMMEDIATE')
        tool_row(tool_id); revoke(tool_id)
        db.execute('DELETE FROM versions WHERE tool_id=?',(tool_id,))
        db.execute('DELETE FROM tools WHERE id=?',(tool_id,))
        audit('delete',tool_id); db.commit()
        return jsonify(ok=True)

    @app.get('/api/admin/tools/<tool_id>/versions')
    def versions(tool_id):
        admin(); tool_row(tool_id)
        return jsonify(versions=[dict(version=r['version'],created_at=r['created_at'],tool=serialize(json.loads(r['snapshot']))) for r in getdb().execute('SELECT * FROM versions WHERE tool_id=? ORDER BY version DESC',(tool_id,))])

    @app.post('/api/admin/tools/<tool_id>/rollback')
    def rollback(tool_id):
        admin(); data = json_body()
        if type(data.get('version')) is not int: fail('Integer version required')
        db=getdb(); db.execute('BEGIN IMMEDIATE')
        current=tool_row(tool_id)
        row=db.execute('SELECT snapshot FROM versions WHERE tool_id=? AND version=?',(tool_id,data['version'])).fetchone()
        if not row: fail('Version not found',404)
        values=json.loads(row['snapshot'])
        values.update(auth_version=current['auth_version']+1,version=current['version']+1,updated_at=now())
        revoke(tool_id); save(values,'rollback'); db.commit()
        return jsonify(tool=serialize(values))

    @app.get('/api/admin/audit')
    def audit_list():
        admin()
        return jsonify(events=[dict(r) for r in getdb().execute('SELECT * FROM audit ORDER BY id DESC LIMIT 500')])

    @app.post('/api/admin/logout')
    def logout():
        db=getdb(); db.execute('BEGIN IMMEDIATE')
        db.execute('DELETE FROM grants WHERE session_id=?',(g.session['id'],))
        db.execute('UPDATE sessions SET admin=0 WHERE id=?',(g.session['id'],))
        audit('logout'); db.commit()
        return jsonify(ok=True)

    @app.post('/api/admin/password')
    def change_admin_password():
        admin(); limit('admin-password'); data=json_body()
        new=data.get('new_password',''); old=data.get('current_password','')
        if not isinstance(new,str) or not 12<=len(new)<=1024: fail('Administrator password must be 12 to 1024 characters')
        db=getdb(); db.execute('BEGIN IMMEDIATE')
        current=db.execute("SELECT value FROM settings WHERE key='admin_password'").fetchone()[0]
        if not password_check(old,current): fail('Invalid current password',401)
        db.execute("UPDATE settings SET value=? WHERE key='admin_password'",(password_hash(new),))
        db.execute('UPDATE sessions SET admin=0 WHERE id!=?',(g.session['id'],))
        db.execute('DELETE FROM views WHERE preview=1'); db.execute('DELETE FROM tickets WHERE preview=1')
        audit('admin-password'); db.commit()
        return jsonify(ok=True)

    @app.get('/healthz')
    def health():
        getdb().execute('SELECT 1')
        return jsonify(ok=True)

    @app.get('/')
    @app.get('/admin')
    @app.get('/account')
    @app.get('/admin/<path:route>')
    @app.get('/tool/<slug>')
    @app.get('/share/<token>')
    def index(route=None,slug=None,token=None):
        response = send_from_directory(Path(app.root_path)/'static','index.html')
        g.public_cache = 'no-cache'
        return response

    @app.get('/assets/<path:name>')
    def assets(name):
        if any(part in ('', '.', '..') for part in name.split('/')) or '\\' in name: fail('Not found',404)
        if Path(name).suffix.lower() not in ('.js','.mjs','.css','.svg','.png','.jpg','.jpeg','.webp','.avif','.gif','.woff','.woff2','.ttf','.otf','.ico','.wasm'): fail('Not found',404)
        directory = Path(app.root_path)/'static'/'assets'
        target = directory/name
        if not target.resolve().is_relative_to(directory.resolve()) or not target.is_file(): fail('Not found',404)
        response = send_from_directory(directory,name)
        if re.fullmatch(r'[A-Za-z0-9_.-]+-[A-Za-z0-9_-]{8,}\.[A-Za-z0-9]+', target.name):
            g.public_cache = 'public, max-age=31536000, immutable'
        return response

    @app.get('/public-vendor/<name>')
    def public_vendor(name):
        # These version-pinned public libraries are never uploaded tool content.
        if name not in ('echarts-5.4.3.min.js', 'xlsx-0.20.0.full.min.js', 'xlsx-0.20.3.full.min.js'):
            fail('Not found',404)
        directory = Path(app.root_path)/'public-vendor'
        target = directory/name
        if not target.resolve().is_relative_to(directory.resolve()) or not target.is_file(): fail('Not found',404)
        response = send_from_directory(directory,name,mimetype='application/javascript')
        g.public_cache = 'public, max-age=31536000, immutable'
        return response

    @app.get('/vendor/<name>')
    def vendor(name):
        import re
        if not re.fullmatch(r'[A-Za-z0-9_.-]+\.js',name): fail('Not found',404)
        return send_from_directory(Path(app.root_path)/'vendor',name,mimetype='application/javascript')

    return app


# Lazy WSGI entrypoint avoids creating a production database when importing test helpers.
class _Application:
    instance = None
    def __call__(self, environ, start_response):
        if self.instance is None: self.instance = create_app()
        return self.instance(environ,start_response)

app = _Application()
