# Android selection menu tests

The runner compiles the three upstream GoogleTests for Android selection menus. It uses the release's `IsTouchSelectionPopup`, `GetTouchSelectionPopupItems` and patched Chromium `GetSelectionPopupExtraItems` methods verbatim. The release helper checks all five input hashes. Patch application checks the original and resulting Git blob IDs as well as every hunk.

The fixture runs three touch sources with the extension feature disabled, the same three with it enabled, then mouse, keyboard and unspecified selection with the feature enabled. Print and developer tools are enabled in the fixture. A reduced menu model records command IDs and inserts one synthetic extension command when asked to populate. The adapter requires exactly one such command in each extension-enabled model, preventing an empty menu from satisfying the upstream absence checks.

This is isolated dispatch logic. The fixture uses a synthetic frame, profile, flags, plain non-editable text and menu storage. It cannot establish Nightly defaults, an installed extension's actions, Android rendering or command execution.

Run the offline guard tests with `python3 -B -m unittest discover -s scripts/native-menu`. The hosted isolation script runs the pinned GoogleTests with no network or credentials and emits `menu-results.json`.
