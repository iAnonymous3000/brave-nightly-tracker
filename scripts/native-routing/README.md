# Download icon component checks

The worker reuses the three [original download toolbar assertions](https://github.com/brave/brave-core/blob/0848544c9850a7bf209979cbfba6500ad8b33515/browser/ui/views/download/bubble/download_toolbar_ui_controller_browsertest.cc)
from [Brave PR 42571](https://github.com/brave/brave-core/pull/42571).
It checks the icon and override for no items, warning and blocked states,
restoring the icon when a button is recreated, and preserving the warning
color after an engaged action refreshes the button.

All 11 inputs are pinned. Three patches are applied to Chromium 160.0.8195.60
with context and before/after Git blob verification. The selected methods
include Chromium's show, hide, icon update and action-change paths, the Brave
download and color hooks, the original vector and override accessors and the
upstream fake download service. These methods and assertion bodies are
compiled unchanged.

The fixture uses GoogleMock download items, synthetic colors and actions,
a synchronous button container and in-memory image storage. This bypasses
browser startup, rendering, event scheduling, real downloads and real UI.
Each original assertion body runs as a **component probe**. The worker
always leaves the browser test results array empty.

Run guard tests with `python3 -B -m unittest discover -s scripts/native-routing`.
The isolated worker uses `run.py SOURCE OUTPUT` and writes
`routing-results.json` with the three probes. A pass requires their exact
file and names, clean completion and a successful process exit.
