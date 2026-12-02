import io
import os
import tempfile
import unittest
from unittest.mock import patch

from app import create_app

CANONICAL = 'https://cts.aesc.ai'
ALIAS = 'https://cts.spdt.work'
ORIGINS = (CANONICAL, ALIAS)


class PortalOriginTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.config = {'TESTING': True, 'DATA_DIR': self.tmp.name,
                       'ADMIN_PASSWORD': 'local-test-password'}

    def make_app(self, origins=','.join(ORIGINS)):
        with patch.dict(os.environ, {'PORTAL_ORIGINS': origins}):
            return create_app(self.config)

    def test_env_allowlist_accepts_both_portal_hosts_only(self):
        app = self.make_app('  '+CANONICAL+', '+ALIAS+'  ')
        client = app.test_client()
        for origin in ORIGINS:
            with self.subTest(origin=origin):
                response = client.get('/api/session', base_url=origin)
                self.assertEqual(response.status_code, 200, response.data)
                self.assertIn('__Host-cts=', response.headers['Set-Cookie'])
        for host in ('evil.test', 'cts.spdt.work.evil.test', 'sub.cts.aesc.ai',
                     'cts.spdt.work:444', 'cts.aesc.ai.', 'cts-unknown.aesc.ai'):
            with self.subTest(host=host):
                self.assertEqual(client.get('/api/session', base_url='https://'+host).status_code, 404)
        self.assertEqual(client.get('/api/session', base_url='https://evil.test',
                                    headers={'X-Forwarded-Host': 'cts.aesc.ai',
                                             'X-Forwarded-Proto': 'https'}).status_code, 404)

    def test_writes_require_same_allowed_request_origin_and_csrf(self):
        app = self.make_app()
        for origin in ORIGINS:
            with self.subTest(origin=origin):
                client = app.test_client()
                csrf = client.get('/api/session', base_url=origin).json['csrf']
                for supplied, token in ((None, csrf), ('null', csrf),
                                        ('https://evil.test', csrf),
                                        (ORIGINS[1 - ORIGINS.index(origin)], csrf),
                                        (origin+'/', csrf), (origin, 'wrong'), (origin, '')):
                    headers = {'X-CSRF-Token': token}
                    if supplied is not None:
                        headers['Origin'] = supplied
                    response = client.post('/api/admin/login', base_url=origin,
                                           headers=headers, json={'password': 'local-test-password'})
                    self.assertEqual(response.status_code, 403, (supplied, response.data))
                response = client.post('/api/admin/login', base_url=origin,
                                       headers={'Origin': origin, 'X-CSRF-Token': csrf},
                                       json={'password': 'local-test-password'})
                self.assertEqual(response.status_code, 200, response.data)
                self.assertTrue(client.get('/api/session', base_url=origin).json['admin'])
                # Host-only sessions must not silently authenticate the other portal alias.
                other = ORIGINS[1 - ORIGINS.index(origin)]
                self.assertFalse(client.get('/api/session', base_url=other).json['admin'])
        # TLS terminates at the reverse proxy; backend transport is HTTP.
        client = app.test_client()
        csrf = client.get('/api/session', base_url=CANONICAL).json['csrf']
        response = client.post('/api/admin/login', base_url='http://cts.aesc.ai',
                               headers={'Origin': CANONICAL, 'X-CSRF-Token': csrf},
                               json={'password': 'local-test-password'})
        self.assertEqual(response.status_code, 200)
        response = client.post('/api/admin/logout', base_url='http://cts.aesc.ai',
                               headers={'Origin': 'http://cts.aesc.ai', 'X-CSRF-Token': csrf})
        self.assertEqual(response.status_code, 403)

    def test_both_aliases_share_tools_and_ticket_content_with_dual_frame_ancestors(self):
        from urllib.parse import urlsplit
        app = self.make_app()

        def write(client, origin, path, **kwargs):
            csrf = client.get('/api/session', base_url=origin).json['csrf']
            response = client.post(path, base_url=origin,
                                   headers={'Origin': origin, 'X-CSRF-Token': csrf}, **kwargs)
            response.request.close()
            return response

        clients = {origin: app.test_client() for origin in ORIGINS}
        for origin, client in clients.items():
            self.assertEqual(write(client, origin, '/api/admin/login',
                                   json={'password': 'local-test-password'}).status_code, 200)
        for origin, client in clients.items():
            uploaded = write(client, origin, '/api/admin/tools', data={
                'title': 'Dual portal tool', 'password': 'tool-password', 'published': 'true',
                'file': (io.BytesIO(b'<html>shared dual portal content</html>'), 'tool.html')})
            self.assertEqual(uploaded.status_code, 201, uploaded.data)
            tool = uploaded.json['tool']
            other = ORIGINS[1 - ORIGINS.index(origin)]
            self.assertIn(tool['id'], [item['id'] for item in clients[other].get(
                '/api/tools', base_url=other).json['tools']])
            created = write(client, origin, '/api/admin/tools/'+tool['id']+'/shares',
                            json={'password': 'share-password', 'max_visits': 2})
            self.assertEqual(created.status_code, 201, created.data)
            api = '/api/shares/'+created.json['url'].split('/')[-1]
            for visitor_origin in ORIGINS:
                visitor = app.test_client()
                self.assertEqual(visitor.get(api, base_url=visitor_origin).status_code, 200)
                opened = write(visitor, visitor_origin, api+'/open', json={'password': 'share-password'})
                self.assertEqual(opened.status_code, 200, opened.data)
                u = urlsplit(opened.json['url'])
                self.assertEqual(u.netloc, 'cts-'+tool['slug']+'.aesc.ai')
                host = 'https://'+u.netloc
                launch = visitor.get('/launch?'+u.query, base_url=host)
                self.assertEqual(launch.status_code, 303)
                cookie = launch.headers['Set-Cookie']
                for attribute in ('__Host-view=', 'Secure', 'HttpOnly', 'SameSite=None', 'Partitioned', 'Path=/'):
                    self.assertIn(attribute, cookie)
                self.assertNotIn('Domain=', cookie)
                self.assertEqual(visitor.get('/launch?'+u.query, base_url=host).status_code, 401)
                page = visitor.get('/', base_url=host)
                self.assertEqual(page.status_code, 200)
                self.assertIn(b'shared dual portal content', page.data)
                self.assertIn('sandbox allow-scripts allow-same-origin allow-forms allow-downloads allow-modals;',
                              page.headers['Content-Security-Policy'])
                ancestors = page.headers['Content-Security-Policy'].split('frame-ancestors ')[1].split(';')[0]
                self.assertEqual(set(ancestors.split()), set(ORIGINS))
                self.assertNotIn('Access-Control-Allow-Origin', page.headers)
            visitor = app.test_client()
            self.assertEqual(write(visitor, other, '/api/tools/'+tool['id']+'/open').status_code, 403)
            self.assertEqual(write(visitor, other, '/api/tools/'+tool['id']+'/unlock',
                                   json={'password': 'tool-password'}).status_code, 200)
            self.assertEqual(write(visitor, other, '/api/tools/'+tool['id']+'/open').status_code, 200)

    def test_default_is_canonical_only_and_portal_cookie_remains_lax(self):
        with patch.dict(os.environ, {}, clear=True):
            client = create_app(self.config).test_client()
        session = client.get('/api/session', base_url=CANONICAL)
        self.assertEqual(session.status_code, 200)
        cookie = session.headers['Set-Cookie']
        for attribute in ('__Host-cts=', 'Secure', 'HttpOnly', 'SameSite=Lax', 'Path=/'):
            self.assertIn(attribute, cookie)
        self.assertNotIn('Partitioned', cookie)
        self.assertNotIn('Domain=', cookie)
        self.assertEqual(client.get('/api/session', base_url=ALIAS).status_code, 404)

    def test_invalid_origin_configuration_fails_closed(self):
        for origins in ('', ' ', '*', 'https://*.aesc.ai', CANONICAL+'/',
                        CANONICAL+'/path', CANONICAL+'?x=1', CANONICAL+'#fragment',
                        'https://user:pass@cts.aesc.ai', 'javascript://cts.aesc.ai',
                        CANONICAL+"; frame-ancestors *", CANONICAL+','):
            with self.subTest(origins=origins):
                with self.assertRaises(ValueError):
                    self.make_app(origins)


if __name__ == '__main__':
    unittest.main()
