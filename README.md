# Brave Nightly Tracker

[Open the tracker](https://ianonymous3000.github.io/brave-nightly-tracker/) · [Daily collector](https://github.com/iAnonymous3000/brave-nightly-tracker/actions/workflows/scheduled-scan.yml) · [Feed health](https://github.com/iAnonymous3000/brave-nightly-tracker/actions/workflows/monitor.yml) · [Pages releases](https://github.com/iAnonymous3000/brave-nightly-tracker/actions/workflows/deploy-pages.yml)

An independent review queue for public [brave-core](https://github.com/brave/brave-core) pull requests. It checks which merges reached a named Nightly release and generates and runs checks in official Linux and Android Nightly builds. A merge by itself cannot show what users can actually do.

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

Open **Check details** and filter by result or platform. Each check names the behavior, conditions, linked PRs and exact Actions run attempt. The summary counts browser checks. The **Verified**, **Component tested**, **Limited evidence**, **Code only** and **Untested** filters below it count individual PRs. A single behavior can cover several merges. Flag listings, skipped steps, unobserved effects, inconclusive results and checks limited to release data or the Chromium version are grouped under **Limited evidence**.

Select **Untested** and use **Verification blocker** to find work requiring a device, test identity, native suite, controlled service, test data or another prerequisite. The PR details show the missing evidence and a suggested next check. **Reviewed merge** applies only to the named PR and exact merge commit. **Suggested from PR metadata** uses a fixed set of descriptions for new changes. Suggestions cannot generate a passing result. A PR can have both a browser observation and component tests. It counts once in the queue, under its browser result.

| Result | Evidence |
| --- | --- |
| Available by default | The named behavior worked with default feature flags in the specified test environment. |
| Setting off by default | The control was initially off. The details distinguish reading a switch from testing its effect. |
| Flag required | The behavior was absent by default, worked with the specified flag enabled and was absent with it disabled. |
| Setup required | The result depended on a fixture such as an empty import source or an Android screen lock. |
| Flag entry only | The experiment appeared in the flags page. Its underlying behavior is untested. |
| Not observed in setup | The complete Android onboarding flow omitted this step. Another experiment group could see it. |
| Effect not observed | Both JavaScript clipboard writes completed with the original URL. The offline test cannot establish whether the released rules were loaded. |
| Release data checked | A bounded localization sample or reviewed database fixture passed its structural checks. Screen rendering and migration execution remain unverified. |
| Chromium version checked | The Chromium version read from the running Linux browser is compared with the upgrade target. A later upgrade can supersede it. Patch behavior remains unknown. |
| Check inconclusive | The runner could not verify a consistent result. Check the run logs. |
| Component tests passed | A reviewed upstream suite passed against the release source. The PR details describe the tested behavior and mocked dependencies. Browser availability remains unknown. |
| Code only | Source evidence indicates a tooling change, unused code or other work without a user-facing change in this merge. |
| Runtime untested | The merge is included but has no matching observation or code-only assessment. Each PR includes a suggested next check. |

### How new tests are created

Every daily scan [builds a test plan](src/lib/test-plan.js) for the rolling queue after the source checks. A PR needs a verified merge on the release tag, a matching platform and no reported revert. The generator checks intent and changed paths. It combines identical actions and records the exact merge for every match. Six [standing checks](src/lib/availability.js) continue to run when their original PRs leave the queue.

For example, an unambiguous quoted label replacement in a supported strings file generates a check for the new text and the disappearance of its predecessor. A named switch on a supported Settings page generates a visibility and initial-value check. A named experiment added to the desktop flags registry generates a read-only check for the exact entry. Other changes can select a reviewed interaction such as cycling through tabs, testing Leo input with synthetic files or opening an Android settings page. While an Android Extensions case is active, the same flag comparison also checks the store and drawer. These additional checks have no PR attribution unless that PR independently matches. The generator runs up to 48 cases per scan, in PR number order. Unrecognized flows need a new reviewed interaction. The tracker never executes instructions, selectors, URLs or code from PR text.

The Scheduled Scan artifact contains `test-plan.json` with the selected cases, exact merges and component selections, along with remaining browser test suggestions. For untested PRs, the tracker also shows up to three likely test files from the diff. A file name does not prove that a test exists in the current build or passed. To preview the plan offline from a published snapshot, run the following command.

```sh
npm run --silent plan:tests -- --snapshot data/queue-snapshot.json
```

### Reusing Brave's upstream tests

Each daily run collects the following evidence independently.

- **PR builds.** The [collector](scripts/upstream-tests.mjs) checks the exact final PR head and merge. It accepts platform results from known Brave build publishers. Skipped jobs stay separate. A successful platform build cannot establish whether an individual test ran.
- **Test source.** The collector compares each candidate test file's Git object ID at the merge and the release. Test names added in identical files appear separately from names still present after later edits. Neither proves that the assertions ran. The collector checks up to 64 edited test blobs for surviving identifiers. Missing patches, later edits and compiler guards limit the evidence. The `upstream-tests.json` Actions artifact includes per-file comparisons. The feed keeps test counts and examples. To bound API use, the collector checks at most 400 included PRs, 3,600 file references and 245 diff pages across up to 200 PRs.
- **Release samples.** The tracker [selects changed paths](src/lib/release-checks.js) and compares up to two source files with the release or up to four localization files. It displays identical, changed and unavailable comparisons separately. The [data checker](scripts/release-data.mjs) accepts only matching release blobs. It checks structure and duplicate keys in sampled Android XTB and iOS strings files. SQLite fixture pairs require separate reviewed SHA-256 pins before parsing. The checker compares campaign mappings and defaults, synthetic queue properties or event flags. It never runs PR-provided migrations. At most 64 samples are parsed per scan. Missing or changed data withholds the result and appears in the monitor.
- **Component tests.** New included merges touching a [reviewed test or implementation](src/lib/portable.js) automatically select that suite. A hosted Linux runner downloads each source from the verified release tag and requires exact matches against [reviewed SHA-256 digests](scripts/portable/pins.json). It runs the upstream assertions without network access in an unprivileged process with read-only sources and dependencies. The [harness](scripts/portable) adapts Jest mocks to Vitest and supplies stand-ins for browser bindings. This can exercise logic such as Leo's drag handling and Wallet's confirmation delay without accounts or services. The tracker counts a shared suite once. It requires all expected assertions and a clean runner exit.

The normal scan retains up to 200 changed paths per PR. Larger historical lists preserve the first 40 paths and prioritize later test files within the cap. Before planning, the collector tries to restore up to 16 previously shortened records. It verifies the merge, timestamp, total, original prefix and distinct paths. A missing file or partial list cannot support a complete-file claim. Java and Kotlin test annotations and platform-specific test filenames provide search hints only.

If a pinned file changes, the automation reports the change and withholds the passing result. Inspect the complete source, dependencies and assertions before updating a pin or expected case count. Use a non-publishing desktop trial to check the change. Native Chromium, device and service tests that need a full build or external infrastructure remain candidates for future checks. Where a user action has a safe equivalent, the planner can use an adapted browser check. For example, the Android Web Store probe serves two identical local pages and compares the observed button text and request identity with the extensions flag at its default, enabled and disabled.

### What the tests establish

Both packages must match the same public release. The runner checks GitHub release metadata, package size, SHA-256 and installed or running identity. On Linux x64 it extracts the Debian package, runs under Xvfb and blocks external web requests in disposable en-US profiles. Native shortcut checks use a dedicated virtual display. Tab actions use a temporary extension with no permissions. Some checks open internal pages directly, so they do not prove that a user would encounter the page automatically.

When a mobile case matches, the Android x64 APK runs on a wiped Android 15 emulator in a network namespace with only loopback access. It declines optional diagnostics and checks native controls and internal pages. An emulator result cannot establish behavior on every phone. No test uses personal profiles, real accounts, funds or live model prompts. Results do not establish regional rollouts, iOS behavior or feature parity across operating systems.

Flag comparisons use real `brave://flags` controls and verify their selections after restarting Nightly. A missing selector or timeout cannot establish absence. A report belongs to one batch, release version, browser commit and core tag. The reader reconstructs the plan and checks the evidence against each expected merge and assertion. Results expire after 36 hours. The queue can still advance if a package or test fails. The health checks flag incomplete evidence and withhold unsupported claims.

### Adding a new interaction

1. Identify a specific user action and observable outcome. Check the platform, changed paths and any flag control in the public source.
2. Add the narrow intent and path match in [the planner](src/lib/test-plan.js). For Linux, register a function from [scripts/probes](scripts/probes) in [runtime-browser.mjs](scripts/runtime-browser.mjs). For Android, extend [the emulator checks](scripts/android).
3. Test successful and ambiguous matches, including opposite intent and other platforms. Require working positive and negative controls for a flag. Update the fixtures and browser tests.
4. Dispatch **Scheduled Scan** on a test branch. Use `desktop` or `android` to diagnose one target, then inspect the full run and its artifact. Only main publishes to `scan-data`. Main always runs all applicable targets.

## What to trust

- A milestone records development intent. A later milestone change need not erase the earlier observation.
- Features, fixes, platforms and priorities are heuristic. A matching file path does not establish user impact. The classifier considers explicit maintenance labels, author statements, complete file evidence, test paths, reverts and uplift references.
- The build verifier resolves the public Nightly release, browser commit, its manifest, core tag and each matched PR merge commit. **Included** requires the merge on the tag’s history. **After** requires a proven descendant. Unresolved revisions, divergent branches and unavailable sources remain unknown. An equivalent cherry-pick can have a different SHA.
- Assets identify listed packages. Each observation applies to its named platform and build. Separately reported observations require a platform, version, flag configuration, timestamp and source comment on the same PR.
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
| `queue-snapshot.json` | Bounded reader feed with schema, batch ID, exact dates, counts, source evidence, PR build statuses, component results and browser observations |

The scheduled workflow runs daily at 16:00 UTC or by manual dispatch. It overlaps the preceding six hours to catch indexing delays and validates distinct results against search totals. The collector uses read-only permissions. A separate job publishes all three files together only after validation and a check that the data branch has not moved. A failed build lookup leaves unavailable source evidence marked unknown.

The independent monitor runs at 06:17 UTC. It checks the public files against each other, reconstructs the snapshot, compares the stable interval with an independent public search and samples up to 100 IDs and merge timestamps. It fails on missing or stale data (over 36 hours), blocked checkpoints, retries outstanding over 48 hours, widespread loss of source proof or missing, invalid, expired or inconclusive runtime evidence. It also checks for missing or mismatched upstream reports and suites that need attention. Inspect its JSON summary in Actions. GitHub Actions delivers failure notifications according to each account's notification settings. No separate notification service is configured.

If collection fails, inspect the retained workflow diagnostics, repair the cause and rerun **Scheduled Scan**. A corrupt checkpoint must be restored from a known-good public revision before resuming. Check **Monitor public scan and queue** after recovery. Correct inaccurate data in a new commit. Public history retains earlier excerpts and revisions. Do not submit private content or credentials.

## Development and release

Use Node.js 24, npm and Python 3.11 or newer.

```sh
npm ci
npx playwright install chromium
npm run dev
```

Open [localhost](http://localhost:5173/). To reproduce the release checks, run the following from the project root.

```sh
npm run check
python3 -B -m unittest discover -s scripts/android
python3 -I -B scripts/test_schema.py
python3 -I -B scripts/test_resources.py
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
