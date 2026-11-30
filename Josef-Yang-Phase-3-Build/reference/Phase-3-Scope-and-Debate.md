# Josef Yang Site Rebuild · Phase 3 scope and debate

## Existing scope

Phase 3 is the admin and authoring release. The approved brief covers a faster Dashboard, Projects/Games/Devlog authoring, project and section ZIPs, Media Library, central SEO, and analytics. The acceptance contract includes existing records, the Phase 1 public routes and interactions, Phase 2 release and catalog behavior, and a portable local continuation. The public portfolio and catalog remain on their Phase 1 and 2 design contracts.

The baseline is [b02c413](https://github.com/16JoeTheCoder/josefyang/commit/b02c413caa2f253f01024647eeb0600397c164b9). The prior pass captured 232 automated tests, 247 publishing and media, 12 cache-enabled publishing, 109 catalog consumer, 26 route, and 32 unauthenticated-access checks, plus Chrome interaction and responsive evidence. Cloudflare bindings were simulated. Production access, the deployed catalog, and external accounts require separate evidence.

## Recommended priority

| Priority | Work | Evidence to accept |
| --- | --- | --- |
| P0 | Pin the source and map Phase 2 guardrails. Keep publishing, schedule, migration, media exposure and routes under one integration owner. | Verify ancestry and receipts. Rehearse fresh and representative upgraded disposable data, backup/restore, provider and preview contracts. Reproduce a concrete regression before changing critical behavior. |
| P1 | Ship Dashboard plus one complete Project workflow. Use bounded summaries, on-demand details, deep links, stable filters/history and a contextual right inspector with a mobile drawer. Add the shared release review and prove a media-backed draft with a small picker here. | Go from a Dashboard record to edit, preview, review, schedule, cancel and publish. Check keyboard focus, Back, unsaved edits and stale conflicts. Target at least 40% smaller initial compressed Dashboard JS on a comparable baseline. Trace no Tiptap, ZIP, full media/content payload or provider calls on cold load. |
| P2 | Extend the proven flow to Devlog and Games, while keeping existing Pages and layouts editable. Reuse Tiptap with supported block commands, old content, taxonomy and Failure behavior. Give Games screenshots, trailers, launch data and explicit editorial/production states. | Complete draft, preview, publish, schedule/cancel, conflict, revision restore and Trash through the UI per content type. Show Game journey/catalog effects and preserve order and provider contract. |
| P3 | Build on the Project slice’s guarded media write, lease recovery and small picker. Harden full ZIP and build the distinct single-section ZIP. Group the two formats on the same archive implementation. | Verify one bounded worker and CLI/browser validation parity. Full v1 import/export/reimport, assets staged, section insert or replacement scoped by stable ID, stale-version rejection, near-limit valid inputs, cancellation and retry. Supply one tested example of each format. |
| P4 | Complete paginated media search and the reference-aware Media Library and replacement. Put one-use replacement before selected-use replacement. Preserve historical references, scheduled captures and immutable public asset URLs. | Verify use categories and previews. Stage live-affecting changes, reread affected versions and show exact per-record outcomes on interruption or conflict. Verify retry, no orphaned exposure, alt and crop preservation where valid. |
| P5 | Centralize published SEO for Pages, Projects, Devlog and Games. Show effective title, description, canonical, social image and indexability, with small local diagnostics. | Verify public output, noindex previews, older aliases, host ownership, safe redirects and canonical live sitemap entries. Test a rename independently of a social image update. |
| P6 | Ship usable Cloudflare and Search Console report links. Use honest host and date context and clear configuration/error states. | Verify configured destinations and separate site traffic from search performance. Add native metrics only with verified host authorization, supported dataset and known freshness and metric definitions. |

The highest-value addition is a shared release review on Publish and Schedule. Show the saved draft version, blocking fields, active destinations, and local time for scheduled releases. In the two-tab proof, review A, save B in another tab, then attempt to confirm A. The server must reject the stale confirmation and preserve both live state and any already captured schedule. This belongs in the Project slice and then in the other editors. Use existing release guards with the reviewed version.

Exact resume belongs in normal navigation. Keep the record and filter in the URL, resume from recent edits, and preserve selection when returning from an editor. An additional session-state system earns scope only if the native flow repeatedly loses the owner's place.

If the core path is stable, add one **Evidence case study** starter using registered Project sections for problem, what I built, proof and next step. Keep the fields editable and use real or explicitly labeled example proof. Provide useful example packs and a copyable authoring guide even if the optional starter is deferred.

## Five-round decision log

| Round | Disagreement and response | Decision |
| --- | --- | --- |
| 1 · Build order | Brainstormer 1 led with Dashboard and Projects and originally put one-use replacement ahead of ZIP. Brainstormer 2 challenged that dependency and argued that safe draft-backed uploads are the prerequisite. I challenged measuring the shell in isolation from a real publication workflow. | Start with a measured Dashboard and complete Project workflow. Prove shared media integrity before the archive or replacement branch. |
| 2 · Editorial UX | Both agents supported release review. Brainstormer 1 pushed on server enforcement when a second tab supersedes the reviewed version. Brainstormer 2 challenged a separate resume pointer. I argued for a compact review at deliberate release actions. | Reuse version guards, require the two-tab proof, and use URL-based resume. Preserve in-memory edits during conflicts. |
| 3 · Archive and media | Brainstormer 1 challenged independent changes to lease cleanup. Brainstormer 2 argued to finish both ZIP formats consecutively when one builder owns the work. I challenged any need for a cross-record transaction or separate jobs screen. | One owner for shared leases. Full and section ZIP share the worker and validator. Prove one-use replacement before selected uses, and reconcile an ambiguous commit before retry. |
| 4 · SEO and analytics | Brainstormer 1 challenged the assumption that an analytics fixture proves provider permissions and clarified the distinct social and sitemap tests. Brainstormer 2 challenged in-app date controls that the destination cannot honor. I argued to surface local published-output warnings. | Verify canonical ownership early. Ship central SEO and real report links after authoring, with native provider reads conditional. |

| 5 · Ship line | Brainstormer 1 argued for media-backed draft proof during the first Project slice and for verification at every milestone. Brainstormer 2 argued to prove URL resume in that same slice and finish both archive formats in one pass. Both defended section ZIP and selected-use replacement as accepted requirements. | Put the small picker, media proof and exact resume in the first slice. Keep both ZIP formats together. Collect evidence as work lands, then rerun the final suite. Cut the optional starter and unverified native charts first. |

## Scope boundaries for Claude

- Protect Phase 2 publication, scheduling, migrations, Access, media exposure and the catalog contract. Change critical code only for a reproduced blocker, using the smallest compatible change with focused regression proof and a local rollback rehearsal.
- Keep the lead responsible for shared contracts. Give independent reviewers focused work such as archive validation, browser accessibility or regression verification. Preserve the existing public experience, routes, CMS IDs and accepted content.
- Keep imports draft-only and identify the exact version reviewed. Resolve a lost commit response before retry and show whether the old attempt committed. Use the existing history where it answers that question.
- Defer a generic page builder, arbitrary code import, persistent private browser copies, a full diff engine, fleet-wide replacement, SEO crawling and extra editor nodes. The evidence starter is optional. Native metrics are conditional. Mark unfinished accepted scope explicitly, including either archive format or selected-use replacement, and preserve final regression time.
- Deliver browser evidence on desktop, tablet and mobile, cold/warm admin request measurements, validated full and section samples, and a portable continuation with verified patch/manifest, receipt and rollback notes. Record real Cloudflare and external catalog work separately.

## Session

Session `p3-20261201`, revision 5, active for follow-ups. Five rounds completed by the moderator, Brainstormer 1 and Brainstormer 2. Both brainstormers were separate native GPT-6.2 Sol Medium instances and retained their handles throughout the five rounds. Each round records two openings, a shared moderator challenge, two rebuttals and the decision. Repository source and the local acceptance brief were the evidence base. These are recommendations for the Phase 3 build.
