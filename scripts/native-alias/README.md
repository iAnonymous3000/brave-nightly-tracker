# Tunnel alias filename test

This runner executes [one upstream test](https://github.com/brave/brave-core/blob/0848544c9850a7bf209979cbfba6500ad8b33515/browser/brave_vpn/win/brave_vpn_wireguard_service/service/wireguard_firewall_unittest.cc#L26-L33)
for the name derived from two synthetic Windows paths, one with an extension
and one without. It extracts only the original filename helper from Brave
v1.104.17 and the original test body. A plain GoogleTest fixture replaces
Windows socket setup and teardown.

The runner includes the pinned [Chromium 160 path implementation](https://github.com/chromium/chromium/blob/160.0.8195.60/base/files/file_path.cc)
for drive letters, Windows separators, basename selection, extension parsing
and removal. It uses host wide strings and the test inputs are ASCII.
Double-extension comparison is outside this fixture and fails if invoked.

This is related evidence only. No network, tunnel, OS service, firewall
operation or LAN policy runs. No other Windows tests are selected.

Run guards with `python3 -B -m unittest discover -s scripts/native-alias`.
The isolated worker calls `run.py SOURCE OUTPUT` and writes
`alias-results.json`. A changed source hash or unexpected test identity
invalidates the run.
