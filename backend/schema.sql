PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS schema_migrations(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS library_meta(id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL DEFAULT 0, active_json TEXT NOT NULL DEFAULT '{}');
INSERT OR IGNORE INTO library_meta(id) VALUES(1);
CREATE TABLE IF NOT EXISTS worlds(id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, theme TEXT NOT NULL, position INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS entries(
 id TEXT PRIMARY KEY,
 world_id TEXT NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
 title TEXT NOT NULL,
 parent_id TEXT,
 position INTEGER NOT NULL CHECK(position>=0),
 category TEXT NOT NULL DEFAULT '词条',
 body_html TEXT NOT NULL DEFAULT '',
 info_json TEXT NOT NULL DEFAULT '{}',
 visibility TEXT NOT NULL DEFAULT 'public' CHECK(visibility IN ('public','draft')),
 UNIQUE(id,world_id), UNIQUE(world_id,title),
 CHECK(parent_id IS NULL OR parent_id<>id),
 FOREIGN KEY(parent_id,world_id) REFERENCES entries(id,world_id) DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX IF NOT EXISTS entry_siblings ON entries(world_id,parent_id,position);
CREATE TABLE IF NOT EXISTS info_fields(
 entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
 position INTEGER NOT NULL,
 label TEXT NOT NULL,
 value TEXT NOT NULL,
 PRIMARY KEY(entry_id,position)
);
INSERT OR IGNORE INTO schema_migrations(version) VALUES(1);
INSERT OR IGNORE INTO schema_migrations(version) VALUES(2);
