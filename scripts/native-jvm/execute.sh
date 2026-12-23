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
if [[ -f "$root/src/BraveExtensionsMenuCoordinatorTest.java" ]]; then
  mkdir -p res/layout res/color res/values generated
  cp "$root/src"/brave_extensions_{menu_sheet,menu_sheet_item,popup_sheet}.xml res/layout/
  cp "$root/src"/brave_extensions_menu_sheet_item_disabled_text.xml res/color/
  cp "$root/src"/{styles,dimens}.xml "$home/resources/theme.xml" res/values/
  "$root/aapt2" compile --dir res -o resources.zip
  "$root/aapt2" link -I "$root/deps/attributes.apk" --manifest "$home/resources/AndroidManifest.xml" \
    --java generated -o popup.apk resources.zip
  sources+=("$work/generated/org/chromium/brave/browser/extensions/R.java")
fi
if [[ -f "$root/src/BraveNtpAdapter.java" ]]; then
  mkdir -p ntp/layout ntp/values ntpgen
  cp "$root/src/ntp_image_credit.xml" ntp/layout/
  cp "$home/resources/ntp.xml" ntp/values/
  for library in core-1.9.0 customview-poolingcontainer-1.0.0 recyclerview-1.3.2; do
    unzip -p "$root/deps/$library.aar" res/values/values.xml > "ntp/values/${library%%-*}.xml"
  done
  "$root/aapt2" compile --dir ntp -o ntp.zip
  "$root/aapt2" link -I "$root/deps/attributes.apk" --manifest "$home/resources/AndroidManifest.xml" \
    --custom-package org.chromium.ntp --extra-packages androidx.recyclerview:androidx.core:androidx.customview.poolingcontainer \
    --java ntpgen -o ntp.apk ntp.zip
  # Merge AAPT2's actual NTP identifiers with framework aliases used by other components.
  sed -e '/public final class R {/a\
    public static final class id extends org.chromium.ntp.R.id {}\
    public static final class layout extends org.chromium.ntp.R.layout {}
' -e '/public static final class dimen {/a\
    public static final int new_tab_takeover_disclosure_label_shadow_radius = android.R.dimen.app_icon_size;\
    public static final int new_tab_takeover_disclosure_label_shadow_dy = android.R.dimen.app_icon_size;
' -e '/public static final class drawable {/a\
    public static final int rounded_dark_bg_alpha = android.R.color.transparent;
' -e 's/class color {/class color { public static final int black_alpha_30 = android.R.color.black;/' \
    "$home/compat/org/chromium/chrome/R.java" > ntpgen/R.java
  sed 's/public static final class/public static class/g' ntpgen/org/chromium/ntp/R.java >ntpgen/ntp-R.tmp
  mv ntpgen/ntp-R.tmp ntpgen/org/chromium/ntp/R.java
  sources+=("$home"/ntp/*.java ntpgen/R.java ntpgen/org/chromium/ntp/R.java ntpgen/androidx/{recyclerview,core,customview/poolingcontainer}/R.java)
fi
find "$root/src" "$home/compat" -name '*.java' -type f > "$work/sources.list"
while read -r source; do
  case "$source" in
    */org/chromium/chrome/R.java) [[ ! -f "$root/src/BraveNtpAdapter.java" ]] || continue ;;
    */BraveAndroidExtensionsJni.java) [[ -f "$root/src/BraveAndroidExtensions.java" ]] || continue ;;
    */SearchEngineServiceJni.java) [[ -f "$root/src/SearchEngineService.java" ]] || continue ;;
    */BraveExtensionPopupBoundsJni.java) [[ -f "$root/src/BraveExtensionPopupBounds.java" ]] || continue ;;
    */tab/TabFaviconJni.java) [[ -f "$root/src/TabFavicon.java" ]] || continue ;;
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
