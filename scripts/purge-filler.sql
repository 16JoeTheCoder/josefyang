-- Removes filler projects and posts from D1: anything whose title starts with "[" (the bracketed placeholders)
-- and the ids from seed/dev-placeholders.sql. Touches nothing else.
-- 1. Preview first (read-only):
--    npx wrangler d1 execute josefyang-db --remote --command "SELECT 'build', id, title FROM builds WHERE title LIKE '[%' OR id LIKE 'b-feat%' OR id LIKE 'b-fail%' UNION ALL SELECT 'devlog', id, title FROM devlog WHERE title LIKE '[%' OR id IN ('d0','d1','d2','d3','d4')"
-- 2. Back up: Admin > Settings > Backup (or wrangler d1 export josefyang-db --remote --output=backup.sql)
-- 3. Run:  npx wrangler d1 execute josefyang-db --remote --file=scripts/purge-filler.sql
DELETE FROM schedules WHERE (owner_type = 'build' AND owner_id IN (SELECT id FROM builds WHERE title LIKE '[%' OR id LIKE 'b-feat%' OR id LIKE 'b-fail%')) OR (owner_type = 'devlog' AND owner_id IN (SELECT id FROM devlog WHERE title LIKE '[%' OR id IN ('d0','d1','d2','d3','d4')));
DELETE FROM slug_aliases WHERE (owner_type = 'build' AND owner_id IN (SELECT id FROM builds WHERE title LIKE '[%' OR id LIKE 'b-feat%' OR id LIKE 'b-fail%')) OR (owner_type = 'devlog' AND owner_id IN (SELECT id FROM devlog WHERE title LIKE '[%' OR id IN ('d0','d1','d2','d3','d4')));
DELETE FROM media_usage WHERE (owner_type = 'build' AND owner_id IN (SELECT id FROM builds WHERE title LIKE '[%' OR id LIKE 'b-feat%' OR id LIKE 'b-fail%')) OR (owner_type = 'devlog' AND owner_id IN (SELECT id FROM devlog WHERE title LIKE '[%' OR id IN ('d0','d1','d2','d3','d4')));
DELETE FROM versions WHERE (owner_type = 'build' AND owner_id IN (SELECT id FROM builds WHERE title LIKE '[%' OR id LIKE 'b-feat%' OR id LIKE 'b-fail%')) OR (owner_type = 'devlog' AND owner_id IN (SELECT id FROM devlog WHERE title LIKE '[%' OR id IN ('d0','d1','d2','d3','d4')));
UPDATE devlog SET build_id = NULL WHERE build_id IN (SELECT id FROM builds WHERE title LIKE '[%' OR id LIKE 'b-feat%' OR id LIKE 'b-fail%');
DELETE FROM devlog WHERE id IN (SELECT id FROM devlog WHERE title LIKE '[%' OR id IN ('d0','d1','d2','d3','d4'));
DELETE FROM builds WHERE id IN (SELECT id FROM builds WHERE title LIKE '[%' OR id LIKE 'b-feat%' OR id LIKE 'b-fail%');
