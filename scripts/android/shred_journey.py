"""Non-publishing emulator experiment for a recreated Android Shred animation.

Only runs against a fixed offline origin after the existing suite completes.
A lifecycle dump is parsed in memory. Never log its contents or use them as
commands. A surviving process alone does not prove an Activity was recreated.
"""
import re
import signal
import subprocess
import time
from typing import NamedTuple, Optional

from probe import PACKAGE, check_emulator, labels, open_menu, screen, scroll_to, shell, shows_fixture


class Activity(NamedTuple):
    pid: str
    instance: str
    animation: Optional[tuple]


def read_activity(dump):
    # FragmentActivity.dump() reports the Activity instance and each
    # attached fragment's object identity, saved-state UUID and stable tag.
    # Fragment class names may be shortened in a release build.
    processes = re.findall(r"(?m)^\s*ACTIVITY " + re.escape(PACKAGE) + r"/\S+ \S+ pid=(\d+)\b", dump)
    instances = re.findall(r"Local FragmentActivity ([a-f0-9]+) State:", dump)
    if len(processes) != 1 or len(instances) != 1:
        top = re.search(r"(?m)^\s*ACTIVITY ([A-Za-z0-9._]+)/", dump)
        print("Shred activity metadata", len(processes), len(instances), "foreground",
              top[1] if top else "unknown", "tag", "FPStorageCleanerAnimFrag" in dump)
        return None
    animations = []
    for block in re.findall(r"Added Fragments:\s*\n((?:[ \t]+#\d+:[^\n]+\n?)+)", dump):
        animations.extend(re.findall(
            r"\{([a-f0-9]+)\} \(([a-f0-9-]{36})(?: id=0x[a-f0-9]+)? tag=FPStorageCleanerAnimFrag\)", block))
    if len(animations) > 1 or (not animations and "FPStorageCleanerAnimFrag" in dump):
        print("Shred fragment state ambiguous")
        return None
    return Activity(processes[0], instances[0], animations[0] if animations else None)


def snapshot():
    return read_activity(shell("dumpsys", "-t", "2", "activity", "top"))


def recreated(before, after):
    return (after is not None and before.pid == after.pid and before.instance != after.instance
            and before.animation is not None and after.animation is not None
            and before.animation[0] != after.animation[0] and before.animation[1] == after.animation[1])


def wait_for_activity(predicate, seconds, message):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        activity = snapshot()
        if activity and predicate(activity):
            return activity
        time.sleep(0.08)
    raise RuntimeError(message)


def confirm_fixture(ui):
    if not shows_fixture(ui, r"shred-fixture[.]invalid/?") or ui.find("See 2 tabs") is None:
        raise RuntimeError("Expected the synthetic Shred tab and version tab")
    menu = scroll_to(open_menu(ui), "settings", 2)
    item = menu.find(resource="brave_shred_id")
    if (item is None or not any("Shred site data" in labels(node) for node in item.iter())
            or not menu.tap(item)):
        raise RuntimeError("No Shred action for the test page")
    dialog = screen("Shred fixture confirmation")
    message = dialog.find(resource="brave_shred_data_confirmation_dialog")
    confirm = dialog.find(resource="button1")
    if (dialog.find(r"Shred site data\?") is None or dialog.find("Cancel") is None
            or message is None or not re.fullmatch(
                r"Shredding will delete site data and close all '?https://shred-fixture[.]invalid/'? tabs[.] "
                r"This cannot be undone[.]", " ".join(message.get("text", "").split()))
            or confirm is None or dialog.find("Shred data") is not confirm or not dialog.tap(confirm)):
        raise RuntimeError("No exact synthetic-origin Shred confirmation")


def check_locale(expected):
    status = shell("cmd", "locale", "get-app-locales", PACKAGE, "--user", "0")
    if status != f"Locales for {PACKAGE} for user 0 are [{expected}]":
        raise RuntimeError("Unexpected per-app locale state")


def exercise():
    check_locale("")
    original = snapshot()
    if not original or original.animation is not None:
        raise RuntimeError("No unambiguous initial Activity")
    confirm_fixture(screen("Shred fixture"))
    active = wait_for_activity(
        lambda state: state.pid == original.pid and state.instance == original.instance and state.animation,
        3, "No attached Shred animation")
    print("Observed active Shred fragment")
    try:
        # ChromeTabbedActivity handles rotation itself. A temporary app-only
        # locale instead asks Android to recreate it with saved state.
        shell("cmd", "locale", "set-app-locales", PACKAGE, "--user", "0", "--locales", "en-GB")
        try:
            restored = wait_for_activity(lambda state: recreated(active, state), 5,
                                         "No restored fragment in a new Activity")
        except RuntimeError:
            try:
                running = active.pid in shell("pidof", PACKAGE).split()
            except subprocess.CalledProcessError:
                running = False
            print("Original Nightly process still running", running)
            raise
        check_locale("en-GB")
        print("Observed recreated Shred fragment in a new Activity")
        wait_for_activity(lambda state: state == Activity(restored.pid, restored.instance, None),
                          8, "Animation did not dismiss")
        toolbar = screen("Shred result")
        if (toolbar.find(resource="menu_button") is None or toolbar.find("See 1 tab") is None
                or not shows_fixture(toolbar, r"(?:brave|chrome)://version/?")):
            raise RuntimeError("Shred did not leave only the version control tab")
        menu = open_menu(toolbar)
        if menu.find("New tab") is None or menu.find("History") is None:
            raise RuntimeError("Browser menu did not open")
        shell("input", "keyevent", "BACK")
        if snapshot() != Activity(restored.pid, restored.instance, None):
            raise RuntimeError("Browser restarted or animation returned")
    finally:
        # With no --locales value Android restores the initial system default.
        shell("cmd", "locale", "set-app-locales", PACKAGE, "--user", "0")
        check_locale("")


def deadline(*_):
    raise TimeoutError("Shred experiment exceeded its time budget")


if __name__ == "__main__":
    check_emulator()
    signal.signal(signal.SIGALRM, deadline)
    signal.alarm(48)
    exercise()
    signal.alarm(0)
    print("SHRED observed")
