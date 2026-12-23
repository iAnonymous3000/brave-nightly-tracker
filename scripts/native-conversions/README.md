# Ads conversion and diagnostics tests

This suite stages 20 GoogleTest methods from [conversions_unittest.cc](https://github.com/brave/brave-core/blob/0848544c9850a7bf209979cbfba6500ad8b33515/components/brave_ads/core/internal/user_engagement/conversions/conversions_unittest.cc) and three from [ads_internals_util_unittest.cc](https://github.com/brave/brave-core/blob/0848544c9850a7bf209979cbfba6500ad8b33515/components/brave_ads/core/internal/ads_internals/ads_internals_util_unittest.cc). Each selected test body retains its assertions and source location. The harness binds every input to a reviewed SHA-256 digest from Nightly v1.104.17. Any changed file requires review, including the pinned Mojo schema, helper functions and selected test boundaries.

## What runs

- The full release implementations of `Conversions`, `TabManager`, the campaign and order matchers, order resource, conversion builder and `BuildAdsInternals` run in the same process. This exercises superseded reads, deferred conversions, campaign and tab isolation, navigation and order fields. The three diagnostics methods check the nested order extraction JSON.
- The original conversion test base, GoogleMock observer and campaign builders supply expectations. A single production `Conversions` instance observes the test's tab manager. Each test receives empty campaign and event tables, an unpopulated resource, synthetic notification ad records and a deterministic clock.
- Reads and conversion writes use the in-memory tables in `store.h`. Their callbacks run in FIFO order at upstream future and run-loop synchronization points. This lets navigation and extraction events intervene before writes finish. A callback that never arrives fails its wait. Teardown cancels queued work before destroying the fixture.
- The diagnostics fixture supplies empty unrelated creative, reaction and transaction data. The actual diagnostics callbacks collect the campaign and tab records, match requests and build the JSON. The harness compares parsed JSON including booleans, missing keys and empty strings.

## Limits

This checks one deterministic scheduling model. It cannot establish Chromium database persistence, concurrency behavior, real feature defaults, renderer extraction, account processing or page availability. There is no account observer or token generation. Local adapters supply the tested subset of URL, preference, Mojo, event and task interfaces. The harness compiles the reviewed URL match functions and feature defaults from the larger utility sources.

## Running

Run `python3 -B -m unittest discover -s scripts/native-conversions` for local boundary and receipt checks. The native workflow supplies a separate unprivileged Linux worker without network access. It mounts this folder and the shared `native-ads` headers read-only and invokes `python3 -I -B run.py /work/data /output`. The worker uses GCC 13, GoogleTest, GoogleMock, RE2, nlohmann JSON and libpsl. Conversion-specific adapters require the `TRACKER_CONVERSIONS` compiler define. The ordinary Ads run omits it.

Only a complete GoogleTest report with exact test names, paths, successful process status and no failures or skips qualifies. The worker writes `conversions-results.json`.
