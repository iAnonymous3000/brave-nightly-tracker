# Isolated Shields origin and PDF callback tests

Five upstream GoogleTest methods run without browser startup. The runner
checks eight SHA-256 pins before compiling release source with adapters.
The reviewed files are from Brave v1.104.17. Later releases can reuse them
when their bytes match. Review changed dependencies, inputs and fixture
assumptions before updating any pin.

## Shields origin selection

Both [unit cases](https://github.com/brave/brave-core/blob/0848544c9850a7bf209979cbfba6500ad8b33515/components/brave_shields/content/browser/shields_settings_origin_unittest.cc)
exercise the [release selection functions](https://github.com/brave/brave-core/blob/0848544c9850a7bf209979cbfba6500ad8b33515/components/brave_shields/content/browser/shields_settings_origin.cc).
The first case commits the supplied page without document data. The second
requests the committing document’s settings URL before commit without
opener data. The test inputs distinguish a page with a path from its origin.

The adapter provides one top-level frame and a navigation state machine.
Its URL handling models the simple HTTPS test origin only. It supplies no
Brave observer, opener or saved history. The 64 browser cases require
real navigation, windows, history, extensions or restarts. None run here.

## PDF callback ordering

The three [upstream unit cases](https://github.com/brave/brave-core/blob/0848544c9850a7bf209979cbfba6500ad8b33515/browser/ai_chat/pdf_text_extractor_unittest.cc#L198-L256)
exercise the [extractor](https://github.com/brave/brave-core/blob/0848544c9850a7bf209979cbfba6500ad8b33515/browser/ai_chat/pdf_text_extractor.cc),
the release failure callback and the base class’s finish and cleanup paths.
A synthetic host signals completion before or after callback registration.
A separate case simulates a process exit while a task is pending. No
process is launched or crashed by this simulation.

The host delivers notifications synchronously, models unavailable document
bytes and runs queued work in order. Fixture checks require one deferred task
per notification and reject reads during notification or after simulated
exit. Successful extraction and file operations fail the fixture because
they are outside its scope. No PDF parser, renderer, Chromium observer list
or Mojo transport runs here. The test names are upstream identifiers.
A pass establishes isolated callback ordering only. Object lifetime in the
real browser remains unverified.

## Running

Use `python3 -B -m unittest discover -s scripts/native-services` for the offline
validation tests. The isolated Linux worker runs `run.py SOURCE OUTPUT`
with GoogleTest and GCC 13. It writes `services-results.json` and requires
a clean exit and one completed result per reviewed file and case.
