# Reusable route and visitor fixture

Implement once in Phase 1 and replay in Phases 2 and 3. Use a disposable main origin, a separately modeled singular catalog origin, and the explicit localhost lane. Test both GAME_HOST configured and its documented local fallback. Use dummy domains or requests in the fixture, without reaching production. Record status, Location, canonical, cache headers and focus where applicable.

| Request or flow | Expected result |
|---|---|
| Main /games and slash variant | Journey HTML and main canonical, or one normalization redirect |
| Main GET and HEAD /game or /game/?a=1 | Permanent main /games redirect preserving query and no response body for HEAD |
| Main /games/known with query | Legacy singular detail redirect and query; then actual fixture detail at the destination |
| Main /games/unknown | Real missing detail at appropriate destination, no loop or soft 404 |
| Singular / and /known | Catalog and game detail; never rewrite into main journey |
| Public /devlog and curated Games update | Due main-visible entry links work; initial game-only entry excluded in P1; published visibility and game-only canonical P2 |
| Tour | Home visible skip → bench Games → /games → singular CTA → browser Back restores readable state |
| Main protected journey preview and private authoring | Authorized private preview with no-store and noindex; unauthenticated and wrong-host valid-identity calls denied according to guarded route contract |
| Empty or long content | Stable text-only bench, empty update list, long title wrapping and visible navigation at 390×844 |
| Freshness | Warm, change, and read at declared deadline; Phase 2 includes separately warmed consumer and hard outage bound |

Use the same fixture IDs and static media across baseline/candidate browser performance samples where routes are comparable. Add explicit snapshots for old stored layout JSON, no JS, reduced motion, and short laptop. Leave a reproducible run instruction in the phase receipt.
