#!/usr/bin/env bash
# Prepare and run one reviewed harness at a time on the ephemeral Linux host.
# The child has no checkout, token, network, user home or writable inputs.
set -euo pipefail
[[ $GITHUB_REPOSITORY == iAnonymous3000/brave-nightly-tracker && $RUNNER_ENVIRONMENT == github-hosted ]]
[[ $RUNNER_OS == Linux && -z ${GITHUB_TOKEN:-} && -z ${GH_TOKEN:-} ]]
case "$1" in
  ads|core|swift|wallet|renderer|client|values|profile|menu|cleanup|conversions|services|formats|recap|account|policy|panel|alias|views|navigation|adhelper|routing|address) suite=$1 ;;
  *) exit 2 ;;
esac
dir="$RUNNER_TEMP/native-$suite"
mkdir -m 700 "$dir/output"
[[ -d "$dir/source" && ! -L "$dir/source" ]]
rust=""
if [[ $suite == address ]]; then
  rust=$(realpath "$(dirname "$(rustup which rustc)")/..")
  [[ -x "$rust/bin/rustc" && -x "$rust/bin/cargo" && "$rust" == */toolchains/* ]]
fi
swift=""
if [[ $suite == swift ]]; then
  swift=$(realpath "$(dirname "$(realpath "$(command -v swiftc)")")/../..")
  [[ ( $swift == /usr/* || $swift == /opt/* ) && -x "$swift/usr/bin/swiftc" ]]
fi
sudo -n /usr/bin/env -i PATH=/usr/bin:/bin /usr/bin/unshare --net --mount --pid --fork /bin/bash -ec '
  set -euo pipefail
  root=$(mktemp -d)
  trap "rmdir \"$root\"" EXIT
  mount -t tmpfs -o size=3g,mode=755,nosuid,nodev tmpfs "$root"
  mkdir -p "$root"/{bin,usr,lib,lib64,dev,proc,tmp,output,work/data,work/scripts/native-"$1"}
  readonly_mount() {
    mount --bind "$1" "$root/$2"
    mount -o remount,bind,ro,nosuid,nodev "$root/$2"
  }
  for name in usr lib lib64 bin; do readonly_mount "/$name" "$name"; done
  for name in null random urandom; do
    touch "$root/dev/$name"
    mount --bind "/dev/$name" "$root/dev/$name"
  done
  mount -t proc -o nosuid,nodev,noexec proc "$root/proc"
  chmod 1777 "$root/tmp"
  readonly_mount "$2/source" work/data
  if [[ $1 == address ]]; then
    mkdir "$root/rust" "$root/work/scripts/native-formats"
    readonly_mount "$8" rust
    readonly_mount "$3/scripts/native-formats" work/scripts/native-formats
  else
    readonly_mount "$3/scripts/native-$1" "work/scripts/native-$1"
  fi
  mount --bind "$2/output" "$root/output"
  if [[ $1 == conversions ]]; then
    mkdir "$root/work/scripts/native-ads"
    readonly_mount "$3/scripts/native-ads" work/scripts/native-ads
  fi
  path=/usr/bin:/bin
  if [[ $1 == swift ]]; then
    mkdir "$root/swift"
    readonly_mount "$6" swift
    path=/swift/usr/bin:$path
    touch "$root/work/upstream.json"
    readonly_mount "$3/data/upstream-tests.json" work/upstream.json
    args=(/usr/bin/python3 -I -B scripts/native-swift/check.py --report /work/upstream.json --source /work/data --run)
  elif [[ $1 == address ]]; then
    path=/rust/bin:$path
    args=(/usr/bin/python3 -I -B /work/scripts/native-formats/address.py /work/data /output)
  elif [[ $1 == wallet || $1 == renderer ]]; then
    mkdir "$root/work/node_modules"
    touch "$root/node"
    readonly_mount "$3/node_modules" work/node_modules
    readonly_mount "$7" node
    if [[ $1 == renderer ]]; then
      mkdir "$root/work/scripts/native-ads"
      touch "$root/work/scripts/native-ads/base.h"
      readonly_mount "$3/scripts/native-ads/base.h" work/scripts/native-ads/base.h
      args=(/usr/bin/python3 -I -B scripts/native-renderer/run.py /work/data /output)
    else
      args=(/node scripts/native-wallet/run.mjs)
    fi
  else
    args=(/usr/bin/python3 -I -B "/work/scripts/native-$1/run.py" /work/data /output)
  fi
  cd "$root"
  exec /usr/bin/timeout -k 10 300 /usr/bin/python3 -I -c "
import os, sys
uid, gid = map(int, sys.argv[1:3])
if min(uid, gid) <= 0:
    raise SystemExit(1)
os.chroot(os.curdir)
os.chdir(\"/work\")
os.setgroups([])
os.setgid(gid)
os.setuid(uid)
os.execv(sys.argv[3], sys.argv[3:])
" "$4" "$5" /usr/bin/env -i PATH="$path" HOME=/tmp TMPDIR=/tmp LANG=C.UTF-8 CI=true \
      /usr/bin/setpriv --no-new-privs "${args[@]}"
' runner "$suite" "$dir" "$PWD" "$(id -u)" "$(id -g)" "$swift" "$(realpath "$(command -v node)")" "$rust"
