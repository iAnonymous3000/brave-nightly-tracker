# Android release unit tests

These checks run the original JUnit methods and their matching Brave production classes on a reduced Robolectric Android 35 harness. They provide component evidence. A passing result cannot establish that a feature is enabled in the Nightly APK.

## Execution

The hosted workflow prepares a new directory while network access is available. The only source of executable code is the set of fixed paths and hashes in [pins.json](pins.json), together with this reviewed harness and the hosted JDK. Preparation checks the public release tag commit, selected Java test blob and SHA-256 of each required file. New candidate PRs reuse the same suites only when the release still matches. Changed source requires review. Never refresh pins from PR inputs.

```sh
python3 -I -B scripts/native-jvm/prepare.py --report data/upstream-tests.json --directory "$RUNNER_TEMP/native-jvm"
bash scripts/native-jvm/run.sh "$RUNNER_TEMP/native-jvm"
```

Compilation and execution use a separate Linux network and mount namespace, a temporary chroot, a clean environment and an unprivileged user. The launcher mounts the JDK, locked dependencies, reviewed harness, release inputs and required system libraries. It disables annotation processing and Robolectric dependency downloads. The host collector checks for complete, unique JUnit events and records only named candidates in the release plan. The `executed` total includes other methods in the same pinned classes. A missing result, skipped setup, failed assertion or process error never certifies an entire suite.

Production classes built by patching Chromium also require the exact Chromium tag declared in the Brave release manifest. Preparation checks the SHA-256 of the original Chromium file, Brave patch and final Java file. A new Chromium version qualifies only when the reviewed bytes are identical. Maven Central downloads use Google's mirror first and retry through repo.maven.apache.org with the identical SHA-256 pin.

## Interpretation

| Release logic exercised | Boundary |
| --- | --- |
| Tooltip show and dismissal, delayed button state and clicks | Real Robolectric views and scheduling. Framework theme and resource substitutes. The button uses Android Button instead of AppCompat styling. |
| Launcher aliases | Robolectric package manager with substitute resource identifiers. The separate emulator check covers a real launcher change. |
| Foreground retry | One Activity's lifecycle drives the release retry code and the patched Chromium connection. The upstream fixture supplies fake connections to Chromium's real legacy controller. No system binding or OEM service is started. |
| PDF text assembly, cancellation, service cleanup, Kotlin suspension | The test's proxy PDF document and a main-looper task adapter. No actual document rendering. |
| Extension window registration and notification labels | Mock window interfaces, JNI bridges and notification container. No extension installation or notification delivery. |
| Extension popup action updates | The original coordinator and sheet update real Android views inflated from the release XML. The tests check the resulting icon bitmap for matching and unrelated action IDs. The upstream fixture mocks the extension bridge, tab, popup contents and bottom sheet controller. |
| New Tab disclosure | The unchanged tests measure visibility, clicks, enabled state and logo spacing with real AndroidX RecyclerView and the release layout. The fixture passes a null profile and disables Brave Stats. These results provide no evidence about Stats or profile forwarding in #42648. |
| Brave News link parameters | Simplified URL, origin and navigation parameter interfaces. No request reaches a site. |
| Modal touch filtering | The original direct callback and hit-test cases run on Robolectric views. Physical overlays and browser dialog inflation remain untested. |
| Context menu listener dispatch | The release test supplies enabled and disabled extension switches. A flat property list stands in for Chromium UI. No extension installation or default switch state is verified. |
| Tab favicon changes | Real release selection and cache logic with the test's mocked tab, frame, JNI and favicon helper. Simplified URL values, promise state, tab initialization and observer storage. No live navigation or database. |
| Search icon selection | Checks that the selected icon carries the Brave resource identifier. The test verifies the five-argument favicon overload while the production fallback calls the four-argument overload. This cannot demonstrate that no lookup occurred. |

The delayed button XML case uses Google's SDK 31 compiled resource table for Android's `enabled` attribute. Robolectric's binary attribute builder fails to resolve that attribute with the newer compact tables. Preparation checks the archive and table hashes and extracts only `resources.arsc`. The Android runtime remains SDK 35.

The child connection tests disable Chromium's newer controller through their class-level feature annotation. The test runner honors class settings before method settings. The reviewed legacy implementation, interfaces and connection state are retrieved with SHA-256 pins from the release's Chromium version. The alternative controller and system service bindings throw if reached.

Popup tests use the pinned Linux AAPT2 compiler inside the isolated runner. Preparation checks the Google Maven archive and extracted executable separately. The compiler links the release layouts, styles, dimensions and disabled text selector against Android framework resources. A framework Activity loads these resources in place of AppCompat. The harness supplies substitutes for surrounding strings, colors and decorative assets. These tests cannot demonstrate extension installation, native windowing or rendering in the browser.

For the disclosure suite, preparation checks the full adapter and measurement helper against release pins, extracts the reviewed Java sections and verifies separate hashes of both outputs. The constructor, top sites row, disclosure and logo binding, view measurement, touch helpers and adapter notifications retain release logic. Unsupported rows, background credit handling and logo navigation throw if reached. The harness supplies decorative resources, a placeholder for the unused referral button, and types for null constructor arguments. The original tests mock the preference service and click listener. AndroidX dependencies and these resources are loaded only for the disclosure suite.

The three `testModalDialogView_*` integration tests remain explicitly skipped because the Chromium modal layout and resource bundle are missing.

Run the selection and receipt tests locally with `python3 -B -m unittest discover -s scripts/native-jvm`.
