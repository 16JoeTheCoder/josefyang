-- 0010 (Phase 3): media search name and import leases, plus indexes for bounded Dashboard reads. Additive only.

-- Searchable file name (was only inside variants_json). Upload writes both.
ALTER TABLE media ADD COLUMN name TEXT;
UPDATE media SET name = JSON_EXTRACT(variants_json, '$.name') WHERE JSON_VALID(variants_json);

-- Import lease: an upload made for an archive import that has not committed yet. Commit clears it; cancel or the
-- weekly sweep deletes private, unreferenced rows whose lease expired. Rows that existed before never get a lease.
ALTER TABLE media ADD COLUMN lease_token TEXT;
ALTER TABLE media ADD COLUMN lease_until INTEGER;

CREATE INDEX IF NOT EXISTS idx_media_created ON media(created_at);
CREATE INDEX IF NOT EXISTS idx_media_lease ON media(lease_token);
CREATE INDEX IF NOT EXISTS idx_builds_updated ON builds(updated_at);
CREATE INDEX IF NOT EXISTS idx_games_updated ON games(updated_at);
CREATE INDEX IF NOT EXISTS idx_devlog_updated ON devlog(updated_at);
