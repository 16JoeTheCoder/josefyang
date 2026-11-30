# Josef Yang Site Rebuild — shared delivery contract

This series has three sequential local Claude Code sessions. Each ZIP supplies its phase brief, acceptance criteria, this context and the continuation protocol. Extract outside the repository. Paste the phase ZIP's START-HERE.txt into a new Claude Code session connected to 16JoeTheCoder/josefyang. Attach or give it the extracted folder. For Phases 2 and 3 also provide the preceding session's continuation folder or open the exact verified worktree. Chat history is unnecessary.

| Phase | Local outcome | Next session's dependency |
|---|---|---|
| 1 | V3 integrated, public portfolio shipped locally, route reads and main HTML freshness bounded | Reproducible source tree, route map, content draft migration, budgets and browser evidence |
| 2 | Reliable publishing, private staged media, central editorial Games, tested catalog contract | Reproducible source tree, migrations, publication and media APIs, catalog contract and consumer status |
| 3 | Fast admin, authoring and imports, media library, SEO and analytics | Final review package and any external adoption or configuration still open |

“Shipped locally” means source, disposable-data verification and a locally reviewable result. User-authorized operations cover scoped local changes, safe isolated worktree creation, local package install, tests and fixtures. Git network reads are permitted when available. Commits, pushes, merges, PRs, deployment, DNS, account changes and production data operations require separate explicit authorization. Preserve unrelated work and configuration. If the worktree is shared or dirty, use an isolated local worktree or the documented safe recovery. Continue independent work through a genuine dependency blocker and report that dependency explicitly.

## Repository truth checked for the handoff

Checked GitHub on 2026-11-28. The main head `965dc73d7b178b433bc6fcb8b292830769ea5113` is PR #3, “Sync main with production: admin fix and per-build cache key.” GitHub compare says main is one commit ahead of deploy/plan-v2 `7e9db804f575a971b95c3cee7d1776b64518e8d5`, with zero changed files between the two trees. Use verified current main or a known descendant with production fixes. The deployment log's warning about old main describes the earlier state. Verify your actual HEAD, remote and ancestry on arrival. Preserve Cloudflare Access, existing bindings and per-build cache-key isolation. A checked-in branch log establishes recorded history. Live routes and bindings still need independent verification.

- Repository and main head: https://github.com/16JoeTheCoder/josefyang/commit/965dc73d7b178b433bc6fcb8b292830769ea5113
- Comparison: https://github.com/16JoeTheCoder/josefyang/compare/7e9db804f575a971b95c3cee7d1776b64518e8d5...965dc73d7b178b433bc6fcb8b292830769ea5113
- November 26 log: https://github.com/16JoeTheCoder/josefyang/blob/deploy/plan-v2/log.md

The included V3 baseline was built on a local snapshot. A reverse patch check matched that snapshot; clean forward application onto a fresh GitHub checkout is a receiving-session check. V3 includes migration 0007 and a richer Devlog/editor. The archived preview is fixture-based. The bundled P1 QA status is inherited. Prior local recheck found 177 passing tests, build, type check and SQLite Worker fixture passing; production and fresh browser performance remain unverified.

## Product and technical constraints

- The portfolio is an honest record of Josef's engineering work and learning for admissions readers, recruiters and curious visitors. Keep strong Archivo typography, the workbench and physical materials, restrained sun-orange, evidence and purposeful motion. Project links and proof should be immediately usable. Use repo design tokens, typed module descriptors, registered views and editable content. Preserve the Projects selector and re-entry, Failures drawer, Devlog and About portrait. Fuse stays separate.
- Stack: Astro server output, strict TypeScript, Preact, D1/R2, Cloudflare Worker/Access, Zod, existing GSAP and Tiptap. Reuse the architecture; keep heavy functionality out of unrelated routes. Preserve legacy content, identifiers and public links.
- Use Opus 5.5 Medium as lead and Sonnet 5.5 Medium for scoped verification and bug hunting. Run no more than two simultaneous Sonnet workers by default. Give each a distinct acceptance slice and ask for compact evidence. Lead owns integration and shared files. Report unavailable model/effort settings accurately and continue with available tools.
- Read CLAUDE.md, log.md, plan.md, decisions.md, then prompt/README.md and the listed repo briefs and design references. Follow their product and engineering constraints with this phase's explicit scope and execution approval. Add the concrete approved phase plan to plan.md before code, resolve minor choices locally, and update log.md and decisions.md. Use /impeccable for UI review and polish if available; otherwise run and document a direct browser critique.
- Use disposable migrations/data with local bindings only. Verify standard builds and actual routes where possible. Report SQLite or mocked runtime limits, local contract verification and external production adoption separately. Avoid including credentials, real DB dumps or live provider payloads in evidence.
- Zip contents are implementation handoffs. The admin project import ZIP has its own versioned format. Nothing from these handoffs should be uploaded into the admin importer.
