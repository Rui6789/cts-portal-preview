import io
import os
import sqlite3
import unittest
from pathlib import Path
from tests import test_app


# Binary bytes are deliberately not UTF-8: uploads must not decode/rewrite PDFs.
PDF = b'%PDF-1.7\n%\xe2\xe3\xcf\xd3\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n'


class PdfTests(unittest.TestCase):
    setUp = test_app.PortalTests.setUp
    tearDown = test_app.PortalTests.tearDown
    request = test_app.PortalTests.request
    login = test_app.PortalTests.login
    upload = test_app.PortalTests.upload
    launch = test_app.PortalTests.launch

    def pdf_tool(self, **extra):
        return self.upload(file=(io.BytesIO(PDF), 'slides.PDF'), **extra)

    def stored_file(self, tool):
        db = sqlite3.connect(Path(self.tmp.name) / 'portal.sqlite3')
        try:
            name = db.execute('SELECT file FROM tools WHERE id=?', (tool['id'],)).fetchone()[0]
        finally:
            db.close()
        return Path(self.tmp.name) / 'content' / name

    def viewer_fixture(self):
        # Isolate from the frontend build; only temporary test data is written.
        self.app.root_path = self.tmp.name
        static = Path(self.tmp.name) / 'static'
        (static / 'assets').mkdir(parents=True)
        (static / 'pdf-viewer.html').write_bytes(b'<html>PDF viewer</html>')
        (static / 'assets' / 'pdf-viewer.js').write_bytes(b'const pdf = "./document.pdf";')
        (static / 'assets' / 'pdf.worker.mjs').write_bytes(b'worker')

    def test_pdf_viewer_and_document_are_authenticated_and_range_preserves_bytes(self):
        self.login()
        self.viewer_fixture()
        tool = self.pdf_tool()
        host = 'https://cts-' + tool['slug'] + '.aesc.ai'
        outsider = self.app.test_client()
        for path in ('/', '/document.pdf', '/assets/pdf-viewer.js', '/assets/pdf.worker.mjs', '/vendor/private.js'):
            self.assertEqual(outsider.get(path, base_url=host).status_code, 401, path)
        self.launch(tool)
        with self.client.get('/', base_url=host) as page:
            self.assertEqual(page.data, b'<html>PDF viewer</html>')
            self.assertIn('sandbox allow-scripts', page.headers['Content-Security-Policy'])
        with self.client.get('/document.pdf', base_url=host) as document:
            self.assertEqual(document.status_code, 200)
            self.assertEqual(document.mimetype, 'application/pdf')
            self.assertEqual(document.data, PDF)
            self.assertEqual(document.headers['Cache-Control'], 'no-store')
        with self.client.get('/document.pdf', base_url=host, headers={'Range': 'bytes=3-12'}) as partial:
            self.assertEqual(partial.status_code, 206)
            self.assertEqual(partial.data, PDF[3:13])
            self.assertEqual(partial.headers['Content-Range'], 'bytes 3-12/' + str(len(PDF)))
        for path, data in (('/assets/pdf-viewer.js', b'const pdf = "./document.pdf";'),
                           ('/assets/pdf.worker.mjs', b'worker')):
            with self.client.get(path, base_url=host) as asset:
                self.assertEqual(asset.status_code, 200)
                self.assertEqual(asset.data, data)
        for path in ('/pdf-viewer.html', '/assets/../pdf-viewer.html', '/assets/../../portal.sqlite3', '/vendor/private.js'):
            self.assertEqual(self.client.get(path, base_url=host).status_code, 404, path)

    def test_pdf_size_limit_is_twenty_mebibytes(self):
        self.login()
        maximum = 20 * 1024 * 1024
        exact = PDF[:-6] + b' ' * (maximum - len(PDF)) + b'%%EOF\n'
        self.assertEqual(len(exact), maximum)
        tool = self.upload(file=(io.BytesIO(exact), 'large.pdf'))
        self.assertEqual(self.stored_file(tool).read_bytes(), exact)
        before = set((Path(self.tmp.name) / 'content').iterdir())
        response = self.request('POST', '/api/admin/tools', data={
            'title': 'Too large', 'public': 'true',
            'file': (io.BytesIO(exact + b' '), 'large.pdf')})
        self.assertEqual(response.status_code, 413)
        self.assertIn('20MB', response.json['error'])
        self.assertNotIn('HTML', response.json['error'])
        self.assertEqual(set((Path(self.tmp.name) / 'content').iterdir()), before)

    def test_pdf_revocation_covers_viewer_document_and_assets(self):
        self.login()
        self.viewer_fixture()
        tool = self.pdf_tool()
        visitor = self.app.test_client()
        self.assertEqual(self.request('POST', '/api/tools/' + tool['id'] + '/unlock',
                                     client=visitor, json={'password': 'tool-password'}).status_code, 200)
        host = self.launch(tool, visitor)
        with visitor.get('/document.pdf', base_url=host) as response:
            self.assertEqual(response.data, PDF)
        self.assertEqual(self.request('PATCH', '/api/admin/tools/' + tool['id'],
                                     data={'password': 'rotated-password'}).status_code, 200)
        for path in ('/', '/document.pdf', '/assets/pdf-viewer.js', '/assets/pdf.worker.mjs'):
            self.assertEqual(visitor.get(path, base_url=host).status_code, 401, path)

    def test_pdf_html_rollback_preserves_original_file_and_invalidates_views_and_shares(self):
        self.login()
        self.viewer_fixture()
        tool = self.pdf_tool(password=None)
        original = self.stored_file(tool)
        host = self.launch(tool)
        share = self.request('POST', '/api/admin/tools/' + tool['id'] + '/shares',
                             json={'password': 'share-password', 'max_visits': 1}).json
        token = share['url'].split('/')[-1]
        visitor = self.app.test_client()
        shared = self.request('POST', '/api/shares/' + token + '/open', client=visitor,
                              json={'password': 'share-password'})
        self.assertEqual(shared.status_code, 200)
        self.assertEqual(visitor.get(shared.json['url']).status_code, 303)
        with visitor.get('/document.pdf', base_url=host) as response:
            self.assertEqual(response.data, PDF)
        update = self.request('PATCH', '/api/admin/tools/' + tool['id'],
                              data={'file': (io.BytesIO(b'<html>replacement</html>'), 'new.html')})
        self.assertEqual(update.status_code, 200)
        self.assertEqual(self.client.get('/', base_url=host).data, b'<html>replacement</html>')
        self.assertEqual(self.client.get('/document.pdf', base_url=host).status_code, 404)
        self.assertEqual(original.read_bytes(), PDF)
        rollback = self.request('POST', '/api/admin/tools/' + tool['id'] + '/rollback', json={'version': 1})
        self.assertEqual(rollback.status_code, 200)
        for client in (self.client, visitor):
            for path in ('/', '/document.pdf', '/assets/pdf-viewer.js'):
                self.assertEqual(client.get(path, base_url=host).status_code, 401)
        self.assertEqual(visitor.get('/api/shares/' + token, base_url=test_app.ORIGIN).status_code, 410)
        self.assertEqual(self.stored_file(tool), original)
        self.launch(tool)
        with self.client.get('/document.pdf', base_url=host) as response:
            self.assertEqual(response.data, PDF)

    def test_invalid_pdf_header_or_eof_is_rejected_without_writing(self):
        self.login()
        for data in (b'<html>not a pdf</html>', b'%PDF-1.7\ntruncated',
                     b'garbage\n%%EOF', PDF + b'not whitespace'):
            with self.subTest(data=data):
                response = self.request('POST', '/api/admin/tools', data={
                    'title': 'Invalid', 'public': 'true',
                    'file': (io.BytesIO(data), 'invalid.pdf')})
                self.assertEqual(response.status_code, 400, response.data)
                self.assertEqual(list((Path(self.tmp.name) / 'content').iterdir()), [])

    def test_pdf_upload_stores_original_bytes_in_unique_private_files(self):
        self.login()
        first = self.pdf_tool()
        second = self.pdf_tool()
        a, b = self.stored_file(first), self.stored_file(second)
        self.assertEqual(a.suffix, '.pdf')
        self.assertNotEqual(a, b)
        self.assertEqual(a.read_bytes(), PDF)
        self.assertEqual(b.read_bytes(), PDF)
        if os.name != 'nt':
            self.assertEqual(a.stat().st_mode & 0o777, 0o600)
