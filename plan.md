# plan.md: josefyang.com build plan

Status: written 16 Nov 2026 by Claude (unattended run). Josef approved building now, so this plan is the working contract, not a proposal waiting on sign-off. Changes go in `decisions.md`; progress in `log.md`.

## 1. Goal in my own words

A personal brand site for Josef Yang, a 17-year-old student engineer in Jakarta who started building engineering projects in October 2026. It is a public, honest record of learning engineering from close to zero: builds, failures and the devlog. The readers are university admissions officers first, then internship recruiters, then curious teachers. They should leave thinking: modern, precise, trustworthy, memorable, and clearly made by a person, not a template.

Brand: Josef the person, not a topic. Bold Swiss type (Archivo) and calm Japanese restraint, real physical depth (a granite floor, objects with real shadows), one sun-orange accent used rarely. Each page has its own ground and one gimmick (Home floor pan, Projects character select, About print rig, Failures hopper, Devlog month numerals). Honest over impressive: placeholders in [square brackets], never invented facts.

## 2. Stack (as locked in architecture §2)

Astro 7 (strict TS, `output: "server"`) on Cloudflare Workers via `@astrojs/cloudflare`, D1 (`DB`), R2 (`MEDIA`), Zero Trust Access in front of `/admin*`, `/preview/*`, `/api/admin/*` plus a Worker-side JWT check, Preact admin island, Zod schemas, GSAP (+ ScrollTrigger) only inside islands, Astro ClientRouter for transitions. Fonts self-hosted (Archivo variable, Zen Kaku Gothic New 400/500) from `@fontsource`. Tests with Vitest (unit, render, API) and Playwright (islands, E2E).

## 3. Modules per page

Every field is defined once with a field descriptor (`core/fields.ts`), which produces the Zod schema, the admin form, the Text/Images panels and the fit check. Text roles fix size: `giant, heading, subheading, body, label, button, pill`. `max` = hard character limit; `maxLines`; `fit` = characters that fit `maxLines` at the role size (renderer steps down up to 2 tokens; beyond that = too long, publish blocked).

Global (settings, not page sections):
- `nav` (settings `site.nav`): logo text, 5 link labels. Links fixed to routes.
- `footer` (settings `site.footer`): lead line (body, 60), email (giant, 40, 1 line), 2 button labels (button, 18), 4 column titles (label, 20), more-links labels, copyright (label, 60), sign-off (label, 80).
- `contacts` (settings): instagram, github, youtube, linkedin URLs + email + priority flags.
- `cv` (settings): CV media id (PDF in R2).

Home `/`:
- `home-hero`: headline (giant, 2 lines, max 60), line (body, 1 line, max 80), portrait image (arch 11:12, Object, B&W by CSS), cappuccino/phone toggles, phone track text (label, 30).
- `featured-floor` (island): labels for counter/skip/view button (button, 18), kind labels. Builds come from data (featured + home_order + optional floor_x/floor_y/nudge). Per stop: floor object image (4:3, Object), kind, name (heading, 2 lines, max 40), summary (body, 3 lines, max 160), skills (pill, 1 line, 22 each, max 5), View project.
- `about-me-grid`: heading (heading, 2 lines, max 50), 6 items: icon (select from icon set), title (subheading, 1 line, 32), text (body, 3 lines, 140).
- `own-tools`: heading, line; Chronos block + Fuse block: image (16:10, Fill/Fit), name (label), headline (heading, 2 lines, 40), text (body, 4 lines, 200), 2 stats (icon + label 32), button label + link.
- `devlog-strip`: heading, line, button label. Entries: latest 5 published devlog rows.

Projects `/projects`:
- `build-selector` (island): heading (giant, 1 line, 20), bench line prefix + link label, open button label, hint text, failed pill label. Builds = all published, by date; failed builds marked.

Build page `/builds/[slug]` (template `build-default` v1, sections):
- `build-header`: title (giant), facts row (Type, Built, Made with, Links) from build meta.
- `build-hero-image`: hero (21:9 desktop / 16:9 mobile, Fill).
- `build-rows`: The question / The build / The proof (gallery list 3:2 Fill/Fit, max 6) / What changed. If failed: What broke / What I learned.
- `build-end`: "Back to the selector" + next build.

Failures `/failures`:
- `failures-intro`: heading (giant, 2 lines, 30), line (body, 3 lines, 160).
- `hopper` (island): feed button label, slip labels (What broke / What it taught me), link label. Tiles = failed builds (1:1 image, greyscale CSS).
- `failure-list`: heading, list of all failures (name, kind, date) from data.

Devlog `/devlog`, `/devlog/[slug]`:
- `devlog-intro`: heading (giant), line, raw-version card (title, text, link label).
- `devlog-feed`: filter "All" label, month notes (e.g. "The month I started building", editable per month in settings `devlog.monthNotes`), "Rough notes on Fuse" label, "Failed" label. Entries from `devlog` table.
- Entry page: title, date, build tag, hero photo (16:10), body paragraphs + images, Fuse note link, build link, prev/next.

About `/about`:
- `about-hero`: heading (giant, 1 line), bio (body, 6 lines, 320), portrait (4:5, Fill).
- `text-band` (black): heading (giant, 3 lines, 50), 3 paragraphs (body, 300 each).
- `print-rig` (island): heading, line, planned layer count (number); milestones from table; figure image (Object).
- `off-the-bench`: heading, 4 items (icon select, title, text).
- `short-version`: heading, CV button label, email shown from contacts.
- `find-me`: heading, note; buttons from contacts.

## 4. D1 schema (migrations)

- `0001_init.sql`: architecture §6.2 verbatim (pages, builds, templates, devlog, milestones, media, media_usage, versions, settings + indexes).
- `0002_devlog_fields.sql`: devlog `slug UNIQUE, title, excerpt, hero_media_id, fuse_url, read_minutes`; builds `title, year, floor_x, floor_y, floor_nudge_x, floor_nudge_y, deleted_at`.
- `0003_health.sql`: `health(id, at, page, section, module, message)`.
- Seed (`seed/`): not a migration. `seed/content.sql` inserts the default template, page drafts from module defaults are created lazily. `seed/dev-placeholders.sql` (local only) inserts clearly bracketed placeholder builds and devlog entries so every layout can be tested. Real content is entered by Josef in the admin.

## 5. Routes and API

Public (SSR + edge cache): `/`, `/projects`, `/builds/[slug]`, `/failures`, `/devlog`, `/devlog/[slug]`, `/about`, `/media/[...key]` (R2 passthrough when `media.josefyang.com` is not used, also local dev), `/cv` (redirect to the current CV).
Protected: `/admin/*` (Preact SPA), `/preview/*` (same pages from drafts), `/api/admin/*`:
`GET/PATCH pages/:id`, `POST pages/:id/publish`, `GET/POST builds`, `GET/PATCH/DELETE builds/:id`, `POST builds/:id/publish`, `POST builds/:id/upgrade`, `GET/POST templates`, `GET/POST devlog`, `GET/PATCH/DELETE devlog/:id`, `GET/POST milestones`, `PATCH/DELETE milestones/:id`, `GET/POST media`, `GET media/:id/usage`, `POST media/:id/replace`, `DELETE media/:id`, `GET/PATCH settings/:key`, `POST settings/:key/publish`, `GET versions`, `POST versions/:id/restore`, `GET health`, `GET analytics` (link-out fallback).

## 6. Admin screens

Left sidebar: Home, Projects, Failures, Devlog page, About (page editors) · Builds · Home placement · Devlog entries · Milestones · Media · Templates · Settings · Health.
- Page editor: section list (Move up/Move down, no drag), form per section built from descriptors, "Text on this page" panel with fit state, "Images on this page" panel, preview iframe (`/preview/<route>`, Desktop/Mobile toggle), status line (Saving…/Saved/Offline, will retry/Changed in another tab), Publish (blocked if any field is too long or an image lacks alt text), version history with restore.
- Builds: list + create from template; edit meta (title, slug, kind, status, featured, dates, skills, links, summary, images) and template sections; publish.
- Home placement: featured builds only, order numbers + Move up/down, optional floor x/y nudge numbers.
- Devlog: list, quick-post (mobile-first), post-pack export (.zip with `post.md` + originals, built in the browser).
- Milestones: date, title, text, published toggle.
- Media: grid, upload (browser resize), usage list, replace everywhere, delete blocked when used, filter unused.
- Settings: contacts, nav/footer copy, CV upload, SEO defaults, analytics token note.

## 7. Hard parts: how

- **Home floor pan**: a tall section (`(n + 0.5) × 100svh`) with a sticky full-viewport stage. Native scroll drives everything: scroll progress maps to a stop index; when the index changes GSAP tweens the floor `transform` to the precomputed stop (expo.out, ~800ms, scale 0.98→1). No wheel hijacking, so trackpad, wheel, touch, scrollbar, zoom and keyboard all work; leaving the last stop simply continues the page. Arrow keys/PageDown on the focused stage scroll to the next stop's offset. "Skip to the rest" jumps past the section. Stop positions: seeded scatter (deterministic PRNG from slug) or admin floor_x/y, plus nudge. Mobile (<820px) and reduced motion render the same cards as a vertical list (no JS).
- **Projects selector**: native horizontal scroll-snap track (robust on touch/trackpad), the centred card is lit via scroll position; arrows, prev/next buttons, Enter/Space open. Lock-in = a short GSAP exit, then `navigate('/builds/slug')` (shareable URL). "Back to the selector" returns to `/projects#slug`, which centres that build. Reduced motion: plain grid.
- **About print rig**: SVG rod-and-clamp rig drawn in code; the figure is the editable Object image clipped bottom-up by `clip-path`. Planned layers N (admin number); printed layers = published milestones. ScrollTrigger reveals layers one per milestone; reduced motion shows the final printed state. Empty image: dashed arch outline.
- **Failures hopper**: pointer-event drag (no HTML5 DnD) of tiles into the hopper's drop zone; every tile is a button ("Feed it in" path for keyboard/tap). On feed: GSAP drop into the hopper, slip slides out, panel updates (`aria-live`). Reduced motion / no JS: list with `<details>` slips.
- **Text auto-fit**: pure function `fitStep(value, field)` → 0 | 1 | 2 | "over", shared by renderer and admin. CSS reads `data-fit` and uses the next smaller token; `text-wrap: balance`; pills and buttons `white-space: nowrap`.
- **Browser image resizing**: admin decodes with `createImageBitmap` (EXIF orientation honoured), draws to OffscreenCanvas, encodes WebP at 480/960/1600/2400 (only widths ≤ original), uploads original + variants in one multipart request; keys are content-hashed.
- **Cache purge + warm**: public pages cached with Cache API keyed by URL; publish deletes affected URLs and fetches them once to warm.
- **Access JWT**: middleware verifies `Cf-Access-Jwt-Assertion` (RS256 via WebCrypto against `https://<team>/cdn-cgi/access/certs`, `aud`, `exp`, email = `ADMIN_EMAIL`). Local dev bypass only when `DEV_ADMIN_BYPASS=1` AND host is localhost. Writes also require JSON content type + same-origin `Origin`.

## 8. Phases and what "done" means

Status 16 Nov 2026 (end of the unattended run): phases 1–9 done; 10 done except Lighthouse CI. See log.md.

1. Skeleton: Astro + adapter + wrangler.jsonc + migrations + middleware auth + CI workflow; `npm run build` and `astro check` pass; empty site serves locally.
2. Core: fields, registry (build-time checks), boundary, render pipeline, cache, media helpers, tokens.css, fonts, granite tile.
3. Admin shell: sidebar, editor, preview, forms, Text/Images panels, autosave, publish, versions.
4. Plain modules: every page renders without animation, all text editable, empty image states, nav, footer, mobile. Site usable.
5. Media: upload with resizing, library, usage, replace everywhere, fit modes.
6. Builds + templates + devlog: create from template, Failures derivation, bench, devlog pages, post pack.
7. Islands: floor pan → selector → print rig → hopper, each with reduced-motion + keyboard.
8. Transitions: ClientRouter, selector lock-in, crossfades, focus to heading.
9. Analytics (beacon + link-out) + health panel.
10. Hardening: budgets, a11y, 403 test for every admin route, CSP, backups note, final /impeccable audit + polish.

Each phase: typecheck + build + tests pass, commit, push, PR description updated.

## 9. Risks

- Floor pan feel on trackpads: mitigated by never hijacking scroll (native scroll + tween to discrete stops).
- Free-plan 10 ms CPU on cache misses: one D1 batch per page, cheap modules, warm on publish; prerender fallback documented.
- Astro 7 / adapter API drift vs my knowledge: verify against installed package docs, record in decisions.
- Admin scope is large: build the generic descriptor-driven form once so every module is free.
- No real content yet: every slot has a designed empty state, placeholders are bracketed.

## 10. Questions for Josef (non-blocking, decided for now)

See `decisions.md`. The one that matters most: which 4–5 builds are featured on the Home floor first.

---

# Plan v2 (25 Nov 2026): merged scope, approved by Josef in chat

Sources: chat decisions of 25 Nov, `Chronos - josefyang.com handoff.zip`, `handoff.zip` (workshop hero + portfolio updates). Chat decisions win over both zips.

## Decisions locked in chat
- Every project gets its own interactive piece, written in code (Claude Code), with all its text and images editable in admin. Code never goes through the admin.
- Projects arrive as **project packs** (`<slug>.zip` = `project.json` + `media/`), imported in Admin → Builds. Docs: `docs/PROJECT-PACK.md`, `docs/ADDING-A-PROJECT.md`.
- Chronos is one build among many: modules + a pack, not a special-cased route. Not the hero's doorway.
- Home: big **Josef Yang** + one line visible on load; scrolling pushes it up, a laptop lid opens (fixed-length tween at a scroll threshold, native scroll, never hijacked), screen shows name → line → "Scroll to projects", then the existing floor ride. Light paper ground (new slightly darker paper tone), no dark concrete. Cup = small pre-rendered image + CSS steam; laptop/papers in CSS 3D + SVG. A4 working-page slots (placeholders, admin-uploaded scans, perspective from the floor plane).
- Hero line default: "I build software and electronics, usually with a coffee nearby. Nice to meet you." (editable)
- Blog: Notes + Articles, block editor with images (paste/drop/upload), tags, cover, schedule, "Show on" main/games, RSS, public read-only feed `/api/public/v1/posts` (CORS for *.josefyang.com).
- game.josefyang.com = hub served by this same app (host routing) from the same admin. Each game is its own app on its own subdomain (e.g. modulus.josefyang.com), installable PWA, pulling its devlog from the public feed. `docs/GAME-CONTRACT.md`.
- Admin must feel like a polished product: click-to-edit in preview, live text preview, add-section library, drag reorder (Move up/down kept), plain-English labels, one-click Home order publish, site-wide "Ready to publish" checklist. Common tasks ≤ 3 clicks.
- Handoff portfolio updates kept: View CV shortcut, Greenmech story (placeholder), Projects one/zero/mobile states, Failures + Devlog empty states, dated Now line, no cadence promises.

## Work packages (board: `board.md`)
| WP | Owner | Scope |
|---|---|---|
| C0 | Opus | Contracts: video field kind, pack format, posts API shape, migration numbers, board |
| S1 | Sonnet | Chronos as reusable showcase modules + chronos-specific modules + `packs/chronos/` |
| S2 | Sonnet | Portfolio updates (About/CV/story, Projects states, Devlog Now, empty states) |
| S3 | Sonnet | Game hub: games table, admin, `/games` pages, host routing, GAME-CONTRACT.md |
| S5 | Sonnet | Video upload/serving (Range), project pack export/import, pack docs |
| S6 | Sonnet | Blog: blocks, editor, feed types, RSS, public API, posts helper |
| H | Opus | Workshop hero (laptop, papers, cup, threshold tweens, floor entrance) |
| A | Opus | Admin: click-to-edit, live text, section library, drag reorder |
| S7 | Sonnet | Admin polish: labels, Ready-to-publish checklist, one-click Home order |
| R | Sonnet | Review: code/security review + Playwright bug hunt (390/1440), then Opus fixes |

Migrations: 0005 = blog (S6), 0006 = games (S3).

---

# Phase 1 (28 Nov 2026): portfolio, content and mobile performance

Approved by Josef in the Phase 1 handoff (START-HERE: "authorize you to plan, implement and verify this phase"). Base: main 965dc73 + V3 patch (forward-applied, 73 paths, overlay identical, 177 tests/check/build green). Delivery: branch claude/stoic-lamport-dlw9vv + PR (Josef approved in chat), plus a portable Phase-1-Continuation outside the repo.

## Scope and how
1. **Home floor**: pinned height capped at stage + 1.5 × 100svh for any stop count (was 375–435svh); pinned only for fine pointer + no reduced motion + height ≥ 640px; everything else is normal scroll with explicit controls. A visible "Skip to what I'm working on" link (editable) in the first screen targets the bench heading (focus lands on it). First floor image `fetchpriority=high`, others lazy; no hidden media by default.
2. **On my bench** (new module `on-my-bench`): four editable interests (Websites, Games, Python simulations, ESP32 electronics), each label/description/optional image/link; server-rendered as a readable list, enhanced to one stage with four selectors (ARIA tabs). Text-only composition when there is no image. No statuses or progress.
3. **From the Devlog**: `devlog-strip` reads ≤ 10 lean summaries (no bodies), main-visible, due, display order.
4. **Home draft upgrade**: `POST /api/admin/pages/home/upgrade-layout` (idempotent, opt-in, draft only): inserts `on-my-bench` after the floor, keeps hero art, custom sections and IDs; publish stays an explicit step. Hero headline fit: fix the real fit rule instead of changing saved copy.
5. **About**: first-person story early (turned 17 in Oct 2026, felt late, started learning tools, found he enjoys building), CS50P + ESP32 as learning; school, council, hobbies, coffee, history and geopolitics. Greenmech placeholders removed from public defaults.
6. **Chronos case study**: showcase-intro gains a real screenshot + What it does / What I built; switch before/after as the documented decision; placeholders ([year], [start] to [end], [stack]) cleared and hidden; video stays poster + click; tabs warm only on intent; GSAP removed from showcase fade (CSS).
7. **Games journey**: main `/games` = new `games` page (journey intro, game-making evidence, ≤ 6 game-related updates, Browse the games → game host). `/game`, `/game/` 301 → `/games` (query kept; HEAD no body). Catalog moves to internal `/hub` routes: on GAME_HOST it serves `/` and `/<slug>`; main `/games/<slug>` 301 → catalog detail (query kept); unknown slug 404 at the catalog. No GAME_HOST (local) = catalog at `/hub`, `/games/<slug>` → `/hub/<slug>`. Admin/preview served only on the main host or localhost. Nav gets Games.
8. **Reads**: per-module data needs map; builds cards use a meta-only JSON projection, build detail loads one row, devlog lists lean columns with per-page limits; unknown/legacy modules fall back to the full read.
9. **Freshness**: editorial HTML `s-maxage=60` (finite, per route), cache key keeps meaningful query, no warm fetches; publish purges a bounded path list (local colo only; TTL is the global bound). Cron purges only listing pages + due slugs.
10. **Perf**: `tests/perf/mobile.mjs` (390×844, 4× CPU, Fast 3G-like), cold + warm × 3 on Home, Projects, Chronos, /games, baseline vs candidate. Budgets declared before building (below).

## Budgets (declared before building, local lab)
Home, Projects, project detail: initial transfer ≤ 350 KB, JS ≤ 60 KB compressed, CLS ≤ 0.1, LCP ≤ 2.5 s (lab, throttled). /games: transfer ≤ 200 KB, JS ≤ 15 KB, LCP ≤ 2.0 s.

## Done = acceptance
Tests/check/build green; route fixture tests; browser screenshots 390/1440; perf receipt; Sonnet verification; continuation folder.

Status 28 Nov 2026: items 1–10 implemented and verified locally (see log.md, decisions D20–D27). Production adoption pending.

# Phase 2 (28 Nov 2026): publishing, private media and central Games

Approved by Josef in the launch message (local scope only; no commits, pushes, deploys or production changes). Base: origin/main `4651804` (contains PR #4, Phase 1 manifest verified, 0 mismatches). Contract: Phase 2 handoff (PHASE-BRIEF, ACCEPTANCE). Lead (Opus) owns migrations, guards, scheduling, media visibility and integration; up to three Sonnet workers with distinct slices (publishing+media verification; Games/catalog compatibility + Phase 1 regressions; admin UI assistant).

## Design (one rule set for Projects, Games and Devlog)

- **Draft revision = `updated_at`** (already monotonic). Every save/publish/schedule/restore/trash is `UPDATE … WHERE id = ? AND updated_at = ?` and writes a fresh `save_token`; every dependent statement in the same D1 batch (usage, aliases, media exposure, schedule cancel, versions) is gated on `EXISTS (row with that token)`. A zero-row CAS therefore changes nothing; the API answers 409 and the editor keeps its buffer.
- **Publish = exact validated bytes.** The server validates the draft it read, serialises it once and writes those bytes to `published_json` (and the draft) under the CAS. `live_gen` increments on every live change (publish, unpublish, trash, placement publish).
- **Schedules** (`schedules` table): capture the validated bytes + draft revision + `live_gen` at scheduling time. Later saves cannot touch the payload. One pending schedule per item (partial unique index). Manual publish, unpublish and Trash cancel the pending schedule in the same guarded batch; reschedule changes only the time; restore-as-draft leaves it alone. Release (hourly cron at :07, plus admin bootstrap): claim ≤ 20 due rows with a lease token (indexed by `state, run_at`), release only if `live_gen` still equals the captured value (else `superseded`), slug collisions mark `failed`; leases expire after 2 min so a crashed tick retries; 5 attempts max. Visibility never depends on `CACHE_PAGES`; purge is only a speed-up. Times stored as UTC ms + IANA zone; editor shows the expected window.
- **Trash** for builds, games and devlog (devlog DELETE no longer erases). Live copy is snapshotted to `versions`; usage rows stay (Trash protects its media); restore returns a draft (never publishes), restoring the old address if free.
- **Aliases** (`slug_aliases`): a publish that changes the live slug records old → id. Old `/builds/x`, `/devlog/x`, catalog `/x`, provider detail and `posts?game=x` resolve to the current record (301 / same result). A live slug always beats an alias.
- **Games**: stable IDs; `devlog.game_id` resolved from legacy `game_slug` (unknown values kept verbatim). Editorial fields added: priority (−2…+2, 0 neutral), release notes, SEO title/description. Manual order is staged (`draft_sort`) and goes live with "Publish order" (one guarded batch, tie-break `id`). Legacy lead = first Featured in manual order (unchanged hub). Priority is exposed for future consumers only.
- **Game-only posts** get a catalog canonical (`https://<GAME_HOST>/devlog/<slug>`, local `/hub/devlog/<slug>`); main `/devlog/<slug>` 301s there; main listings still exclude them. Shared posts keep the main canonical.
- **Private media**: `media.public_at` marker. `/media/*` serves only released assets (and the published/previously published CV); `/preview/media/*` (Access-protected, main host + localhost only) serves staged assets `private, no-store`. Checks run before any R2 read, Range or 304. Publishing marks exactly the assets referenced by the committed live bytes. Released stays released (stable URLs). Legacy rows: referenced by live or previously published content → released; the rest → private with `legacy_exposed = 1` (they were reachable before Phase 2). Upload validates all parts before any R2 write and never rewrites an existing key; row-less orphans are cleaned after 24 h by the weekly cron.
- **Importer**: dry run captures target id + revision; commit goes through one server endpoint (`POST builds/import`) with that token; create races hit the unique slug; refresh failures after commit never delete the saved draft.
- **Provider**: `GET /api/public/v1/catalog` and `/catalog/<slug>` (`josefyang-catalog/1`): published games only, lean summary query, absolute media, ETag/304, `max-age=60`, CORS as the posts feed. Feed `josefyang-posts/1` keeps its shape and 5-minute cache.
- **Freshness budget**: HTML 60 s edge TTL (P1); provider 60 s; consumer TTL 60 s; last-known-good allowed until 180 s after the last successful contact, then a distinct "temporarily unavailable" state.
- **Backup**: all tables (incl. games, schedules, aliases, public files, catalog order), deletes in reverse FK order, inserts in FK order, plus an R2 key manifest; restore proven into a fresh disposable D1.

## API additions (admin, all under /api/admin, JSON, Access + Origin guarded)

| Route | Body | Result |
|---|---|---|
| `POST builds/:id/publish`, `games/:id/publish`, `pages/:id/publish` | `{ updatedAt? }` | 200 `{ publishedAt }` / 409 stale / 422 problems |
| `POST {builds,games,devlog}/:id/schedule` | `{ runAt (ISO), tz, updatedAt }` | 201 `{ schedule }` |
| `GET schedules?owner_type&owner_id` | – | pending + recent |
| `PATCH schedules/:id` / `DELETE schedules/:id` | `{ runAt }` / – | reschedule / cancel |
| `DELETE {builds,games,devlog}/:id` | – | moves to Trash |
| `GET trash` / `POST {builds,games,devlog}/:id/restore` | – | Trash list / restore as draft |
| `POST versions/:id/restore` | `{ updatedAt? }` | restore as draft (now also games, devlog) |
| `POST games/order` / `POST games/order/publish` | `{ ids, rev }` / `{ rev }` | staged order / make it live |
| `POST builds/import` | `{ doc, target: { id, updatedAt } \| null }` | atomic import commit |

## Done = Phase 2 ACCEPTANCE.md, evidence in Phase-2-Continuation.zip (outside the repo).

# Phase 3 (1 Dec 2026): Studio admin, authoring, archives, media, SEO and analytics

Scope source: Josef's launch message ("read Josef-Yang-Phase-3-Build … that's everything you need to do phase 3"), which START-HERE defines as the approved scope for this handoff. Base: `da7d2f1` (descendant of merged Phase 1/2 `b02c413`, ancestry verified). Contract: `Josef-Yang-Phase-3-Build/` (BUILD-SPEC, ACCEPTANCE, BASELINE-AND-QA, reference/). Lead (Opus) owns migrations, publishing/schedule guards, media custody/leases, shared API contracts, the app shell and integration. Sonnet 5.5 workers own one workspace each (own files + own CSS file); Sonnet reviewers verify at the end. Delivery: session branch + PR for Josef's review (no deploy, no production migration, no account changes) plus `Phase-3-Continuation/` outside the repo.

Baseline receipt (this session): check 189 files 0/0/0, 232/232 tests, build OK (App chunk 687,237 raw). Cold admin (`tests/perf/admin.mjs`, default route): 27 requests, JS 197,188 B Brotli, bootstrap + checklist API. Target: Dashboard cold JS ≤ 118 KB Brotli (−40%), no Tiptap/fflate/full media/full bodies/provider calls.

## P0 · Guardrails (unchanged contracts)
CAS on `updated_at` + `save_token` (D28), schedule capture (D29), Trash (D30), aliases (D31), game-only canonical (D32), private media by `public_at` (D33), staged catalog order (D34), provider `josefyang-catalog/1`, feed `josefyang-posts/1`. Phase 1 route fixture and Phase 2 fixtures are regression gates. Critical code changes only for a reproduced blocker.

## P1 · Shell, Dashboard, Project workflow, Release Review
- Destinations: Dashboard (default `#dashboard`), Pages, Projects, Blog / Devlog, Games, Media, SEO, Analytics (+ Settings menu). Every workspace is a dynamic import; the shell holds only nav, toasts, the picker host and a tiny data cache.
- Data: `GET /api/admin/dashboard` (bounded: counts, work in progress ≤ 8, upcoming schedules ≤ 8, recent edits ≤ 8; title extracts only under `LIMIT`). `GET bootstrap?parts=a,b` returns only the named parts (no `parts` = legacy full payload, kept for old callers/tests). Media is never in the shell; the picker pages `GET media?page=`.
- Dashboard modules: declarative list, each with its own loading/empty/error/retry; one shared summary request; deep links into workspace filters (`#builds?state=draft`, `#devlog?state=scheduled`, …); times in Asia/Jakarta unless the schedule carries its own zone.
- Release Review (shared dialog) on Publish and Schedule for Projects, Posts, Games, Pages: flush, then `GET review/:owner/:id` → saved revision, blocking problems, destinations by host, current live/scheduled state, planned local time. Confirm sends that exact revision to the existing guarded endpoint; a newer save in another tab → 409, nothing live or scheduled changes, editor buffer kept.
- Projects: list filters/selection in the URL, right inspector (wide) / drawer (narrow) with focus return, explicit Select vs Preview mode, desktop/mobile preview width, typed section insert / duplicate / move / delete on stable section IDs, duplicate project as new draft.

## P2 · Blog / Devlog and Games workspaces
- Blog: one workspace, URL filters (state draft/scheduled/published/trash, type, category, tag, project, game, site, q), summary rows, Trash view, links to the Devlog page and entry layouts, slash/plus block menu, block duplicate and keyboard move, duplicate post, Release Review. Tiptap loads only in the editor.
- Games: one workspace: Catalog (list + staged order + Publish order), Journey (Pages editor for `/games`), Player catalog copy (hub settings), per-game editor with explicit Draft/Preview/Live/Schedule destinations, associated posts, Featured/Priority/Order; old `#game/<id>` and `#gamehub` links keep working.

## P3 · Archives (one shared validator, one worker)
- `josefyang-project/1` unchanged; new `josefyang-section/1` (`section.json` + `media/`). Shared limits and checks (compressed ≤ 90 MB, actual unpacked ≤ 80 MB, ≤ 60 files, image ≤ 20 MiB, video ≤ 25 MB, magic bytes, no executables/HTML/JS) used by a Web Worker, the CLI (Vite-bundled from the same TS) and tests.
- Section import commit touches only the inserted/replaced stable section of the draft, against the reviewed revision.
- Import uploads carry a lease (migration 0010): commit clears it, cancel deletes unreferenced private rows of that lease, cron sweeps expired leases; a lost commit response is reconciled before retry.

## P4 · Media Library and replacement
Paginated search (name/alt, image/video), lazy thumbnails, uses grouped live/draft/scheduled/revision/Trash, paginated picker. Replacement guarded per record (CAS), drafts only, per-use alt/crop kept, schedules and versions untouched, per-record results; one-use first, then selected uses.

## P5 · SEO and Analytics
Effective title/description/canonical/social image/indexable + local issues for Pages, Projects, Posts, Games from published data; overrides (build meta SEO fields, page overrides in settings, existing post/game fields). `/sitemap.xml` per host (live canonicals only) and `/robots.txt`. Analytics: honest Cloudflare and Search Console links per host; native metrics unconfigured.

## Optional (first to drop)
Evidence case study template; Dashboard show/hide preference.

## Done = Phase 3 ACCEPTANCE (PASS/FAIL/BLOCKED with evidence) + regression + continuation folder.

Status 1 Dec 2026: P0–P5 implemented and verified locally (see log.md, decisions D36–D46). Optional Evidence case study starter and Dashboard show/hide were not built (first to drop). Continuation: `Phase-3-Continuation/` in the session scratchpad. Production rollout pending Josef's go-ahead (migration 0010, then deploy).

# Dark rebuild (16 Dec 2026)
Phase 1 (this branch): dark system, blocks + motion runtime, project kits and spec, samples, home, admin Notebook + AI export, filler cleanup script. Stop for Josef's approval.
Round 2 (done): glyph-field home, project HUD, old home hidden at /legacy/home (HIDDEN.md). Admin stays basic until Josef's admin framework.
Phase 2 (after approval): about, notes/devlog, project index and 404 on the dark layout; admin chrome dark everywhere.
Phase 3: SHOW_SAMPLES=0, purge live filler (his yes), deploy, then import real projects one kit at a time.
