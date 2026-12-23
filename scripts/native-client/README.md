# Offline VPN client state tests

The harness exercises the state machines and observer callbacks with Brave's
own test doubles. **No VPN connection is made.** A passing test says nothing
about whether the service can run on a device, whether a tunnel protects
traffic, or whether a feature is available in Nightly.

## Inputs and limits

The reference inputs are
[Brave v1.104.17](https://github.com/brave/brave-core/tree/0848544c9850a7bf209979cbfba6500ad8b33515/components/brave_vpn)
and Chromium
[160.0.8195.60](https://github.com/chromium/chromium/tree/160.0.8195.60/net/base).
The outer worker stages files from the current release only if the release
and Chromium dependency pass its checks. The worker and `run.py` each verify
the SHA-256 hashes in `pins.json`. Review any change to those inputs, the
fixtures and the test inventory before updating the pins.

The runner compiles these unmodified upstream GoogleTest bodies along with
the relevant C++ declarations, implementations and upstream test doubles.

| File | Cases | What the assertions exercise |
| --- | ---: | --- |
| `client_base_unittest.cc` | 45 | Retry, timeout, reset, failure escalation and session transitions |
| `connection_manager_unittest.cc` | 86 | Session state and observer updates with a fake connection API |
| `helper_client_unittest.cc` | 6 | Connection state, injected identity outcomes and helper notifications |
| `agent_client_unittest.cc` | 3 | Handshake control, failure forwarding and a simulated host close before a held reply |

The reference scan selected 72 of these cases by name. Other tests give
regression coverage within these files. Keep the scan's per-PR associations
separate from the total number of tests executed.

* `run.py` omits the OS connectors and constructors that install them. The
  linked transports come from `FakeConnector`, `FakeAgent` and `FakeHelper`.
  `FakeServerProcessIdentity` supplies test verdicts. No identity check,
  privileged operation or real helper launch is performed.
* `task_environment.h` supplies a sequential task queue, weak references,
  cancellable timers, virtual time and seeded jitter. The actual retry policy
  and Chromium `BackoffEntry` calculation run against them. This cannot
  assess thread races, wall-clock behavior or thread affinity.
* `devices.h` supplies in-memory observer lists, simulated power and network
  events and region values. `bindings.h` substitutes local C++ calls for
  generated Mojo bindings. Disconnects are queued and a paused receiver
  defers its close signal. The provider fixture supports one active provider.
  No operating system IPC, serialization or message-ordering guarantee is
  tested. Multi-client and endpoint-delivery tests are excluded.

## Execution

Inside the network-isolated unprivileged Linux runner with read-only code
and inputs, temporary storage and a writable result directory, run
`python3 -I -B /work/scripts/native-client/run.py /work/data /output`.
The runner needs GCC 13 with C++23 support and `libgtest-dev`. The build
and execution subprocesses receive a minimal environment. The harness
checks the process exit, exact test inventory, file paths and GoogleTest XML
before accepting `client-results.json`. Skipped tests fail this suite.

Run the receipt guard tests with
`python3 -B -m unittest discover -s scripts/native-client`. They require
neither release files nor network access.
