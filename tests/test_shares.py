import sqlite3
import unittest
from pathlib import Path
import test_app

ORIGIN = test_app.ORIGIN


class ShareTests(unittest.TestCase):
    setUp = test_app.PortalTests.setUp
    tearDown = test_app.PortalTests.tearDown
    request = test_app.PortalTests.request
    login = test_app.PortalTests.login
    upload = test_app.PortalTests.upload

    def create_share(self, tool, visits=2):
        response = self.request('POST', '/api/admin/tools/'+tool['id']+'/shares',
                                json={'password': 'share-password', 'max_visits': visits})
        self.assertEqual(response.status_code, 201, response.data)
        return response.json

    def test_admin_create_list_validation_and_digest_only_storage(self):
        self.login()
        tool = self.upload()
        path = '/api/admin/tools/'+tool['id']+'/shares'
        visitor = self.app.test_client()
        self.assertEqual(visitor.get(path, base_url=ORIGIN).status_code, 401)
        self.assertEqual(self.request('POST', path, client=visitor,
                                    json={'password': 'share-password', 'max_visits': 2}).status_code, 401)
        for password, visits in [('short', 1), (None, 1), ('x'*1025, 1),
                                 ('share-password', -1),
                                 ('share-password', 100001), ('share-password', True),
                                 ('share-password', 1.5), ('share-password', '2')]:
            self.assertEqual(self.request('POST', path, json={'password': password, 'max_visits': visits}).status_code, 400)
        created = self.create_share(tool)
        share = created['share']
        self.assertEqual(set(share), {'id', 'remaining', 'max_visits', 'used', 'revoked', 'created_at'})
        self.assertEqual((share['remaining'], share['max_visits'], share['used'], share['revoked']), (2, 2, 0, False))
        token = created['url'].removeprefix('/share/')
        import base64
        self.assertGreaterEqual(len(base64.urlsafe_b64decode(token+'='*(-len(token)%4))), 32)
        listed = self.client.get(path, base_url=ORIGIN).json
        self.assertEqual(listed, {'shares': [share]})
        db = sqlite3.connect(Path(self.tmp.name)/'portal.sqlite3')
        dump = '\n'.join(db.iterdump())
        db.close()
        self.assertNotIn(token, dump)
        self.assertNotIn('share-password', dump)
        self.assertEqual(self.request('POST', '/api/admin/tools/missing/shares',
                                     json={'password': 'share-password', 'max_visits': 1}).status_code, 404)

    def test_unlimited_share_counts_opens_but_never_exhausts_and_can_be_revoked(self):
        from app import create_app
        self.login()
        tool = self.upload()
        created = self.create_share(tool, 0)
        self.assertIsNone(created['share']['remaining'])
        api = '/api/shares/'+created['url'].split('/')[-1]
        visitor = self.app.test_client()
        self.assertIsNone(visitor.get(api, base_url=ORIGIN).json['remaining'])
        self.assertEqual(self.request('POST', api+'/open', client=visitor, json={'password':'wrong'}).status_code, 401)
        for _ in range(3):
            self.assertEqual(self.request('POST', api+'/open', client=visitor, json={'password':'share-password'}).status_code, 200)
        listed = self.client.get('/api/admin/tools/'+tool['id']+'/shares', base_url=ORIGIN).json['shares'][0]
        self.assertEqual((listed['max_visits'], listed['used'], listed['remaining']), (0, 3, None))
        restarted = create_app({'TESTING': True, 'DATA_DIR': self.tmp.name})
        self.assertIsNone(restarted.test_client().get(api, base_url=ORIGIN).json['remaining'])
        self.assertEqual(self.request('DELETE', '/api/admin/shares/'+listed['id']).status_code, 200)
        self.assertEqual(self.request('POST', api+'/open', client=visitor, json={'password':'share-password'}).status_code, 410)

    def test_unlimited_share_auth_rotation_still_invalidates(self):
        self.login()
        tool = self.upload()
        created = self.create_share(tool, 0)
        api = '/api/shares/'+created['url'].split('/')[-1]
        self.assertEqual(self.request('PATCH', '/api/admin/tools/'+tool['id'], data={'password':'rotated-password'}).status_code, 200)
        self.assertEqual(self.client.get(api, base_url=ORIGIN).status_code, 410)
        self.assertEqual(self.request('POST', api+'/open', json={'password':'share-password'}).status_code, 410)

    def test_legacy_schema_migrates_without_changing_finite_shares(self):
        from app import create_app
        self.login()
        tool = self.upload()
        created = self.create_share(tool, 2)
        db = sqlite3.connect(Path(self.tmp.name)/'portal.sqlite3')
        before = db.execute('SELECT * FROM shares').fetchall()
        schema = db.execute("SELECT sql FROM sqlite_master WHERE name='shares'").fetchone()[0]
        legacy = schema.replace('max_visits>=0', 'max_visits>0').replace('max_visits=0 OR used<=max_visits', 'used<=max_visits')
        db.execute('ALTER TABLE shares RENAME TO legacy_shares')
        db.execute(legacy)
        db.execute('INSERT INTO shares SELECT * FROM legacy_shares')
        db.execute('DROP TABLE legacy_shares'); db.commit(); db.close()
        from concurrent.futures import ThreadPoolExecutor
        with ThreadPoolExecutor(max_workers=4) as pool:
            list(pool.map(lambda _: create_app({'TESTING':True, 'DATA_DIR':self.tmp.name}), range(4)))
        db = sqlite3.connect(Path(self.tmp.name)/'portal.sqlite3')
        self.assertEqual(db.execute('SELECT * FROM shares').fetchall(), before)
        db.close()
        unlimited = self.create_share(tool, 0)
        self.assertIsNone(unlimited['share']['remaining'])
        api = '/api/shares/'+created['url'].split('/')[-1]
        visitor = self.app.test_client()
        for expected in (200, 200, 410):
            self.assertEqual(self.request('POST', api+'/open', client=visitor, json={'password':'share-password'}).status_code, expected)

    def test_share_shell_route(self):
        from unittest.mock import patch
        with patch('app.send_from_directory', return_value='portal-shell'):
            self.assertEqual(self.client.get('/share/example', base_url=ORIGIN).status_code, 200)

    def test_concurrent_exhaustion_issues_exactly_one_last_ticket(self):
        from concurrent.futures import ThreadPoolExecutor
        from threading import Barrier
        from urllib.parse import urlsplit
        self.login()
        tool = self.upload()
        created = self.create_share(tool, 1)
        path = '/api/shares/'+created['url'].split('/')[-1]+'/open'
        barrier = Barrier(6)
        def attempt(_):
            client = self.app.test_client()
            csrf = client.get('/api/session', base_url=ORIGIN).json['csrf']
            barrier.wait()
            response = client.post(path, base_url=ORIGIN,
                                   headers={'Origin': ORIGIN, 'X-CSRF-Token': csrf},
                                   json={'password': 'share-password'})
            return response.status_code, response.json
        with ThreadPoolExecutor(max_workers=6) as pool:
            results = list(pool.map(attempt, range(6)))
        self.assertEqual(sorted(status for status, _ in results), [200, 410, 410, 410, 410, 410])
        url = next(body['url'] for status, body in results if status == 200)
        u = urlsplit(url)
        visitor = self.app.test_client()
        self.assertEqual(visitor.get(u.path+'?'+u.query, base_url='https://'+u.netloc).status_code, 303)
        self.assertEqual(visitor.get('/', base_url='https://'+u.netloc).status_code, 200)
        db = sqlite3.connect(Path(self.tmp.name)/'portal.sqlite3')
        self.assertEqual(db.execute('SELECT used FROM shares').fetchone()[0], 1)
        self.assertEqual(db.execute('SELECT COUNT(*) FROM grants').fetchone()[0], 0)
        db.close()

    def test_auth_changes_drafts_rollback_delete_and_restart(self):
        from app import create_app
        self.login()
        tool = self.upload()
        created = self.create_share(tool)
        api = '/api/shares/'+created['url'].split('/')[-1]
        restarted = create_app({'TESTING': True, 'DATA_DIR': self.tmp.name})
        visitor = restarted.test_client()
        self.assertEqual(visitor.get(api, base_url=ORIGIN).json['remaining'], 2)
        self.assertEqual(self.request('PATCH', '/api/admin/tools/'+tool['id'], data={'title': 'Renamed'}).status_code, 200)
        self.assertEqual(visitor.get(api, base_url=ORIGIN).json['title'], 'Renamed')
        self.assertEqual(self.request('PATCH', '/api/admin/tools/'+tool['id'], data={'password': 'changed-password'}).status_code, 200)
        self.assertEqual(self.request('POST', api+'/open', client=visitor, json={'password': 'share-password'}).status_code, 410)
        created = self.create_share(tool)
        api = '/api/shares/'+created['url'].split('/')[-1]
        self.assertEqual(self.request('PATCH', '/api/admin/tools/'+tool['id'], data={'published': 'false'}).status_code, 200)
        self.assertEqual(visitor.get(api, base_url=ORIGIN).status_code, 410)
        self.assertEqual(self.request('PATCH', '/api/admin/tools/'+tool['id'], data={'published': 'true'}).status_code, 200)
        self.assertEqual(self.request('POST', api+'/open', client=visitor, json={'password': 'share-password'}).status_code, 410)
        created = self.create_share(tool)
        api = '/api/shares/'+created['url'].split('/')[-1]
        self.assertEqual(self.request('POST', '/api/admin/tools/'+tool['id']+'/rollback', json={'version': 1}).status_code, 200)
        self.assertEqual(visitor.get(api, base_url=ORIGIN).status_code, 410)
        draft = self.upload(published='false')
        created = self.create_share(draft)
        self.assertEqual(visitor.get('/api/shares/'+created['url'].split('/')[-1], base_url=ORIGIN).status_code, 410)
        self.assertEqual(self.request('DELETE', '/api/admin/tools/'+tool['id']).status_code, 200)
        self.assertEqual(visitor.get(api, base_url=ORIGIN).status_code, 404)

    def test_rate_limit_wrong_password_never_consumes(self):
        self.login()
        tool = self.upload()
        created = self.create_share(tool)
        api = '/api/shares/'+created['url'].split('/')[-1]
        visitor = self.app.test_client()
        for _ in range(8):
            self.assertEqual(self.request('POST', api+'/open', client=visitor, json={'password': 'wrong'}).status_code, 401)
        self.assertEqual(self.request('POST', api+'/open', client=visitor, json={'password': 'share-password'}).status_code, 429)
        self.assertEqual(visitor.get(api, base_url=ORIGIN).json['remaining'], 2)
        self.assertEqual(self.request('POST', '/api/shares/missing/open', json={'password': 'share-password'}).status_code, 404)

    def test_revoke_requires_admin_and_permanently_denies_new_opens(self):
        self.login()
        tool = self.upload()
        created = self.create_share(tool)
        api = '/api/shares/'+created['url'].split('/')[-1]
        path = '/api/admin/shares/'+created['share']['id']
        visitor = self.app.test_client()
        self.assertEqual(self.request('DELETE', path, client=visitor).status_code, 401)
        self.assertEqual(self.request('DELETE', path).status_code, 200)
        self.assertEqual(self.request('DELETE', path).status_code, 200)
        self.assertEqual(visitor.get(api, base_url=ORIGIN).status_code, 410)
        self.assertEqual(self.request('POST', api+'/open', client=visitor,
                                      json={'password': 'share-password'}).status_code, 410)
        listed = self.client.get('/api/admin/tools/'+tool['id']+'/shares', base_url=ORIGIN).json['shares'][0]
        self.assertTrue(listed['revoked'])
        self.assertEqual(listed['remaining'], 2)
        self.assertEqual(self.request('DELETE', '/api/admin/shares/missing').status_code, 404)

    def test_share_password_ticket_last_visit_refresh_and_no_global_grant(self):
        from urllib.parse import urlsplit
        self.login()
        original = b'<html>\r\n<body>unchanged \xe4\xb8\xad<script>window.x=1</script></body></html>'
        import io
        tool = self.upload(file=(io.BytesIO(original), 'exact.html'))
        created = self.create_share(tool, 1)
        token = created['url'].split('/')[-1]
        api = '/api/shares/'+token
        visitor = self.app.test_client()
        self.assertEqual(visitor.get(api, base_url=ORIGIN).json, {'title': 'Example', 'remaining': 1})
        session = visitor.get('/api/session', base_url=ORIGIN)
        cookie = visitor.get_cookie('__Host-cts', domain='cts.aesc.ai').value
        for origin, csrf in [(None, session.json['csrf']), ('https://evil.test', session.json['csrf']),
                             (ORIGIN+'/', session.json['csrf']), (ORIGIN, 'wrong')]:
            headers = {'X-CSRF-Token': csrf}
            if origin: headers['Origin'] = origin
            self.assertEqual(visitor.post(api+'/open', base_url=ORIGIN, headers=headers,
                                          json={'password': 'share-password'}).status_code, 403)
        for password in ('tool-password', 'wrong', {}, None):
            self.assertEqual(self.request('POST', api+'/open', client=visitor,
                                          json={'password': password}).status_code, 401)
        opened = self.request('POST', api+'/open', client=visitor, json={'password': 'share-password'})
        self.assertEqual(opened.status_code, 200, opened.data)
        self.assertEqual(visitor.get_cookie('__Host-cts', domain='cts.aesc.ai').value, cookie)
        self.assertEqual(visitor.get(api, base_url=ORIGIN).json, {'title': 'Example', 'remaining': 0})
        self.assertEqual(self.request('POST', api+'/open', client=visitor,
                                      json={'password': 'share-password'}).status_code, 410)
        self.assertEqual(self.request('POST', '/api/tools/'+tool['id']+'/open', client=visitor).status_code, 403)
        u = urlsplit(opened.json['url'])
        host = 'https://'+u.netloc
        self.assertEqual(visitor.get(u.path+'?'+u.query, base_url=host).status_code, 303)
        self.assertEqual(visitor.get(u.path+'?'+u.query, base_url=host).status_code, 401)
        for _ in range(3):
            self.assertEqual(visitor.get('/', base_url=host).data, original)
        listed = self.client.get('/api/admin/tools/'+tool['id']+'/shares', base_url=ORIGIN).json['shares'][0]
        self.assertEqual((listed['used'], listed['remaining']), (1, 0))
        self.assertEqual(len(list((Path(self.tmp.name)/'content').iterdir())), 1)
        self.assertEqual(next((Path(self.tmp.name)/'content').iterdir()).read_bytes(), original)
