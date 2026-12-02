"""Cache policy tests use isolated public fixtures, never production libraries."""
import io
import unittest
from pathlib import Path
from tests import test_app
from tests.test_pdf import PDF
from tests.test_zip_import import archive

ORIGINS = ('https://cts.aesc.ai', 'https://cts.spdt.work')
IMMUTABLE = 'public, max-age=31536000, immutable'
LIBRARIES = ('echarts-5.4.3.min.js', 'xlsx-0.20.0.full.min.js', 'xlsx-0.20.3.full.min.js')


class StaticCacheTests(unittest.TestCase):
    tearDown = test_app.PortalTests.tearDown
    request = test_app.PortalTests.request
    login = test_app.PortalTests.login
    upload = test_app.PortalTests.upload
    launch = test_app.PortalTests.launch

    def setUp(self):
        test_app.PortalTests.setUp(self)
        # Explicit aliases rather than environment-dependent configuration.
        self.app.config['TESTING'] = True
        from app import create_app
        self.app = create_app(dict(self.app.config, PORTAL_ORIGINS=','.join(ORIGINS)))
        self.app.root_path = self.tmp.name
        self.client = self.app.test_client()
        static = Path(self.tmp.name) / 'static'
        assets = static / 'assets'
        assets.mkdir(parents=True)
        (static / 'index.html').write_bytes(b'<html>portal</html>')
        (static / 'pdf-viewer.html').write_bytes(b'<html>viewer</html>')
        for name in ('index-Ab123456.js', 'style-12345678.css', 'worker-Ab123456.mjs',
                     'image-Ab123456.svg', 'font-Ab123456.woff2', 'plain.js',
                     'short-1234567.js', 'bad-Ab12!456.js', 'private-Ab123456.html'):
            (assets / name).write_bytes(b'fixture:' + name.encode())
        vendor = Path(self.tmp.name) / 'public-vendor'
        vendor.mkdir()
        for name in LIBRARIES + ('private.js',):
            (vendor / name).write_bytes(b'public:' + name.encode())

    def test_portal_shell_revalidates_and_only_fingerprinted_assets_are_immutable(self):
        for origin in ORIGINS:
            for path in ('/', '/admin', '/admin/tools', '/tool/example', '/share/token'):
                with self.subTest(origin=origin, path=path), self.client.get(path, base_url=origin) as r:
                    self.assertEqual(r.status_code, 200)
                    self.assertEqual(r.headers['Cache-Control'], 'no-cache')
            for name in ('index-Ab123456.js', 'style-12345678.css', 'worker-Ab123456.mjs',
                         'image-Ab123456.svg', 'font-Ab123456.woff2'):
                with self.subTest(origin=origin, name=name), self.client.get('/assets/'+name, base_url=origin) as r:
                    self.assertEqual(r.status_code, 200)
                    etag = r.headers['ETag']
                    self.assertEqual(r.headers['Cache-Control'], IMMUTABLE)
                    self.assertNotIn('Set-Cookie', r.headers)
                with self.client.get('/assets/'+name, base_url=origin, headers={'If-None-Match': etag}) as r:
                    self.assertEqual(r.status_code, 304)
                    self.assertEqual(r.headers['Cache-Control'], IMMUTABLE)

    def test_vite_base64url_hash_assets_are_immutable(self):
        assets = Path(self.tmp.name) / 'static' / 'assets'
        for name in ('main-nqbeYpL-.js', 'client-DLQxo-na.js', 'main-Ab12_456.js'):
            (assets / name).write_bytes(b'public static javascript')
            for origin in ORIGINS:
                with self.client.get('/assets/' + name, base_url=origin) as response:
                    self.assertEqual(response.status_code, 200)
                    self.assertEqual(response.headers['Cache-Control'], IMMUTABLE)
                    self.assertNotIn('Set-Cookie', response.headers)

    def test_public_vendor_allowlist_is_available_without_auth_on_known_hosts_only(self):
        self.login()
        tools = [self.upload(), self.upload(file=(io.BytesIO(PDF), 'doc.pdf')),
                 self.upload(file=(archive([('index.html', b'<html>zip</html>'),
                                           ('vendor/local.js', b'package-local')]), 'site.zip'))]
        hosts = ORIGINS + tuple('https://cts-'+t['slug']+'.aesc.ai' for t in tools)
        visitor = self.app.test_client()
        for host in hosts:
            for name in LIBRARIES:
                etag = ''
                with self.subTest(host=host, name=name), visitor.get('/public-vendor/'+name, base_url=host) as r:
                    self.assertEqual(r.status_code, 200)
                    self.assertEqual(r.data, b'public:'+name.encode())
                    self.assertEqual(r.headers['Cache-Control'], IMMUTABLE)
                    self.assertNotIn('Set-Cookie', r.headers)
                    self.assertEqual(r.headers['X-Content-Type-Options'], 'nosniff')
                    etag = r.headers['ETag']
                    if host not in ORIGINS:
                        self.assertIn('frame-ancestors '+' '.join(ORIGINS), r.headers['Content-Security-Policy'])
                with visitor.get('/public-vendor/'+name, base_url=host, headers={'If-None-Match': etag}) as r:
                    self.assertEqual(r.status_code, 304)
                    self.assertEqual(r.headers['Cache-Control'], IMMUTABLE)
            for name in ('private.js', '../app.py', '%2e%2e/app.py', 'nested/'+LIBRARIES[0],
                         'xlsx-0.20.4.full.min.js', LIBRARIES[0]+'%5c'):
                with self.subTest(host=host, bad=name), visitor.get('/public-vendor/'+name, base_url=host) as r:
                    self.assertEqual(r.status_code, 404)
                    self.assertEqual(r.headers['Cache-Control'], 'no-store')
        for host in ('https://evil.test', 'https://cts-unknown.aesc.ai', 'https://cts.aesc.ai.evil.test'):
            with visitor.get('/public-vendor/'+LIBRARIES[0], base_url=host) as r:
                self.assertEqual(r.status_code, 404)
                self.assertEqual(r.headers['Cache-Control'], 'no-store')
        (Path(self.tmp.name) / 'public-vendor' / LIBRARIES[0]).unlink()
        for host in hosts:
            with visitor.get('/public-vendor/'+LIBRARIES[0], base_url=host) as r:
                self.assertEqual(r.status_code, 404)
                self.assertEqual(r.headers['Cache-Control'], 'no-store')

    def test_private_tool_responses_remain_no_store_even_with_conditionals(self):
        self.login()
        tools = [(self.upload(), ('/',)),
                 (self.upload(file=(io.BytesIO(PDF), 'doc.pdf')),
                  ('/', '/document.pdf', '/assets/index-Ab123456.js', '/assets/worker-Ab123456.mjs')),
                 (self.upload(file=(archive([('index.html', b'<html>zip</html>'),
                                            ('assets/index-Ab123456.js', b'private build'),
                                            ('vendor/local.js', b'package-local')]), 'site.zip')),
                  ('/', '/assets/index-Ab123456.js', '/vendor/local.js'))]
        for tool, paths in tools:
            host = 'https://cts-'+tool['slug']+'.aesc.ai'
            outsider = self.app.test_client()
            for path in paths:
                with outsider.get(path, base_url=host, headers={'If-None-Match': '*'}) as r:
                    self.assertEqual(r.status_code, 401)
                    self.assertEqual(r.headers['Cache-Control'], 'no-store')
            opened = self.request('POST', '/api/tools/'+tool['id']+'/open')
            self.assertEqual(opened.headers['Cache-Control'], 'no-store')
            url = opened.json['url']
            with self.client.get(url) as r:
                self.assertEqual(r.status_code, 303)
                self.assertEqual(r.headers['Cache-Control'], 'no-store')
            with self.client.get(url) as r:
                self.assertEqual(r.status_code, 401)
                self.assertEqual(r.headers['Cache-Control'], 'no-store')
            for path in paths:
                with self.client.get(path, base_url=host) as r:
                    self.assertEqual(r.status_code, 200)
                    self.assertEqual(r.headers['Cache-Control'], 'no-store')
                    etag = r.headers.get('ETag', '*')
                    if path == '/vendor/local.js':
                        self.assertEqual(r.data, b'package-local')
                with self.client.get(path, base_url=host, headers={'If-None-Match': etag}) as r:
                    self.assertIn(r.status_code, (200, 304))
                    self.assertEqual(r.headers['Cache-Control'], 'no-store')
            with self.client.get('/missing', base_url=host) as r:
                self.assertEqual(r.status_code, 404)
                self.assertEqual(r.headers['Cache-Control'], 'no-store')

    def test_api_sessions_login_csrf_and_errors_remain_no_store(self):
        for origin in ORIGINS:
            visitor = self.app.test_client()
            for path in ('/api/session', '/api/tools', '/api/admin/tools', '/api/missing', '/healthz'):
                with visitor.get(path, base_url=origin) as r:
                    self.assertEqual(r.headers['Cache-Control'], 'no-store')
            csrf = visitor.get('/api/session', base_url=origin).json['csrf']
            for supplied, token, password, status in ((origin, csrf, 'admin-password', 200),
                                                     (origin, csrf, 'wrong', 401),
                                                     (ORIGINS[1-ORIGINS.index(origin)], csrf, 'admin-password', 403),
                                                     (origin, 'wrong', 'admin-password', 403)):
                with visitor.post('/api/admin/login', base_url=origin,
                                  headers={'Origin': supplied, 'X-CSRF-Token': token},
                                  json={'password': password}) as r:
                    self.assertEqual(r.status_code, status)
                    self.assertEqual(r.headers['Cache-Control'], 'no-store')
            with visitor.post('/public-vendor/'+LIBRARIES[0], base_url=origin) as r:
                self.assertEqual(r.status_code, 403)
                self.assertEqual(r.headers['Cache-Control'], 'no-store')

    def test_api_sessions_login_errors_and_conditional_shell_cache(self):
        for origin in ORIGINS:
            for path, status in (('/api/session', 200), ('/api/tools', 200),
                                 ('/api/admin/tools', 401), ('/missing', 404),
                                 ('/api/unknown', 404), ('/healthz', 200)):
                with self.subTest(origin=origin, path=path), self.client.get(path, base_url=origin) as r:
                    self.assertEqual(r.status_code, status)
                    self.assertEqual(r.headers['Cache-Control'], 'no-store')
            csrf = self.client.get('/api/session', base_url=origin).json['csrf']
            for headers, status in (({}, 403), ({'Origin': origin, 'X-CSRF-Token': csrf}, 200)):
                r = self.client.post('/api/admin/login', base_url=origin, headers=headers,
                                     json={'password': 'admin-password'})
                self.assertEqual(r.status_code, status)
                self.assertEqual(r.headers['Cache-Control'], 'no-store')
                r.close()
            with self.client.get('/', base_url=origin) as r:
                etag = r.headers['ETag']
            with self.client.get('/', base_url=origin, headers={'If-None-Match': etag}) as r:
                self.assertEqual(r.status_code, 304)
                self.assertEqual(r.headers['Cache-Control'], 'no-cache')

    def test_private_tool_responses_never_become_public_even_with_validators(self):
        self.login()
        tools = [(self.upload(), ('/',)),
                 (self.upload(file=(io.BytesIO(PDF), 'doc.pdf')),
                  ('/', '/document.pdf', '/assets/index-Ab123456.js', '/assets/worker-Ab123456.mjs')),
                 (self.upload(file=(archive([('index.html', b'<html>zip</html>'),
                                            ('assets/index-Ab123456.js', b'private-build'),
                                            ('vendor/local.js', b'package-local')]), 'site.zip')),
                  ('/', '/assets/index-Ab123456.js', '/vendor/local.js'))]
        outsider = self.app.test_client()
        for tool, paths in tools:
            host = 'https://cts-'+tool['slug']+'.aesc.ai'
            for path in paths:
                with outsider.get(path, base_url=host, headers={'If-None-Match': '*',
                                                               'If-Modified-Since': 'Wed, 01 Jan 2031 00:00:00 GMT'}) as r:
                    self.assertEqual(r.status_code, 401)
                    self.assertEqual(r.headers['Cache-Control'], 'no-store')
            opened = self.request('POST', '/api/tools/'+tool['id']+'/open')
            self.assertEqual(opened.headers['Cache-Control'], 'no-store')
            url = opened.json['url']
            with self.client.get(url) as r:
                self.assertEqual(r.status_code, 303)
                self.assertEqual(r.headers['Cache-Control'], 'no-store')
            with self.client.get(url) as r:
                self.assertEqual(r.status_code, 401)
                self.assertEqual(r.headers['Cache-Control'], 'no-store')
            for path in paths:
                with self.subTest(host=host, path=path), self.client.get(path, base_url=host) as r:
                    self.assertEqual(r.status_code, 200)
                    self.assertEqual(r.headers['Cache-Control'], 'no-store')
                    etag = r.headers.get('ETag', '*')
                    if path == '/vendor/local.js':
                        self.assertEqual(r.data, b'package-local')
                with self.client.get(path, base_url=host, headers={'If-None-Match': etag}) as r:
                    self.assertIn(r.status_code, (200, 304))
                    self.assertEqual(r.headers['Cache-Control'], 'no-store')
            with self.client.get('/missing', base_url=host) as r:
                self.assertEqual(r.status_code, 404)
                self.assertEqual(r.headers['Cache-Control'], 'no-store')
            if '/document.pdf' in paths:
                with self.client.get('/document.pdf', base_url=host, headers={'Range': 'bytes=0-7'}) as r:
                    self.assertEqual(r.status_code, 206)
                    self.assertEqual(r.headers['Cache-Control'], 'no-store')

    def test_unhashed_missing_unsafe_assets_and_missing_index_are_no_store(self):
        for origin in ORIGINS:
            for path, status in (('/assets/plain.js', 200), ('/assets/short-1234567.js', 200),
                                 ('/assets/bad-Ab12!456.js', 200), ('/assets/missing-Ab123456.js', 404),
                                 ('/assets/private-Ab123456.html', 404), ('/assets/../index.html', 404),
                                 ('/assets/%2e%2e/index.html', 404), ('/assets/foo/../index-Ab123456.js', 404),
                                 ('/assets/foo%5cindex-Ab123456.js', 404)):
                with self.subTest(origin=origin, path=path), self.client.get(path, base_url=origin) as r:
                    self.assertEqual(r.status_code, status)
                    self.assertEqual(r.headers['Cache-Control'], 'no-store')
        (Path(self.tmp.name) / 'static' / 'index.html').unlink()
        with self.client.get('/', base_url=ORIGINS[0]) as r:
            self.assertEqual(r.status_code, 404)
            self.assertEqual(r.headers['Cache-Control'], 'no-store')
