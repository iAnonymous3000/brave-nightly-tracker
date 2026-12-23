# Full-build GoogleTest checks

This local tool reads a public scheduled scan and runs only named tests from a separately prepared Linux x64 Brave build. The normal tracker workflow generates a plan with zero executions. A passing test covers that named source test on that build. It cannot establish availability in a distributed Nightly binary.

## Plan without executing code from Brave

Use Node 24 or later from the tracker root. Supply both files from one scheduled scan attempt.

```sh
node scripts/native-gtest/run.mjs --queue data/queue-snapshot.json \
  --upstream data/upstream-tests.json > plan.json
node --test scripts/native-gtest/*.test.mjs
```

The plan checks the archived queue as of the upstream report time. It matches the scan attempt, release, merge, file, declaration and release blob. It picks newly added and retained test names in the local UI and component families in [plan.mjs](plan.mjs). New PRs in scope qualify automatically. Tests inferred solely from an edited or neighboring file, operational services, accounts, wallets and platform-specific builds outside Linux are excluded. A retained name may cover different assertions after later edits.

## Discover or run on a disposable worker

Use a non-root Linux x64 worker with **only loopback**, no credentials, no accounts, no personal files, no host sockets and a trusted, read-only, complete Chromium checkout with Brave in `src/brave`. Prepare the matching build and its runtime dependencies separately. The [release build definitions](https://github.com/brave/brave-core/blob/0848544c9850a7bf209979cbfba6500ad8b33515/test/BUILD.gn#L113) specify [the two Brave targets](https://github.com/brave/brave-core/blob/0848544c9850a7bf209979cbfba6500ad8b33515/test/BUILD.gn#L1038). Their regular ELF executables and `args.gn` must be in the same real `src/out/<configuration>` directory. A Nightly app install does not supply them.

Create a trusted operator receipt outside the downloaded scan. Use independently recorded build metadata and SHA-256 digests. Check the scan files and selected manifest before authorizing their three hashes from the plan. The runner validates these bindings, including local release source blobs. It cannot authenticate a self-issued receipt or prove that the build process and worker were trustworthy.

```json
{
  "schema": 1,
  "target": "linux-x64",
  "version": "v1.104.17",
  "tag_sha": "0848544c9850a7bf209979cbfba6500ad8b33515",
  "browser_sha": "867ccbbbcfee883b916772c2297e3089f436d38c",
  "queue_sha256": "<reviewed queue SHA-256>",
  "upstream_sha256": "<reviewed audit SHA-256>",
  "manifest_sha256": "<reviewed selection SHA-256>",
  "args_sha256": "<args.gn SHA-256>",
  "binaries": {
    "brave_unit_tests": "<executable SHA-256>",
    "brave_browser_tests": "<executable SHA-256>"
  }
}
```

```sh
node scripts/native-gtest/run.mjs --queue data/queue-snapshot.json \
  --upstream data/upstream-tests.json --mode discover \
  --build /work/src/out/Release --provenance /review/operator.json \
  --allow-isolated-native-tests > discovered.json
```

Both live modes launch the binaries. Discovery checks the [GoogleTest JSON inventory](https://github.com/google/googletest/blob/main/googletest/src/gtest.cc) for a single exact name and matching Brave source location. Missing, duplicate, parameter-only and dependent PRE_ cases stay out. Use `--mode run` to repeat discovery and run each eligible match in a fresh temporary home, headless, with no inherited secrets and a 180-second process limit. To limit the job to one PR, add `--pr 42889` consistently when planning and running, then authorize that smaller manifest.

The [Chromium launcher summary](https://github.com/chromium/chromium/blob/main/base/test/launcher/test_results_tracker.cc) must show one successful attempt at the same file and line with a clean exit. Check per-case statuses and the eligible, discovered, executed and passed counts separately. Exit 1 means invalid inputs or setup. Exit 2 means no cases were discovered or at least one attempted check did not pass. The tool writes JSON to stdout and discards raw browser logs. It neither uploads results nor modifies the public feed.
