"""Observe only public UI in a fresh, offline Android 35 emulator."""
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
import xml.etree.ElementTree as ET


PACKAGE = "com.brave.browser_nightly"
IDS = (
    "android-icon", "android-icon-roundtrip", "android-onboard-menu", "android-onboard-toolbar",
    "android-leo-pdf", "android-pwa-shortcut", "android-alias-layout", "android-recent-search",
    "android-sync-flag", "android-leo-files", "android-lock-search", "android-lock-row", "android-lock-no-pin",
    "android-extension-toolbar", "android-extension-menu", "android-url-bar", "android-frequent",
    "android-extension-viewport", "android-extension-background", "android-recap",
    "android-extension-logo", "android-extension-store-ua", "android-extension-store-labels",
)
SETTINGS = {"android-icon", "android-lock-search", "android-lock-row", "android-lock-no-pin",
            "android-url-bar", "android-frequent"}
WEB_FLAGS = {
    "android-recent-search": None,
    "android-leo-pdf": None,
    "android-pwa-shortcut": None,
    "android-alias-layout": "brave-email-aliases",
    "android-sync-flag": None,
    "android-leo-files": None,
    "android-recap": "brave-recap",
    "android-extension-toolbar": "brave-android-extensions",
    "android-extension-menu": "brave-android-extensions",
    "android-extension-logo": "brave-android-extensions",
    "android-extension-store-ua": "brave-android-extensions",
    "android-extension-store-labels": "brave-android-extensions",
    "android-extension-viewport": "brave-android-extensions",
    "android-extension-background": "brave-android-extensions",
}
observed = set()
absent = set()
UI_ERRORS = (RuntimeError, subprocess.SubprocessError, ET.ParseError)


def selected_checks(asset):
    keys = asset.get("selected", list(IDS))
    if (not isinstance(keys, list) or len(keys) > len(IDS)
            or not all(isinstance(key, str) and key in IDS for key in keys)
            or len(set(keys)) != len(keys)):
        raise ValueError("Invalid Android UI test selection")
    return frozenset(keys)


def mark(check):
    if check not in observed:
        print("Observed", check)
        observed.add(check)


def shell(*args):
    # No default ADB target. Only the emulator created in this namespace.
    adb = Path(os.environ["ANDROID_HOME"]) / "platform-tools/adb"
    return subprocess.check_output(
        [adb, "-s", "emulator-5554", "shell", *map(str, args)], text=True, timeout=15
    ).strip()


def labels(node):
    return [node.get(k) or "" for k in ("text", "content-desc")]


def bounds(node):
    numbers = re.findall(r"-?\d+", node.get("bounds", ""))
    return tuple(map(int, numbers)) if len(numbers) == 4 else (0, 0, 0, 0)


class Screen:
    def __init__(self, xml):
        root = ET.fromstring(xml)
        self.parents = {child: parent for parent in root.iter() for child in parent}
        self.root = root
        self.nodes = [n for n in root.iter("node") if n.get("package") == PACKAGE]
        self.words = [s for n in self.nodes for s in labels(n) if s]
        self.text = "\n".join(self.words)

    def find(self, pattern="", resource=None):
        for node in self.nodes:
            if resource and re.fullmatch(resource, node.get("resource-id", "").split("/")[-1]):
                return node
            if pattern and any(re.fullmatch(pattern, s, re.I) for s in labels(node)):
                return node
        return None

    def control(self, node):
        while node is not None and node.get("package") == PACKAGE and node.get("enabled") == "true":
            if node.get("clickable") == "true":
                return node
            node = self.parents.get(node)
        return None

    def tap(self, node):
        if self.control(node) is None:
            return False
        x, y, right, bottom = bounds(node)
        if not (0 <= x < right <= 1080 and 0 <= y < bottom <= 2280):
            return False
        shell("input", "tap", (x + right) // 2, (y + bottom) // 2)
        return True


def dismiss_system_prompt(ui):
    # No generic confirmation clicks. Only decline an optional Android
    # request or cancel the default-browser picker on this empty emulator.
    for node in ui.root.iter("node"):
        package = node.get("package", "")
        if package not in {"com.google.android.permissioncontroller", "com.android.permissioncontroller",
                           "com.android.settings", "android"}:
            continue
        label = node.get("text", "").lower().replace("’", "'")
        key = node.get("resource-id", "").split("/")[-1]
        deny = key == "permission_deny_button" and label in {"don't allow", "deny"}
        cancel = label in {"cancel", "not now", "no thanks"} and key in {"button2", "cancel_button"}
        wait = key == "aerr_wait" and label == "wait"
        if (deny or cancel or wait) and node.get("enabled") == "true" and node.get("clickable") == "true":
            x, y, right, bottom = bounds(node)
            if 0 <= x < right <= 1080 and 0 <= y < bottom <= 2280:
                print("Declining system prompt", package, key, label)
                shell("input", "tap", (x + right) // 2, (y + bottom) // 2)
                return True
    return False


def screen(step):
    # A cold start can expose an empty frame, a logo, then partially
    # rendered controls. Wait for an actionable screen without tapping the
    # splash or interpreting a slow first paint as a missing onboarding step.
    first_run = step == "first run"
    for attempt in range(9 if first_run else 5):
        time.sleep(min(0.7 + attempt, 3))
        output = shell("uiautomator", "dump", "/sdcard/tracker.xml")
        if "dumped" not in output:
            print("No UI dump", output[:140])
            continue
        ui = Screen(shell("cat", "/sdcard/tracker.xml"))
        # Limited diagnostic labels from this disposable offline profile only.
        print(step, json.dumps(ui.words[:32], ensure_ascii=True)[:800])
        if ui.nodes:
            if not ui.words:
                continue
            if first_run and (all(word.strip().lower() in {"", "brave logo"} for word in ui.words)
                              or not any(ui.control(n) is not None for n in ui.nodes)):
                continue
            actions = [n.get("resource-id", "").split("/")[-1] for n in ui.nodes
                       if n.get("clickable") == "true" and n.get("resource-id")]
            print("Actions", json.dumps(actions[:24])[:400])
            return ui
        print("Other window", json.dumps([(n.get("package"), n.get("resource-id"), n.get("text", "")[:80])
              for n in ui.root.iter("node") if n.get("text") or n.get("clickable") == "true"][:15])[:1200])
        if not dismiss_system_prompt(ui):
            focus = [line.strip() for line in shell("dumpsys", "window", "windows").splitlines()
                     if "mCurrentFocus" in line or "mFocusedApp" in line]
            print("Window focus", json.dumps(focus)[:300])
    raise RuntimeError("No readable browser UI at " + step)


def scroll_to(ui, pattern, pages=4):
    for _ in range(pages):
        if ui.find(pattern) is not None:
            break
        shell("input", "swipe", 540, 1670, 540, 780, 450)
        following = screen("scroll")
        if following.text == ui.text:
            break
        ui = following
    return ui


def decline_diagnostics(ui):
    for key in ("send_crash_reports", "send_p3a_reports"):
        switch = ui.find(resource=key)
        if switch is None:
            raise RuntimeError("Expected both diagnostics choices")
        state = [n.get("checked") for n in switch.iter() if n.get("checkable") == "true"]
        print("Optional diagnostics", key, state)
        if state == ["true"] and ui.tap(switch):
            ui = screen("diagnostics disabled")
            switch = ui.find(resource=key)
            state = [] if switch is None else [
                n.get("checked") for n in switch.iter() if n.get("checkable") == "true"
            ]
        if state != ["false"]:
            raise RuntimeError("Could not confirm analytics opt-out")
    return ui


def onboarding(selected):
    saw_start = False
    finished = False
    customized = False
    for _ in range(13):
        ui = screen("first run")
        if ui.find(resource="url_bar") is not None and ui.find(resource="menu_button") is not None:
            if saw_start and finished and not customized and ui.find("New tab") is not None:
                absent.update(selected & {"android-onboard-toolbar", "android-onboard-menu"})
            return ui
        if ui.find("Help Brave Search grow|Block interruptions when you stream") is not None:
            saw_start = True
        if re.search(r"customi[sz]|toolbar shortcut", ui.text, re.I):
            customized = True
        if "android-onboard-menu" in selected and re.search(r"customi[sz]e (?:your |the )?(?:brave |app )?menu|menu customi[sz]ation", ui.text, re.I):
            mark("android-onboard-menu")
        if "android-onboard-toolbar" in selected and re.search(r"toolbar shortcut|shortcut (?:on|to) (?:your |the )?toolbar", ui.text, re.I):
            mark("android-onboard-toolbar")
        if selected and selected.issubset(observed):
            return ui
        if ui.tap(ui.find("not now|no,? thanks|maybe later|skip(?: for now)?|no thank you")):
            continue
        if ui.find(resource="send_crash_reports|send_p3a_reports") is not None:
            ui = decline_diagnostics(ui)
            if ui.tap(ui.find(resource="onboarding_start_browsing")):
                print("Confirmed both diagnostics switches off")
                finished = True
                continue
            break
        # Never approve a permission, account, telemetry or default-browser prompt.
        if re.search(r"permission|sign in|help improve|send .*data|usage data|default browser|agree to|crash reports|product insights", ui.text, re.I):
            break
        if not ui.tap(ui.find("next|continue|done|get started|start browsing|let.s go")):
            break
    raise RuntimeError("No safe onboarding action found")


def open_menu(ui):
    if ui.tap(ui.find(resource="menu_button")):
        return screen("menu")
    shell("input", "keyevent", "KEYCODE_MENU")
    return screen("menu key")


def main_settings(ui):
    menu = scroll_to(open_menu(ui), "settings", 2)
    if not menu.tap(menu.find("settings")):
        raise RuntimeError("Settings menu item unavailable")
    ui = screen("main settings")
    if ui.find("settings") is None:
        raise RuntimeError("Main settings did not open")
    return ui


def lock_rows(ui, selected):
    row = ui.control(ui.find("browser lock"))
    if row is None or not (200 < bounds(row)[1] and bounds(row)[3] < 2130):
        return
    texts = [s for node in row.iter() for s in labels(node) if s]
    if texts and all(s.lower() == "browser lock" for s in texts):
        if "android-lock-row" in selected:
            mark("android-lock-row")
        if "android-lock-no-pin" not in selected:
            return
        # No PIN has been provisioned on this wiped AVD.
        policy = shell("dumpsys", "window", "policy")
        if re.search(r"\b(?:isSecure|secure|mSecure)=false\b", policy):
            mark("android-lock-no-pin")


def inspect_settings(ui, selected):
    visited = set()
    sections = {"Accessibility": "android-url-bar", "New tab page": "android-frequent"}
    for _ in range(6):
        if (selected - {"android-lock-search"}).issubset(observed):
            break
        if selected & {"android-lock-row", "android-lock-no-pin"}:
            lock_rows(ui, selected)
        icon = ui.find("change app icon")
        if "android-icon" in selected and "android-icon" not in observed and ui.tap(icon):
            picker = screen("icon picker")
            if (picker.text != ui.text and picker.find("change app icon") is not None
                    and picker.find("(?:brave )?(?:origin.*|classic|default)") is not None):
                mark("android-icon")
            shell("input", "keyevent", "BACK")
            ui = screen("back to settings")
        for title, key in sections.items():
            if key not in selected or title in visited or not ui.tap(ui.find(title)):
                continue
            section = screen(title)
            visited.add(title)
            if title == "Accessibility":
                setting = "Keep address bar visible for accessibility services"
                section = scroll_to(section, setting, 2)
                if section.control(section.find(setting)) is not None:
                    mark("android-url-bar")
            if title == "New tab page" and section.find("show frequently visited") is not None:
                mark("android-frequent")
            shell("input", "keyevent", "BACK")
            ui = screen("settings")
        shell("input", "swipe", 550, 1670, 550, 820, 500)
        following = screen("preferences")
        if following.text == ui.text:
            break
        ui = following
    if "android-lock-search" in selected and ui.tap(ui.find(resource="search_box")):
        time.sleep(0.8)
        shell("input", "text", "browser%slock")
        result = screen("settings search")
        if (result.find(resource="search_query") is not None
                and result.find(resource="clear_text") is not None
                and any(n.get("text", "").lower() == "browser lock"
                        and not n.get("resource-id", "").endswith("/search_query")
                        and n.get("class") != "android.widget.EditText"
                        and result.control(n) is not None for n in result.nodes)):
            if secure_device():
                mark("android-lock-search")
        if not result.tap(result.find(resource="back_arrow_icon")):
            shell("input", "keyevent", "BACK")
        ui = screen("search dismissed")
    if not ui.tap(ui.find(resource="close_menu_id")) and not return_to_browser():
        raise RuntimeError("Could not close Settings")


DEFAULT_LAUNCHER = PACKAGE + "/com.google.android.apps.chrome.Main"
THREE_D_LAUNCHER = PACKAGE + "/org.chromium.chrome.browser.ThreeDLauncherAlias"


def launcher_entry():
    # A resolved default can hide a second active alias. Ask Android for
    # every matching launcher component, without changing package state.
    entries = shell("cmd", "package", "query-activities", "--components", "--user", "0",
                    "-a", "android.intent.action.MAIN", "-c", "android.intent.category.LAUNCHER",
                    "-p", PACKAGE).splitlines()
    print("Nightly launcher entries", entries[:4])
    if len(entries) != 1 or entries[0] not in {DEFAULT_LAUNCHER, THREE_D_LAUNCHER}:
        raise RuntimeError("Unexpected launcher entry or count")
    return entries[0]


def open_icon_picker():
    if not return_to_browser():
        raise RuntimeError("No browser toolbar before icon selection")
    settings = scroll_to(main_settings(screen("icon toolbar")), "change app icon", 5)
    if not settings.tap(settings.find("change app icon")):
        raise RuntimeError("Icon preference unavailable")
    picker = screen("launcher icon picker")
    if any(picker.find(label) is None for label in ("change app icon", "brave icons", "default", "3D")):
        raise RuntimeError("Expected Nightly icon picker")
    return picker


def selected_icon(picker, expected):
    # The check mark is an accessibility label inside one preference row.
    # Seeing "Selected" elsewhere on the same screen proves nothing.
    row = picker.control(picker.find(expected))
    markers = [node for node in picker.nodes if "Selected" in labels(node)]
    return row is not None and len(markers) == 1 and markers[0] in row.iter()


def switch_icon(picker, target):
    pid = shell("pidof", PACKAGE)
    if not re.fullmatch(r"[1-9]\d*", pid) or not picker.tap(picker.find(target)):
        raise RuntimeError("Launcher icon unavailable")
    dialog = screen("icon confirmation")
    restart = dialog.find("restart")
    message = " ".join(dialog.text.split())
    if (dialog.find(r"change app icon\?") is None or dialog.find("cancel") is None
            or "Brave needs to restart to change its icon." not in message
            or "Your home screen shortcut may be removed." not in message
            or restart is None or restart is not dialog.find(resource="button1") or not dialog.tap(restart)):
        raise RuntimeError("Expected the specific icon restart confirmation")
    # No force-stop or launch here. The app itself must restart.
    for _ in range(24):
        time.sleep(1)
        try:
            new_pid = shell("pidof", PACKAGE)
        except subprocess.CalledProcessError:
            continue  # The old process has exited.
        if new_pid != pid and re.fullmatch(r"[1-9]\d*", new_pid):
            print("Nightly restarted after choosing icon", target)
            time.sleep(5)
            return
    raise RuntimeError("No new Nightly process after icon selection")


def icon_roundtrip():
    if (os.environ.get("TRACKER_AVD") != "tracker35" or shell("getprop", "ro.boot.qemu") != "1"
            or launcher_entry() != DEFAULT_LAUNCHER):
        raise RuntimeError("Expected the clean test emulator with the default launcher")
    initial = open_icon_picker()
    if not selected_icon(initial, "Default"):
        raise RuntimeError("Default icon was not selected")
    changed = None
    restored = False
    try:
        switch_icon(initial, "3D")
        if launcher_entry() != THREE_D_LAUNCHER:
            raise RuntimeError("3D launcher entry did not persist")
        changed = open_icon_picker()
        if not selected_icon(changed, "3D"):
            raise RuntimeError("3D did not stay selected")
    finally:
        # Restore through the same UI even after an observation failed.
        # A recovery launch can never count as a successful app restart.
        if launcher_entry() == THREE_D_LAUNCHER:
            if changed is None:
                launch_browser()
                changed = open_icon_picker()
            switch_icon(changed, "Default")
            restored = True
    if not restored or launcher_entry() != DEFAULT_LAUNCHER or not selected_icon(open_icon_picker(), "Default"):
        raise RuntimeError("Original icon was not restored")
    mark("android-icon-roundtrip")


def navigate(path):
    ui = screen("toolbar")
    if not ui.tap(ui.find(resource="url_bar")):
        raise RuntimeError("No address bar")
    time.sleep(0.8)
    shell("input", "text", "brave://" + path)
    shell("input", "keyevent", "ENTER")
    return screen(path)


def shows_fixture(ui, address):
    # Android appends its connection state to the accessible URL on
    # intercepted HTTPS pages. Keep the host and path fully anchored.
    bar = ui.find(resource="url_bar")
    pattern = r"(?:https://)?" + address + r"(?:[.] Connection is not secure)?"
    return bar is not None and any(re.fullmatch(pattern, text) for text in labels(bar))


def recent_search(ui):
    # Native settings only. No provider is contacted. The WebUI driver
    # checks that Nightly actually directs the subsequent query to our form.
    if not shows_fixture(ui, r"search-fixture[.]invalid(?:/find[?]q=synthetic)?"):
        return False
    settings = scroll_to(main_settings(ui), "search engines", 2)
    if not settings.tap(settings.find("search engines")):
        return False
    engines = screen("search engines")
    if not engines.tap(engines.find("standard tab|normal tab|regular tab")):
        return False
    provider = "search-fixture[.]invalid"
    choices = scroll_to(screen("standard engines"), provider, 3)
    recent = choices.find("recently visited")
    option = choices.find(provider)
    if recent is None or option is None or bounds(recent)[3] > bounds(option)[1]:
        return False
    if not choices.tap(option) or not return_to_browser():
        return False
    browser = screen("search toolbar")
    if not browser.tap(browser.find(resource="url_bar")):
        return False
    time.sleep(0.8)
    shell("input", "text", "trackercheck")
    shell("input", "keyevent", "ENTER")
    return True


def install_sheet(ui):
    # Only open the app menu entry on the intercepted local page.
    # Never select an install or shortcut action from the resulting sheet.
    if not shows_fixture(ui, r"tracker[.]invalid/?"):
        return "inconclusive"
    menu = open_menu(ui)
    dismiss = True
    try:
        if menu.find("settings|history|bookmarks|new tab") is None:
            return "inconclusive"
        # The first frame can clip the install row below Reading mode.
        # Scroll it into view before matching both its resource and title.
        menu = scroll_to(menu, "settings", 2)
        entry = menu.find(resource="universal_install")
        if (entry is None or not any("Install and create shortcut" in labels(n) for n in entry.iter())
                or not menu.tap(entry)):
            return "inconclusive"
        # A transient page frame while the sheet is opening is common.
        # BACK on the bare page navigates away and can interrupt later tests.
        for _ in range(4):
            sheet = screen("install sheet")
            dismiss = not shows_fixture(sheet, r"tracker[.]invalid/?") or sheet.find(
                "Add to Home screen|Shortcuts open in Brave|Choose how to add the app to the home screen") is not None
            if dismiss:
                break
        # Require sheet-specific supporting copy and the exact
        # capitalization of the shortcut option. Never select it.
        if ("Add to Home screen" in sheet.words
                and sheet.find("Shortcuts open in Brave|Choose how to add the app to the home screen") is not None
                and sheet.find("settings|history|bookmarks") is None):
            return "present"
        return "inconclusive"
    finally:
        if dismiss:
            shell("input", "keyevent", "BACK")


def extension_menu(flags):
    # Test on the loaded internal flags page even in the disabled arm, where
    # the separate brave://extensions route may be unavailable.
    menu = open_menu(flags)
    try:
        if menu.find("settings|history|bookmarks") is None:
            return "inconclusive"
        visible = [menu]
        if menu.find("extensions") is None and menu.find("settings") is None:
            visible.append(scroll_to(menu, "extensions", 2))
        for view in visible:
            entry = view.find("extensions")
            if entry is not None:
                if view.control(entry) is not None:
                    return "present"
                return "absent" if entry.get("enabled") == "false" else "inconclusive"
        if menu.find("new tab") is not None and visible[-1].find("settings") is not None:
            return "absent"
        return "inconclusive"
    finally:
        shell("input", "keyevent", "BACK")


def result_for(key):
    flag = WEB_FLAGS.get(key)
    control = "inconclusive" if flag else None
    baseline = "present" if key in observed else "absent" if key in absent else "inconclusive"
    return dict(id=key, baseline=baseline, positive=control, negative=control, enabled=None, flag_id=flag)


def secure_device():
    evidence = re.findall(r"\b(?:isSecure|secure|mSecure)=(false|true)\b", shell("dumpsys", "window", "policy"))
    if not evidence or len(set(evidence)) != 1:
        raise RuntimeError("Cannot verify emulator screen lock state")
    return evidence[0] == "true"


def search_with_lock():
    # Browser lock is intentionally absent from search on an unsecured
    # device. Give only this wiped, isolated AVD a disposable test PIN.
    if shell("getprop", "ro.boot.qemu") != "1" or secure_device():
        raise RuntimeError("Expected the fresh emulator without a screen lock")
    shell("locksettings", "set-pin", "584203")
    time.sleep(1)
    if not secure_device():
        raise RuntimeError("Emulator did not report an active screen lock")
    print("Verified throwaway emulator screen lock")
    shell("am", "force-stop", PACKAGE)
    launch_browser()
    ui = screen("relaunch with screen lock")
    inspect_settings(main_settings(ui), {"android-lock-search"})


def attach_flags():
    navigate("flags")
    subprocess.run(["adb", "-s", "emulator-5554", "forward", "--no-rebind", "tcp:9222",
                    "localabstract:chrome_devtools_remote"], check=True, timeout=10)


def web_checks(directory, selected):
    if not return_to_browser():
        raise RuntimeError("Browser toolbar unavailable for web tests")
    attach_flags()
    subprocess.run(["node", str(Path(__file__).with_name("web.mjs")), str(directory)],
                   check=True, timeout=400)
    data = json.loads((directory / "web.json").read_text())
    return web_results(data, selected)


def web_results(data, selected):
    results = {}
    outcomes = ("present", "absent", "inconclusive")
    if not isinstance(data, dict) or not isinstance(data.get("results"), list):
        raise ValueError("Invalid Android browser metadata")
    for item in data["results"]:
        if not isinstance(item, dict) or not isinstance(item.get("id"), str):
            raise ValueError("Expected a browser observation")
        key = item["id"]
        if key in results or key not in WEB_FLAGS or key not in selected or set(item) != set(result_for(key)):
            raise ValueError("Unexpected or duplicate browser observation")
        flag = WEB_FLAGS[key]
        if (item["flag_id"] != flag or item["baseline"] not in outcomes or item["enabled"] is not None
                or not all(item[arm] in (outcomes if flag else (None,)) for arm in ("positive", "negative"))):
            raise ValueError("Invalid flag observation")
        results[key] = item
    return results


def return_to_browser():
    # Confine recovery to backing out of browser-owned screens. A failed
    # preference test should not invalidate an independent internal page.
    for _ in range(4):
        ui = screen("recover toolbar")
        if ui.find(resource="url_bar") is not None and ui.find(resource="menu_button") is not None:
            return True
        if not ui.tap(ui.find(resource="close_menu_id|back_arrow_icon")):
            shell("input", "keyevent", "BACK")
    return False


def launch_browser():
    launch = shell("am", "start", "-a", "android.intent.action.MAIN", "-c", "android.intent.category.LAUNCHER", "-p", PACKAGE)
    print("Launcher", launch[:300])
    time.sleep(6)


def exercise(directory, selected):
    if not selected:
        return {}
    try:
        launch_browser()
        ui = onboarding(selected)
    except UI_ERRORS as error:
        print("Setup incomplete:", str(error)[:200])
        return {}
    native = selected & SETTINGS - {"android-lock-search"}
    if native:
        try:
            inspect_settings(main_settings(ui), native)
        except UI_ERRORS as error:
            print("Settings incomplete:", str(error)[:200])
    if "android-lock-search" in selected:
        try:
            search_with_lock()
        except UI_ERRORS as error:
            print("Lock search incomplete:", str(error)[:200])
    web = {}
    if selected & WEB_FLAGS.keys():
        try:
            web = web_checks(directory, selected)
        except (RuntimeError, subprocess.SubprocessError, ET.ParseError, OSError, ValueError) as error:
            print("Web checks incomplete:", str(error)[:200])
    # The two icon changes restart the entire browser. Run them after
    # collecting independent native and WebUI results.
    if "android-icon-roundtrip" in selected:
        try:
            icon_roundtrip()
        except UI_ERRORS as error:
            print("Icon change incomplete:", str(error)[:200])
    return web


def check_emulator():
    # The entry point is inert on a workstation, even if ADB is installed.
    if os.getuid() == 0 or os.environ.get("TRACKER_AVD") != "tracker35":
        raise RuntimeError("Start the isolated hosted runner first")
    interfaces = subprocess.check_output(["/usr/sbin/ip", "-o", "link", "show"], text=True)
    if len(interfaces.splitlines()) != 1 or " lo: " not in interfaces:
        raise RuntimeError("Expected a private loopback-only namespace")
    if shell("getprop", "ro.boot.qemu") != "1":
        raise RuntimeError("Expected emulator")


def shred_trial(directory):
    # Keep a known internal tab open. Shred closes every matching tab,
    # which can take the whole Activity off-screen on a single-tab run.
    launch_browser()
    onboarding(set())
    control = navigate("version")
    if not shows_fixture(control, r"(?:brave|chrome)://version/?") or control.find("See 1 tab") is None:
        raise RuntimeError("No initial version control tab")
    menu = open_menu(control)
    if not menu.tap(menu.find("new tab")):
        raise RuntimeError("Could not open the fixture tab")
    attach_flags()
    subprocess.run(["node", str(Path(__file__).with_name("web.mjs")), str(directory), "--shred-recreate"],
                   check=True, timeout=90)


def main():
    check_emulator()
    if sys.argv[1:] == ["--recent-search"]:
        if recent_search(screen("search page")):
            print("SEARCH submitted")
        return
    if sys.argv[1:] == ["--install-sheet"]:
        print("INSTALL", install_sheet(screen("offline page")))
        return
    if sys.argv[1:] == ["--menu"]:
        ui = screen("internal page")
        if "brave://flags" not in ui.text and "brave://extensions" not in ui.text:
            print("MENU inconclusive")
        else:
            print("MENU", extension_menu(ui))
        return
    directory = Path(sys.argv[1])
    asset = json.loads((directory / "asset.json").read_text())
    selected = selected_checks(asset)
    package = shell("dumpsys", "package", PACKAGE)
    version = re.search(r"\bversionName=(\S+)", package)
    if not version or version.group(1) != asset["version"][1:]:
        raise RuntimeError("Installed Nightly version mismatch: " + str(version))
    print("Installed", PACKAGE, version.group(1))
    if asset.get("trialShredOnly") is True:
        shred_trial(directory)
        return  # No partial suite, results.json or web.json.
    web = exercise(directory, selected)
    results = [web.get(key, result_for(key)) for key in IDS if key in selected]
    with (directory / "results.json").open("x") as output:
        json.dump({"version": asset["version"], "sha256": asset["sha256"], "results": results}, output)
    for result in results:
        print("Android", json.dumps(result))


if __name__ == "__main__":
    main()
