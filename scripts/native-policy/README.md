# Ads subscription checks

The isolated worker runs three [upstream GoogleTests](https://github.com/brave/brave-core/blob/0848544c9850a7bf209979cbfba6500ad8b33515/components/brave_ads/browser/ads_service_impl_unittest.cc#L566-L621)
from [Brave PR 42127](https://github.com/brave/brave-core/pull/42127). They cover
a Rewards user with both ad units off, enabling sponsored ads while the
service runs, and disabling the last active ad unit. All three tests leave
notification ads off.

The runner verifies the two pinned files from v1.104.17, then extracts the
three test bodies and 15 [Ads service methods](https://github.com/brave/brave-core/blob/0848544c9850a7bf209979cbfba6500ad8b33515/components/brave_ads/browser/ads_service_impl.cc#L1012-L1023)
verbatim. The release code wires preference callbacks, checks eligibility,
handles initialization and decides when to subscribe or unsubscribe. The
adapter records calls at the observer boundary.

The fixture starts with unmanaged preferences off, Rewards support available
and policy initialization complete. Each test sets its own preferences and
resolves a pending synthetic device ID. The adapter completes the simulated
service launch synchronously. There is no browser, personal profile, real
device ID, IPC or network access. The tests do not establish component
delivery, service timing, notification-only behavior or user availability.

Run offline guard tests with
`python3 -B -m unittest discover -s scripts/native-policy`.
The isolated Linux worker uses `run.py SOURCE OUTPUT` with GCC 13 and
GoogleTest. It writes `policy-results.json` and requires all three completed
cases from the expected source path plus a clean exit. Source changes require
a fresh review before updating `pins.json`.
