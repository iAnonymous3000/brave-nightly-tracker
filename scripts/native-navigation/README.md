# Offline navigation and proxy configuration checks

The runner takes three GoogleTest bodies verbatim from seven pinned files
in the Brave v1.104.17 release. It compiles the release methods described
below alongside synthetic fixtures. A changed input stops the run before
compilation. Review changed dependency code and fixture assumptions before
updating any digest.

## Proxy configuration

Two [upstream methods](https://github.com/brave/brave-core/blob/0848544c9850a7bf209979cbfba6500ad8b33515/net/proxy_resolution/proxy_config_service_tor_unittest.cc#L287-L368)
exercise the [release proxy configuration and cache](https://github.com/brave/brave-core/blob/0848544c9850a7bf209979cbfba6500ad8b33515/net/proxy_resolution/proxy_config_service_tor.cc)
for synthetic opaque sites with and without a precursor. The fixture also
retains the upstream proxy-server assertions. Its resolver is an empty
object used for identity only. The endpoint string is parsed into data
fields and never contacted.

The adapter models the simple fixture domains, uses unique opaque IDs,
provides a fixed clock and supplies deterministic test bytes. Standard
SHA-256 comes from OpenSSL on Linux or CommonCrypto on macOS. The tests
cover in-memory configuration selection and reuse. They cannot establish
actual Tor routing, Chromium site canonicalization or timer behavior.

## PSST

The [original unit case](https://github.com/brave/brave-core/blob/0848544c9850a7bf209979cbfba6500ad8b33515/browser/psst/psst_tab_web_contents_observer_unittest.cc#L1736-L1751)
uses a replacement fixture helper that supplies a completed policy result
directly to the [release callback](https://github.com/brave/brave-core/blob/0848544c9850a7bf209979cbfba6500ad8b33515/browser/psst/psst_tab_web_contents_observer.cc#L411-L460).
The include patterns come from the pinned test fixture. The runner compiles
the release scheme check, matched-rule dispatch, URL pattern parser and
rule matching logic. It uses simple ASCII URL fields and a local glob
matcher for the fixture paths. The navigation controller only records its
input. This checks the final destination decision without running scripts,
loading a page, processing consent or testing Chromium navigation.

## Validation

Run `python3 -B -m unittest discover -s scripts/native-navigation` to check
source pinning, fixture inputs, extraction and receipt validation. The
isolated Linux worker calls `run.py SOURCE OUTPUT` using GCC 13, GoogleTest
and libcrypto. It writes `navigation-results.json`. A clean exit and
one completed, passing result for each expected path and name are required.
