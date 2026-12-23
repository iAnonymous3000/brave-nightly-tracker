#!/usr/bin/env bash
set -euo pipefail
root=$1
work=$2
home=$3
cd "$work"
mkdir -p classes/mockito-extensions tmp
cp="$root/deps/android-all-16-robolectric-13921718.jar:$root/deps/*"
names=()
while read -r name; do names+=("$name"); done < "$root/classes.list"
sources=()
find "$root/src" "$home/compat" -name '*.java' -type f > "$work/sources.list"
while read -r source; do
  case "$source" in
    */BraveAndroidExtensionsJni.java) [[ -f "$root/src/BraveAndroidExtensions.java" ]] || continue ;;
    */SearchEngineServiceJni.java) [[ -f "$root/src/SearchEngineService.java" ]] || continue ;;
    */tab/Tab.java) [[ -f "$root/src/TabFavicon.java" ]] || continue ;;
    */process_launcher/ChildProcessBindings.java) [[ -f "$root/src/ChildProcessConnection.java" ]] || continue ;;
  esac
  sources+=("$source")
done < "$work/sources.list"
javac -proc:none --release 17 -cp "$cp" -d classes "$home/ReleaseCases.java" "${sources[@]}"
echo mock-maker-subclass > classes/mockito-extensions/org.mockito.plugins.MockMaker
printf 'sdk=35\nmanifest=--none\napplication=org.chromium.base.test.CompatApplication\n' > classes/robolectric.properties
exec java -ea -XX:-UsePerfData -Xmx1200m -Duser.home="$work/tmp" -Djava.io.tmpdir="$work/tmp" \
  -Drobolectric.offline=true -Drobolectric.dependency.dir="$root/deps" -Drobolectric.graphicsMode=LEGACY \
  -Dnet.bytebuddy.experimental=true -cp "classes:$cp" ReleaseCases "${names[@]}"
