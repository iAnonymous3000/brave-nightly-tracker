# Brave Nightly Change Tracker

Track merged pull requests in `brave/brave-core`, surface what looks user-facing, suppress maintenance noise, and turn the strongest changes into Leo-assisted review and X-posting prompts.

This project is built for a fast daily workflow:

- fetch recent merged PRs from `brave/brave-core`
- enrich them with labels, milestones, changed file counts, and key file paths
- classify them heuristically into Brave product areas
- star, filter, select, and review the interesting ones
- copy structured prompts into Brave Leo for editorial review and X drafting

## Why this exists

Brave ships quickly, and many Nightly-bound changes land in `brave-core` long before they’re formally announced.

This tracker helps you:

- spot meaningful Nightly changes early
- separate real user-facing work from churn
- build a persistent queue of items worth covering
- hand the best candidates to Brave Leo for final editorial refinement

## Current workflow

The app now uses a hybrid approach:

- deterministic work happens in the UI
  - GitHub fetching
  - enrichment
  - heuristic categorization
  - noise suppression
  - filtering
  - starring
  - reviewed state
- editorial work happens in Brave Leo
  - sharpen summaries
  - identify what matters most to users
  - draft X posts or thread ideas

This avoids shipping third-party LLM API keys inside the frontend while still giving you a strong AI-assisted review loop.

## What it does

- Fetches merged PRs from `brave/brave-core` using the GitHub REST API
- Enriches PRs with changed file count and key file paths
- Uses heuristics to classify PRs into categories like Wallet, Shields, Search, Leo AI, Privacy, Origin, UI/UX, Networking, and Infrastructure
- Suppresses maintenance noise such as dependency rolls, CI churn, and localization-only updates
- Merges each new scan into a local running cache instead of replacing history
- Persists seen, starred, manual override, and reviewed state locally
- Generates copy-ready prompts for Brave Leo review and X drafting
- Supports queue search across titles, PR numbers, authors, labels, categories, summaries, and key paths
- Copies visible queue summaries for quick handoff outside the app
- Surfaces the latest scheduled scan artifact in the app with latest-run, new-count, updated-count, and warning status
- Flags stale scheduled scan artifacts so daily automation drift is visible in the UI
- Uses accessible labeled switches, visible keyboard focus states, larger touch targets, and mobile-friendly horizontal filter rails
- Supports fixture mode for demos and testing

## Current architecture

- `src/BraveNightlyTracker.jsx`: React UI, settings, filters, selection, Leo prompt workflow
- `src/lib/github-client.js`: GitHub API calls, enrichment, rate-limit handling
- `src/lib/scan-service.js`: fetch -> enrich -> score -> merge pipeline
- `src/lib/tracker-core.js`: heuristics, PR normalization, prompt generation, merge logic, storage keys
- `src/lib/storage.js`: browser/app storage adapter

There is also a `src/lib/classifier.js` module left in the repo as an experimental building block for future server-side model integrations, but it is not part of the current default workflow. The browser CSP intentionally does not allow direct `api.anthropic.com` calls, so treating that module as frontend runtime code would require an explicit policy change.

## Local development

Requirements:

- Node.js 20.11+ recommended
- npm

Install and run:

```bash
npm install
npm run dev
```

Open:

```text
http://localhost:5173/
```

Useful scripts:

```bash
npm run dev
npm run lint
npm run test
npm run build
npm run security:check
npm run security:audit
npm run preview
npm run scan:scheduled
npm run check
```

## Settings

The only runtime key used in the current product flow is an optional GitHub personal access token.

Why you may want it:

- raises GitHub rate limits
- makes repeated daily scans more reliable
- lets the app load scheduled scan artifacts from the `scan-data` branch when the repo is private
- is kept only in current tab memory and cleared on reload
- is sent only to GitHub API requests

There is no Anthropic key flow in the main UI anymore.

## How to use Brave Leo with this app

1. Run a scan.
2. Filter or star the PRs that look interesting.
3. Select one or more PRs in the UI.
4. Click `copy Leo review prompt` or `copy X draft prompt`.
5. Open Brave Leo in the browser sidebar.
6. Paste the copied prompt into Leo.
7. Review Leo’s output.
8. Mark the PRs as reviewed in the tracker.

What Leo is good for here:

- deciding which changes are most post-worthy
- rewriting summaries in cleaner English
- grouping related PRs
- drafting candidate X posts

What the app itself should keep doing:

- data collection
- filtering
- classification
- persistence
- queue management

## Private repo usage

Keeping the repo private for now is a good choice.

Important:

- do not commit personal GitHub tokens
- do not hardcode secrets in the source code
- do not rely on persistent browser storage for sensitive tokens
- treat this as a browser app, not a secret-safe backend

Even in a private repo, anything a user enters into their own browser session is visible to that user locally.

## GitHub Pages

This project is GitHub Pages friendly from a static hosting perspective:

- Vite is configured with a relative base path
- the repo includes a Pages deployment workflow
- there is no client-side router that requires special fallback handling
- the app no longer depends on a third-party model API key in the normal browser flow

Current GitHub product caveat:

- GitHub Pages can publish from private repositories on GitHub Pro, GitHub Team, GitHub Enterprise Cloud, and GitHub Enterprise Server
- privately published Pages sites with access control require GitHub Enterprise Cloud

### How to publish

1. Push this project to GitHub.
2. Go to `Settings` -> `Pages`.
3. Set the source to `GitHub Actions`.
4. Push to `main` or run the deployment workflow manually.

Included workflows:

- `.github/workflows/ci.yml`
- `.github/workflows/deploy-pages.yml`
- `.github/workflows/scheduled-scan.yml`

### Important Pages limitation

GitHub Pages can host the UI, but it does not give you a private backend.

That means:

- Pages is fine for this current heuristic + Leo-manual workflow
- Pages is fine if each user enters their own GitHub token per session for extra rate limit
- Pages is not the right place to embed shared secrets

## Why `brave-core` is the right source

`brave-core` is the right primary repo for this tracker because it is where Brave’s core browser work lands for desktop and mobile.

Use `brave-core` as the source of truth for:

- merged PR discovery
- early Nightly feature detection
- technical evidence for what actually shipped

The GitHub Pulse page is useful as a human review surface, but the app should keep using GitHub’s API as the machine-readable source.

## Scheduled scans

The repo now includes a scheduled GitHub Actions job that runs once per day at `16:00 UTC` and can also be triggered manually.

What it does:

- loads the last successful scheduled scan checkpoint from a dedicated `scan-data` branch
- fetches merged PRs since that checkpoint instead of always using a fixed rolling window
- reuses the same heuristic scan pipeline as the UI
- writes updated durable state to `data/scheduled-scan-state.json`
- writes the latest scheduled scan artifact to `data/latest-scheduled-scan.json`
- uploads those JSON files as a workflow artifact and pushes them back to `scan-data`
- keeps the previous successful checkpoint if GitHub search results are truncated or incomplete
- lets the app read `latest-scheduled-scan.json` and show the latest scheduled run, new since last successful scan, updated PR count, checkpoint status, and warnings directly in the UI

Notes:

- the Action uses `secrets.BRAVE_SCAN_GITHUB_TOKEN` if provided, otherwise it falls back to the workflow `GITHUB_TOKEN`
- using a real GitHub token is recommended for higher rate limits and more reliable daily scans
- the scheduled state lives on `scan-data` so daily updates do not touch `main`
- the app loads the scheduled artifact from the `scan-data` branch through the GitHub API, so a token may be required to view it when the repo is private
- the tracker UI is now optimized for repeated daily use on desktop and mobile with clearer status feedback and accessible controls

## Testing

Automated coverage includes:

- ESLint static analysis
- security static checks for dangerous DOM and token-persistence patterns
- npm dependency audit
- tracker-core heuristics and prompt generation
- GitHub client behavior
- scan orchestration
- component behavior for the main tracker UI
- persistence and copy-to-Leo workflow interactions

Run the full verification suite with:

```bash
npm run check
```

## Suggested first use

1. Start with `npm run dev`
2. Open the app
3. Add a GitHub token in settings
4. Run a live scan
5. Star or select the strongest PRs
6. Copy a Leo prompt
7. Paste into Brave Leo
8. Mark reviewed items and keep building your posting queue

## Future direction

If you later want one-click fully automated summaries instead of a manual Leo step, the best next architecture is:

- keep the scheduled GitHub Actions scan as the durable data collection layer
- static JSON artifacts for the UI
- optional server-side model integration with secrets stored in GitHub or a backend

That would turn this into a stronger team-facing internal tool without putting model credentials in the browser.
