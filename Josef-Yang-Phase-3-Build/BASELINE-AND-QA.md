# Phase 1 and 2 baseline receipt

Repository: https://github.com/16JoeTheCoder/josefyang  
Pinned merged commit: b02c413caa2f253f01024647eeb0600397c164b9  
Phase 1: https://github.com/16JoeTheCoder/josefyang/pull/4  
Phase 2: https://github.com/16JoeTheCoder/josefyang/pull/5

Use Git to verify the receiving checkout. For a clean clone, fetch the named commit and branch locally from it, or verify your intended descendant with `git merge-base --is-ancestor b02c413caa2f253f01024647eeb0600397c164b9 HEAD`. Never reapply old patches on top of the merged tree. This pack references the connected repository as source and includes build instructions, scope, a sample input and prior evidence.

## Observed baseline

| Check | Result and method |
| --- | --- |
| npm run check | 188 files, zero errors/warnings/hints |
| npm test | 232/232 across 12 files, including SQLite migration and backup/restore |
| npm run build | Passed. Existing warning for a client chunk above 500 kB |
| Phase 2 publishing / private media / import conflicts | 247/247 against built Worker via in-process fixtures |
| Phase 2 cache-enabled publication | 12/12 via in-process fixtures |
| Phase 2 catalog provider and consumer | 109/109 via in-process fixtures |
| Phase 1 routes and protected-request checks | 26/26 and 32/32, plus simulated 60-second cache freshness |
| Chrome | Current UI checked including Projects scroll reentry, Failures, Devlog, About, 24 responsive route loads and CSP. Four legacy scripts referenced outdated UI selectors; current selectors were used for the affected flows. |

In-process tests used simulated Cloudflare bindings because localhost sockets were blocked in the previous sandbox. Browser interaction used real Chrome with intercepted requests to the local built Worker harness. These results establish a local baseline. Production Cloudflare Access, D1/R2, the deployed catalog and external accounts remain unverified. Phase 3 itself is pending implementation and testing.

## Reproduce in the receiving checkout

Run `npm ci`, `npm run check`, `npm test` and `npm run build`. Use local disposable state with `npm run db:migrate:local`, `npm run db:seed:local` and the relevant `seed/dev-chronos.sql` and `seed/dev-phase1.sql` fixtures. Use the repo test scripts and their headers for configuration, especially `tests/e2e/route-fixture.sh`, `freshness.sh`, `phase2-publishing.mjs`, `phase2-catalog.mjs` and `backup-restore.sh`. If a legacy browser selector drifted, update the test to the accepted UI behavior and report the evidence. Prefer real disposable Worker bindings where available and identify any fallback. Use the existing catalog and pack contracts under reference/ and the current repo docs.
