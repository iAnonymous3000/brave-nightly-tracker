#!/usr/bin/env bash
set -euo pipefail
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted ]]
[[ ${GITHUB_REPOSITORY,,} == ianonymous3000/brave-nightly-tracker && ${RUNNER_OS:-} == Linux && ${RUNNER_ARCH:-} == X64 ]]
[[ -z ${GITHUB_TOKEN:-} && -z ${GH_TOKEN:-} ]]
[[ -c /dev/kvm ]] || { echo "The hosted runner lacks hardware acceleration." >&2; exit 1; }
kvm_group=$(stat -c %g /dev/kvm)
if [[ $kvm_group == 0 ]]; then
  # Never grant the process membership in the root group.
  kvm_group=$(id -g)
fi
dir=$(realpath "$1")
[[ $(dirname "$dir") == "$(realpath "$RUNNER_TEMP")" && -f "$dir/asset.json" && ! -e "$dir/results.json" ]]
here=$(cd "$(dirname "$0")" && pwd)
sdk=${ANDROID_HOME:-$ANDROID_SDK_ROOT}
tools="$sdk/cmdline-tools/latest/bin"
image="system-images;android-35;google_apis;x86_64"
echo "Preparing fresh $image"
"$tools/sdkmanager" --sdk_root="$sdk" "emulator" "platform-tools" "$image" >/dev/null
mkdir -m 700 "$dir/home"
export ANDROID_USER_HOME="$dir/home/.android" ANDROID_AVD_HOME="$dir/home/avd"
mkdir -p "$ANDROID_USER_HOME" "$ANDROID_AVD_HOME"
"$tools/avdmanager" create avd --name tracker35 --package "$image" --device pixel_4 <<<no

# Isolate both the emulator and its ADB server. Give the unprivileged runner
# access to KVM only in this child process. No host device or permission edits.
sudo -n unshare --net /bin/bash -ec '
  /usr/sbin/ip link set lo up
  exec /usr/bin/setpriv --reuid="$1" --regid="$2" --groups="$3" --no-new-privs \
    /usr/bin/env -i TRACKER_AVD=tracker35 PATH="$7:$5/platform-tools:/usr/bin:/bin" LANG=C.UTF-8 HOME="$4/home" ANDROID_HOME="$5" \
    ANDROID_USER_HOME="$4/home/.android" ANDROID_AVD_HOME="$4/home/avd" \
    /usr/bin/timeout -k 20 660 /bin/bash "$6/emulator.sh" "$4"
' tracker "$(id -u)" "$(id -g)" "$kvm_group" "$dir" "$sdk" "$here" "$(dirname "$(command -v node)")"
