# Phase 3 build specification

The admin should feel like one Studio with clear destinations for Dashboard, Pages, Projects, Blog / Devlog, Games, Media, SEO and Analytics. Build on the tested Phase 1/2 contracts. Keep distinct public URLs and content ownership. The main portfolio’s Games journey and the separate player catalog are both managed from the Games workspace, within the existing host and provider agreements.

## P0 · Prove the baseline

Confirm source, route ownership and test receipts. Rehearse a fresh and representative upgraded disposable database and restore. Map existing publish/schedule guards, aliases, preview privacy, media exposure/cleanup, catalog queries and cache invalidation before editing their callers. Keep the Phase 1 public interactions and Phase 2 wire contracts as regression gates.

## P1 · Modular Dashboard and one complete Project workflow

Make Dashboard the default admin route. Implement small independently rendered modules with bounded summary reads: quick create (Project, Post, Game), work in progress, upcoming releases, and recent edits with exact resume links. Keep the module composition declarative, with typed inputs and independent loading, empty, error and retry states. Shared summary data may come from one small request. Include real counts and deep-link into the matching workspace/filter. Show schedule timestamps in Asia/Jakarta by default or with the existing configured zone. Avoid duplicate widgets and placeholder metrics.

Use a responsive grid that collapses cleanly. Module implementation must allow adding/removing a module without rewriting the shell. Default order can be fixed for v1. Put an optional lightweight show/hide or ordering preference behind the core acceptance if it stays cheap, with reset-to-default and keyboard access. Avoid custom layout builders, persistent user-profile schema and drag-only controls.

Load record summaries, then editor details and the media picker on demand. Target at least 40% lower initial compressed Dashboard JS than the same baseline/fixture, and record the network waterfall and warm navigation. Keep Tiptap, ZIP processing, full media catalogs and provider requests off the cold Dashboard.

From a module, open a Project, edit a registered section and pick media. Give the editor a contextual right-hand properties inspector on wide screens, with a mobile drawer, visible validation and keyboard focus restoration. Provide explicit Preview and Select modes. Preserve stable section IDs, filter, selection, scroll and Back behavior. Support consistent Project facts, evidence, typed section insertion, duplication, reorder, deletion, and desktop/mobile preview.

**Release Review** appears on Publish and Schedule. Show the saved revision, blocking fields, destination, current live/scheduled state and planned local time when applicable. Pass the reviewed version to the existing guard. In two tabs, review A, save B elsewhere, then confirm A. The server must reject the stale confirmation without mutating live or schedule state. Keep unsaved work recoverable in the editor. Verify an already captured schedule remains fixed after later edits. Prove private staged media and guarded draft writes with recoverable leases here.

## P2 · First-class Blog / Devlog and Games workspaces

### Centralized Blog / Devlog

Give Blog / Devlog a permanent top-level destination and reuse the existing records and route semantics. One workspace owns browsing, search, creating, editing, reviewing, scheduling, Trash, and returning to the filtered list. Include draft, scheduled, published and Trash views, plus taxonomy, project/game association and site-target filters where existing data supports them. Show title, relevant timestamps, status and targets in summary rows. Keep the Page Layout editor reachable from this workspace so the owner can edit the public Devlog archive and entry layout without confusing layouts with posts.

Retain Tiptap, legacy rich and structured content, categories, tags and Failure classification. Provide a focused slash/plus menu, duplication and keyboard reorder for supported blocks, and safe paste/cursor behavior. Support cover and inline media, Project and Game links, site targets, preview, review, schedule/cancel, version restore and Trash. Display privacy-correct live and preview links. Keep public /devlog and game-only canonical/routing behavior and Feed v1 compatibility. Fuse stays a separate app and supplies no Blog workspace dependency.

### Centralized Games

Give Games its own permanent top-level workspace. In one place, give the owner access to the catalog list, per-game editor, staged catalog placement, associated Devlog posts, portfolio journey layout and supported catalog copy settings. Keep old editor and detail links usable. Draw a clear distinction between Main Games Journey, Player Catalog and Game Detail. Use the existing Pages editor for journey layout and the existing catalog/provider contract for the separate host.

In each Game, manage cover, screenshot gallery/captions, trailer/poster, platforms, links, launch button/label, release notes, production stage, editorial visibility, metadata and related Blog entries. Show explicit Draft, Live, Preview and Schedule actions and destinations. Surface Featured, Priority and staged Order, with the existing separate Publish order action. Preserve the neutral-priority order, aliases, game-only posts, and provider/consumer behavior. Report any catalog feature that needs the external consumer to adopt the existing contract.

### Lifecycle parity

Through the normal UI, exercise draft, preview, publish, schedule/cancel, stale edit, revision restore and Trash for Project, Blog post and Game. Keep Pages and old records editable. Reuse shared patterns and avoid a second editing framework.

## P3 · Full-project ZIP and single-section ZIP

Build both together on shared bounded archive processing and validated media. Keep full archive compatibility with josefyang-project/1. Define a distinct versioned section manifest with one registered module, validated typed content and permitted media. The dry run shows target and reviewed revision, assets, effects, and stable section identity for replacement. Inserts/replacements preserve other sections, later edits and live content.

Offload archive work to a worker. Bound compressed size, actual extracted bytes, count and per-entry limits, paths, media decoding and executable payloads. Keep the inherited 20 MiB image limit. Keep CLI, browser and docs in parity. Make progress accessible. Cancel before commit, reject stale/background results, and stage/clean interrupted media. If the commit response may have been lost, reconcile that attempt before retry. Verify one full export/reimport and a single-section insert and replacement. Provide one validated example of each format and a copyable authoring prompt.

## P4 · Media Library and replacement

Add paginated search by name, title or alt, type filters, thumbnails, metadata, upload feedback, shared picker and actionable usage grouped by live, draft, scheduled, revision and Trash. Prove replacing one use before replacing selected current uses. Use the reviewed versions, preserve valid per-use crop and alt, stage changes to live uses, and report exact per-record results or conflicts. Retain historical and scheduled references and immutable public URLs. Verify interrupted uploads, retries and staged asset privacy.

## P5 · Central SEO and reporting

Provide published defaults and overrides for Pages, Projects, Blog posts and Games. Show rendered title, description, canonical, social image, indexability, and locally detectable route issues. Preserve aliases and verify that sitemaps list live canonicals only. Test a rename separately from a social image update. Keep previews noindex and link to the relevant host.

Provide real Cloudflare and Search Console destinations with honest host and metric context. Distinguish site traffic and search performance. Native metrics need tested host authorization, server-only credentials and clearly defined data freshness. Keep those integrations conditional. Track external catalog adoption, hosted Access and production analytics separately.

## Optional and closeout

Add one Evidence Case Study starter from registered sections (problem, what I built, proof, next step) after required work. Custom Dashboard preferences and that starter are first to drop under quota pressure. Both ZIP formats and selected-use replacement remain in scope. Mark any unfinished acceptance explicitly and reserve time for check/test/build and the full regression pass. Deliver sanitized local desktop/tablet/mobile evidence, validated packs, migration and rollback notes, and the portable continuation.
