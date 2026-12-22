#!/usr/bin/env bash
set -euo pipefail

[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted && ${RUNNER_OS:-} == Linux ]]
[[ ${GITHUB_REPOSITORY:-} == iAnonymous3000/brave-nightly-tracker && -z ${GITHUB_TOKEN:-} && -z ${GH_TOKEN:-} ]]
dir=$(realpath "$1")
[[ "$dir" == "$RUNNER_TEMP/portable" && -f "$dir/plan.json" ]]
mkdir -m 700 "$dir/output"
here=$(cd "$(dirname "$0")" && pwd)
if [[ -n $(find "$dir/source" -name '*.test.ts*' -print -quit) ]]; then
  # Run only on a hosted runner. A throwaway mount namespace and chroot
  # expose no checkout, credentials, real home, devices or host network.
  # Mount just the reviewed sources, trusted harness and locked packages.
  rc=0
  sudo -n /usr/bin/env -i PATH=/usr/bin:/bin /usr/bin/unshare --net --mount --pid --fork /bin/bash -ec '
    set -euo pipefail
    root=$(mktemp -d)
    trap "rmdir \"$root\"" EXIT
    mount -t tmpfs -o size=256m,mode=755,nosuid,nodev tmpfs "$root"
    mkdir -p "$root"/{usr,lib,lib64,dev,proc,work,tmp,output}
    readonly_mount() {
      mount --bind "$1" "$root/$2"
      mount -o remount,bind,ro,nosuid,nodev "$root/$2"
    }
    for name in usr lib lib64; do readonly_mount "/$name" "$name"; done
    for name in null random urandom; do
      touch "$root/dev/$name"
      mount --bind "/dev/$name" "$root/dev/$name"
    done
    mount -t proc -o nosuid,nodev,noexec proc "$root/proc"
    chmod 1777 "$root/tmp"
    touch "$root/node"
    readonly_mount "$4" node
    for name in components browser; do
      if [[ -d "$1/source/$name" ]]; then
        mkdir "$root/work/$name"
        readonly_mount "$1/source/$name" "work/$name"
      fi
    done
    mkdir "$root/work"/{node_modules,harness}
    readonly_mount "$2" work/node_modules
    readonly_mount "$3" work/harness
    mount --bind "$1/output" "$root/output"
    cd "$root"
    # Ubuntu runner images differ in where they install chroot. Use the
    # kernel operations directly and drop all groups before starting Node.
    exec /usr/bin/timeout -k 10 120 /usr/bin/python3 -I -c "
import os, sys
uid, gid = map(int, sys.argv[1:3])
if uid <= 0 or gid <= 0:
    raise SystemExit(1)
os.chroot(os.curdir)
os.chdir(\"/work\")
os.setgroups([])
os.setgid(gid)
os.setuid(uid)
os.execv(sys.argv[3], sys.argv[3:])
" "$5" "$6" \
      /usr/bin/env -i PATH=/:/usr/bin:/bin HOME=/tmp TMPDIR=/tmp LANG=C.UTF-8 CI=true \
      /usr/bin/setpriv --no-new-privs /node /work/node_modules/vitest/vitest.mjs run \
      --root /work --config /work/harness/config.mjs --configLoader native \
      --reporter=default --reporter=json --outputFile.json=/output/vitest.json
  ' runner "$dir" "$(realpath node_modules)" "$here" "$(realpath "$(command -v node)")" "$(id -u)" "$(id -g)" || rc=$?
  if ((rc)); then echo "Upstream runner exited $rc"; fi
fi
node "$here/collect.mjs" "$dir" "${rc:-0}"
exit "${rc:-0}"
