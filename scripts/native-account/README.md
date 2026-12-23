# Account reply contracts, request lifetime and state observers

This suite runs ten original Brave GoogleTest declarations from
[brave-core v1.104.17](https://github.com/brave/brave-core/tree/0848544c9850a7bf209979cbfba6500ad8b33515/components/brave_account).
The runner verifies the SHA-256 of every release input before assembly.
A changed pin requires review. No downloaded build scripts run.

- Five variants of `OnAccountStateChanged` use the original service constructor,
  initialization callback, receiver migration, observer registration,
  notifications, account preference methods and upstream GoogleMock checks.
  An empty readiness object is delivered after binding a receiver. Additional
  checks verify that the pending receiver binds after initialization, migrates
  only when the state type changes and unbinds on teardown. Preference storage
  and Mojo types are in-memory substitutes with synchronous notifications.
  The logged-in and logged-out adapters only support receiver management.
  No sign-in, cryptography, real identity, remote service or IPC is exercised.
- Two `FlowBaseTest` cases exercise callback delivery and cancellation on
  destruction. The runner compiles the original send methods, handle list,
  weak continuation, slot removal, default destructor and `RequestHandle`
  implementation. For libstdc++ 13, the assembled header spells out the
  empty loader's null pointer and null-runner deleter in its member
  initializer. All method bodies remain unchanged.
  A one-task in-memory queue replaces Chromium's task and
  loader infrastructure. The fixture checks that pending work is held until
  teardown, that completed work is removed before teardown, and that the
  callback is released after destruction. It has no account state or encryption
  service.
- Seven `HandlesReplies` declarations cover all 27 upstream parameter values.
  The runner uses the release endpoint aliases, `Client::Send`,
  `Client::MakeResponse`, `Response::Deserialize`, upstream test fixture,
  response matchers, expected bodies and test methods. A fake loader hands
  each fixture's raw reply back to the real response path. No sockets,
  account actions, keys, usable credentials or external services are involved.
  Example field values remain opaque test strings.
- `run.py` binds the pinned WebIDL response dictionaries to C++ using
  nlohmann JSON and a small subset of WebIDL (required or optional strings,
  required `any`). These checks cover the declared fields and Brave's
  response routing. They do not validate Chromium's schema generator, JSON
  implementation, task sequencing, URL handling, request serialization,
  authentication or behavior in a running browser.

The isolated worker needs GCC 13 in C++23 mode, GoogleTest/GoogleMock and
nlohmann-json3-dev. Run inside the network-disabled native worker with the
reviewed sources staged by the separate preparation step.

```sh
python3 -I -B /work/scripts/native-account/run.py /work/data /output
```

`account-results.json` counts each declaration once. The runner requires all
34 expected XML entries with their exact source paths and names. Missing,
duplicated, unexpected, skipped or failed parameter values cannot produce a
passing receipt. Run adapter checks from the repository root with
`python3 -B -m unittest discover -s scripts/native-account -v`.
