-- 0009 (Phase 2): guarded publishing, schedules, Trash, aliases, game associations, staged order and private media.
-- Additive only: new columns default to the old behaviour, new tables start empty except for derived rows below.

/* ---------- revision guards ---------- */
ALTER TABLE pages ADD COLUMN save_token TEXT;
ALTER TABLE settings ADD COLUMN save_token TEXT;
ALTER TABLE builds ADD COLUMN save_token TEXT;
ALTER TABLE builds ADD COLUMN live_gen INTEGER NOT NULL DEFAULT 0;
ALTER TABLE games ADD COLUMN save_token TEXT;
ALTER TABLE games ADD COLUMN live_gen INTEGER NOT NULL DEFAULT 0;
ALTER TABLE devlog ADD COLUMN live_gen INTEGER NOT NULL DEFAULT 0;

/* ---------- Trash for posts (builds and games already have deleted_at) ---------- */
ALTER TABLE devlog ADD COLUMN deleted_at INTEGER;

/* ---------- game associations: stable game id; the legacy free-text game_slug is kept verbatim ---------- */
ALTER TABLE devlog ADD COLUMN game_id TEXT;
UPDATE devlog SET game_id = (SELECT g.id FROM games g WHERE g.slug = devlog.game_slug AND g.deleted_at IS NULL)
WHERE game_slug IS NOT NULL AND game_slug <> '';
CREATE INDEX idx_devlog_game ON devlog(game_id);

/* ---------- staged catalog order: games.sort stays the live order; draft_sort is the editor's order ---------- */
-- Normalise the live order to unique positions using the order visitors see today (sort, then updated_at), so the
-- new stable tie-break (id) can never reorder the current hub.
UPDATE games SET sort = (
  SELECT rn FROM (SELECT id, ROW_NUMBER() OVER (ORDER BY sort, updated_at, id) AS rn FROM games WHERE deleted_at IS NULL) x
  WHERE x.id = games.id
) WHERE deleted_at IS NULL;
ALTER TABLE games ADD COLUMN draft_sort INTEGER;
UPDATE games SET draft_sort = sort;
CREATE TABLE catalog_order (
  id            TEXT PRIMARY KEY,
  rev           INTEGER NOT NULL,
  token         TEXT,
  published_rev INTEGER NOT NULL DEFAULT 0,
  updated_at    INTEGER NOT NULL,
  published_at  INTEGER
);
INSERT INTO catalog_order (id, rev, published_rev, updated_at) VALUES ('games', 1, 1, 0);

/* ---------- old addresses keep working after a rename ---------- */
CREATE TABLE slug_aliases (
  owner_type TEXT NOT NULL CHECK (owner_type IN ('build', 'game', 'devlog')),
  slug       TEXT NOT NULL,
  owner_id   TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (owner_type, slug)
);
CREATE INDEX idx_alias_owner ON slug_aliases(owner_type, owner_id);

/* ---------- scheduled releases: the captured payload never changes after capture ---------- */
CREATE TABLE schedules (
  id            TEXT PRIMARY KEY,
  owner_type    TEXT NOT NULL CHECK (owner_type IN ('build', 'game', 'devlog')),
  owner_id      TEXT NOT NULL,
  payload_json  TEXT NOT NULL,
  draft_rev     INTEGER NOT NULL,
  base_live_gen INTEGER NOT NULL,
  run_at        INTEGER NOT NULL,
  tz            TEXT NOT NULL DEFAULT 'Asia/Jakarta',
  state         TEXT NOT NULL CHECK (state IN ('pending', 'done', 'canceled', 'superseded', 'failed')),
  attempts      INTEGER NOT NULL DEFAULT 0,
  lease_token   TEXT,
  lease_until   INTEGER,
  result        TEXT,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL,
  done_at       INTEGER
);
CREATE UNIQUE INDEX idx_schedules_one_pending ON schedules(owner_type, owner_id) WHERE state = 'pending';
CREATE INDEX idx_schedules_due ON schedules(state, run_at);
CREATE INDEX idx_schedules_owner ON schedules(owner_type, owner_id, created_at);

/* ---------- private media ---------- */
ALTER TABLE media ADD COLUMN key_prefix TEXT;
ALTER TABLE media ADD COLUMN public_at INTEGER;
ALTER TABLE media ADD COLUMN legacy_exposed INTEGER NOT NULL DEFAULT 0;
UPDATE media SET key_prefix = SUBSTR(original_key, 1, 2 + INSTR(SUBSTR(original_key, 3), '/') - 1)
WHERE original_key LIKE 'm/%/%';
CREATE INDEX idx_media_prefix ON media(key_prefix);
-- Before Phase 2 every upload was readable at /media/<key>. Record that history on every existing row.
UPDATE media SET legacy_exposed = 1;
-- Released = referenced by live content or by any previously published revision (those URLs were public on purpose).
UPDATE media SET public_at = created_at WHERE key_prefix IS NOT NULL AND (
  EXISTS (SELECT 1 FROM pages p WHERE p.published_json IS NOT NULL AND INSTR(p.published_json, media.key_prefix || '/') > 0)
  OR EXISTS (SELECT 1 FROM builds b WHERE b.published_json IS NOT NULL AND INSTR(b.published_json, media.key_prefix || '/') > 0)
  OR EXISTS (SELECT 1 FROM games g WHERE g.published_json IS NOT NULL AND INSTR(g.published_json, media.key_prefix || '/') > 0)
  OR EXISTS (SELECT 1 FROM settings s WHERE s.published_json IS NOT NULL AND INSTR(s.published_json, media.key_prefix || '/') > 0)
  OR EXISTS (SELECT 1 FROM devlog d WHERE d.status = 'published' AND (
       INSTR(COALESCE(d.hero_media_id, ''), media.key_prefix || '/') > 0 OR INSTR(COALESCE(d.hero_media_id, ''), '"' || media.key_prefix || '"') > 0
       OR INSTR(COALESCE(d.media_ids, ''), '"' || media.key_prefix || '"') > 0
       OR INSTR(COALESCE(d.blocks_json, ''), '"' || media.key_prefix || '"') > 0))
  OR EXISTS (SELECT 1 FROM versions v WHERE v.reason = 'publish' AND INSTR(v.snapshot_json, '"' || media.key_prefix || '"') > 0)
  OR EXISTS (SELECT 1 FROM pages p WHERE p.published_json IS NOT NULL AND INSTR(p.published_json, '"' || media.key_prefix || '"') > 0)
  OR EXISTS (SELECT 1 FROM builds b WHERE b.published_json IS NOT NULL AND INSTR(b.published_json, '"' || media.key_prefix || '"') > 0)
  OR EXISTS (SELECT 1 FROM games g WHERE g.published_json IS NOT NULL AND INSTR(g.published_json, '"' || media.key_prefix || '"') > 0)
  OR EXISTS (SELECT 1 FROM settings s WHERE s.published_json IS NOT NULL AND INSTR(s.published_json, '"' || media.key_prefix || '"') > 0)
);

/* Released non-media files (the CV): the current published CV and every CV that was published before. */
CREATE TABLE public_files (key TEXT PRIMARY KEY, public_at INTEGER NOT NULL);
INSERT OR IGNORE INTO public_files (key, public_at)
SELECT JSON_EXTRACT(published_json, '$.fileKey'), updated_at FROM settings
WHERE key = 'cv' AND JSON_VALID(published_json) AND JSON_EXTRACT(published_json, '$.fileKey') LIKE 'cv/%';
INSERT OR IGNORE INTO public_files (key, public_at)
SELECT JSON_EXTRACT(snapshot_json, '$.cv.fileKey'), created_at FROM versions
WHERE owner_type = 'settings' AND reason = 'publish' AND JSON_VALID(snapshot_json) AND JSON_EXTRACT(snapshot_json, '$.cv.fileKey') LIKE 'cv/%';
