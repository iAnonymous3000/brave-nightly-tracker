# Isolated iOS Recap routing tests

This harness exercises the C++ routing decisions in Brave's
[release WebUI factory](https://github.com/brave/brave-core/blob/0848544c9850a7bf209979cbfba6500ad8b33515/ios/browser/ui/webui/brave_web_ui_controller_factory.mm).
It compiles the original [fixture and three GoogleTests](https://github.com/brave/brave-core/blob/0848544c9850a7bf209979cbfba6500ad8b33515/ios/browser/ui/webui/brave_web_ui_controller_factory_unittest.mm)
as ordinary C++ after their imports. The tests use `chrome://recap/`
directly. The assertions cover these conditions.

- With the feature disabled, the URL produces a nonzero error and no controller.
- With the feature enabled, a regular profile gets a zero error code and a controller.
- With the feature enabled, a private profile gets no controller.

These cases explicitly override the feature. They cannot establish the default
rollout, `brave://` address rewriting, WebKit rendering or the behavior of an
installed iOS app. The three names survived later edits to the test file in
the original scan. The worker runs the release versions of the tests.

## Boundaries

The harness keeps the Brave factory, host constant, feature declaration,
profile guard and the [Chromium fallback methods](https://github.com/chromium/chromium/blob/160.0.8195.60/ios/chrome/browser/webui/ui_bundled/chrome_web_ui_ios_controller_factory.mm).
It supplies a synthetic empty fallback registry, in-memory feature values,
regular and private profile objects, basic ASCII URL accessors and inert
controller objects. Unrelated optional routes for Ads, Wallet and AI Chat
are excluded. The runner does not start an iOS app or simulator.

The worker rechecks all six file hashes from [pins.json](pins.json).
The reviewed versions are Brave v1.104.17 and Chromium 160.0.8195.60.
Future releases can reuse these cases if the pinned files are identical.
When a file changes, review the fixture, dependencies and extraction
boundaries before updating its pin.

## Verification

The isolated Linux runner uses GCC 13 with C++20 and GoogleTest.
After staging the verified release files, it runs
`python3 -I -B /work/scripts/native-recap/run.py /work/data /output`.
The resulting `recap-results.json` requires the expected three unique
file and case identities, all assertions completed, and a clean process
exit. A missing, duplicated, skipped or failed case prevents success.

Run the offline inventory and XML checks from the repository root with
`python3 -B -m unittest discover -s scripts/native-recap`.
For a negative control in a disposable copy of the assembled translation
unit, remove the feature condition, disable the Recap branch or remove the
private-profile guard individually. Each intervention must fail its
corresponding upstream assertion. Keep release inputs and pins unchanged.
