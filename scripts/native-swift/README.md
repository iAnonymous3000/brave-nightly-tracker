# Swift component checks

The [reviewed catalog](pins.json) records the original merges, expected XCTest names and SHA-256 pins for both the upstream test file and every production file used. Pins come from [Brave v1.104.17](https://github.com/brave/brave-core/tree/0848544c9850a7bf209979cbfba6500ad8b33515/ios/brave-ios). Each run also checks the Git blob ID of the test file against the release and merge in the upstream audit.

The original PR and merge take priority. Adapted tests are limited to that pair. If the original pair is absent, a suite of unchanged upstream methods may run for the first audited PR whose test file has a diff and the same blob at merge and release. The current XCTest plan must link at least one reviewed method to that PR, merge, path and release blob. The runner records that PR and merge, executes the entire reviewed suite once, and still checks every file against its original pin. A changed file needs review. Each result describes the methods exercised, without attributing every method to the new change.

| PR | Executed Swift | Outside the check |
| --- | --- | --- |
| #42614 | Two adapted cases invoke the actual ChromiumTabState URL getters, last-known setter and commit callback with synthetic view values. | WebKit observation and session restoration. |
| #42614, related file | 45 unmodified TabManagerTests methods exercise release ordering, deletion, selection, private mode, URL lookup, delegation and grouping with Brave’s fake tabs and profiles. | The fixture discards database writes. Five Core Data tests remain excluded. No browsing data is deleted, and no web views load. |
| #42431 | Two adapted cases run the opening guards of the detached tab navigation and cosmetic filtering methods. They check pending navigation state and which URL reaches the Shields lookup. | The Shields service, script injection and Shred. |
| #42177 | Five unmodified KeyringStoreTests recovery methods exercise both production recoverWallet overloads, discard, teardown and reset dispatch. The local fixture supplies state and callback adapters. | The upstream service setup, account refresh, cryptography, OS keychain, biometrics and UI. |

The adapted cases check the upstream test files for provenance. They execute tracker assertions against the named production code. Every compiled upstream line comes from a whole file with a reviewed hash. Keep the inclusive line ranges in [check.py](check.py) in sync with those pins. The runner ignores the upstream Swift package manifest and never runs build plugins.

The TabManager suite uses its upstream test factory, delegate spies and production methods for tab operations. The local setup replaces WebKit configuration, haptics, screenshots, rewards, persistence, and preference storage. Requests use ASCII fixture URLs. The state delegate test checks for zero reported tabs. It has no positive control for storage and cannot establish that data was erased. A match by file alone cannot establish that a test covers the specific change.

## Running

Use the native checks workflow. The acquisition phase writes verified inputs to an empty directory and emits a selection plan. The Linux execution phase runs under the [isolated runner](../native/isolate.sh), which excludes network, checkout, credentials and user data. The command below expects the full upstream audit artifact in `data/upstream-tests.json` on that hosted runner.

```sh
python3 -I -B scripts/native-swift/check.py --report data/upstream-tests.json --download --source "$RUNNER_TEMP/native-swift/source"
bash scripts/native/isolate.sh swift
```

On an offline Mac with a prepared Xcode toolchain, run `python3 -I -B scripts/native-swift/check.py --report "$AUDIT" --source "$SOURCE" --run` against the acquired files. Each suite runs in its own temporary directory. Only a clean exit with the exact expected names and totals can yield a passing result. `unavailable` includes failed checks, unavailable toolchains and changed pins. Run fixture tests with `python3 -I -B scripts/native-swift/test_swift.py`.

## Full iOS tests still pending

The [upstream package](https://github.com/brave/brave-core/blob/0848544c9850a7bf209979cbfba6500ad8b33515/ios/brave-ios/Package.swift) requires Swift tools 6.2.1, iOS 18+, a prepared Brave checkout with generated BraveCore, NalaAssets and PartitionAllocSupport XCFrameworks, and the declared third-party dependencies. Use a disposable simulator for full tests.

- #42614 changes the fixture in `ClientTests/TabManagerTests/testTabManagerDoesNotCallTabManagerStateDelegateOnStoreChangesWithPrivateTabs`. The parameterized delegate helper is outside XCTestCase.
- #42431 changes the setup used by `ClientTests/ScriptExecutionTests/testCosmeticFilteringScript`.
- #42177 uses the five listed methods under `BraveWalletTests/KeyringStoreTests`.

No component result establishes feature availability on a phone.
