#!/usr/bin/env bash
set -euo pipefail
# run.sh creates a fresh network namespace with only a loopback adapter.
[[ ${TRACKER_AVD:-} == tracker35 && $(/usr/sbin/ip -o link show | cut -d" " -f2) == lo: && $(id -u) != 0 && -r /dev/kvm && -w /dev/kvm ]]
dir=$1
adb="$ANDROID_HOME/platform-tools/adb"
device=("$adb" -s emulator-5554)
"$adb" start-server
"$ANDROID_HOME/emulator/emulator" -avd tracker35 -port 5554 -no-window -no-audio \
  -no-snapshot -wipe-data -no-boot-anim -gpu swiftshader_indirect -accel on -no-metrics \
  -memory 3072 -cores 2 -camera-back none -camera-front none >"$dir/emulator.log" 2>&1 &
pid=$!
cleanup() {
  rc=$?
  kill "$pid" 2>/dev/null || true
  "$adb" kill-server || true
  if ((rc)); then tail -40 "$dir/emulator.log"; fi
}
trap cleanup EXIT
for i in {1..90}; do
  kill -0 "$pid"
  if [[ $(timeout 4 "${device[@]}" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r' || :) == 1 ]]; then break; fi
  sleep 2
done
[[ $("${device[@]}" shell getprop sys.boot_completed) == 1 ]]
[[ $("${device[@]}" shell getprop ro.boot.qemu) == 1 ]]
[[ $("${device[@]}" emu avd name | tr -d '\r' | head -1) == tracker35 ]]
"${device[@]}" shell cmd connectivity airplane-mode enable
"${device[@]}" shell svc wifi disable
"${device[@]}" shell svc data disable
[[ $("${device[@]}" shell settings get global airplane_mode_on) == 1 ]]
"${device[@]}" shell wm density 440
"${device[@]}" shell wm size 1080x2280
"${device[@]}" shell input keyevent KEYCODE_WAKEUP
"${device[@]}" shell wm dismiss-keyguard
"${device[@]}" install --no-streaming "$dir/nightly.apk"
/usr/bin/python3 -u "$(dirname "$0")/probe.py" "$dir"
