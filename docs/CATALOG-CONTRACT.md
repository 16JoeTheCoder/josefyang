# Catalog and publishing contract (Phase 2)

Read-only provider for the player catalog (game.josefyang.com, Worker `josefyang-games`) and any other public client.
Format marker: `josefyang-catalog/1`. Published games only. Additive changes keep the marker; a breaking change gets `/2`.

## Endpoints (main origin, CORS for `https://*.josefyang.com` and `http://localhost:*`)

| Request | Result |
|---|---|
| `GET /api/public/v1/catalog` (`limit` 1–100, default 100) | 200 summary list; 400 bad `limit` |
| `GET /api/public/v1/catalog/<slug>` | 200 detail; 301 → current detail URL for an old slug of a renamed game; 404 unpublished, trashed or unknown; 400 malformed slug |
| `If-None-Match: <ETag>` on either | 304 when nothing changed (weak ETag over the body minus `generatedAt`) |
| any write method | 405 |

Headers: `Cache-Control: public, max-age=60`, `ETag`, `Vary: Origin`. Not edge-cached by the site Worker.

### Summary (`items[]`, also the base of the detail `game`)

```json
{
  "format": "josefyang-catalog/1", "generatedAt": "2026-11-28T04:00:00.000Z",
  "lead": "<id of the first Featured game in manual order, else the first game, or null>",
  "order": ["<ids in manual order>"],
  "ranked": ["<ids by priority desc, then manual order, then id>"],
  "items": [{
    "id": "stable uuid", "slug": "ring-toss",
    "url": "https://game.josefyang.com/ring-toss", "detail": "https://josefyang.com/api/public/v1/catalog/ring-toss",
    "title": "Ring Toss", "tagline": "…", "status": "development | playable | released",
    "featured": true, "priority": 0, "order": 1,
    "launchUrl": "https://ring.josefyang.com/ (validated https, else null)", "playLabel": "Play",
    "platforms": { "browser": true, "android": false, "ios": false }, "genres": ["Puzzle"],
    "icon":  { "src": "https://josefyang.com/media/m/<hash>/480.webp", "srcset": "… 480w, … 960w", "w": 512, "h": 512, "alt": "…" },
    "cover": { "…": "same shape or null" },
    "publishedAt": "ISO", "updatedAt": "ISO (time of the live revision)"
  }]
}
```

Detail adds `description`, `releaseNotes`, `screenshots[{ image, caption }]`, `trailer { src, alt, poster } | null`,
`seo { title, description }`, `updates[≤5]{ title, url, date, excerpt }` and `updatesFeed`
(the existing `josefyang-posts/1` feed for this game).

Never included: drafts, staged edits, emails, media ids, usage, schedules, anything unpublished.

## Ranking rule

- **Featured** = eligible for the lead. **Priority** −2…+2, 0 neutral (default for every existing game). **Order** = the manual order, staged in Admin → Games and made live with **Publish order** (one guarded batch, tie-break id).
- Today's hub (and `legacyLayout()` in the adapter): lead = first Featured in manual order, grid = manual order without it. Unchanged by priority, also with several Featured games.
- Future catalogs: use `ranked` (priority, then manual order). With neutral priorities it equals `order`.

## Freshness budget (hard bound 180 s)

| Layer | Bound |
|---|---|
| Provider response | `max-age=60` (browser / HTTP caches) |
| Consumer memory (adapter `ttl`) | 60 s, then revalidate with `If-None-Match` |
| Last known good on failure | until 180 s after the last successful contact (Age header subtracted) |
| After 180 s without contact | `state: "unavailable"`, distinct from an empty catalog (`state: "ok"`, `items: []`) |

Public HTML on both hosts keeps the Phase 1 60 s edge TTL; the posts feed keeps its 5-minute cache. The emulator cannot model
Cloudflare's tiered/edge caches between two Workers, so live cross-Worker propagation stays unverified until it is observed.

Adapter: `docs/catalog-client.mjs` (framework-free). Example:

```js
import { createCatalogClient } from "./catalog-client.mjs";
const catalog = createCatalogClient({ base: "https://josefyang.com" });
const r = await catalog.list();
if (r.state === "unavailable") showTemporaryOutage();
else render(catalog.legacyLayout(r.data));
```

## Posts feed (`josefyang-posts/1`, unchanged keys + `gameId`)

- `?site=games&game=<slug>` matches the game's stable id, so the current slug and any old (aliased) slug return the same posts; an unknown slug still matches the stored text exactly (legacy rows are lossless).
- `game` = the game's current slug (or the stored text when unknown). `gameId` = stable id or null.
- `url` = the one canonical: `https://josefyang.com/devlog/<slug>` for posts shown on the portfolio; `https://<GAME_HOST>/devlog/<slug>` for game-only posts (never a main-site 404). Old main links to a game-only post 301 to it. Game-only posts never appear in main listings or RSS.

## Lifecycle rules (Projects, Games, Devlog)

| Action | Live copy | Draft | Pending schedule |
|---|---|---|---|
| Save (autosave) | untouched | CAS on revision | untouched (captured bytes are immutable) |
| Publish | exact validated bytes | stored as the same bytes | canceled ("replaced by a manual publish") |
| Schedule | untouched until release | untouched | captures this revision; replaces an older pending one |
| Reschedule / cancel | untouched | untouched | time changes / canceled |
| Release (cron :07 hourly, admin load) | captured bytes, if the live copy did not change since capture | untouched (a never-live post's later edits move to its staged draft) | done; `superseded` if live changed; `failed` if the address was taken |
| Unpublish | removed (kept as a version) | untouched | canceled |
| Trash | removed (kept as a version) | kept | canceled |
| Restore from Trash / restore a version | stays offline / untouched | becomes the draft | untouched |

Every write is `UPDATE … WHERE updated_at = <revision>` with a fresh token; dependent statements in the same batch are token-gated, so a stale tab changes nothing (409, editor keeps its text).

## Private media

- New uploads, originals and variants are private: `/media/<key>` answers 404 until a guarded publish (or scheduled release) references the asset; released assets stay public with immutable URLs.
- Staged reads: `/preview/media/<key>` on the exact main host (Access-protected) or localhost, `Cache-Control: private, no-store`; on any other host 404 even with a valid identity.
- Access is decided before any R2 read, Range or 304. Released CVs are listed in `public_files`.
- Precondition: `MEDIA_BASE_URL` stays empty and the R2 bucket has no public `r2.dev` URL or custom domain. A public bucket domain would bypass this check; this was not verifiable from the repository (see the Phase 2 receipt).
