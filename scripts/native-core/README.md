# Standalone Brave C++ GoogleTests

This harness runs selected source-level checks. It never launches Brave or
opens a browser profile. A passing test describes the selected logic under
these fixtures. It cannot establish feature availability, field-trial state,
or the behavior of the distributed browser.

## Source and execution

The reviewed Brave reference is [v1.104.17](https://github.com/brave/brave-core/tree/0848544c9850a7bf209979cbfba6500ad8b33515).
Paths beginning with `chromium/` refer to
[Chromium 160.0.8195.60](https://github.com/chromium/chromium/tree/160.0.8195.60).
The outer acquisition step stages these files from the scan's release and
checks every SHA-256 in `pins.json`. Later releases can reuse this harness
only with identical input bytes at the Chromium tag declared by that release. Review changed bytes,
dependencies, fixture assumptions, and case counts before updating the pins.

Inside the isolated Linux worker, run
`python3 -I -B /work/scripts/native-core/run.py /work/data /output`.
Use read-only source and harness mounts, no network or credentials, an empty
writable temporary directory, GCC 13 with C++20, and `libgtest-dev`.
The runner checks the hashes again, applies the five reviewed Brave patches
to Chromium in memory, and verifies both Git blob IDs from each patch.
It compiles literal source sections and unmodified GoogleTest case bodies
in one translation unit. The temporary binary and XML stay in the worker.
The worker writes `core-results.json` with each source path and case name.
Success requires the expected inventory, matching paths, a clean GoogleTest
exit, and a completed pass for every case.

## What is exercised

| Source | Cases | Scope |
| --- | ---: | --- |
| News feed sampling | 5 | Index selection, bounds, random sampling and weighting |
| News feed generation | 8 | Filtering, deduplication, subscription signals and consuming a selected article |
| Sync data types | 8 | The patched type table and Brave policy sets |
| Sync user-selectable types | 8 | Type mapping, names and value-list round trips |
| Sync preferences | 3 | Preference-name mapping and per-type boolean registration |
| Wayback | 2 | HTTP status decisions for manual and automatic checks |

`adapters.h` and `sync_adapters.h` provide C++ substitutes for dependencies
outside this slice. News uses value copies in place of generated Mojo objects,
literal fixture URLs, an artificial clock, release parameter defaults,
standard containers, and a seeded pseudo-random generator. Distribution
quality, URL canonicalization, IPC and production ownership semantics are
outside the checks.

Sync uses desktop branches, a fixed spellcheck feature state, string-only
list values, and standard-library collections. The table references symbolic
protobuf field IDs which the selected functions never read. The reduced
preference fixture runs the actual registration loop and stores the registered
booleans in memory. Missing and duplicate keys are errors. Per-type preference
defaults alone cannot establish effective account settings. No sync service,
account, protocol, transport, migration, or encryption operation runs here.

Wayback compiles the two status-decision functions and corresponding tests
with Chromium's HTTP constants. It never contacts the archive. URL handling,
infobars, navigation and other browser behavior remain separate checks.

A case can be linked to a PR only with supporting evidence in the scan.
A matching file may contain unrelated regression tests. Count those as
suite coverage and keep them separate from named PR-specific cases.
