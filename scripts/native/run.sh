#!/usr/bin/env bash
# A failing acquisition must not launch the compiler. A failing test may
# still leave a diagnostic receipt, which the reconciler will not credit.
set -euo pipefail
suite=$1
case "$suite" in
  core|ads|client|profile|menu|cleanup|conversions|services|formats|recap|account|policy|panel|alias|views|navigation|adhelper|routing|address|values|renderer|wallet) ;;
  *) exit 2 ;;
esac
node scripts/native/prepare.mjs "$suite"
if [[ $suite == address ]]; then
  # Acquisition only. Cargo build scripts run later, offline and unprivileged.
  cargo vendor --locked --versioned-dirs --manifest-path scripts/native-formats/Cargo.toml \
    "$RUNNER_TEMP/native-address/source/vendor" > /dev/null
fi
rc=0
bash scripts/native/isolate.sh "$suite" || rc=$?
receipt="$RUNNER_TEMP/native-$suite/output/$suite-results.json"
if [[ -f $receipt && ! -L $receipt ]]; then
  cp -- "$receipt" "results/$suite.json"
else
  echo "::error::Missing result for $suite"
  exit 1
fi
exit "$rc"
