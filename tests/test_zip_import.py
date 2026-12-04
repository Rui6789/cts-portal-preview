import io
import zipfile
import unittest
import warnings
from pathlib import Path
from tests import test_app
ORIGIN = test_app.ORIGIN


def archive(files):
    out = io.BytesIO()
    with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
        for name, data in files:
            entry = name
            if isinstance(name, str) and chr(92) in name:
                entry = zipfile.ZipInfo('placeholder')
                entry.filename = entry.orig_filename = name
            with warnings.catch_warnings():
                warnings.simplefilter('ignore', UserWarning)
                z.writestr(entry, data)
    out.seek(0)
    return out


class ZipImportTests(unittest.TestCase):
    setUp = test_app.PortalTests.setUp
    tearDown = test_app.PortalTests.tearDown
    request = test_app.PortalTests.request
    login = test_app.PortalTests.login
    upload = test_app.PortalTests.upload
    launch = test_app.PortalTests.launch
    def test_zip_resources_authorized_and_preserved(self):
        self.login()
        html = b'<html><script src="assets/app.js"></script><link rel="stylesheet" href="assets/app.css"></html>'
        tool = self.upload(file=(archive([('site/index.html', html), ('site/assets/app.js', b'window.answer=42;'), ('site/assets/app.css', b'body{color:red}'), ('site/assets/img.png', b'\x89PNG\r\n\x1a\n')]), 'site.zip'))
        host = 'https://cts-'+tool['slug']+'.aesc.ai'
        outsider = self.app.test_client()
        self.assertEqual(outsider.get('/assets/app.js', base_url=host).status_code, 401)
        self.launch(tool)
        page = self.client.get('/', base_url=host)
        self.assertEqual(page.data, html)
        self.assertIn('charset=utf-8', page.content_type)
        js = self.client.get('/assets/app.js', base_url=host)
        self.assertEqual(js.status_code, 200)
        self.assertEqual(js.data, b'window.answer=42;')
        self.assertIn('javascript', js.content_type)
        self.assertEqual(self.client.get('/assets/app.css', base_url=host).data, b'body{color:red}')
        self.assertEqual(outsider.get('/vendor/private.js', base_url=host).status_code, 401)
        self.assertEqual(self.client.get('/missing.js', base_url=host).status_code, 404)
        self.assertEqual(self.client.get('/../portal.sqlite3', base_url=host).status_code, 404)
        self.assertEqual(self.client.get('/assets/app.js', base_url=ORIGIN).status_code, 404)

    def test_zip_update_and_rollback_to_single_html(self):
        self.login()
        tool = self.upload(file=(io.BytesIO(b'<html>single</html>'), 'index.html'))
        r = self.request('PATCH', '/api/admin/tools/'+tool['id'], data={'file': (archive([('index.html', b'<html>bundle</html>'), ('a.js', b'one')]), 'bundle.zip')})
        self.assertEqual(r.status_code, 200, r.data)
        host = self.launch(tool)
        self.assertEqual(self.client.get('/a.js', base_url=host).data, b'one')
        self.assertEqual(self.request('POST', '/api/admin/tools/'+tool['id']+'/rollback', json={'version': 1}).status_code, 200)
        host = self.launch(tool)
        self.assertEqual(self.client.get('/', base_url=host).data, b'<html>single</html>')
        self.assertEqual(self.client.get('/a.js', base_url=host).status_code, 404)
        r = self.request('PATCH', '/api/admin/tools/'+tool['id'], data={'file': (archive([('index.html', b'<html>second bundle</html>'), ('b.js', b'two')]), 'second.zip')})
        self.assertEqual(r.status_code, 200)
        host = self.launch(tool)
        self.assertEqual(self.client.get('/b.js', base_url=host).data, b'two')
        self.request('POST', '/api/admin/tools/'+tool['id']+'/rollback', json={'version': 2})
        host = self.launch(tool)
        self.assertEqual(self.client.get('/a.js', base_url=host).data, b'one')
        self.assertEqual(self.client.get('/b.js', base_url=host).status_code, 404)

    def test_zip_special_entries_and_limits(self):
        import stat
        self.login()
        symlink = zipfile.ZipInfo('link.js'); symlink.create_system = 3
        symlink.external_attr = (stat.S_IFLNK | 0o777) << 16
        cases = [archive([('index.html', b'<html></html>'), (symlink, b'../../secret')]),
                 archive([('index.html', b'<html></html>')]+[(str(i)+'.txt', b'x') for i in range(500)]),
                 io.BytesIO(b'not a ZIP'),
                 archive([('index.html', b'<html></html>'), ('launch/x.js', b'x')])]
        for data in cases:
            r = self.request('POST', '/api/admin/tools', data={'title':'invalid', 'public':'true', 'file':(data, 'invalid.zip')})
            self.assertIn(r.status_code, (400,413), r.data)

    def test_zip_assets_follow_revocation_and_do_not_execute_server_code(self):
        self.login()
        tool = self.upload(file=(archive([('index.html', b'<html>one</html>'), ('vendor/local.js', b'local'), ('sub/index.html', b'<html>nested</html>')]), 'site.zip'))
        host = self.launch(tool)
        self.assertEqual(self.client.get('/vendor/local.js', base_url=host).data, b'local')
        self.assertEqual(self.client.get('/sub/', base_url=host).data, b'<html>nested</html>')
        directory = self.client.get('/sub?mode=test', base_url=host)
        self.assertEqual(directory.status_code, 308)
        self.assertEqual(directory.headers['Location'], '/sub/?mode=test')
        self.request('PATCH', '/api/admin/tools/'+tool['id'], data={'password': 'rotated-password'})
        self.assertEqual(self.client.get('/vendor/local.js', base_url=host).status_code, 401)

    def test_unsafe_zip_rejected_without_extraction(self):
        self.login()
        cases = [ [('index.html', b'<html></html>'), ('../escape.js', b'bad')], [('a/index.html', b'<html></html>'), ('b/index.html', b'<html></html>')], [('readme.txt', b'none')], [('index.html', b'<html></html>'), ('/abs.js', b'bad')], [('index.html', b'<html></html>'), ('a\\b.js', b'bad')], [('index.html', b'<html></html>'), ('index.html', b'<html>duplicate</html>')], [('index.html', b'<html></html>'), ('file.php', b'bad')], [('index.html', b'<html></html>'), ('bomb.txt', b'0'*(2*1024*1024))] ]
        for files in cases:
            with self.subTest(names=[n for n, _ in files]):
                before = set(Path(self.tmp.name, 'content').rglob('*'))
                r = self.request('POST', '/api/admin/tools', data={'title':'invalid', 'public':'true', 'file':(archive(files), 'invalid.zip')})
                self.assertIn(r.status_code, (400, 413), r.data)
                self.assertEqual(set(Path(self.tmp.name, 'content').rglob('*')), before)
