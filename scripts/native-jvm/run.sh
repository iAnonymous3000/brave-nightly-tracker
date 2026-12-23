#!/usr/bin/env bash
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted && ${RUNNER_OS:-} == Linux ]]
[[ ${GITHUB_REPOSITORY,,} == ianonymous3000/brave-nightly-tracker && -z ${GITHUB_TOKEN:-} && -z ${GH_TOKEN:-} ]]
dir=$(realpath "$1")
here=$(cd "$(dirname "$0")" && pwd)
case "$dir" in
  "$RUNNER_TEMP/native-jvm") collector="$here/collect.py" ;;
  "$RUNNER_TEMP/native-android") collector="$here/../native-android/collect.py" ;;
  *) exit 1 ;;
esac
[[ -f "$dir/plan.json" && ! -e "$dir/events.log" ]]
jdk=$(realpath "${JAVA_HOME_21_X64:-$JAVA_HOME}")
[[ -x "$jdk/bin/javac" && -x "$jdk/bin/java" ]]
rc=0
if [[ -s "$dir/classes.list" ]]; then
  # No checkout, host /tmp, credentials, devices, or host network. Only the
  # reviewed harness, pinned inputs and runtime are visible after chroot.
  sudo -n /usr/bin/env -i PATH=/usr/bin:/bin /usr/bin/unshare --net --mount --pid --fork /bin/bash -ec '
    set -euo pipefail
    root=$(mktemp -d)
    mount -t tmpfs -o size=850m,mode=755,nosuid,nodev tmpfs "$root"
    mkdir -p "$root"/{usr,lib,lib64,dev,proc,etc,work,tmp,jdk,input,harness}
    readonly_mount() {
      mount --bind "$1" "$root/$2"
      mount -o remount,bind,ro,nosuid,nodev "$root/$2"
    }
    for name in usr lib lib64; do readonly_mount "/$name" "$name"; done
    for name in fonts java-21-openjdk; do
      if [[ -d /etc/$name ]]; then
        mkdir "$root/etc/$name"
        readonly_mount "/etc/$name" "etc/$name"
      fi
    done
    for name in null random urandom; do
      touch "$root/dev/$name"
      mount --bind "/dev/$name" "$root/dev/$name"
    done
    mount -t proc -o nosuid,nodev,noexec proc "$root/proc"
    chmod 1777 "$root/tmp"
    chown "$4:$5" "$root/work"
    readonly_mount "$1" input
    readonly_mount "$2" harness
    readonly_mount "$3" jdk
    cd "$root"
    exec /usr/bin/timeout -k 10 150 /usr/bin/python3 -I -c "
import os, sys
uid, gid = map(int, sys.argv[1:3])
if min(uid, gid) <= 0: raise SystemExit(1)
os.chroot(os.curdir)
os.chdir(\"/work\")
os.setgroups([])
os.setgid(gid)
os.setuid(uid)
os.execv(sys.argv[3], sys.argv[3:])
" "$4" "$5" /usr/bin/env -i PATH=/jdk/bin:/usr/bin:/bin HOME=/work TMPDIR=/tmp LANG=C.UTF-8 \
      /usr/bin/setpriv --no-new-privs /usr/bin/bash /harness/execute.sh /input /work /harness
  ' runner "$dir" "$here" "$jdk" "$(id -u)" "$(id -g)" > "$dir/events.log" || rc=$?
else
  touch "$dir/events.log"
fi
python3 -I -B "$collector" "$dir" "$rc"
