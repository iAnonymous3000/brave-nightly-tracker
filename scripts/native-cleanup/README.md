# Startup cleanup checks

The Linux worker runs five original GoogleTest methods associated with
[Brave PR 42486](https://github.com/brave/brave-core/pull/42486).
The four inputs are pinned to reviewed files from Brave v1.104.17.
Source changes require another review before the worker compiles them.

- Two [Shields tests](https://github.com/brave/brave-core/blob/0848544c9850a7bf209979cbfba6500ad8b33515/components/brave_shields/core/browser/brave_shields_settings_service_unittest.cc#L453-L503)
  exercise setting updates, mode selection and omission of the wildcard
  default from the list of URLs.
- Three [startup tests](https://github.com/brave/brave-core/blob/0848544c9850a7bf209979cbfba6500ad8b33515/components/ephemeral_storage/ephemeral_storage_service_unittest.cc#L1292-L1407)
  check requests for delegate-provided URLs, overlap with saved preferences,
  invalid inputs and when the service requests history cleanup.

The worker extracts six release functions verbatim, covering settings updates,
URL enumeration, partition decoding, startup iteration and dispatch to the
cleanup delegate. Test bodies are unchanged. The fixtures use a strict mock
delegate, an in-memory preference list and a settings map with direct mode
values. The URL adapter models only the simple HTTPS sites in the fixtures
and treats a default setting as a wildcard. It does not implement Chromium
URL parsing or registrable-domain rules.

The mock clock invokes the startup callback directly. No real startup,
timer scheduling, profile, storage removal, history deletion, telemetry,
network request or Android preview is involved. The results describe these
isolated methods only.

Run receipt and pin validation tests with
`python3 -B -m unittest discover -s scripts/native-cleanup`.
The isolated native worker invokes `run.py SOURCE OUTPUT` and writes
`cleanup-results.json`. A clean process exit and all five named results
from the expected files are required for a pass.
