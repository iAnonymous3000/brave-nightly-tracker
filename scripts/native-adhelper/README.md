# Ads tab helper probes

These four tracker checks exercise the release order extraction lifecycle. They run zero upstream browser tests and do not establish that a feature is enabled in an installed browser.

The initial review covered [brave-core v1.104.17](https://github.com/brave/brave-core/tree/0848544c9850a7bf209979cbfba6500ad8b33515). The common worker stages five files from the current scan’s release commit. Both acquisition and compilation require every SHA-256 in `pins.json` to match. Review any new bytes and all line ranges together before changing the pins.

`run.py` assembles the release focus observer, complete selected tab helper methods, relevant member declarations and default timer parameters. The fixture replaces Chromium’s observer plumbing, document and navigation inputs, deferred ads service replies, renderer fetches and clock. It supplies synthetic cached field groups and order strings on `shop.invalid`. It never reads a real form. The fixture does not model cross-thread delivery, callback lifetime after destruction, actual elapsed time, field classification by Autofill, page parsing or network behavior.

| Check | What it exercises |
| --- | --- |
| FocusRequest | First card-field focus on fresh and restored pages, duplicate suppression, observer reset, and non-card, missing-field, HTTP and error-page controls |
| FocusRetryBudget | Six backoff delays from 50 to 1600 ms, exhaustion, fresh focus budget, and retention of partial order data across retries |
| SupersededResponse | Out-of-order service replies after focus and after a new document at the same URL |
| CancelPendingRetry | The release timer accessor, a pending retry preserved when navigation fails to commit, then cancellation and one outgoing resolution on a committed 404 |

The first three checks cover component behavior related to #42136. The last checks the condition used by #42932. It cannot establish whether browser test timing is stable.

The hosted Linux workflow calls `bash scripts/native/run.sh adhelper`. Only its unprivileged offline worker compiles and executes the C++ code. A successful `adhelper-results.json` contains all four probe IDs and an empty upstream `results` array. Missing, changed, skipped, duplicate or failing cases earn no credit.

For offline validation of the pin and report handling, run `python3 -B -m unittest discover -s scripts/native-adhelper`.
