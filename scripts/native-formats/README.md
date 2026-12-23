# Isolated address format checks

Two independent workers run original GoogleTest bodies with public fixture data from
[Brave v1.104.17](https://github.com/brave/brave-core/tree/0848544c9850a7bf209979cbfba6500ad8b33515/components/brave_wallet).
Neither worker creates or connects to a wallet, signs anything, opens a browser, uses
credentials or makes network requests.

| Reviewed change | Release functions exercised | Remaining tests in scope |
| --- | --- | --- |
| [#42503](https://github.com/brave/brave-core/pull/42503) | Two [Zcash utility tests](https://github.com/brave/brave-core/blob/0848544c9850a7bf209979cbfba6500ad8b33515/components/brave_wallet/common/zcash_utils_unittest.cc) check the Sapling receiver length and transparent address selection, including unsupported and missing receiver types. | The address worker covers the other fourteen utility tests and immediate recipient rejections. Downstream transaction and service behavior requires separate fixtures. |
| [#42543](https://github.com/brave/brave-core/pull/42543) | One [registry test](https://github.com/brave/brave-core/blob/0848544c9850a7bf209979cbfba6500ad8b33515/components/brave_wallet/browser/blockchain_registry_unittest.cc#L424) checks SS58 address prefixes. Three [human-readable call tests](https://github.com/brave/brave-core/blob/0848544c9850a7bf209979cbfba6500ad8b33515/components/brave_wallet/browser/polkadot/polkadot_dapp_utils_unittest.cc#L254) check SS58 recipients, nested XCM junctions and unreadable JSON. | The restricted signer case needs an account, mock RPC and a request delegate. The panel test needs a browser and the Polkadot bridge. |
| [#42705](https://github.com/brave/brave-core/pull/42705) | No isolated result. | Both [asset ID cases](https://github.com/brave/brave-core/blob/0848544c9850a7bf209979cbfba6500ad8b33515/components/brave_wallet/browser/polkadot/polkadot_api_impl_unittest.cc#L818) require account grants, mock RPC setup, the actual request queue and panel expectations. |
| [#42706](https://github.com/brave/brave-core/pull/42706) | No isolated result. | The [tip test](https://github.com/brave/brave-core/blob/0848544c9850a7bf209979cbfba6500ad8b33515/browser/ui/webui/brave_wallet/wallet_panel/wallet_panel_ui_browsertest.cc#L1251) needs the in-process browser fixture and a bound Polkadot bridge. |

## What the formats worker compiles

[run.py](run.py) verifies the SHA-256 of every input against [pins.json](pins.json).
It extracts the release receiver checks, SS58 codec, restricted address updates
and lookups, recursive human-readable call checks, hex parser and original
test bodies. The Base58 codec comes from the
[Bitcoin Core revision](https://github.com/bitcoin/bitcoin/blob/8105bce5b384c72cf08b25b7c5343622754e7337/src/base58.cpp)
listed in Brave's [DEPS](https://github.com/brave/brave-core/blob/0848544c9850a7bf209979cbfba6500ad8b33515/DEPS#L62). The input named `DEPS` contains only the unique, trimmed Bitcoin Core declaration and a final newline. The workflow verifies the digest of that declaration and the entire codec independently. Other dependency rolls are unrelated to the check.
A later release can reuse the checks when these inputs still match. Review
any changed inputs and extraction boundaries before updating the pins.

[adapters.h](adapters.h) supplies spans, byte conversion and formatting,
standard containers, JSON parsing via nlohmann, and address checksums via
OpenSSL. The in-memory registry omits IPC and background file loading.
The three call tests do not use the upstream service setup, so an empty
GoogleTest fixture replaces it. The task environment has no background
threads. The tests establish only the observed component behavior on the
listed examples. No result establishes availability in Nightly.

## Zcash address worker

[address.py](address.py) uses the common input pins plus
[address-pins.json](address-pins.json), [recipient-pins.json](recipient-pins.json) and [service-pins.json](service-pins.json).
Its result is independent of the first six cases. An unavailable Rust toolchain
cannot erase results recorded by the formats worker.

Fourteen utility cases use the release's unified address parser, serializer,
F4Jumble implementation and receiver policy. The Rust bridge compiles only the
reviewed Orchard validator, Bech32 decoder and decoded data structure from
[Brave's Rust module](https://github.com/brave/brave-core/blob/0848544c9850a7bf209979cbfba6500ad8b33515/components/brave_wallet/common/lib.rs).
The bridge replaces generated CXX bindings and error wrappers. The adapters
use the Bech32 0.9.1 crate for Bech32m encoding and decoding and blake2b_simd
for F4Jumble's hash interface. The Orchard crate version and source revision
must match the release metadata. This checks interoperability on fixed public
vectors, without exercising the browser's Bitcoin Core Bech32 encoder.

The [recipient cases](recipient.py) exercise early rejection by the release
TxService method. The synthetic fixture supplies routing tags, callbacks,
resource identifiers and a journal that detects unexpected dispatch. It
uses the manager’s release classification for malformed transparent inputs and
blocks downstream creation. It omits wallet setup, storage and transport. These cases
cannot verify persistence, account lookup or actual network requests.

The two [service tests](service.py) verify immediate rejection of an incompatible
address type using public inputs. A synchronous callback records the error.
Unexpected task creation fails the test before any transaction is attempted.

## Running and interpreting results

The native workflow prepares verified files before entering the offline
Linux worker. It requires GCC 13, C++23, GoogleTest, nlohmann JSON and
the OpenSSL development libraries. Within the isolated worker run

```sh
python3 -I -B /work/scripts/native-formats/run.py /work/data /output
```

The worker writes `/output/formats-results.json`. A passing result requires a
clean exit and the exact six unique source paths and case-name pairs, with
every assertion completed and no skips, errors or failures. Run the offline
receipt and pin checks from the repository root with
`python3 -I -B scripts/native-formats/test_run.py`.

The address worker also needs Rust 1.85.1 or newer. The acquisition stage
runs Cargo vendor with the checked-in [lock file](Cargo.lock) and versioned
directories. It downloads package sources only. The isolated worker mounts
them read-only at `/work/data/vendor` and runs Cargo with `--frozen --offline`.
It compiles the local [manifest](Cargo.toml), never the upstream package.
Run the following command inside the prepared worker.

```sh
python3 -I -B /work/scripts/native-formats/address.py /work/data /output
```

The result is `/output/address-results.json`. It requires a clean GoogleTest
exit with exactly the reviewed address and recipient cases. To run the
offline controls for both workers from the tracker root, use
`python3 -B -m unittest discover -s scripts/native-formats`.
