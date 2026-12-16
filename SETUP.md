# SETUP.md: run, view, deploy

## Run it locally (your own terminal, in the repo folder)
1. `npm install`
2. `cp .dev.vars.example .dev.vars` (keeps `DEV_ADMIN_BYPASS=1` and `SHOW_SAMPLES=1` for local work)
3. `npm run demo`: applies migrations to the local D1, seeds real starting content (no filler), starts http://localhost:4321.
   Admin: http://localhost:4321/admin (Projects is the write-up editor).

## Let an agent see its own UI (headless, no public ports)
Works in a sandbox with no Chrome download access (Playwright's download, `agent-browser install` and apt all failed in the Duet cloud on 16 Dec 2026).
```
npm i -g agent-browser
mkdir -p ~/tools && cd ~/tools && npm i @sparticuz/chromium
node -e "require('@sparticuz/chromium').default.executablePath().then(console.log)"   # prints /tmp/chromium
export AGENT_BROWSER_EXECUTABLE_PATH=/tmp/chromium
```
Then, with the dev server running: `npm run shot -- /` (1440x900 + 390x844 PNGs, prints console errors),
`bash scripts/scroll-shots.sh / 1440 900 /tmp/shots` (one shot per viewport down the page). Open the PNGs and look.
Add `--args "--no-sandbox"` only if the launch is refused, and only for localhost pages.

## Sample projects switch
`SHOW_SAMPLES` in `wrangler.jsonc` vars. `"1"` shows the design samples in `src/projects/*` (marked `sample: true`),
`"0"` hides them, and every section with no content hides itself. Remove the sample folders once real projects exist.

## Database changes in this branch
- `migrations/0011_notebook.sql` adds `notes` and `note_revisions` (admin Projects write-ups and their history).
- `scripts/purge-filler.sql` deletes bracketed placeholder projects and posts. Preview command is at the top of the file. Back up first.

## Agentic deploy: Cloudflare (this site's host)
The site is one Worker (`josefyang-site`) with D1 `josefyang-db`, R2 `josefyang-media`, Cloudflare Access on /admin.
An agent with a Cloudflare API token (Workers, D1, R2 edit) runs, in the repo:
```
export CLOUDFLARE_API_TOKEN=...  CLOUDFLARE_ACCOUNT_ID=...
npm ci && npm run check && npm test
npx wrangler d1 migrations apply josefyang-db --remote      # applies 0011 (additive, safe)
npm run build && npx wrangler deploy
curl -sI https://josefyang.com | head -1                    # expect 200
```
Filler purge is separate and needs Josef's yes: `npx wrangler d1 execute josefyang-db --remote --file=scripts/purge-filler.sql`.
Rollback: `npx wrangler rollback` (code only; D1 changes are additive).

## Agentic deploy: Firebase
This site cannot run on Firebase: it needs Workers, D1 and R2. Firebase Hosting can only serve static previews,
for example the admin demo (`node scripts/build-notebook-demo.mjs` writes `dist-demo/`). Before any Firebase step,
the agent must say which Google account and Firebase project it is using; none is configured in this repo.
```
npm i -g firebase-tools && firebase login:ci            # or GOOGLE_APPLICATION_CREDENTIALS for a service account
node scripts/build-notebook-demo.mjs && mkdir -p dist-demo/fonts && cp public/fonts/{archivo,zen-400,zen-500}.woff2 dist-demo/fonts/
firebase deploy --only hosting --project <project-id> --public dist-demo   # or a firebase.json with "public": "dist-demo"
```
