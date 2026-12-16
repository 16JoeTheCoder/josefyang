-- Notebook: Josef's project write-ups (admin "Projects"). One note per project idea; exported to an AI to build its page.
CREATE TABLE notes (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'idea' CHECK (status IN ('idea', 'writing', 'ready', 'built')),
  body TEXT NOT NULL DEFAULT '',
  images_json TEXT NOT NULL DEFAULT '[]',
  rev INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  trashed_at INTEGER
);
CREATE INDEX notes_updated ON notes (trashed_at, updated_at DESC);

-- Snapshots for history and restore. Taken at most every 2 minutes while typing, and always before a big delete or a restore.
CREATE TABLE note_revisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  note_id TEXT NOT NULL,
  rev INTEGER NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL,
  body TEXT NOT NULL,
  images_json TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT 'autosave',
  created_at INTEGER NOT NULL
);
CREATE INDEX note_revisions_note ON note_revisions (note_id, id DESC);
