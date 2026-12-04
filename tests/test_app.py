import io
import os
import tempfile
import unittest

ORIGIN = 'https://cts.aesc.ai'

class PortalTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        from app import create_app
        self.app = create_app({'TESTING': True, 'DATA_DIR': self.tmp.name, 'ADMIN_PASSWORD': 'admin-password'})
        self.client = self.app.test_client()

    def tearDown(self):
        self.tmp.cleanup()

    def request(self, method, path, client=None, **kw):
        c = client or self.client
        csrf = c.get('/api/session', base_url=ORIGIN).json['csrf']
        response = c.open(path, method=method, base_url=ORIGIN,
                      headers={'Origin': ORIGIN, 'X-CSRF-Token': csrf}, **kw)
        response.request.close()
        response.request.environ['wsgi.input'].close()
        return response

    def login(self):
        r = self.request('POST', '/api/admin/login', json={'password': 'admin-password'})
        self.assertEqual(r.status_code, 200, r.data)

    def upload(self, password='tool-password', published='true', **extra):
        data = {'title': 'Example', 'description': 'desc', 'category': 'work', 'tags': '["one"]',
                'icon': 'code', 'sort_order': '1', 'published': published,
                'file': (io.BytesIO(b'<html><body>first</body></html>'), 'test.html')}
        if password: data['password'] = password
        else: data['public'] = 'true'
        data.update(extra)
        r = self.request('POST', '/api/admin/tools', data=data)
        self.assertEqual(r.status_code, 201, r.data)
        return r.json['tool']

    def test_session_and_exact_origin_csrf(self):
        r = self.client.get('/api/session', base_url=ORIGIN)
        self.assertFalse(r.json['admin'])
        self.assertIn('Secure', r.headers['Set-Cookie'])
        self.assertIn('__Host-cts=', r.headers['Set-Cookie'])
        for origin in (None, 'https://cts-bad.aesc.ai', 'https://evil.test'):
            headers = {'X-CSRF-Token': r.json['csrf']}
            if origin: headers['Origin'] = origin
            bad = self.client.post('/api/admin/login', base_url=ORIGIN, headers=headers, json={'password': 'admin-password'})
            self.assertEqual(bad.status_code, 403)
            self.assertIn('error', bad.json)
        self.login()
        self.assertTrue(self.client.get('/api/session', base_url=ORIGIN).json['admin'])

    def test_protected_isolation_tickets_and_upload(self):
        self.login()
        a, b = self.upload(), self.upload(password='different-password')
        self.assertNotEqual(a['slug'], b['slug'])
        visitor = self.app.test_client()
        host = 'https://cts-' + a['slug'] + '.aesc.ai'
        self.assertEqual(visitor.get('/', base_url=host).status_code, 401)
        self.assertEqual(visitor.get('/api/session', base_url=host).status_code, 404)
        self.assertEqual(self.request('POST', '/api/tools/%s/open' % a['id'], client=visitor).status_code, 403)
        self.assertEqual(self.request('POST', '/api/tools/%s/unlock' % a['id'], client=visitor, json={'password': 'tool-password'}).status_code, 200)
        self.assertEqual(self.request('POST', '/api/tools/%s/open' % b['id'], client=visitor).status_code, 403)
        url = self.request('POST', '/api/tools/%s/open' % a['id'], client=visitor).json['url']
        from urllib.parse import urlsplit
        u = urlsplit(url)
        launch = visitor.get(u.path+'?'+u.query, base_url=host)
        self.assertEqual(launch.status_code, 303)
        self.assertIn('__Host-view=', launch.headers['Set-Cookie'])
        self.assertEqual(visitor.get(u.path+'?'+u.query, base_url=host).status_code, 401)
        page = visitor.get('/', base_url=host)
        self.assertEqual(page.status_code, 200)
        self.assertIn(b'first', page.data)
        self.assertIn('sandbox allow-scripts allow-same-origin allow-forms allow-downloads allow-modals', page.headers['Content-Security-Policy'])
        self.assertNotIn('Access-Control-Allow-Origin', page.headers)
        self.assertEqual(visitor.get('/content/x.html', base_url=ORIGIN).status_code, 404)
        self.assertEqual(visitor.get('/api/tools', base_url=ORIGIN).json['tools'][0]['protected'], True)
        self.assertEqual(self.request('POST', '/api/admin/tools', data={'title': 'bad', 'password': 'long-password', 'file': (io.BytesIO(b'<html></html>'), '../../bad.html')}).status_code, 400)

    def launch(self, tool, client=None):
        from urllib.parse import urlsplit
        c = client or self.client
        r = self.request('POST', '/api/tools/'+tool['id']+'/open', client=c)
        self.assertEqual(r.status_code, 200, r.data)
        u = urlsplit(r.json['url'])
        self.assertEqual(c.get(u.path+'?'+u.query, base_url='https://'+u.netloc).status_code, 303)
        return 'https://'+u.netloc

    def test_rotations_rollback_drafts_delete_and_restart(self):
        self.login()
        tool = self.upload()
        visitor = self.app.test_client()
        self.request('POST', '/api/tools/'+tool['id']+'/unlock', client=visitor, json={'password': 'tool-password'})
        host = self.launch(tool, visitor)
        r = self.request('PATCH', '/api/admin/tools/'+tool['id'], data={'password': 'new-password'})
        self.assertEqual(r.status_code, 200, r.data)
        self.assertEqual(visitor.get('/', base_url=host).status_code, 401)
        self.assertEqual(self.request('POST', '/api/tools/'+tool['id']+'/open', client=visitor).status_code,403)
        r = self.request('PATCH', '/api/admin/tools/'+tool['id'], data={'file': (io.BytesIO(b'<html>second</html>'), 'new.html'), 'password': ''})
        self.assertEqual(r.status_code, 200, r.data)
        versions = self.client.get('/api/admin/tools/'+tool['id']+'/versions', base_url=ORIGIN).json['versions']
        self.assertEqual(len(versions),3)
        self.assertNotIn('password', str(versions))
        host = self.launch(tool)
        self.assertIn(b'second', self.client.get('/', base_url=host).data)
        r = self.request('POST', '/api/admin/tools/'+tool['id']+'/rollback', json={'version': 1})
        self.assertEqual(r.status_code,200,r.data)
        self.assertEqual(self.client.get('/', base_url=host).status_code,401)
        host = self.launch(tool)
        self.assertIn(b'first', self.client.get('/', base_url=host).data)
        self.assertEqual(self.request('PATCH', '/api/admin/tools/'+tool['id'], data={'published':'false'}).status_code,200)
        self.assertEqual(visitor.get('/api/tools', base_url=ORIGIN).json['tools'], [])
        self.assertEqual(visitor.get('/', base_url=host).status_code,401)
        self.assertEqual(self.request('POST', '/api/tools/'+tool['id']+'/open',client=visitor).status_code,404)
        host = self.launch(tool)
        self.assertEqual(self.client.get('/',base_url=host).status_code,200)
        from app import create_app
        restarted = create_app({'TESTING':True,'DATA_DIR':self.tmp.name,'ADMIN_PASSWORD':'changed-environment-password'})
        rc = restarted.test_client()
        self.assertEqual(self.request('POST','/api/admin/login',client=rc,json={'password':'admin-password'}).status_code,200)
        self.assertEqual(len(rc.get('/api/admin/tools',base_url=ORIGIN).json['tools']),1)
        events = self.client.get('/api/admin/audit',base_url=ORIGIN).json['events']
        self.assertTrue(any(e['action']=='rollback' for e in events))
        self.assertEqual(self.request('DELETE','/api/admin/tools/'+tool['id']).status_code,200)
        self.assertEqual(self.client.get('/',base_url=host).status_code,404)

    def test_admin_password_logout_public_and_validation(self):
        self.assertEqual(self.client.get('/api/admin/tools',base_url=ORIGIN).status_code,401)
        self.login()
        public = self.upload(password=None)
        visitor = self.app.test_client()
        host = self.launch(public,visitor)
        self.assertEqual(visitor.get('/',base_url=host).status_code,200)
        self.assertEqual(self.request('PATCH','/api/admin/tools/'+public['id'],data={'public':'false'}).status_code,400)
        for content,name in [(b'not html','bad.html'),(b'<html>\xff</html>','bad.html'),(b'<html></html>','bad.js'),(b'<html>'+b'x'*(20*1024*1024),'large.html')]:
            self.assertIn(self.request('POST','/api/admin/tools',data={'title':'x','public':'true','file':(io.BytesIO(content),name)}).status_code,(400,413))
        self.assertEqual(self.request('POST','/api/admin/password',json={'current_password':'wrong','new_password':'new-admin-password'}).status_code,401)
        self.assertEqual(self.request('POST','/api/admin/password',json={'current_password':'admin-password','new_password':'new-admin-password'}).status_code,200)
        self.assertEqual(self.request('POST','/api/admin/logout').status_code,200)
        self.assertFalse(self.client.get('/api/session',base_url=ORIGIN).json['admin'])
        self.assertEqual(self.request('POST','/api/admin/login',json={'password':'admin-password'}).status_code,401)
        self.assertEqual(self.request('POST','/api/admin/login',json={'password':'new-admin-password'}).status_code,200)

    def test_rate_limit_persistence_json_errors_static_and_health(self):
        self.assertEqual(self.client.get('/healthz',base_url=ORIGIN).status_code,200)
        for _ in range(10):
            r = self.request('POST','/api/admin/login',json={'password':'wrong'})
        self.assertEqual(r.status_code,429)
        for path in ('/app.py','/portal.sqlite3','/content/anything','/static/private.html','/api/unknown'):
            self.assertEqual(self.client.get(path,base_url=ORIGIN).status_code,404)
        self.assertEqual(self.client.post('/api/admin/login',base_url=ORIGIN).status_code,403)

    def test_seed_three_distinct_passwords_and_vendor_rules(self):
        import json
        from pathlib import Path
        from seed import seed_tools
        entries=[]
        for i in range(3):
            path=Path(self.tmp.name)/('source%s.html'%i)
            path.write_text('<html>seed %s</html>'%i)
            entries.append({'file':str(path),'title':'Seed %s'%i,'password':'unique-password-%s'%i})
        seeded=seed_tools(self.app,{'tools':entries},'admin-password')
        self.assertEqual(len(seeded),3)
        self.assertEqual(len(self.client.get('/api/tools',base_url=ORIGIN).json['tools']),3)
        self.assertEqual(seed_tools(self.app,{'tools':entries},'admin-password'),[])
        host='https://cts-'+seeded[0]['slug']+'.aesc.ai'
        self.assertEqual(self.client.get('/vendor/../../app.py',base_url=host).status_code,404)
        self.assertEqual(self.client.get('/vendor/page.html',base_url=host).status_code,404)
        self.login()
        public=self.upload(password=None)
        self.assertEqual(self.request('PATCH','/api/admin/tools/'+public['id'],data={'title':'Public renamed'}).status_code,200)

    def test_expired_ticket_malformed_json_cookie_rotation_and_private_modes(self):
        import sqlite3
        from pathlib import Path
        before=self.client.get('/api/session',base_url=ORIGIN)
        old=self.client.get_cookie('__Host-cts',domain='cts.aesc.ai').value
        self.login()
        self.assertNotEqual(old,self.client.get_cookie('__Host-cts',domain='cts.aesc.ai').value)
        tool=self.upload()
        r=self.request('POST','/api/tools/'+tool['id']+'/open')
        from urllib.parse import urlsplit
        u=urlsplit(r.json['url'])
        db=sqlite3.connect(Path(self.tmp.name)/'portal.sqlite3')
        db.execute('UPDATE tickets SET expires=0'); db.commit(); db.close()
        self.assertEqual(self.client.get(u.path+'?'+u.query,base_url='https://'+u.netloc).status_code,401)
        for data in ([], 'wrong', {'password': {}}):
            self.assertEqual(self.request('POST','/api/admin/login',json=data).status_code,400 if not isinstance(data,dict) else 401)
        if os.name != 'nt':
            for path in Path(self.tmp.name).glob('portal.sqlite3*'):
                self.assertEqual(path.stat().st_mode & 0o077,0)
            for path in (Path(self.tmp.name)/'content').iterdir():
                self.assertEqual(path.stat().st_mode & 0o077,0)

    def test_concurrent_ticket_consumption_and_unicode_csrf(self):
        from concurrent.futures import ThreadPoolExecutor
        from urllib.parse import urlsplit
        self.login()
        tool=self.upload()
        url=self.request('POST','/api/tools/'+tool['id']+'/open').json['url']
        u=urlsplit(url)
        def consume(_):
            with self.app.test_client() as client:
                return client.get(u.path+'?'+u.query,base_url='https://'+u.netloc).status_code
        with ThreadPoolExecutor(max_workers=2) as pool:
            self.assertEqual(sorted(pool.map(consume,range(2))),[303,401])
        response=self.client.post('/api/admin/logout',base_url=ORIGIN,headers={'Origin':ORIGIN,'X-CSRF-Token':'中文'})
        self.assertEqual(response.status_code,403)

    def test_portal_frame_csp_allows_content_subdomains(self):
        response=self.client.get('/api/session',base_url=ORIGIN)
        self.assertIn('frame-src https://*.aesc.ai',response.headers['Content-Security-Policy'])

    def test_portal_shell_routes_and_asset_denial(self):
        from unittest.mock import patch
        with patch('app.send_from_directory',return_value='portal-shell'):
            for path in ('/','/admin','/admin/tools','/tool/example'):
                self.assertEqual(self.client.get(path,base_url=ORIGIN).status_code,200)
        self.assertEqual(self.client.get('/assets/private.html',base_url=ORIGIN).status_code,404)

if __name__ == '__main__': unittest.main()
