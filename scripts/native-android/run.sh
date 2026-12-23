#!/usr/bin/env bash
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted && ${RUNNER_OS:-} == Linux ]]
[[ ${GITHUB_REPOSITORY,,} == ianonymous3000/brave-nightly-tracker && -z ${GITHUB_TOKEN:-} && -z ${GH_TOKEN:-} ]]
dir="$RUNNER_TEMP/native-android"
timeout -k 5 180 python3 -I -B -u scripts/native-android/stage.py data/upstream-tests.json "$dir"
rc=0
bash scripts/native-jvm/run.sh "$dir" || rc=$?
cp "$dir/receipt.json" results/android.json
exit "$rc"
