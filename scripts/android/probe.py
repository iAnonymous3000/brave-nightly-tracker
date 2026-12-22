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
    "android-icon", "android-onboard-menu", "android-onboard-toolbar",
    "android-sync-flag", "android-lock-search", "android-lock-row", "android-lock-no-pin",
    "android-extension-toolbar", "android-extension-menu", "android-url-bar", "android-frequent",
)
SETTINGS = {"android-icon", "android-lock-search", "android-lock-row", "android-lock-no-pin",
            "android-url-bar", "android-frequent"}
observed = set()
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
    for attempt in range(5):
        time.sleep(min(0.7 + attempt, 3))
        output = shell("uiautomator", "dump", "/sdcard/tracker.xml")
        if "dumped" not in output:
            print("No UI dump", output[:140])
            continue
        ui = Screen(shell("cat", "/sdcard/tracker.xml"))
        # Limited diagnostic labels from this disposable offline profile only.
        print(step, json.dumps(ui.words[:32], ensure_ascii=True)[:800])
        if ui.nodes:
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
    for _ in range(13):
        ui = screen("first run")
        if ui.find(resource="url_bar|location_bar|menu_button") is not None:
            return ui
        if "android-onboard-menu" in selected and re.search(r"customi[sz]e (?:your |the )?(?:brave |app )?menu|menu customi[sz]ation", ui.text, re.I):
            mark("android-onboard-menu")
        if "android-onboard-toolbar" in selected and re.search(r"toolbar shortcut|shortcut (?:on|to) (?:your |the )?toolbar", ui.text, re.I):
            mark("android-onboard-toolbar")
        if selected.issubset(observed):
            return ui
        if ui.tap(ui.find("not now|no,? thanks|maybe later|skip(?: for now)?|no thank you")):
            continue
        if ui.find(resource="send_crash_reports|send_p3a_reports") is not None:
            ui = decline_diagnostics(ui)
            if ui.tap(ui.find(resource="onboarding_start_browsing")):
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
            if title == "Accessibility" and re.search(
                    r"(?:hide|hiding).*(?:URL|address) bar|(?:URL|address) bar.*(?:hide|hiding)", section.text, re.I):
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
    search = ui.find("search(?: settings)?", "search_button|menu_search|search_menu_id|search_settings")
    if "android-lock-search" in selected and ui.tap(search):
        time.sleep(0.8)
        shell("input", "text", "lock")
        result = screen("settings search")
        if result.find("lock") is not None and result.find("browser lock") is not None:
            mark("android-lock-search")
        shell("input", "keyevent", "BACK")
        ui = screen("search dismissed")
        if ui.find("lock") is not None:
            shell("input", "keyevent", "BACK")
    shell("input", "keyevent", "BACK")


def navigate(path):
    ui = screen("toolbar")
    if not ui.tap(ui.find(resource="url_bar")):
        raise RuntimeError("No address bar")
    time.sleep(0.8)
    shell("input", "text", "brave://" + path)
    shell("input", "keyevent", "ENTER")
    return screen(path)


def sync_flag():
    flags = navigate("flags")
    if flags.tap(flags.find("search flags|search experiments", "search")):
        time.sleep(0.5)
        shell("input", "text", "profile%sstore")
        results = screen("flag results")
        if re.search(r"(?:sync[- ]passwords?|password[- ]sync).*profile[- ]store", results.text, re.I):
            mark("android-sync-flag")
        shell("input", "keyevent", "BACK")


def extension_page(selected):
    extensions = navigate("extensions")
    title = extensions.find("extensions")
    toggle = extensions.find("developer mode")
    if title is not None and toggle is not None:
        x, y, right, bottom = bounds(toggle)
        if ("android-extension-toolbar" in selected
                and 0 <= x < right <= 1080 and 0 < bounds(title)[3] <= y < bottom <= 2280
                and extensions.control(toggle) is not None):
            mark("android-extension-toolbar")
        if "android-extension-menu" not in selected:
            return
        menu = open_menu(extensions)
        if menu.find("settings|history|bookmarks") is not None and menu.control(menu.find("extensions")) is not None:
            mark("android-extension-menu")


def return_to_browser():
    # Confine recovery to backing out of browser-owned screens. A failed
    # preference test should not invalidate an independent internal page.
    for _ in range(4):
        ui = screen("recover toolbar")
        if ui.find(resource="url_bar|location_bar|search_box_text|search_box") is not None:
            return True
        shell("input", "keyevent", "BACK")
    return False


def exercise(selected):
    if not selected:
        return
    launch = shell("am", "start", "-a", "android.intent.action.MAIN", "-c", "android.intent.category.LAUNCHER", "-p", PACKAGE)
    print("Launcher", launch[:300])
    time.sleep(6)
    try:
        ui = onboarding(selected)
        steps = []
        if selected & SETTINGS:
            steps.append(lambda: inspect_settings(main_settings(ui), selected & SETTINGS))
        if "android-sync-flag" in selected:
            steps.append(sync_flag)
        if selected & {"android-extension-menu", "android-extension-toolbar"}:
            steps.append(lambda: extension_page(selected))
        for check in steps:
            try:
                check()
            except UI_ERRORS as error:
                print("UI check incomplete:", str(error)[:200])
                if not return_to_browser():
                    break
    except UI_ERRORS as error:
        print("Stopped browser checks:", str(error)[:200])


def main():
    # The entry point is inert on a workstation, even if ADB is installed.
    if os.getuid() == 0 or os.environ.get("TRACKER_AVD") != "tracker35":
        raise RuntimeError("Start the isolated hosted runner first")
    interfaces = subprocess.check_output(["/usr/sbin/ip", "-o", "link", "show"], text=True)
    if len(interfaces.splitlines()) != 1 or " lo: " not in interfaces:
        raise RuntimeError("Expected a private loopback-only namespace")
    directory = Path(sys.argv[1])
    asset = json.loads((directory / "asset.json").read_text())
    selected = selected_checks(asset)
    if shell("getprop", "ro.boot.qemu") != "1":
        raise RuntimeError("Expected emulator")
    package = shell("dumpsys", "package", PACKAGE)
    version = re.search(r"\bversionName=(\S+)", package)
    if not version or version.group(1) != asset["version"][1:]:
        raise RuntimeError("Installed Nightly version mismatch: " + str(version))
    print("Installed", PACKAGE, version.group(1))
    exercise(selected)
    results = [
        dict(id=key, baseline="present" if key in observed else "inconclusive",
             positive=None, negative=None, enabled=None, flag_id=None)
        for key in IDS if key in selected
    ]
    with (directory / "results.json").open("x") as output:
        json.dump({"version": asset["version"], "sha256": asset["sha256"], "results": results}, output)
    print("Confirmed", len(observed & selected), "of", len(selected), "Android UI checks")


if __name__ == "__main__":
    main()
