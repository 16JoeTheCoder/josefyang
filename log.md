# log.md

Newest at the bottom. Read this first every session.

## 2026-11-16 (unattended scheduled run)

- 21:58 WIB: Read all of prompt/ and screenshotted every mockup. Wrote plan.md, log.md, decisions.md.
- /impeccable: launcher needed `sh` (file not executable); ran fine via `sh scripts/impeccable context`. No question tool in this run, so PRODUCT.md is inferred from the brief and labelled as such.
- Next: branch claude/build-site, push, draft PR, then Phase 1 skeleton.
- 22:26 WIB: Phases 1–4 done in one pass (skeleton, core, admin shell, all plain modules), plus most of 5–7: media upload with browser resizing + library + replace everywhere, builds + templates + upgrade diff, devlog + post pack, all four islands (floor pan, selector, print rig, hopper) with reduced-motion/mobile fallbacks, ClientRouter on.
- Local DB: `.wrangler/state` with migrations 0001–0004 + seed (content + dev placeholders). Dev server: `npx astro dev --port 4321` (runs detached in Astro 7: `npx astro dev stop`).
- Tests: 78 unit tests pass; astro check 0 errors; build passes.
- Next: Sonnet subagents for island Playwright tests, security pass, admin E2E; fix findings; mobile screenshots at 390/768/1024; final /impeccable audit.
- 22:50 WIB: QA round 1 (islands + security, Sonnet subagents): no high bugs; fixed url schema (//evil.com), hopper drag selection, selector hash on load, floor neighbour peeks (scatter spacing), footer email fit, link underlines on empty images, 404 without DB, headers on early 403/415.
- 23:00 WIB: QA round 2 (admin E2E + rules review): fixed autosave timer (saver in a ref), milestone inputs losing focus, publish/restore status text, friendly media usage + health labels, 44px targets on phone, hard-coded aria labels → editable, rgb() literals → tokens (new test enforces it).
- Added weekly D1→R2 backup cron (src/worker.ts), font subset, Lighthouse check (home 99/100/100/100).
- Where to resume: Lighthouse CI in GitHub Actions; click-to-edit from preview (data-field-path); Library "Replace everywhere" should refresh open editors; AVIF variants; real content entry by Josef.
- Known: admin state can be stale after Replace everywhere until reload. Media upload writes the original to R2 before validating variants (orphan object possible on a bad variant).

## 2026-11-25 (plan v2 session)

- Read both handoff zips; merged with chat decisions into plan.md "Plan v2". Board for workers: board.md.
- Lead: video field contract, workshop hero (home-hero v2 + floor target), admin click-to-edit/live text/section library/drag. Sonnet workers: S1 Chronos modules + pack, S2 portfolio updates, S3 game hub, S5 packs + video, S6 blog, S7 admin polish. Reviewers after.
- Verified: Chronos pack → admin import → draft build with all media from R2 (preview /builds/chronos).
- Reviews done (R1 code/security, R2 public QA); all high/med findings fixed. Production build passes. Open items for Josef: see PR description.

## 2026-11-26 (production deploy)

- Deployed to josefyang-site from branch deploy/plan-v2 (version da0bffb4). The branch merges fix/admin-email-access: production was running it, main lacked it (real D1 id, three admin emails). Deploying main without it would be wrong.
- D1 migrations 0005 + 0006 applied. Pre-deploy backup: .wrangler/backups/prod-pre-planv2-2026-11-26.sql (not in git). Time Travel bookmark: 00000278-00000000-0000512f-b211d4be2d3f2676a29018692cc3d852.
- Incident: after the first deploy, cached HTML pointed at removed CSS files (404). Purged the zone cache, then added a per-build id to the edge cache key; second deploy verified clean without a purge.
- Chronos pack imported through the live admin as a draft. Not published.
- game.josefyang.com belongs to the separate josefyang-games Worker (not touched). docs/GAME-CONTRACT.md §8 assumes otherwise. GAME_HOST makes josefyang.com/games redirect there.
- Open: push branch/PR to main; published Home name "BuiltByJosef Portfolio" is 2 characters too long for the new hero (blocks Home publish); admin forms show un-migrated v1 hero content (public and preview show v2); About shows Greenmech placeholders publicly.

## 2026-11-28 (Phase 1: portfolio, content and mobile performance)

- Intake: main 965dc73 verified; V3 patch forward-only → applied (73 paths), overlay identical; check, 177 tests and build passed. Committed as e52e350 (V3 only).
- Baseline perf (V3, tests/perf/mobile.mjs, 390×844, 4× CPU, 1.6 Mbps/150 ms) recorded before changes.
- Built: host router + /games journey + /hub catalog, private host boundary, 60 s TTL + bounded purge, bounded reads + migration 0008, per-route CSS, floor cap + skip, On my bench, Home layout upgrade, About story, Chronos case study (pack updated), devlog strip bounded.
- Sonnet verifiers: browser QA 7/8 pass (fixed: no-JS tablist showing, Back to projects losing the build); data/security review (fixed: lean card query still read draft_json, text-band migrate overreach, catalog host serving /devlog/rss.xml, missing devlog order index, games-limit merge, query-key cache fan-out).
- Local fixtures: seed/dev-phase1.sql (fixture game + game updates), tests/fixtures/home-legacy.json, tests/e2e/route-fixture.sh, tests/e2e/freshness.sh.
- Open: Home LCP on touch +0.4 s vs V3 (floor transform settles after mount; 1.25 s, in budget); /devlog, /failures, /projects still read everything; production Access/routes/D1 unverified; Josef to confirm "student council" wording.

## 2026-11-28 (Phase 2: publishing, private media and central Games)

- Intake: origin/main = `4651804` (PR #4 merge, contains V3 + Phase 1); Phase 1 MANIFEST.tsv 0 mismatches, tree identical to `953b2b0`, cumulative.patch sha256 matches its receipt. Nothing reapplied.
- Plan recorded in plan.md ("Phase 2"); Josef's launch message is the approval (local only).
- Built (lead): migration 0009 (tokens, live_gen, Trash for posts, game_id associations, staged order, aliases, schedules, media public marker, public_files), src/core/{guard,publishing,schedule,lifecycle,catalog,public-api}.ts, guarded admin routes for pages/settings/builds/games/devlog/versions/media, import commit endpoint, private /media + /preview/media lane, game-only catalog article, aliases on public routes, provider `josefyang-catalog/1`, cron release + orphan cleanup, full backup + manifest. Docs: docs/CATALOG-CONTRACT.md, docs/catalog-client.mjs (portable adapter).
- Sonnet assistant: admin UI (Schedule control, Trash panels, staged Games order + Publish order, ranking preview, live/preview links, Library public/private badges, /preview/media URLs, publish sends revision). Lead fixed: restore POST without a JSON body (415), devlog schedule time zone.
- Tests: tests/publishing.test.ts (node:sqlite D1 shim): migrations over pre-0007 / through-0007 / fresh data, guarded dependents, schedule capture/release/supersede/retry/concurrency, devlog draft preservation, catalog, feed compat, backup restore. 232 tests pass; astro check 0 errors.
- Sonnet verifiers: A (publishing + media over HTTP), B (catalog/consumer + Phase 1 route/freshness replay).
- Sonnet verifiers hit the 5-hour usage limit mid-run and were resumed after reset. B: route fixture identical to Phase 1, freshness unchanged, catalog/consumer suite 109/109 after fixing 4 test-side assertions. A: 243/247 + cache 12/12; the 4 fails were one bug (/preview/media 404 after the preview rewrite: empty rest param), fixed in src/pages/media/[...key].ts and rechecked. Backup → fresh restore: equal counts, 0 FK violations.
- Noted (not fixed): a draft can reuse a trashed item's address until publish refuses it; wrangler 4.163 serves cron tests at /cdn-cgi/handler/scheduled, not /__scheduled.

## 2026-12-01 (Phase 3: Studio admin)

- Intake: branch claude/inspiring-feynman-171iqe at da7d2f1; `b02c413` is an ancestor. npm ci, check 189/0, 232/232 tests, build OK. Local `wrangler dev` works here (real sockets; D1/R2 simulated by miniflare).
- Baseline cold admin: 27 requests, 197,188 B JS (Brotli, local), bootstrap 6,990 B (tests/perf/admin.mjs).
- Plan written (plan.md "Phase 3"). Lead builds migration 0010, API contracts and the shell first; Sonnet workers then take one workspace each.
- Foundation committed (3f772a9): migration 0010, dashboard/review/media-library/lease/section-import/duplicate/SEO APIs, shell + Dashboard + Release Review. 240 unit tests.
- Regression on the foundation build: route fixture matches Phase 1 table; phase2-publishing 247/247; cache subset 12/12. New tests/e2e/phase3-studio.mjs 38/38 (two-tab stale review, schedule kept after autosave, staged privacy, leases, section import, duplicates, guarded replace, sitemap/robots/seo).
- Six Sonnet workers in worktrees: Projects, Blog, Games, Media, Archives, SEO/Analytics UI. Note: concurrent wrangler dev needs distinct --inspector-port.
- Workers merged: SEO/Analytics (found D45 settings-publish bug, fixed), Media Library (picker now self-pages; shell PickerHost simplified), Games, Projects (drawer, Select/Preview, sections ops, review, URL filters), Blog (lazy Tiptap editor, slash/+ inserter, URL filters, Trash view), Archives (shared src/core/archive.ts, worker, section format, leases, CLI pack:check, docs + example). Mounted section export in the project editor.
- After integration: check 0 errors (234 files), 278/278 tests, build OK. Cold Dashboard JS 15,235 B Brotli vs 197,188 baseline (−92%), 2 API calls (dashboard 352 B, checklist), no Tiptap/fflate/media.
- Two Sonnet reviewers running: browser QA (all workspaces, 3 widths) and code/security/regression.
- 2026-12-01 04:10 UTC: usage limit pause, container restarted; resumed. Browser QA (Sonnet) passed lifecycle for Project, Post and Game through the UI (incl. two-tab stale review in all three). Fixed its findings: SEO filters not re-reading the URL (shell now updates the route on replaceQuery; lists keyed by path so typing keeps focus), sideways page scroll at 390/820 (visually hidden table text escaping scroll containers), Game Destinations not showing a new schedule until reload, 44 px Menu button on phones. Left as low: Blog Back focuses the skip link, Dashboard can list a record in both WIP and Recent, large upload lists push the Media grid down.
- Code review (Sonnet): no security holes; fixed lease vs dedupe (D46) and small hardening. Suites: catalog 109/109, publishing 247/247, cache 12/12, phase3-studio 41/41, backup-restore OK, auth-403 incl. new routes, pack:check both formats.
- Closeout: continuation pack built (receipt, cumulative.patch verified forward/reverse against da7d2f1 with identical tree, manifest, evidence). Not deployed.

## 2026-12-16 (phase 1 of the dark rebuild, branch claude/dark-modular-phase1)
- Self-view: local Playwright download, `agent-browser install` (googlechromelabs 403) and apt (snap stub) failed. `@sparticuz/chromium` + agent-browser works; method in SETUP.md. Hub Playwright and A1 were out of quota.
- Built: dark token system (src/styles/dark.css, DESIGN.md), motion runtime (src/blocks/motion.ts: GSAP + ScrollTrigger + SplitText + Lenis), 17 blocks, project kits (src/projects/*, PAGE-SPEC.md, _template), 4 labelled sample projects (Monolith has a bespoke scene), new home on the dark layout.
- Admin Projects is now the Notebook: write-up + pictures, autosave with rev check, device mirror, undo/redo, big-delete guard, history/restore, trash, conflict banner, Export for AI zip. Migration 0011.
- Screenshot defects fixed: hero lead/meta never revealed above the fold, "Yang" wrapped on phone, empty marquee on phone, log spine stroke, "17" unclear, notebook title clipped, phone toolbar in 3 rows, meta labels drifting in project hero, delete button contrast, notebook list empty when opened by link.
- Filler: removed dev-placeholders from `db:seed:local`; `scripts/purge-filler.sql` for live D1 waits for Josef's yes.
- Tests 283 pass, astro check 0 errors, build passes.
- Next (after Josef approves): about, notes/devlog, project index pages on the dark layout; then SHOW_SAMPLES=0 and deploy.

## 2026-12-16 · Round 2: glyph field home
- Critique of the old desk hero (screenshots 1-5): sideways scroll fights the wheel and needs an instruction line; the floor is half-committed (coffee and paper only on slide 1, then flat clip-art gears, a toy rover, a turbine on the "Solar" slide); mixed perspectives; name and tagline repeat on every slide; the "HUD" is only corner brackets and a number tag; static grid; focus ring stuck on 05.
- Built `src/field/` (glyph field + shapes), `FieldStage` (canvas + HUD frame: scene, Jakarta clock, coordinates, depth), `FieldHero` (name drawn in glyphs), `HudWork` (pinned project HUD with expandable callouts). Statement, Steps, Stack, Facts, Notes and Contact now each ask the field for a shape.
- Fixed while checking at 1440x900 and 390x844: canvas fontStretch reset by `font` (set after); phone name too small (ultra-condensed on narrow boxes); turbine too thin; steps counter stuck on 04 and Work HUD mis-timed (trigger order, fixed with whenBooted + sort); text over glyphs (amps lowered on Steps and Facts).
- Hidden, not deleted: see HIDDEN.md. Admin untouched.

## 2026-12-16 · Windows test fix
- Josef saw 1 failing test on Windows (authoring prompt): CRLF checkout vs LF output. Added .gitattributes (LF) and made withModuleReference keep the doc's line endings. Checked by converting the doc to CRLF locally: test passes; 283 pass on LF.
