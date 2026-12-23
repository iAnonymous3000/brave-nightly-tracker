# Brave Nightly Tracker

[Open the tracker](https://ianonymous3000.github.io/brave-nightly-tracker/) · [Daily collector](https://github.com/iAnonymous3000/brave-nightly-tracker/actions/workflows/scheduled-scan.yml) · [Feed health](https://github.com/iAnonymous3000/brave-nightly-tracker/actions/workflows/monitor.yml) · [Pages releases](https://github.com/iAnonymous3000/brave-nightly-tracker/actions/workflows/deploy-pages.yml)

An independent review queue for public [brave-core](https://github.com/brave/brave-core) pull requests. It checks which merges reached a named Nightly release and runs browser checks in official Linux, Android, macOS and Windows Nightly builds. A merge by itself cannot show what users can actually do.

## Daily review

Open the tracker. It loads a public snapshot covering up to 14 UTC calendar dates through the last successful checkpoint. The dates above the queue are the actual interval. Refresh checks the publication again. A visible tab checks every 15 minutes, including when you return after that interval. Reconnecting triggers a fresh check.

| View | What it shows |
| --- | --- |
| What’s new | Changes with recorded Nightly intent. Known reverts and standalone uplifts stay out of the shortlist. Maintenance is hidden by default. |
| In Nightly source | Changes with positive ancestry evidence for the displayed core tag, excluding reported reverts. |
| Needs review | Changes with uncertain user impact, incomplete evidence, unclear intent or a reported revert. |
| Ready to share | Fresh, observed behaviors grouped by check. Each row describes exactly what worked in the tested environment. |
| All activity | Individual PRs across all channels, including maintenance and older locally retained records. Use this view to inspect excluded work or find an older star. |

The first three views group related PRs using explicit references. Open a row for the explanation, source links, original milestone, file evidence and reviewer overrides. Counts above the filters are view totals. The remaining filter counts respond to your current search and filters. **Latest batch** narrows to new or updated records in the collector’s latest run. Your local additions can span several batches.

Use **Settings** to export and merge backups of read marks, stars, reviews and overrides. **Recover older PRs** looks for missing starred, reviewed or edited records in the public archive and adds them to All activity without changing your scan time. Existing overrides win on restore. Sample data has its own queue, settings for the view, and backups.

The keyboard help lists shortcuts. Search with `/` and move with `j` or `k`. Select PRs, then copy a review or drafting prompt if you use Brave Leo. You choose what to paste and publish. The tracker sends no prompts and makes no social posts.

### Drafting from evidence

**Ready to share** groups PRs that affect the same observed behavior. In every view the X prompt uses visible, selected, eligible results only. Review prompts can still include hidden selections. An expired or failed refresh, conflicting observation or incomplete feature journey can withhold a draft. Check the exact device, version, prerequisite and limitation before sharing. A pull request title alone cannot describe a rollout.

The personal repository has no posting credentials. A successful scan produces a review-only `mastodon-drafts.json` Actions artifact with short posts and evidence links. The separate Mastodon publisher would need to consume this export to enforce these rules. Recompute from the latest `queue-snapshot.json` and `verification-history.json` in `data/` immediately before use.

```sh
npm run --silent drafts:mastodon
```

The command never sends a message. Require exit code zero, `status=review` and a matching draft. An empty list, failed read, nonzero exit or `hold` means there is nothing to send. Earlier draft text can be stale. The export requires versioned browser evidence, matching history and healthy upstream results. A coverage drop or inconclusive browser check holds the whole export. A human should review each proposed claim and check whether it has already been shared.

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

Every daily scan [builds a test plan](src/lib/test-plan.js) for the rolling queue after the source checks. A PR needs a verified merge on the release tag, a matching platform and no reported revert. The generator checks intent and changed paths. It combines identical actions and records the exact merge for every match. Six [standing checks](src/lib/availability.js) run on every scan. The generator adds reviewed actions and remembers them in `regression-cases.json` even after the original PR leaves the rolling window. The registry contains only reviewed action IDs and bounded assertion literals. A historical action receives fresh observations on the new build and has no current PR attribution unless the corresponding merge is independently verified again.

For example, an unambiguous quoted label replacement in a supported strings file generates a check for the new text and the disappearance of its predecessor. A named switch on a supported Settings page generates a visibility and initial-value check. A named experiment added to the desktop flags registry generates a read-only check for the exact entry. Other changes can select a reviewed interaction such as cycling through tabs, testing Leo input with synthetic files or opening an Android settings page. While an Android Extensions case is active, the same flag comparison also checks the store and drawer. These additional checks have no PR attribution unless that PR independently matches. Desktop checks run in successive batches of at most 48. The Android emulator runs the selected mobile actions together. Above 2,048 generated cases, planning fails visibly for review. The workflow also enforces overall time limits. Unrecognized flows need a new reviewed interaction. The tracker never executes instructions, selectors, URLs or code from PR text.

The Scheduled Scan artifact contains `test-plan.json` with the selected cases, exact merges, device candidates, component selections and remaining browser test suggestions. `upstream-tests.json` includes a `native_plan` with candidate GoogleTest, JUnit and XCTest names tied to release blobs. Discovery also checks sibling unit and browser test files with matching names when a change has no native test diff. The scan records these leads before the separate native workflow runs. Review the selection basis, lookup errors and omitted counts before assuming completeness. For untested PRs, the tracker also shows up to three likely test files from the diff. A file name does not prove that a test exists in the current build or passed. To preview the plan offline from a published snapshot, run the following command.

```sh
npm run --silent plan:tests -- --snapshot data/queue-snapshot.json
```

### Native tests and additional checks

Open **Native tests and additional checks** to filter by PR, browser observation, name or file match, source-only evidence and outstanding cases. Use **Only source or related files** to find changes that still lack a more specific check. **Source checks only** narrows that list to PRs with no passing tests or browser observations. A PR stays in the original **Untested** group until the main browser scan has its own evidence. These follow-up checks cannot add entries to sharing drafts.

The [native workflow](.github/workflows/native-checks.yml) runs after Scheduled Scan publishes a matching batch on personal `main`, even when a separate health check holds drafts. It refuses a trigger from another scan or attempt. To retry it, run **Native tests and additional verification** on `main` from Actions. The workflow compares the archived scan attempt to the current public queue. A separate job validates the results again before publishing `data/native-evidence.json` on `scan-data`. The app requires the same release, scan attempt, batch and PR merges within the scan’s 36-hour window. A stale report disappears. A failed runner makes the workflow fail and the report identifies which suites were unavailable. Other validated results can still appear. **Needs review** highlights skipped cases, inconclusive browser checks and source assertions that could not be confirmed.

- **Native methods** run in [C++ components](scripts/native-core), [Ads](scripts/native-ads), [VPN client logic](scripts/native-client), [renderer extraction](scripts/native-renderer), [profile migration](scripts/native-profile), [startup cleanup](scripts/native-cleanup), [selection menus](scripts/native-menu), [Wallet value conversion](scripts/native-values), [Android Robolectric](scripts/native-jvm) and [Swift](scripts/native-swift). These isolated environments use substitutes for browser, platform and service dependencies. A passing result matches the release test file and method name. The report distinguishes names added or retained from a PR from cases found only through related files. A method shared across PRs or parameter values counts once per test file in totals. Browser services, storage operations, menu rendering and platform UI can remain untested. The renderer checks use inert HTML fixtures with jsdom and do not exercise Blink or Mojo.
- **Additional isolated suites** exercise [conversion ordering](scripts/native-conversions) with deterministic queues, [Ads subscriptions](scripts/native-policy), [Shields origins and PDF callbacks](scripts/native-services), [iOS Recap controller routing](scripts/native-recap), [inert data formats](scripts/native-formats), [account request lifetimes and responses](scripts/native-account), and [account identifier lookup](scripts/native-panel). [Android](scripts/native-jvm) also compiles release layouts to check popup icons and disclosure rows. A disclosure check cannot establish whether a profile reaches Brave Stats. Setup, storage, transport and UI boundaries are documented in each harness.
- **New isolated methods** include [proxy and navigation callbacks](scripts/native-navigation), [account observer transitions](scripts/native-account), [Windows filename handling](scripts/native-alias) and [address validation](scripts/native-formats). The address suite checks a locked dependency set and builds offline in a separate worker. The filename check cannot establish VPN policy behavior.
- **Component checks** cover [Ads focus and retry handling](scripts/native-adhelper), [download icons](scripts/native-routing), [desktop frame, workspace, notification and tab behavior](scripts/native-views) and [Android preference and popup layout](scripts/native-android). They use synthetic inputs. Even reused browser assertions stay out of native method counts. The [matching rules](scripts/native/components.mjs) require a reviewed title pattern and changed path. Filter the supplemental results by **Additional component checks** or **Source only with native candidates** to follow the remaining work as the queue changes.
- **Other checks** include adapted Swift assertions, [independent Wallet panel probes](scripts/native-panel), [Wallet components](scripts/native-wallet) with synthetic data, [release source checks](scripts/native-source) for declarations and build references, and [Linux browser journeys](scripts/native-desktop) in disposable profiles. Only the last group observes a running Nightly. The Settings Web Panel journey uses an explicit flag and a synthetic shortcut. The private-window metrics journey explicitly enables the experiment, disables reporting, serves two synthetic documents offline and checks local counts before and after a simulated day. Each result describes its limits.
- **New PRs** enter discovery automatically. Matching cases can reuse reviewed test harnesses when the release files still match their hashes. The release source and isolated C++ checks share a per-job download cache keyed by the full release URL. They pace requests and honor rate-limit pauses. Each suite still verifies its own inputs before execution. A match by file alone gives context and does not establish whether a specific change works. [Source rules](scripts/native-source/rules.mjs) select supported changes by their modified paths. A novel test, a changed dependency or a new browser journey can require review. Inspect the changed code and test boundaries before updating pins. Never execute arbitrary PR code as part of discovery.

Download `native-checks` from the linked run for `verification.csv` (one row per PR), `cases.csv` (one row per distinct candidate with name and file matches separated), `coverage.json` (candidate names, match reasons, skipped and outstanding cases), suite receipts and `build-plan.json`. The [full-build runner](scripts/native-gtest) is opt-in and requires separately prepared Brave test binaries and a disposable Linux worker. Planning never counts as execution.

### Reusing Brave's upstream tests

Each daily run collects the following evidence independently.

- **PR builds.** The [collector](scripts/upstream-tests.mjs) checks the exact final PR head and merge. It accepts platform results from known Brave build publishers. Skipped jobs stay separate. A successful platform build cannot establish whether an individual test ran.
- **Test source.** The collector compares each candidate test file's Git object ID at the merge and the release. Test names added in identical files appear separately from names still present after later edits. Neither proves that the assertions ran. The collector checks up to 64 edited test blobs for surviving identifiers. Missing patches, later edits and compiler guards limit the evidence. The `upstream-tests.json` Actions artifact includes per-file comparisons. The feed keeps test counts and examples. To bound API use, the collector checks at most 400 included PRs, 3,600 file references and 245 diff pages across up to 200 PRs.
- **Release samples.** The tracker [selects changed paths](src/lib/release-checks.js) and compares up to two source files with the release or up to four localization files. It displays identical, changed and unavailable comparisons separately. The [data checker](scripts/release-data.mjs) accepts only matching release blobs. It checks structure and duplicate keys in sampled Android XTB and iOS strings files. SQLite fixture pairs require separate reviewed SHA-256 pins before parsing. The checker compares campaign mappings and defaults, synthetic queue properties or event flags. It never runs PR-provided migrations. At most 64 samples are parsed per scan. Missing or changed data withholds the result and appears in the monitor.
- **Component tests.** Every scheduled scan runs the full [reviewed catalog](src/lib/portable.js). Only included merges touching a reviewed test or implementation receive PR-level results. The `named-results.json` artifact records individual assertions in passed suites, including suites whose original changes have left the feed. A hosted Linux runner downloads each source from the verified release tag and requires exact matches against [reviewed SHA-256 digests](scripts/portable/pins.json). It runs the upstream assertions without network access in an unprivileged process with read-only sources and dependencies. The [harness](scripts/portable) adapts Jest mocks to Vitest and supplies stand-ins for browser bindings. This can exercise logic such as Leo's drag handling and Wallet's confirmation delay without accounts or services. The tracker counts a shared suite once. It requires all expected assertions and a clean runner exit.

The normal scan retains up to 200 changed paths per PR. Larger historical lists preserve the first 40 paths and prioritize later test files within the cap. Before planning, the collector tries to restore up to 16 previously shortened records. It verifies the merge, timestamp, total, original prefix and distinct paths. A missing file or partial list cannot support a complete-file claim. Java and Kotlin test annotations and platform-specific test filenames provide search hints only.

If a pinned file changes, the automation reports the change and withholds the passing result. Inspect the complete source, dependencies and assertions before updating a pin or expected case count. Use a non-publishing desktop trial to check the change. Native Chromium, device and service tests that need a full build or external infrastructure remain candidates for future checks. Where a user action has a safe equivalent, the planner can use an adapted browser check. For example, the Android Web Store probe serves two identical local pages and compares the observed button text and request identity with the extensions flag at its default, enabled and disabled.

### What the tests establish

Both packages must match the same public release. The runner checks GitHub release metadata, package size, SHA-256 and installed or running identity. On Linux x64 it extracts the Debian package, runs under Xvfb and blocks external web requests in disposable en-US profiles. Native shortcut checks use a dedicated virtual display. Tab actions use a temporary extension with no permissions. Some checks open internal pages directly, so they do not prove that a user would encounter the page automatically.

When a mobile case matches, the Android x64 APK runs on a wiped Android 15 emulator in a network namespace with only loopback access. It declines optional diagnostics and checks native controls and internal pages. An emulator result cannot establish behavior on every phone. No test uses personal profiles, real accounts, funds or live model prompts. Results do not establish regional rollouts, iOS behavior or feature parity across operating systems.

Flag comparisons use real `brave://flags` controls and verify their selections after restarting Nightly. A missing selector or timeout cannot establish absence. A report belongs to one batch, release version, browser commit and core tag. The reader reconstructs the plan and checks the evidence against each expected merge and assertion. Results expire after 36 hours. The queue can still advance if a package or test fails. The health checks flag incomplete evidence and withhold unsupported claims.

### Regression history and platform scope

Open **Verification history and other platforms** to compare one check across the last 30 scans. Results are compared by check ID, platform and revision. Missing observations, a newly required flag and a loss of default availability need investigation. A changed test revision starts a new comparison. A new unsupported action cannot silently replace an older positive result. When an assertion, control or user-facing meaning changes, bump its revision in [test-plan.js](src/lib/test-plan.js) and retain the exact previous scope as a reviewed reader for a wording change. Test the previous and incoming snapshots with [check-compatibility.mjs](scripts/check-compatibility.mjs).

The Android icon journey checks the selected row, process restart and active launcher entry after choosing 3D and restoring Default. It does not compare launcher artwork. The separate Linux upgrade journey sets a non-default middle-click preference in an older Nightly, restarts it and opens the same synthetic profile in the current build. It compares a separate fresh profile. The `upgrade-result.json` run artifact covers that preference only.

The [desktop workflow](.github/workflows/platform-checks.yml) runs at 17:15 UTC and by manual dispatch. It validates release metadata, verifies the downloaded packages and runs disposable macOS arm64 and Windows x64 profiles. The Windows checks include a separate French Settings environment. Eligible new wording changes, named switches and flag listings also select read-only checks on macOS and Windows. Platform-specific or incomplete diffs do not select those extra checks. When a release omits one platform, the remaining platform can still publish. Only reports matching the current queue and release appear. Platform checks stay separate from the Linux and Android PR counts. Please allow for a gap between a scan and the next platform run.

[Optional device checks](scripts/devices/README.md) require an operator-prepared test session on a simulator or dedicated phone. The plan can suggest these cases for matching future changes. Local observations never count as public release evidence. Account-specific flows, real services and regional rollout groups need independent evidence.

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

**Scan brave-core** runs a more expensive manual search from 00:00 UTC seven days ago, including today. Complete searches can save with pending file requests. Retry after the GitHub budget resets. Incomplete searches cannot advance local coverage. No token is required. A read-only token in Settings raises GitHub's API budget and stays in this tab's memory until cleared or reloaded. Only the GitHub API receives it. If the API is unreachable, overloaded or rate limited, the app can fetch the same public queue, history and platform reports from GitHub’s raw file host without credentials. These results still have to pass the same validation. A missing or malformed file does not trigger a fallback.

IndexedDB stores each queue’s records, coverage, history, warnings and retries in one transaction. Review fields merge across tabs. The previous localStorage keys remain available after migration. Without IndexedDB, a single localStorage item holds the scan and concurrent annotation writes lack transaction guarantees. After migrating, the app refuses to silently use old data if the database becomes unavailable.

The browser targets 500 cached records and protects the current window, incoming results, stars and pending work even when that exceeds the target. Review decisions live separately. Browser profiles and site origins do not automatically synchronize.

## Collection and publication

The [public scan-data branch](https://github.com/iAnonymous3000/brave-nightly-tracker/tree/scan-data/data) is separate from the app on `main`.

| File | Purpose |
| --- | --- |
| `regression-cases.json` | Replay inputs for reviewed checks after the original merges leave the queue |
| `verification-history.json` | Compact run identities, outcomes and transitions for up to 30 browser scans |
| `platforms/{macOS,Windows}.json` | Independently collected platform observations for the named batch |
| `scheduled-scan-state.json` | Durable PR history, last successful checkpoint and outstanding retries |
| `latest-scheduled-scan.json` | Changes observed in the latest collection run before build verification |
| `queue-snapshot.json` | Bounded reader feed with schema, batch ID, exact dates, counts, source evidence, PR build statuses, component results and browser observations |

The scheduled workflow runs daily at 16:00 UTC or by manual dispatch. It overlaps the preceding six hours to catch indexing delays and validates distinct results against search totals. The collector uses read-only permissions. A separate job publishes the checkpoint, queue and supporting history after validation and a check that the data branch has not moved. A failed build lookup leaves unavailable source evidence marked unknown.

The independent monitor runs at 06:17 UTC. It checks the public files against each other, reconstructs the snapshot, compares the stable interval with an independent public search and samples up to 100 IDs and merge timestamps. It fails on missing or stale data (over 36 hours), blocked checkpoints, retries outstanding over 48 hours, widespread loss of source proof or missing, invalid, expired or inconclusive runtime evidence. It also checks upstream results, regression history, replay inputs and coverage drops. The platform workflow reports its own failures. Inspect its JSON summary in Actions. GitHub Actions delivers failure notifications according to each account's notification settings. No separate notification service is configured.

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
python3 -I -B scripts/devices/test_devices.py
PLAYWRIGHT_DIST=1 npm run test:e2e
```

Pull requests and main use the same workflow. Main deploys the production artifact only after lint, static checks, dependency audit, unit and integration tests, build, Chromium tests and asset digest checks pass. The viewer must read the published snapshot before deploying. A fresh browser checks the deployed assets against the tested manifest and compares the rendered check and verified-PR counts with the served queue. A failed post-deploy check requires investigation. Revert the app change through main to deploy a previous version.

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
