# decisions.md

Every decision made mid-build that Josef should know about. Newest at the bottom. Each entry: what, why, alternatives, how to reverse.

## 2026-11-16

### D1. Built unattended without plan sign-off
What: plan.md was written and building started straight away in the same run.
Why: Josef's scheduled task explicitly approved building now and waived the wait.
Reverse: review plan.md; anything you disagree with can be changed phase by phase.

### D2. PRODUCT.md inferred from the brief
What: /impeccable normally interviews you before writing PRODUCT.md. This run had no way to ask, so PRODUCT.md was written only from prompt/ and every inferred line is marked.
Reverse: run `/impeccable init` in a live session and correct it.

### D3. Astro 7 + @astrojs/cloudflare 14 (current versions)
What: Bindings are read with `import { env } from "cloudflare:workers"` (the `Astro.locals.runtime.env` API was removed in Astro 6). Sessions are switched off so no KV namespace is needed.
Reverse: n/a, this is just the current API.

### D4. Module styles live inside View.astro, not style.css
What: Astro scopes `<style>` in each View.astro to that module automatically, which is exactly the "scoped CSS" rule. A separate style.css would need manual scoping.
Reverse: move the block into style.css and import it; nothing else changes.

### D5. Build data lives in the build's JSON, mirrored into columns on publish
What: A build's editable fields (title, kind, status, featured, order, skills, images, failure notes, floor nudge) are stored in `draft_json.meta`. On publish they are copied into the table columns (slug, kind, status, featured, home_order, summary, skills_json, title) for querying. Floor position = seeded scatter + nudge in px (no free x/y fields), so stops can never overlap by accident.
Reverse: add floor_x/floor_y fields to `src/core/build-fields.ts` and use them in `src/modules/featured-floor/scatter.ts`.

### D6. Home floor pan uses native scroll, never hijacks the wheel
What: The floor is a tall section with a sticky full-screen stage. Scroll position picks the stop and GSAP pans the camera there. Trackpads, wheels, touch, scrollbars, zoom and keyboard all behave normally, and leaving the last stop just continues down the page. Below 861px wide or with reduced motion it's a plain vertical list.
Alternatives: wheel hijacking with snapping (feels trapped, breaks trackpads).

### D7. Projects selector: lock-in navigates to /builds/<slug>
What: Enter/Space/button plays a short exit (other builds fade, chosen one scales up), then navigates to the build page through the ClientRouter. The URL hash tracks the current build, so "Back to the selector" (/projects#slug) returns to the same build and every build has a shareable URL. Vertical wheel over the selector moves it sideways until the first/last build, then the page scrolls on.

### D8. Image variants are WebP only (no AVIF yet)
What: Browsers can't reliably encode AVIF from a canvas, so the admin makes WebP at 480/960/1600/2400 px plus keeps the original. Keys are content-hashed, so a replaced image always gets a new URL.
Reverse: add an AVIF encoder (WASM) in `src/admin/resize.ts` when it's worth the extra admin weight.

### D9. Floor objects (cappuccino, phone, watch) are drawn in SVG
What: They are small illustrations, not content photos, so they're code. Their text (phone's "Now playing" and track) is editable, each can be switched off, and the watch shows the real time.

### D10. Admin details
- One admin API router (`src/pages/api/admin/[...path].ts`) instead of a file per route: fewer files, same paths as architecture §13.
- Autosave sends the whole draft of the one item being edited (pages are small) instead of a JSON patch.
- Devlog entries and milestones have a simple draft/published status instead of separate draft and published copies; saving a published entry updates the live site.
- Settings (nav, footer copy, contacts, SEO, CV, devlog month notes) publish together with one button.
- Analytics: the admin links to Cloudflare Web Analytics instead of querying GraphQL (architecture §15 [VERIFY] fallback). The beacon runs with SPA mode so router navigations count.
- Click-to-edit from the preview (data-field-path) is not built yet. The Text and Images panels list every slot instead.

### D11. Facts used and placeholders left
What: Default copy comes from the approved mockups and 01-brief-and-brand.md. Instagram, YouTube and LinkedIn URLs are empty until you add them in Admin > Settings > Contact links (empty links are hidden, never faked). Milestone sort dates for "Middle school" and "IGCSE" in `seed/content.sql` are placeholders for ordering only (they aren't shown); fix them in Admin > About timeline.

### D12. No Cloudflare resources were created
What: Everything was built and tested locally (miniflare D1 + R2 through the Cloudflare Vite plugin). `wrangler.jsonc` has a zero database_id placeholder. Provisioning steps, each with where to run it, are in README.md.

### D13. Local dev admin bypass
What: `DEV_ADMIN_BYPASS=1` in `.dev.vars` lets you open /admin locally without Access. It only works on localhost and only when `CF_ACCESS_AUD` isn't set, so production (which has the secret) can never use it. `.dev.vars` is gitignored.

### D14. Weekly D1 backup (architecture §17.3)
What: `src/worker.ts` wraps Astro's handler and adds a cron (Sunday 02:00 Jakarta) that writes `backups/db-YYYY-MM-DD.sql` to the R2 bucket and keeps the last 8. Tested locally. Restore one: download it from R2 in the dashboard, then in the VS Code terminal at the repo root `npx wrangler d1 execute josefyang-db --remote --file=db-YYYY-MM-DD.sql`.

### D15. Accessibility text and fonts
- Every screen-reader-only label (menu, close, skip link, floor objects) is editable too, in Settings or the module.
- Archivo is subset to Latin (90 KB to 74 KB). Lighthouse on the local production build: Home 99/100/100/100, About 100/100/100/100 after a contrast fix (perf/a11y/best practices/SEO); LCP ~1.9 s, CLS 0.
- Not done: Lighthouse CI in GitHub Actions (CI runs type-check, tests and build only).

## 2026-11-25 (plan v2: Chronos, workshop hero, blog, game hub, admin)

### D15. Projects arrive as code modules + a project pack, never as a special-case route
What: Chronos is 6 reusable `showcase-*` modules + 2 Chronos-only modules, filled by `packs/chronos/` (project.json + media). The Chronos handoff's `slug === "chronos"` route patch and its ~40 raw colours were not used. Import in Admin → Builds; always lands as a draft. `tests/packs-valid.test.ts` fails CI if a committed pack would not import.
Reverse: n/a (the pack is plain data; edit it in admin after import).

### D16. Workshop hero replaces the granite hero on Home
What: `home-hero` v2: name + line on a new warm `--desk` paper ground, laptop seen from above, lid opens on a scroll threshold (fixed 1.05s tween, native scroll, hysteresis), screen loops name → line → "Scroll to projects", pause button, offscreen/hidden-tab pause. Floor uses the same ground and is the `#featured` target. Portrait and phone left Home (About keeps the portrait). Cup is SVG from above (the top-down camera made a 3D cup unnecessary). A4 pages: 6 admin slots, blank ruled paper until scans arrive. v1 → v2 migrate keeps edited copy.
Reverse: set the Home page's hero section back to v1 content from Version history; restore the old View from git.

### D17. Global brand tokens vs repo tokens
What: `~/.claude/CLAUDE.md` names ink #0D0E10 / paper #F3F2EE / fire #FF5B1F; this repo's approved tokens are #000 / #f1f1ef / #f26b1d. Kept the repo tokens (approved brief, whole site built on them); the new `--desk` sits between paper and granite. Josef to decide whether to migrate the site to the global tokens (one-file change in tokens.css + contrast check).

### D18. Blog + game hub architecture
What: Devlog upgraded in place (migration 0005; Tiptap JSON blocks, strict whitelist, server-rendered). game.josefyang.com is this same Worker with host routing (`GAME_HOST`), managed in the same admin; each game is its own app on its own subdomain and reads `/api/public/v1/posts`. Hub uses a dark ground (site tokens only) to separate games from the portfolio. See docs/GAME-CONTRACT.md.

### D19. Admin editing model
What: click anything in the preview to jump to its field (matched by section + text/image, no per-field markup in views); typing updates the preview instantly before autosave; "+ Add a section" lists modules allowed on that page; Remove is a two-click confirm (no dialogs); drag handle reorders (sections collapse while dragging; transforms only), Move up/down kept for keyboard. This reverses brief rule "no drag-and-drop" at Josef's request (25 Nov).

## 2026-11-28 (Phase 1: portfolio, content and mobile performance)

### D20. Main /games is the portfolio journey; the catalog moved to internal /hub routes
What: `josefyang.com/games` now renders a Games journey (intro, game-making evidence, ≤ 6 game-related Devlog updates, "Browse the games"). `/game`, `/game/`, `/games/` 301 to `/games`; `/games/<slug>` 301 to the catalog detail. The catalog pages moved from `/games` to `/hub` so the game host can rewrite `/` → `/hub` without ever reaching the journey. One pure router (`src/lib/game-host.ts`) decides everything.
Why: the brief wants a portfolio journey on main, canonical there, with no hub/journey rewrite loop.
Alternatives: keep `/games` as the catalog and add `/games/journey` (breaks the requested canonical).
Reverse: route `/games` back through `routeRequest` to the catalog and move `src/pages/hub` back to `src/pages/games`.

### D21. Admin and previews answer only on the main host (or localhost)
What: `/admin*`, `/preview*`, `/api/admin*` return 404 on any other host, before the Access check. localhost is the explicit dev lane. Previews also send `X-Robots-Tag: noindex, nofollow` and `no-store`.
Reverse: remove the `privateHostAllowed` check in `src/middleware.ts`.

### D22. Finite HTML freshness: 60 s edge TTL, bounded purge, no warming
What: cached public HTML lives 60 s (`s-maxage=60`, was 7 days). Publishing deletes at most 40 affected paths in the local data centre and warms nothing. Cache keys keep only query parameters that change the HTML (none today). Measured locally: miss ~34 ms vs hit ~10 ms TTFB; a change without purge appeared at t+63 s; a publish appeared at t+0 (tests/e2e/freshness.sh).
Why: `cache.delete` is per data centre, so only a TTL bounds staleness globally; warming every page on every publish was unbounded.
Reverse: change `EDITORIAL_TTL` in `src/core/cache.ts`.

### D23. Bounded reads from the saved layout
What: each module declares what it reads (`MODULE_NEEDS` in `src/core/db.ts`). Published pages read only that: builds as a meta-only projection (no sections), the build page reads its own row, Devlog lists use lean columns with per-page limits (Home 10, Games 6), RSS reads 50 full rows. Unknown or custom modules fall back to the old full read. Previews keep the full read. Migration 0008 adds an index so LIMITs stop early. Measured (scaled fixture, 120 builds, 600 posts): Home 4.07 MB → ~57 KB read.
Still unbounded: `/devlog` archive, `/failures` hopper (`SELECT *`), entry prev/next list, `/projects` cards.

### D24. Per-route CSS
What: each route imports only its own module views (`src/core/views/<page>.ts`), so it ships only those modules' CSS. Shared section CSS dropped from 107 KB raw on every route to 5–28 KB per route. A section whose module is not allowed on that page now logs "not available on this page" instead of rendering (the admin only offers allowed modules). `tests/views.test.ts` keeps the groups in sync with each module's `pages`.

### D25. Home: capped floor, first-screen skip, On my bench, opt-in layout upgrade
What: floor camera travel capped at 1.5 extra viewport heights (6 stops: 435svh → 250svh); touch, reduced motion and screens under 640 px tall scroll normally with explicit controls. "Skip to what I'm working on" sits under the hero line and lands focus on the On my bench heading. On my bench is a new module (Websites, Games, Python simulations, ESP32 electronics; no statuses). The Home layout upgrade is a button in the editor (Use the new Home layout): draft only, idempotent, hides "A bit about me" and "I run my life on tools I built" (kept, so the floor still uses the tool screenshots), publishing stays a separate step.
Hero fit: the floor's hero headline ignored the fit steps; it now steps down, and the fit budget is 20 characters, so "BuiltByJosef Portfolio" publishes one step smaller without changing the words.
Reverse: Version history on the Home page restores the previous layout.

### D26. About and Chronos copy
What: About now opens with the first-person story (turned 17 in October 2026, felt late, started learning tools, found he enjoys building) and treats CS50P and ESP32 as learning. Greenmech is removed from defaults until it can be verified; migrations only replace copy that still equals the old defaults. Added "History and geopolitics" to Off the bench. "I'm on the student council" comes from the Phase 1 handoff topic list. Josef: please confirm that wording. Chronos: placeholders ([year], [start] to [end], [stack]) are cleared and left out; the intro shows a real screenshot in the first screen plus What it does / What I built; the one-timer switch is the documented decision.

### D27. Kept the repo palette over the global ink/paper/fire tokens
What: the global instructions name ink/paper/fire, but `prompt/01-brief-and-brand.md` explicitly rejects that system for this site (see D17). New modules use repo tokens only.

## 2026-11-28 (Phase 2: publishing, private media and central Games)

### D28. Draft revision = updated_at, plus a per-write token for dependent statements
What: every save/publish/schedule/restore/Trash is a compare-and-set on `updated_at` and stores a fresh `save_token`; usage, exposure, aliases, versions and schedule changes in the same D1 batch end with `EXISTS (row has my token)`. Publish writes the exact bytes it validated (also as the draft) and bumps `live_gen`.
Why: D1's batch is a transaction but a zero-row CAS doesn't stop the statements after it; two writers with the same expected revision could otherwise both run dependents. Reusing `updated_at` keeps the editor wire format (`updatedAt`) unchanged.
Alternatives: a revision column and a broad schema rewrite (rejected by the brief), triggers (harder to reason about in D1).
Reverse: revert migration-free code; the new columns are inert.

### D29. Schedules capture bytes; any live change supersedes them
What: `schedules` stores the validated payload, draft revision and `live_gen`. Manual publish, unpublish and Trash cancel the pending schedule; placement publish bumps `live_gen`, so a later release of an older capture is `superseded` rather than overwriting newer live content. Hourly cron at :07 (existing cadence) plus a bounded release on admin load; ≤ 20 rows per pass, 2-minute leases, 5 attempts. Devlog "Schedule" now captures instead of hiding a live post until publish_at; legacy rows with a future publish_at keep working at read time.
Window shown to Josef: chosen time → next :07 tick (+ up to 60 s HTML TTL). Release never depends on CACHE_PAGES.

### D30. Trash everywhere, recoverable; no Empty Trash yet
What: Projects, Games and Devlog DELETE move to Trash (Devlog used to erase). The live copy is kept as a version, usage rows stay (Trash protects its media), Devlog links to a trashed project are kept. Restore returns a draft on the old address if free, else `-restored`. Empty Trash is Phase 3 (library work).

### D31. Aliases for renamed slugs; a live slug always wins
What: `slug_aliases` records old → id on a publish that changes the live slug. Old project, post, catalog and provider URLs 301 to the current one; `posts?game=<old>` returns the same posts. A new item publishing an aliased slug deletes the alias.

### D32. Game-only posts have a catalog canonical
What: `https://<GAME_HOST>/devlog/<slug>` (local `/hub/devlog/<slug>`; "devlog" is a reserved game slug). Main `/devlog/<slug>` 301s there, main listings/RSS still exclude them, the feed's `url` points there. Shared posts keep their main canonical.

### D33. Private staged media by a publication marker
What: `media.public_at` (and `public_files` for CVs). `/media/*` serves released assets only; `/preview/media/*` (Access path, main host + localhost) serves staged ones `private, no-store`. Guarded publishes expose exactly the assets their committed bytes reference; released stays released. Migration: assets referenced by live content or a previously published version → released; the rest private with `legacy_exposed = 1` (all were reachable before). Released files can't be deleted from the Library. Upload validates all parts before any R2 write and never rewrites an existing key; row-less orphans are removed weekly after 24 h.
Precondition (unverified here): no public r2.dev/custom domain on the bucket and `MEDIA_BASE_URL` empty.

### D34. Staged catalog order, priority for future consumers only
What: `games.sort` stays the live order; `draft_sort` is the editor's; Publish order makes it live (token-gated batch). Tie-break by id (migration renumbered `sort` in today's visible order first). Priority −2…+2, 0 neutral, exposed in `josefyang-catalog/1` as `ranked`; the current hub's lead/grid rule is unchanged.

### D35. Freshness hard bound 180 s for catalog consumers
What: provider `max-age=60` + consumer TTL 60 s + last-known-good until 180 s after last contact, then "temporarily unavailable". Posts feed keeps 5 minutes. The importer commits through `POST builds/import` with the revision captured at dry run.

## 2026-12-01 (Phase 3: Studio admin)

### D36. Delivery: session branch + PR, nothing deployed
What: Phase 3 is committed to `claude/inspiring-feynman-171iqe` with a PR for review. No deploy, no production D1 migration (0010 is local only), no Cloudflare/Search Console account changes.
Reverse: close the PR.

### D37. The shell loads no content; each workspace loads its own
What: Dashboard is the default route (`#dashboard`). Every workspace is a dynamic import. `GET bootstrap?parts=a,b` returns only the named parts (no `parts` = the old full payload, kept for old callers). New bounded `GET dashboard`. Cold admin JS: 197 KB → 14.5 KB Brotli (local).
"Edited since publish" on the Dashboard is `updated_at > published_at` (no draft/live body comparison). A save that changes nothing still counts as a change there; lists keep the exact comparison.
Reverse: revert src/admin/App.tsx to the Phase 2 version (the legacy bootstrap still works).

### D38. Release Review is a client dialog over unchanged guards
What: Publish and Schedule open a review (`GET <collection>/<id>/review`) that shows the saved revision, blockers (same validation as publish), destinations by host, live/schedule state and the planned Jakarta time. Confirm sends that revision as `updatedAt`; the Phase 2 CAS rejects anything newer (proved two-tab, tests/e2e/phase3-studio.mjs). No server publish logic changed.

### D39. Import leases (migration 0010)
What: uploads made for an archive import carry `lease_token` + `lease_until` (2 h). Commit clears the expiry (token kept as provenance, so a lost commit response can be reconciled with `GET media/leases/<token>`). Cancel and the hourly cron delete only private, unreferenced, uncommitted rows. Pending leased rows are hidden from the Library. Pre-existing rows never get a lease.
Reverse: the columns are inert if unused.

### D40. Media replacement rewritten as guarded, per record (blocker fix)
What: the Phase 1 "replace everywhere" wrote pages/builds/settings/games drafts without the revision guard (a concurrent save could be overwritten). It is now one CAS batch per record with per-record results (ok / conflict / skipped / missing), drafts only, live copies, schedules and versions untouched, per-use alt and crop kept. The old request body (`usages`) still works.

### D41. Section archive `josefyang-section/1` commits through one guarded endpoint
What: `POST builds/:id/sections/import` inserts (after a section, top or end) or replaces (same module, same stable sectionId) one section of the draft against the reviewed revision; referenced media must exist.

### D42. SEO overrides and sitemaps
What: projects gain optional `seoTitle`, `seoDescription`, `socialImage` (used only when set, so existing pages render the same); fixed pages get optional overrides in settings `pageSeo`. `/sitemap.xml` and `/robots.txt` per host list live canonical URLs only (no aliases, drafts, Trash, future posts or previews).

### D43. Analytics stays links
What: Cloudflare Web Analytics and Search Console destinations with host and freshness notes; native metrics are shown as not configured (no server-side read token exists; the beacon token can't read data).

### D44. Fixed a Phase 2 date bug in schedule display
What: `formatWhen` combined `dateStyle` with `timeZoneName`, which Chrome rejects ("Invalid option"), so schedule times could throw. Shared `formatIn` in src/admin/time.ts now formats explicit parts.

### D45. Fixed settings publish storing `0` (Phase 2 bug, reproduced by the SEO worker)
What: the token guard was appended after `ON CONFLICT … DO UPDATE SET published_json = excluded.draft_json`, so it became part of the SET expression and saved a boolean; live settings then fell back to defaults. The guard now sits in both WHERE clauses. Regression check in tests/e2e/phase3-studio.mjs (page title override goes live, other settings intact). The last deploy recorded in log.md (26 Nov) predates Phase 2, so production should not be affected (unverified); any environment that ran Phase 2 and published settings should republish settings after this lands.

### D46. Review fixes: shared bytes under two leases, small hardening
What: uploading bytes that match a row still pending under an import lease now clears that lease, so canceling the first import can't delete a file a second import (or a plain upload) also uses; the row becomes an ordinary private upload. `bootstrap?parts=` ignores non-own keys (`__proto__` gave 500). Settings replacement no longer builds a regex from the client id. Sitemap omits `lastmod` when unknown. Known, unchanged: an admin can write any media `key` into a draft (admin is trusted; pre-existing for every save); the sitemap uses the request origin, so a workers.dev host would list its own URLs.

### D47. All-dark site, warm graphite with fire as light
What: one dark system (DESIGN.md, src/styles/dark.css) for every rebuilt page. Orange-red is light (lamp glows, accents), never a gradient fill. Old light pages keep their CSS until rebuilt.

### D48. Projects are code kits, not D1 rows
What: each project is a folder in src/projects/ (project.ts + PAGE.md, optional bespoke Page.astro), found by import.meta.glob. Every project can have its own animation without a page builder. The home no longer renders the D1 home layout; the old builds tables stay for history and are listed in the admin as "Legacy project records".

### D49. Samples behind one switch, empty sections hide themselves
What: `SHOW_SAMPLES` ("1" now, "0" after approval). Section blocks take `when` and render nothing when it is empty, so home grows as real projects arrive.

### D50. Notebook for write-ups, AI builds the page
What: admin Projects = notes table with rev-checked autosave and snapshots (always before a big delete, a status change or a restore; otherwise every 2 minutes; last 200 kept). Export for AI zips PROMPT.md, BRIEF.md, images, PAGE-SPEC.md, the block catalogue and the template. Notes never publish anything by themselves.

### D51. The glyph field replaces radial gradients on the home
What: one fixed canvas (`src/field/`) draws the page in code glyphs. Ambient heat bloom + the section's shape + pointer heat, ripples and a scanline. Each section asks for a shape (`data-field`). Why: Josef found the radial fire gradient generic and liked moduskill's ASCII field; this goes further by drawing his name and each project out of glyphs, live. The `<h1>` stays real text (visually hidden only while the field runs).

### D52. Projects as a vertical HUD, not a sideways floor
What: `HudWork` pins one viewport and steps through projects with snap. The field draws each project's shape; four callouts (kind, status, stack, first spec) expand on click. Why: the old floor hero scrolled sideways against the wheel, mixed clip-art styles and repeated the name on every slide. Vertical scrub keeps the "space you walk through" idea without fighting the scroll.

### D53. Hide, don't delete
What: replaced home parts stay in the repo and are listed in HIDDEN.md; the old home is served at /legacy/home only with SHOW_LEGACY=1. Admin gets no new work until Josef's admin framework lands.

### D54. Scenes register through whenBooted
What: block scripts with their own ScrollTriggers call `whenBooted(fn)` (motion.ts), then everything is sorted and refreshed in page order. Why: a pin created before the pins above it was measured too high, so the Work HUD and the steps counter fired at the wrong scroll.

### D55. LF line endings everywhere
What: .gitattributes forces LF in every checkout, and withModuleReference keeps the file's own line endings. Why: on Windows Git checked docs out with CRLF, so the authoring-prompt test failed on identical text.
