# Phase 3 acceptance additions

Use this checklist alongside reference/ORIGINAL-ACCEPTANCE.md. Record PASS, FAIL or BLOCKED with command, fixture and evidence. Record an incomplete feature as incomplete even if a substitute surface exists.

| Area | Required observation |
| --- | --- |
| Modular Dashboard | Default route has typed modules for create, drafts, due releases and recent edits. Add a module without restructuring the shell. Failure of a summary renders retry/empty feedback and keeps navigation available. Desktop, tablet and mobile layouts remain usable. Trace equivalent cold and warm runs with compressed initial JS and request counts. |
| Centralized Blog / Devlog | Create and edit from the top-level Blog link. List/filter by lifecycle and existing editorial fields, then use Back and recover the same filter/record. Open public archive/entry layout controls in context. Verify old content, Failure tags, game associations, game-only/main targets and public feed compatibility. |
| Centralized Games | Open all games and relevant journey/catalog settings from the Games workspace. Confirm separate draft/preview/live links and publishing effects by surface. Check media, associated Posts, stage vs visibility, neutral order, staged vs published order, aliases and the provider fixture. |
| Inspector and first vertical slice | From Dashboard deep link, edit a Project with the right inspector, save and preview on desktop and mobile, then restore section focus and list selection. Stage a media asset and confirm anonymous direct reads remain blocked. |
| Release Review | In two tabs, review A, save B elsewhere, confirm A, observe server conflict and no live or schedule mutation. Preserve edits, review again and publish correctly. Already captured schedules retain their revision after a subsequent autosave. |
| ZIPs and replacement | Validate both formats with CLI/browser parity and real media fixture. Verify export/reimport, section stable ID, stale targets and aborted/ambiguous commits. Exercise one and selected media uses, with historical references and scheduled versions preserved. |
| SEO and analytics | Test actual published output and draft noindex, separate hosts and renamed slugs, canonical sitemap and social preview. Test configured and unconfigured report links and any conditional provider integration independently. |
| Final regression | Re-run check/test/build and Phase 1/2 routing, interaction, cache, lifecycle, restore, staged privacy and catalog checks. Record real runtime versus simulated bindings, unchanged public behavior and every remaining external step. |

Deliver a locally reviewable preview and a portable Phase-3-Continuation following reference/CONTINUATION.md.
