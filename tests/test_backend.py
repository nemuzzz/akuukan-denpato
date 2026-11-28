from contextlib import closing
import copy
import json
import sqlite3
import tempfile
import threading
import unittest
from pathlib import Path
from urllib.request import Request, urlopen
from urllib.error import HTTPError
from http.server import ThreadingHTTPServer
from backend.database import LibraryRepository, ConflictError
from backend.service import ValidationError
from server import make_handler, ROOT


class DatabaseTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.path = Path(self.temp.name) / 'wiki.sqlite3'
        self.repo = LibraryRepository(self.path)
        self.seed = json.loads((ROOT / 'frontend/seed.json').read_text(encoding='utf-8'))

    def tearDown(self):
        self.temp.cleanup()

    def test_restart_roundtrip(self):
        self.assertEqual(self.repo.save(self.seed, 0), 1)
        actual = LibraryRepository(self.path).load()['document']
        for w in self.seed['worlds']:
            found = next(x for x in actual['worlds'] if x['id'] == w['id'])
            self.assertEqual({e['id']: e for e in found['entries']}, {e['id']: e for e in w['entries']})

    def test_conflict_preserves_newest(self):
        self.repo.save(self.seed, 0)
        data = copy.deepcopy(self.seed)
        data['worlds'][0]['name'] = '最新改动'
        self.repo.save(data, 1)
        with self.assertRaises(ConflictError):
            self.repo.save(self.seed, 1)
        self.assertEqual(self.repo.load()['document']['worlds'][0]['name'], '最新改动')

    def test_invalid_tree_rolls_back(self):
        self.repo.save(self.seed, 0)
        for parent in ['missing', self.seed['worlds'][1]['entries'][0]['id'], self.seed['worlds'][0]['entries'][0]['id']]:
            data = copy.deepcopy(self.seed)
            data['worlds'][0]['entries'][0]['parentId'] = parent
            with self.assertRaises(ValidationError):
                self.repo.save(data, 1)
            self.assertEqual(self.repo.load()['revision'], 1)

    def test_defensive_validation_rejects_bad_inputs_and_strips_extra_info_keys(self):
        # Oversized whitespace-padded name rejected
        padded = copy.deepcopy(self.seed)
        padded['worlds'][0]['name'] = ' ' * 120 + '星'
        with self.assertRaises(ValidationError):
            self.repo.save(padded, 0)

        # Whitespace-only info field label rejected
        blank_label = copy.deepcopy(self.seed)
        blank_label['worlds'][0]['entries'][0]['info']['fields'][0]['label'] = '   '
        with self.assertRaises(ValidationError):
            self.repo.save(blank_label, 0)

        # Bool revision rejected
        with self.assertRaises(ValueError):
            self.repo.save(self.seed, True)

        # Unknown extra keys inside info are stripped before persisting
        extra_info = copy.deepcopy(self.seed)
        extra_info['worlds'][0]['entries'][0]['info']['maliciousBlob'] = 'X' * 1000
        self.assertEqual(self.repo.save(extra_info, 0), 1)
        loaded = self.repo.load()['document']
        self.assertNotIn('maliciousBlob', loaded['worlds'][0]['entries'][0]['info'])

    def test_database_foreign_key(self):
        self.repo.save(self.seed, 0)
        with self.assertRaises(sqlite3.IntegrityError):
            with closing(self.repo.connect()) as con:
                con.execute('BEGIN')
                con.execute(
                    'UPDATE entries SET parent_id=? WHERE id=?',
                    ('nonexistent', self.seed['worlds'][0]['entries'][0]['id']),
                )
                con.execute('COMMIT')

    def test_backup(self):
        self.repo.save(self.seed, 0)
        target = Path(self.temp.name) / 'copy.sqlite3'
        self.repo.backup(target)
        self.assertEqual(LibraryRepository(target).load(), self.repo.load())

    def test_api_and_private_files(self):
        server = ThreadingHTTPServer(('127.0.0.1', 0), make_handler(self.repo, (ROOT / 'dist').resolve()))
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        base = f'http://127.0.0.1:{server.server_port}'
        try:
            request = Request(
                base + '/api/library',
                json.dumps({'revision': 0, 'document': self.seed}).encode(),
                {'Content-Type': 'application/json'},
                method='PUT',
            )
            with urlopen(request) as response:
                self.assertEqual(json.load(response)['revision'], 1)
                self.assertEqual(response.headers.get('X-Frame-Options'), 'DENY')
            with urlopen(base + '/api/library') as response:
                self.assertEqual(json.load(response)['document']['version'], 2)
            with urlopen(base + '/favicon.ico') as response:
                self.assertEqual(response.status, 204)
            with self.assertRaises(HTTPError) as error:
                urlopen(request)
            self.assertEqual(error.exception.code, 409)
            for path in ['/../data/wiki.sqlite3', '/frontend/seed.json', '/%2e%2e/server.py']:
                with self.assertRaises(HTTPError) as error:
                    urlopen(base + path)
                self.assertEqual(error.exception.code, 404)
            cross = Request(base + '/api/library', headers={'Origin': 'https://external.example'})
            with self.assertRaises(HTTPError) as error:
                urlopen(cross)
            self.assertEqual(error.exception.code, 403)
        finally:
            server.shutdown()
            server.server_close()
            thread.join()


if __name__ == '__main__':
    unittest.main()
