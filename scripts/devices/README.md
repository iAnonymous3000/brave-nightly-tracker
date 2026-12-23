# Local device observations

Use this opt-in runner only on an authorized, disposable test device or iPhone simulator. It attaches to one existing Appium 4 session and checks one screen in an already installed Brave Nightly app. It does not create sessions, install apps, authorize devices, reset data, toggle settings or publish results.

**Keep this separate from public coverage.** The runner checks the active app and installed build number before and after a journey. A bundle ID and build number cannot establish the binary’s provenance, source revision, default flags, rollout group or a PR’s effect. The automated tests here use simulated protocol responses. A live run still requires the matching app, a driver session and a prepared starting screen.

## Prepare an isolated session

1. Use an empty, offline, English-language test profile with no accounts, sync, personal data, wallet, sensitive notifications or other operators. Keep the host’s loopback connection and any authorized USB connection available. Use a separate throwaway session for each configuration.
2. Use a trusted [Appium 4 server](https://appium.io/docs/en/latest/reference/api/appium/) listening only on `127.0.0.1:4723` at the root path. Keep its logs private and use a local driver without remote forwarding. The operator must supply an existing native session with explicit capabilities. Use the actual device identifier for `appium:udid`. Disable automatic alert handling, leave implicit wait at zero and keep the app in front.
3. For an iPhone or iPhone simulator, use [XCUITest](https://appium.github.io/appium-xcuitest-driver/latest/reference/execute-methods/) with `platformName=iOS`, `appium:automationName=XCUITest` and `appium:bundleId=com.brave.ios.BrowserBeta`. The [Nightly configuration](https://github.com/brave/brave-core/blob/9f78581a79b7fe11130d9d24c0d89dbd23208de7/ios/brave-ios/App/Configuration/Nightly.xcconfig) uses that suffix. A simulator requires an installed simulator build and local CoreSimulator. The runner reads its app bundle’s Info.plist using `simctl get_app_container`. It requires the installed utility at the fixed path in [check.py](check.py) because Xcode’s launcher can start setup. On iPhone, the driver supplies the installed app metadata.
4. For Android, use [UiAutomator2](https://appium.github.io/appium-uiautomator2-driver/latest/reference/execute-methods/) on Android 9+ with `platformName=Android`, `appium:automationName=UiAutomator2` and `appium:appPackage=com.brave.browser_nightly`. The driver needs to report versionCode. The Android label makes no claim about hardware. Both Android and iPhone require the additional physical-device opt-in.
5. Set `TRACKER_APPIUM_SESSION` to the session UUID and `TRACKER_TEST_UDID` to that session’s exact device ID in the test shell. Keep these identifiers private. Set `BUILD` to the independently expected numeric CFBundleVersion or Android versionCode. On physical targets, Appium’s listApps command returns installed app metadata to the local process. Only the Nightly entry is checked. Use dedicated devices only.

## Pick the starting screen

| Case | Start | What the runner checks |
| --- | --- | --- |
| `recap-menu` | iOS, regular new tab, Privacy Hub widget visible, menu closed | Taps More Options. Checks for the permanent Hide Privacy Stats action and samples Launch Brave Recap twice. |
| `recap-hold` | Same initial screen with the menu closed | Long-presses Privacy Hub and repeats the same checks. |
| `metrics-layout` | iOS, Make Brave Better onboarding step at its initial position, portrait window 320–375 by 568–667 points | Checks visibility, order and bounds of the title, both metrics switches and Start Browsing without scrolling. It leaves consent untouched. |
| `icon-picker` | Android, main Settings page, Change app icon visible | Opens the picker and checks the title, Brave icons section, Default and 3D. It never selects an icon. |

The [iOS stats menu](https://github.com/brave/brave-core/blob/9f78581a79b7fe11130d9d24c0d89dbd23208de7/ios/brave-ios/Sources/Brave/Frontend/Browser/NewTabPage/Sections/StatsSectionProvider.swift) relates to #42216. The [compact onboarding layout](https://github.com/brave/brave-core/blob/9f78581a79b7fe11130d9d24c0d89dbd23208de7/ios/brave-ios/Sources/Onboarding/WelcomeFocus/MetricsOptInOnboardingStep.swift) relates to #42538. The checks leave Recap navigation, animation playback, flag comparisons and VoiceOver unverified. Close any open menu yourself before repeating a case.

## Run from the repository root

```sh
python3 -I -B scripts/devices/check.py run --target ios-simulator --case recap-menu --build "$BUILD" --disposable
```

On a dedicated iPhone use `--target iphone` and add `--allow-physical`. On dedicated Android use `--target android --case icon-picker` and add `--allow-physical`. The operator’s `--disposable` declaration is required on every run. The runner cannot independently prove the profile is empty or offline.

A conclusive observation yields one JSON object on stdout. An app change, missing control, failed precondition or driver error returns nonzero with no report. Exit zero means a measurement was made. For Recap, inspect `observation` for `recap-action-visible` or `recap-action-not-seen`. The latter applies only to the observed menu. Reports contain the scope, target, case, package, build, UTC timestamp and observation, plus window dimensions for the layout case. No screenshots, raw app responses, session IDs or device IDs are recorded in the report.

To check a saved observation from the last 24 hours, supply the same target, case and build. Validation reads stdin without contacting a device. It checks structure and freshness only. Anyone can construct a matching JSON file.

```sh
python3 -I -B scripts/devices/check.py validate --target ios-simulator --case recap-menu --build "$BUILD" < "$REPORT"
```

End the session through the tool that opened it. Clear the test shell’s session variables and dispose of the profile according to the test lab’s procedure.

Run the offline protocol tests with `python3 -I -B scripts/devices/test_devices.py`.
