# Brave Nightly Change Tracker

[Open Nightly Tracker](https://ianonymous3000.github.io/brave-nightly-tracker/)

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
- `src/lib/queue-state.js` keeps the live queue separate from sample data.
- `src/lib/scheduled-scan.js` validates daily scan state and rejects incomplete or stale imports.

This instance runs independently. It does not post to social accounts. A merge or Nightly milestone indicates development activity. Confirm availability in a specific build before describing a feature as shipped.

## Local development

Use Node.js 24 and npm. Run these commands from the repository root.

```bash
npm ci
npm run dev
```

Open [the local tracker](http://localhost:5173/).

## Settings

You can scan public pull requests without a token. GitHub limits anonymous requests. For higher limits or to read the private `scan-data` branch, enter an optional GitHub token with read-only access to the tracker’s contents in Settings. The token stays in tab memory until you clear it or reload. The app sends it only to the GitHub API.

Review state lives in browser storage for this site. A different site or browser profile has its own queue, stars, overrides and reviewed items. Use sample data to try the controls without changing the live queue.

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

## GitHub Pages

Pushing to `main` runs CI and builds the public site with GitHub Actions. Only the contents of `dist/` are deployed. Keep private data, tokens and reports out of the build. The site reads its scheduled results from the personal repository at runtime.

## Scheduled scans

The Scheduled Scan workflow runs daily at 16:00 UTC and also supports manual runs. It reads the last successful checkpoint from `scan-data` and fetches merged `brave/brave-core` PRs with a six-hour overlap. The scan uses the read-only GitHub Actions token. Incomplete searches block checkpoint advancement. Records needing enrichment can be retried on later scans.

A separate job checks that the previous scan has not changed and writes two files to `scan-data` on success.

- `data/scheduled-scan-state.json` holds scan history, cached records and retries.
- `data/latest-scheduled-scan.json` holds the latest changes for the UI. Import requires a valid checkpoint from the past 36 hours.

A daily scan does not change the application or trigger a new Pages build.

## Testing

Run lint, static checks, dependency audit, unit and integration tests, and the production build. Then run the desktop and mobile browser tests.

```bash
npm run check
npx playwright install chromium
npm run test:e2e
```
