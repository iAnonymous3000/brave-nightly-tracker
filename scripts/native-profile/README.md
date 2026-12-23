# Offline Android migration checks

These standalone GoogleTests run Brave's account-to-profile migration logic
on the dummy strings in the upstream tests. No user profile, password
database, account, browser, operating-system credential store or network is
opened. No authentication or cryptographic operation is performed.

The reference sources are
[Brave v1.104.17](https://github.com/brave/brave-core/tree/0848544c9850a7bf209979cbfba6500ad8b33515/browser/password_manager/android)
and [Chromium 160.0.8195.60](https://github.com/chromium/chromium/tree/160.0.8195.60/components/password_manager/core/browser).
The acquisition step and `run.py` both enforce `pins.json`. The runner
verifies the before and after Git blob IDs of three Brave patches,
then compiles the actual patched account-storage decision and Chromium's
unique-key comparison. A release changing any reviewed bytes requires a
new review before execution.

* The 16 migration tests use the original migrator, test bodies, failing
  store and malformed-record fixture. They exercise copy, deduplication,
  timestamp conflicts, blocklist sanitization, repeated calls and errors
  during reading, writing and verification.
* Two cases exercise the patched Android feature decision with the flag
  explicitly enabled or disabled. The fixture represents a healthy synthetic
  sync state with the password type selected.
* One case checks the wipe-policy return value for all four combinations of
  store type and flag state. No data is wiped.
* Two controller cases exercise the patched Android mode choice and
  Chromium's delegate lookup. The original GoogleMock expectations check
  which delegate receives the startup call. Only the fixture path supplying
  both delegates is compiled.
* Two bridge cases exercise the patched disable-sync logic. The original
  expectations check calls to mock metadata, database, notification and
  callback methods. They cannot establish whether data was retained or
  removed by a real database.

`sync_fixture.h` supplies the reduced GoogleMock fixtures and one synthetic
record. The tests stop at the mock interfaces. Controller startup completion,
metadata cleanup after dispatch and storage backend behavior are outside
these checks. The separate backend-factory test requires a database and an
OS encryption fixture and is excluded.

`fixture.h` and `store.h` supply a FIFO queue, a feature switch, value types
and two independent vectors per test. The profile substitute owns only those
vectors and the migration lifetime token. Duplicate inserts remain visible.
After simulated shutdown the test store drops callbacks. The shutdown case
therefore checks how the migrator handles that situation. The real backend's
shutdown, persistence, encryption and synchronization behavior is outside
this harness. These tests provide no evidence of a rollout or Android app
availability.

In an isolated Linux worker with read-only sources and scripts, no network,
GCC 13 with C++23 support, `libgtest-dev` and `libgmock-dev`, run
`python3 -I -B /work/scripts/native-profile/run.py /work/data /output`.
Only `profile-results.json` leaves the runner. The test names, file paths,
process exit and complete XML inventory must agree before a pass is recorded.
