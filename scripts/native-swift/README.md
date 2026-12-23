# Swift component checks

The [reviewed catalog](pins.json) binds exact merges, expected XCTest names and SHA-256 pins for both the upstream test file and every production file used. Pins come from [Brave v1.104.17](https://github.com/brave/brave-core/tree/0848544c9850a7bf209979cbfba6500ad8b33515/ios/brave-ios). Each run also checks the Git blob ID of the test file against the release and merge in the upstream audit. A new commit can reuse unchanged files. A new merge or changed file needs review.

| PR | Executed Swift | Outside the check |
| --- | --- | --- |
| #42614 | Two adapted cases invoke the actual ChromiumTabState URL getters, last-known setter and commit callback with synthetic view values. | WebKit observation, session restore and the full TabManager suite. |
| #42431 | Two adapted cases run the opening guards of the detached tab navigation and cosmetic filtering methods. They check pending navigation state and which URL reaches the Shields lookup. | The Shields service, script injection and Shred. |
| #42177 | Five unmodified KeyringStoreTests recovery methods exercise both production recoverWallet overloads, discard, teardown and reset dispatch. The local fixture supplies state and callback adapters. | The upstream service setup, account refresh, cryptography, OS keychain, biometrics and UI. |

The adapted cases check the upstream test files for provenance. They execute tracker assertions against the named production code. Every compiled upstream line comes from a whole file with a reviewed hash. Keep the inclusive line ranges in [check.py](check.py) in sync with those pins. The runner ignores the upstream Swift package manifest and never runs build plugins.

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
