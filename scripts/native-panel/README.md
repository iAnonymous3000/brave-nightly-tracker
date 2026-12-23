# Wallet lookup and panel behavior

The runner verifies the source identities in [pins.json](pins.json) before
extracting the original lookup method and the unchanged
`KeyringServiceUnitTest.FindAccountByUniqueKey` test. The test initializer
supplies three synthetic records. It does not create a wallet. Only this one
upstream method can match a native candidate.

Four separate checks in [checks.h](checks.h) exercise release C++ with
in-memory objects. They are recorded separately and never count as browser,
Mojo or upstream service test passes.

- Occlusion checks initial state and delivery to multiple observers.
- Pending requests check missing, unrelated, unknown and mismatched accounts,
  and verify the ordering of returned identifiers. Origin parsing is simulated.
- Tip forwarding checks both fields of the supplied tip, with and without a fee.
- Asset input checks only the conditional in `polkadot_api_impl.cc` that rejects
  non-null asset IDs. Missing and null fields must pass this guard.

The workflow uses a network-isolated compiler and process. The probes never
access accounts, signing, credentials or a live service. The dashboard requires
the relevant modified file and topic, in addition to the release and PR merge
checks. Run the receipt tests with
`python3 -B -m unittest discover -s scripts/native-panel`.
