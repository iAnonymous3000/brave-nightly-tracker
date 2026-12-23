# Brave Ads component tests

The reviewed source is [brave-core at the Nightly v1.104.17 revision](https://github.com/brave/brave-core/tree/0848544c9850a7bf209979cbfba6500ad8b33515/components/brave_ads). Later releases are eligible only if all 91 source, schema and fixture hashes still match. Review any changed file, its includes, the selected function boundaries and the test inventory before revising a pin.

The native workflow stages the files separately. Its Linux worker drops privileges and isolates networking, processes and mounts before calling `run.py`. The compiler sees a new private directory containing only verified inputs, fixed test adapters and system headers. The worker uses GCC 13, GoogleTest, GoogleMock, RE2, nlohmann JSON and libpsl. Run the local receipt checks with `python3 -B -m unittest discover -s scripts/native-ads`.

## What runs

The harness stages 240 unchanged test bodies across 17 upstream GoogleTest files. It takes 14 files in full, selects seven Recap cases from two URL files and omits one escaping-only search case that would test a Chromium adapter. `SELECTED_TESTS` records the Recap case ranges and their namespaces. For files that also implement DOM traversal or unrelated services, `SLICES` identifies complete functions by inclusive line numbers in individually pinned sources. The JSON reader and its utility compile in separate translation units. The other pinned implementations and tests share a translation unit. Empty include placeholders let upstream files refer to the centrally provided adapters. The report requires every expected case to run once and agree with the process status.

| Coverage | Tests | Scope |
| --- | ---: | --- |
| IDs, values and selectors | 38 | Brave’s validation, capture groups, currency matching and number extraction call system RE2. No DOM traversal or Blink. |
| Pattern configuration | 46 | Brave’s readers process upstream examples and a pinned conversion configuration. nlohmann JSON provides values through a Chromium-compatible subset. |
| Resource updates | 12 | The Brave resource class receives local callbacks and stores preferences in memory. No real installation, persistence or restart. |
| Campaign matching | 25 | Brave code checks extraction flags, event eligibility, time windows, URL precedence and multiple campaigns. Fixtures supply an enabled notification profile and fixed time. URL inputs are simple HTTP and HTTPS strings with POSIX matching for the tested wildcards. |
| Site and language selection | 23 | Brave code resolves site overrides, page-specific selectors, language order and search bounds. The harness stores output in records based on the pinned Ads Mojo schema. |
| Tab state | 51 | Brave's TabManager handles events from a local synchronous notifier. The upstream StrictMock checks notifications. libpsl supplies registrable domains for synthetic hosts. No browser navigation. |
| Conversion fields | 6 | Brave code builds the action and order payload from local test records. No ads, reporting or transactions. |
| Source language | 5 | The pinned DetectedLanguage function reads a supplied source language, including missing and translated states. No page language inference or translation engine. |
| Search result metadata | 27 | Brave's fixture builders and extractor process nested in-memory records. The cases cover missing properties, field types, extraction flags and campaign conversions. No Mojo transport, live search or DOM. |
| Recap URL eligibility | 7 | Brave’s Ads URL functions use the pinned Recap host constant. Cases supply explicit enabled and disabled states and simple internal URLs with a root, path or query. These checks cannot establish the default feature state or whether the page loads. |

The URL adapter accepts only simple ASCII fixtures without credentials, ports or IP literals. Unset feature state, settings query parsing and HTTPS registry policy fail closed. The selected Recap cases never need those operations.

Candidate attribution requires an exact path and case match in the current scan. Several PRs can reference one case. These results describe isolated components and cannot establish user availability or Chromium integration.
