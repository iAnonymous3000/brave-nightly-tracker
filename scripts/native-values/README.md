# Isolated Wallet conversion checks

The Linux worker compiles the nine original GoogleTests in
[value_conversion_utils_unittest.cc](https://github.com/brave/brave-core/blob/0848544c9850a7bf209979cbfba6500ad8b33515/components/brave_wallet/common/value_conversion_utils_unittest.cc)
with the [release conversion functions](https://github.com/brave/brave-core/blob/0848544c9850a7bf209979cbfba6500ad8b33515/components/brave_wallet/common/value_conversion_utils.cc).
The worker checks each SHA-256 pin before compiling. Later releases can use
the suite when these files remain byte-identical. Review any changed
production logic, dependencies, fixture assumptions and test inventory
before updating the pins.

The harness includes Brave's network metadata mapping, token classification,
URL policy, test network factory and enum values extracted from Mojo schemas.
It uses local stand-ins for generated data structures, the Chromium values
API, a fixed clock and identifier, the small numeric chain IDs present in
these fixtures, and simple ASCII URL parsing. JSON data comes from the
upstream test literals. The adapter accepts their trailing commas. No
browser, wallet, account service, network connection or transaction runs.
The tests cannot establish rollout or end-to-end behavior.

## Interpreting values.json

The top-level status and results array describe only the original tests.
The runner requires a clean GoogleTest exit and one completed result for
each expected file and case. The historical scan associated the file with
[PR 42916](https://github.com/brave/brave-core/pull/42916) by changed file.
The permission response assertion concerns the PR's whole-millisecond date.
Other cases in that file exercise separate behavior.

Two additional observations run in the same process with the same pinned
logic. Their measurements are recorded outside the GoogleTest case list.
Neither contributes an upstream pass.

- `permissionDateProbe` observes the date field with an artificial clock set
  to 1700000000123750 microseconds. A whole-millisecond conversion yields
  1700000000123. This checks the response construction with the adapter,
  independently of Chromium clock behavior.
- `endpointProbe` supplies a stored endpoint index equal to the number of
  parsed endpoints. With the reviewed release, the parser retains 7 for
  seven endpoints, so `inRange` is false. The upstream index test checks
  6, −1 and 100. The additional observation is unrelated to the change in
  PR 42916. No subsequent use of that index is exercised.

## Running

The isolated worker uses GCC 13 with C++23, GoogleTest, GoogleMock and the
nlohmann JSON header. The harness directory and verified release files
are read-only. Only the temporary and output directories need write access.

```sh
python3 -I -B /work/scripts/native-values/run.py /work/data /output
```

The output is `/output/values-results.json`. Run the offline parser tests
from the tracker root with
`python3 -B -m unittest discover -s scripts/native-values`.
