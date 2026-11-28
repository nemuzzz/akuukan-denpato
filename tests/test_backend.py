import base64
from contextlib import closing
import copy
import hashlib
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

TINY_PNG_BYTES = base64.b64decode(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
)
TINY_PNG_URL = 'data:image/png;base64,' + base64.b64encode(TINY_PNG_BYTES).decode('ascii')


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

    def test_visibility_migration_and_asset_validation(self):
        # Simulate an older v1 SQLite database missing the visibility column.
        legacy_path = Path(self.temp.name) / 'legacy.sqlite3'
        with closing(sqlite3.connect(legacy_path)) as con:
            con.executescript(
                """
                CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
                CREATE TABLE library_meta(id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL DEFAULT 0, active_json TEXT NOT NULL DEFAULT '{}');
                INSERT INTO library_meta(id, revision, active_json) VALUES(1, 3, '{}');
                CREATE TABLE worlds(id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, theme TEXT NOT NULL, position INTEGER NOT NULL);
                CREATE TABLE entries(
                    id TEXT PRIMARY KEY,
                    world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
                    title TEXT NOT NULL,
                    parent_id TEXT,
                    position INTEGER NOT NULL CHECK(position>=0),
                    category TEXT NOT NULL DEFAULT '词条',
                    body_html TEXT NOT NULL DEFAULT '',
                    info_json TEXT NOT NULL DEFAULT '{}'
                );
                CREATE TABLE info_fields(entry_id TEXT NOT NULL, position INTEGER NOT NULL, label TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(entry_id,position));
                INSERT INTO worlds VALUES('w1', '旧世界', '#2563eb', 0);
                INSERT INTO entries VALUES('e1', 'w1', '旧词条', NULL, 0, '词条', '<p>hi</p>', '{"title":"旧词条","image":"","caption":"","illustration":false}');
                """
            )
            con.commit()
        migrated_repo = LibraryRepository(legacy_path)
        loaded = migrated_repo.load()
        self.assertEqual(loaded['document']['worlds'][0]['entries'][0]['visibility'], 'public')

        # Draft visibility persists cleanly after migration.
        doc = loaded['document']
        doc['worlds'][0]['entries'][0]['visibility'] = 'draft'
        digest = hashlib.sha256(TINY_PNG_BYTES).hexdigest()
        doc['worlds'][0]['entries'][0]['info']['image'] = f'assets/{digest}.png'
        self.assertEqual(migrated_repo.save(doc, 3), 4)
        reloaded = migrated_repo.load()['document']
        self.assertEqual(reloaded['worlds'][0]['entries'][0]['visibility'], 'draft')
        self.assertEqual(reloaded['worlds'][0]['entries'][0]['info']['image'], f'assets/{digest}.png')

        # Reject invalid visibility and unsafe asset paths.
        bad_vis = copy.deepcopy(doc)
        bad_vis['worlds'][0]['entries'][0]['visibility'] = 'hidden'
        with self.assertRaises(ValidationError):
            migrated_repo.save(bad_vis, 4)

        for bad_img in ['assets/../evil.png', 'https://evil.example/a.png', 'assets/nothex.png']:
            bad_doc = copy.deepcopy(doc)
            bad_doc['worlds'][0]['entries'][0]['info']['image'] = bad_img
            with self.assertRaises(ValidationError):
                migrated_repo.save(bad_doc, 4)

    def test_api_and_private_files(self):
        assets_dir = Path(self.temp.name) / 'assets'
        server = ThreadingHTTPServer(
            ('127.0.0.1', 0),
            make_handler(self.repo, (ROOT / 'dist').resolve(), assets_dir),
        )
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        base = f'http://127.0.0.1:{server.server_port}'
        try:
            # Upload and retrieve content-addressed PNG asset.
            asset_req = Request(
                base + '/api/assets',
                json.dumps({'dataUrl': TINY_PNG_URL}).encode(),
                {'Content-Type': 'application/json'},
                method='POST',
            )
            with urlopen(asset_req) as response:
                asset_res = json.load(response)
            expected_path = f'assets/{hashlib.sha256(TINY_PNG_BYTES).hexdigest()}.png'
            self.assertEqual(asset_res['path'], expected_path)
            self.assertTrue((assets_dir / Path(expected_path).name).is_file())

            with urlopen(base + '/' + expected_path) as response:
                self.assertEqual(response.status, 200)
                self.assertEqual(response.read(), TINY_PNG_BYTES)
                self.assertIn('immutable', response.headers.get('Cache-Control', ''))

            # Reject corrupt PNG magic bytes.
            bad_asset_req = Request(
                base + '/api/assets',
                json.dumps({'dataUrl': 'data:image/png;base64,' + base64.b64encode(b'notapng').decode()}).encode(),
                {'Content-Type': 'application/json'},
                method='POST',
            )
            with self.assertRaises(HTTPError) as error:
                urlopen(bad_asset_req)
            self.assertEqual(error.exception.code, 400)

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
            for path in ['/../data/wiki.sqlite3', '/frontend/seed.json', '/%2e%2e/server.py', '/assets/../wiki.sqlite3']:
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
