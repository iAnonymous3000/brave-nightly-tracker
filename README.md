# Brave Nightly Tracker

[Open the tracker](https://ianonymous3000.github.io/brave-nightly-tracker/) · [Daily collector](https://github.com/iAnonymous3000/brave-nightly-tracker/actions/workflows/scheduled-scan.yml) · [Feed health](https://github.com/iAnonymous3000/brave-nightly-tracker/actions/workflows/monitor.yml) · [Pages releases](https://github.com/iAnonymous3000/brave-nightly-tracker/actions/workflows/deploy-pages.yml)

An independent review queue for public [brave-core](https://github.com/brave/brave-core) pull requests. It checks which merges reached a named Nightly release and exercises selected behaviors in the official Linux desktop browser. A merge by itself cannot show what users can actually do.

## Daily review

Open the tracker. It loads a public snapshot covering up to 14 UTC calendar dates through the last successful checkpoint. The dates above the queue are the actual interval. Refresh checks the publication again. A visible tab checks every 15 minutes, including when you return after that interval. Reconnecting triggers a fresh check.

| View | What it shows |
| --- | --- |
| What’s new | Changes with recorded Nightly intent. Known reverts and standalone uplifts stay out of the shortlist. Maintenance is hidden by default. |
| In Nightly source | Changes with positive ancestry evidence for the displayed core tag, excluding reported reverts. |
| Needs review | Changes with uncertain user impact, incomplete evidence, unclear intent or a reported revert. |
| All activity | Individual PRs across all channels, including maintenance and older locally retained records. Use this view to inspect excluded work or find an older star. |

The first three views group related PRs using explicit references. Open a row for the explanation, source links, original milestone, file evidence and reviewer overrides. Counts above the filters are view totals. The remaining filter counts respond to your current search and filters. **Latest batch** narrows to new or updated records in the collector’s latest run. Your local additions can span several batches.

Use **Settings** to export and merge backups of read marks, stars, reviews and overrides. **Recover older PRs** looks for missing starred, reviewed or edited records in the public archive and adds them to All activity without changing your scan time. Existing overrides win on restore. Sample data has its own queue, settings for the view, and backups.

The keyboard help lists shortcuts. Search with `/` and move with `j` or `k`. Select PRs, then copy a review or drafting prompt if you use Brave Leo. You choose what to paste and publish. The tracker sends no prompts and makes no social posts.

## Feature availability

Open **Check details** for the build, test conditions, observations, reviewed PR links and the exact Actions run attempt. The summary counts browser checks. The **Code only** and **Untested** filters count individual PRs in the checked source, including maintenance. A single check can cover several related PRs.

| Result | Evidence |
| --- | --- |
| Available by default | The named behavior worked in a clean profile with default feature flags. |
| Setting off by default | The control was present and initially off. Both choices persisted after reloading Settings. |
| Flag required | The behavior was absent by default, worked after enabling one flag, and was absent with that flag disabled. |
| Check inconclusive | The page, control or expected behavior could not be verified consistently. Inspect the observations and run logs. |
| Code only | A maintainer label, explicit author statement or reviewed merge indicates no user-facing change in this PR. This is a source assessment. |
| Runtime untested | The exact merge is included but no matching browser observation or code-only assessment is available. |

The daily job checks the official x64 Debian package for the same public Nightly tag as the source verifier. It verifies the GitHub release asset size and SHA-256, package name, version, architecture and the running browser's Nightly identity. It extracts the package on the runner without installing it and uses its launcher under Xvfb. Tests use disposable en-US profiles with external web requests blocked, first-run prompts suppressed and sync disabled. The runner changes real `brave://flags` controls one at a time and verifies each selection after a full browser restart. It publishes observations and provenance without saving profiles.

[Reviewed checks](src/lib/availability.js) cover the Welcome screen, Shields navigation, site exception layout, the shared pinned tabs preference, the new tab Recap menu and the Recap card in a short window. Results cover only the described behavior. For example, a saved switch does not establish that pins move between windows. The checks cannot establish automatic onboarding, account-specific rollouts, regional experiments, behavior in a customized profile or availability on other operating systems.

Each published result belongs to a single scan, browser commit, core tag and release version. An individual PR also needs its exact reviewed merge and no reported revert. Checks can continue after their PRs leave the rolling window. Evidence expires after 36 hours. If a package cannot be verified or the browser fails, the source queue can still advance. The runtime health job fails and the tracker withholds unsupported claims.

### Adding a browser check

1. Specify the exact user action and observable outcome. Review the merge, platform and any flag control in the public source.
2. Add a small function in [scripts/probes](scripts/probes), register it in [runtime-browser.mjs](scripts/runtime-browser.mjs) and add the fixed PR, merge and flag identifiers to [the registry](src/lib/availability.js). Never run instructions or selectors supplied by PR text.
3. Verify a working page before recording absence. A missing selector or timeout is inconclusive. Include both positive and negative controls for a flag. Update the fixtures, classification tests and browser tests.
4. Dispatch **Scheduled Scan** on the test branch. Confirm the package identity and each observation in Actions, then inspect `queue-snapshot.json` in the artifact. Only main publishes to `scan-data`.

## What to trust

- A milestone records development intent. A later milestone change need not erase the earlier observation.
- Features, fixes, platforms and priorities are heuristic. A matching file path does not establish user impact. The classifier considers explicit maintenance labels, author statements, complete file evidence, test paths, reverts and uplift references.
- The build verifier resolves the public Nightly release, browser commit, its manifest, core tag and each matched PR merge commit. **Included** requires the merge on the tag’s history. **After** requires a proven descendant. Unresolved revisions, divergent branches and unavailable sources remain unknown. An equivalent cherry-pick can have a different SHA.
- Assets identify listed packages. Automated results describe a tested Linux build. Separately reported observations require a platform, version, flag configuration, timestamp and source comment on the same PR.
- The [small historical evaluation](src/fixtures/editorial-holdout.json) has 12 manually labeled review candidates and 12 maintenance PRs. The current rules retain 12 candidates and suppress six maintenance items. The prior rules retained 11 and suppressed eight. These are measurements on a specific sample. Keep inspecting excluded items and evaluate new rules on fresh samples.

## Failure and recovery

Open the scan status next to Refresh for the collector result, timestamps and API limits. A stale, malformed, wrong-source or blocked publication leaves the last saved queue in place. A gap older than the rolling window is identified separately. If a save fails, free storage or restore access and retry. Export your reviews before clearing site data.

**Scan brave-core** runs a more expensive manual search from 00:00 UTC seven days ago, including today. Complete searches can save with pending file requests. Retry after the GitHub budget resets. Incomplete searches cannot advance local coverage. No token is required. A read-only token in Settings raises GitHub's API budget and stays in this tab's memory until cleared or reloaded. Only the GitHub API receives it. When the API budget is exhausted the app can fetch the exact same public snapshot via GitHub's raw file host without credentials.

IndexedDB stores each queue’s records, coverage, history, warnings and retries in one transaction. Review fields merge across tabs. The previous localStorage keys remain available after migration. Without IndexedDB, a single localStorage item holds the scan and concurrent annotation writes lack transaction guarantees. After migrating, the app refuses to silently use old data if the database becomes unavailable.

The browser targets 500 cached records and protects the current window, incoming results, stars and pending work even when that exceeds the target. Review decisions live separately. Browser profiles and site origins do not automatically synchronize.

## Collection and publication

The [public scan-data branch](https://github.com/iAnonymous3000/brave-nightly-tracker/tree/scan-data/data) is separate from the app on `main`.

| File | Purpose |
| --- | --- |
| `scheduled-scan-state.json` | Durable PR history, last successful checkpoint and outstanding retries |
| `latest-scheduled-scan.json` | Changes observed in the latest collection run before build verification |
| `queue-snapshot.json` | Bounded reader feed with schema, batch ID, exact dates, counts, source evidence and any runtime report |

The scheduled workflow runs daily at 16:00 UTC or by manual dispatch. It overlaps the preceding six hours to catch indexing delays and validates distinct results against search totals. The collector uses read-only permissions. A separate job publishes all three files together only after validation and a check that the data branch has not moved. A failed build lookup leaves unavailable source evidence marked unknown.

The independent monitor runs at 06:17 UTC. It checks the public files against each other, reconstructs the snapshot, compares the stable interval with an independent public search and samples up to 100 IDs and merge timestamps. It fails on missing or stale data (over 36 hours), blocked checkpoints, retries outstanding over 48 hours, widespread loss of source proof or missing, invalid, expired or inconclusive runtime evidence. Inspect its JSON summary in Actions. GitHub Actions delivers failure notifications according to each account's notification settings. No separate notification service is configured.

If collection fails, inspect the retained workflow diagnostics, repair the cause and rerun **Scheduled Scan**. A corrupt checkpoint must be restored from a known-good public revision before resuming. Check **Monitor public scan and queue** after recovery. Correct inaccurate data in a new commit. Public history retains earlier excerpts and revisions. Do not submit private content or credentials.

## Development and release

Use Node.js 24 and npm.

```sh
npm ci
npx playwright install chromium
npm run dev
```

Open [localhost](http://localhost:5173/). To reproduce the release checks, run the following from the project root.

```sh
npm run check
PLAYWRIGHT_DIST=1 npm run test:e2e
```

Pull requests and main use the same workflow. Main deploys the production artifact only after lint, static checks, dependency audit, unit and integration tests, build, Chromium tests and asset digest checks pass. A fresh browser checks the deployed assets against the tested manifest and opens the public queue. A failed post-deploy check requires investigation. Revert the app change through main to deploy a previous version.

For a local collector run, start with a copy of the current public checkpoint in an ignored directory. This can use significant GitHub API quota. The commands below never push.

```sh
git fetch origin scan-data
mkdir -p data
git show origin/scan-data:data/scheduled-scan-state.json > data/scheduled-scan-state.json
npm run scan:scheduled
npm run verify:build -- --state-file data/scheduled-scan-state.json
npm run snapshot
```

The scan accepts `BRAVE_SCAN_GITHUB_TOKEN` or `GITHUB_TOKEN` from the environment. Verification uses `GITHUB_TOKEN` or `--gh` with the authenticated GitHub CLI. Add `--require-source` to stop instead of recording unavailable source evidence. `node scripts/monitor-feed.mjs` checks the deployed public data.

The historical repair tool requires a full clone and the GitHub CLI. Run `node scripts/repair-history.mjs .cache/repair origin/scan-data` to reconstruct milestone observations from the public delta history and validate suspect file counts against public PR metadata. The tool writes resumable scratch results, never a branch. Recheck the source revision, evidence and snapshot before publishing any corrections.
