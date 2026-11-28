"""SQLite repository. Persistent schema is normalized; no browser state here."""
from contextlib import closing, contextmanager
import json
import sqlite3
from pathlib import Path
from .service import validate_library


class ConflictError(ValueError):
    pass


class LibraryRepository:
    def __init__(self, path):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with closing(self.connect()) as connection:
            connection.executescript(Path(__file__).with_name('schema.sql').read_text(encoding='utf-8'))
            cols = {row['name'] for row in connection.execute('PRAGMA table_info(entries)')}
            if 'visibility' not in cols:
                connection.execute(
                    "ALTER TABLE entries ADD COLUMN visibility TEXT NOT NULL DEFAULT 'public' CHECK(visibility IN ('public','draft'))"
                )
            connection.execute('INSERT OR IGNORE INTO schema_migrations(version) VALUES(2)')

    def connect(self):
        connection = sqlite3.connect(self.path, timeout=10, isolation_level=None)
        connection.row_factory = sqlite3.Row
        connection.execute('PRAGMA foreign_keys=ON')
        connection.execute('PRAGMA busy_timeout=10000')
        connection.execute('PRAGMA journal_mode=WAL')
        return connection

    @contextmanager
    def _transaction(self, mode=''):
        con = self.connect()
        try:
            con.execute(f'BEGIN {mode}'.strip())
            yield con
            con.execute('COMMIT')
        except BaseException:
            if con.in_transaction:
                con.execute('ROLLBACK')
            raise
        finally:
            con.close()

    def load(self):
        with self._transaction() as con:
            meta = con.execute('SELECT * FROM library_meta WHERE id=1').fetchone()
            worlds = []
            for w in con.execute('SELECT * FROM worlds ORDER BY position, id'):
                entries = []
                for e in con.execute('SELECT * FROM entries WHERE world_id=? ORDER BY position, id', (w['id'],)):
                    info = json.loads(e['info_json'])
                    info['fields'] = [
                        dict(row)
                        for row in con.execute(
                            'SELECT label, value FROM info_fields WHERE entry_id=? ORDER BY position',
                            (e['id'],),
                        )
                    ]
                    entries.append({
                        'id': e['id'],
                        'title': e['title'],
                        'parentId': e['parent_id'],
                        'position': e['position'],
                        'category': e['category'],
                        'visibility': e['visibility'] if e['visibility'] in ('public', 'draft') else 'public',
                        'html': e['body_html'],
                        'info': info,
                    })
                worlds.append({'id': w['id'], 'name': w['name'], 'theme': w['theme'], 'entries': entries})
            return {
                'revision': meta['revision'],
                'document': {
                    'version': 2,
                    'worlds': worlds,
                    'active': json.loads(meta['active_json']),
                } if worlds else None,
            }

    def save(self, document, expected_revision):
        data = validate_library(document)
        if type(expected_revision) is not int or expected_revision < 0:
            raise ValueError('revision 无效。')
        with self._transaction('IMMEDIATE') as con:
            revision = con.execute('SELECT revision FROM library_meta WHERE id=1').fetchone()[0]
            if revision != expected_revision:
                raise ConflictError('另一个页面已修改数据库。请先导出当前备份，再重新加载最新内容。')
            # A transactional replacement keeps snapshot import atomic and IDs stable.
            # Readers never see a partially moved subtree or half-imported library.
            con.execute('DELETE FROM info_fields')
            con.execute('DELETE FROM entries')
            con.execute('DELETE FROM worlds')
            for index, world in enumerate(data['worlds']):
                con.execute(
                    'INSERT INTO worlds VALUES(?,?,?,?)',
                    (world['id'], world['name'], world['theme'], index),
                )
                for entry in world['entries']:
                    info = {
                        'title': entry['info']['title'],
                        'image': entry['info']['image'],
                        'caption': entry['info']['caption'],
                        'illustration': entry['info']['illustration'],
                    }
                    con.execute(
                        'INSERT INTO entries(id,world_id,title,parent_id,position,category,body_html,info_json,visibility) VALUES(?,?,?,?,?,?,?,?,?)',
                        (
                            entry['id'],
                            world['id'],
                            entry['title'],
                            entry.get('parentId'),
                            entry['position'],
                            entry['category'],
                            entry['html'],
                            json.dumps(info, ensure_ascii=False),
                            entry['visibility'],
                        ),
                    )
                    con.executemany(
                        'INSERT INTO info_fields VALUES(?,?,?,?)',
                        [
                            (entry['id'], i, field['label'], field['value'])
                            for i, field in enumerate(entry['info']['fields'])
                        ],
                    )
            revision += 1
            con.execute(
                'UPDATE library_meta SET revision=?, active_json=? WHERE id=1',
                (revision, json.dumps(data['active'], ensure_ascii=False)),
            )
            return revision

    def backup(self, destination):
        dest_path = Path(destination)
        dest_path.parent.mkdir(parents=True, exist_ok=True)
        with closing(self.connect()) as source, closing(sqlite3.connect(dest_path)) as target:
            source.backup(target)
