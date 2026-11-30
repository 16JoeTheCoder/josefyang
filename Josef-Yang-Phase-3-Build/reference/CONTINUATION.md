# Continuation between fresh Claude Code sessions

## Intake

Read only this phase's START-HERE, PHASE-BRIEF, ACCEPTANCE, README-SHARED and relevant supporting files before digging further. Phase 1 performs V3 intake and establishes the source baseline. Phase 2 consumes the Phase 1 receipt. Phase 3 consumes the Phase 2 receipt. The receipt must summarize any inherited unresolved item; the full preceding chat is unnecessary.

At the start run git status --short --branch, git remote -v, git rev-parse HEAD and inspect the prior receipt. Verify the expected local repo and baseline; avoid reporting credential-bearing remote URLs. If opening the same worktree, verify the phase-owned source against receipt hashes and verify the patch is already present, without reapplying it. If opening a clean clone, choose the recorded base or verified equivalent, check the cumulative patch forward and reverse, apply only after a successful intake, and check the changed paths and hashes. Stop dependent edits if neither route recovers the expected tree. Continue any truly independent scoped verification and name the missing dependency. A genuine precondition failure is different from asking for routine plan approval.

## Output of each session

Return a short summary and create a portable Phase-N-Continuation folder or ZIP outside the repository. Include these files:

1. RECEIPT.md with the schema marker `josefyang-continuation/1`, outcome PASS / FAIL / BLOCKED by acceptance item, repository, source base commit, exact tracked worktree state, changed path scope, applied local migrations (highest ID and migration digests), phase timestamps, commands and results. Include the active route/data contract, copy source, known gaps and relevant decisions. Distinguish local integration PASS from external production UNVERIFIED. Explain any scope gaps and whether they block the next phase.
2. cumulative.patch from a named clean base through the resulting phase, with binary changes and new paths included. Check that it applies and matches the delivered files in a disposable checkout. Use a temporary index rooted at the named base or a clean staging worktree to capture intended paths without modifying the user's real index. Exclude unrelated edits and private files. If patch proof is blocked, deliver the explicit changed-file manifest/digests and the exact verified worktree or authorized Git ref, marking the transport limitation. Record deletions separately.
3. A file manifest (relative path, SHA-256 or deleted) for intended changes, SHA-256 of the cumulative patch, and test/screenshot pointers. Preserve exact casing and line ending expectations. Include runnable local repro commands and concise evidence. Add only necessary evidence, sanitized and distinguish fixture content.
4. A phase-specific successor note and the declared internal/public interfaces. Phase 1 records main route split, data projections, draft migration and performance. Phase 2 records lifecycle/CAS/media rules, migrations, feeds, ranking, provider/consumer status, and safe UI endpoints for Phase 3. Phase 3 records rollout preconditions for later approval and final evidence.

A downstream successful check should be reproducible from the cumulative patch and named base. Do not assume the previous session's untracked files are visible in a fresh clone. Keep external work pending with a clear owner. Keep IDs and migrations additive when possible. If the active branch advances between sessions, document what changed, integrate the receipt deliberately, and never quietly substitute either baseline.
