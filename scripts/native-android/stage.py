"""Stage two separate Android component fixtures. Never select executable paths from a PR."""
import concurrent.futures
import hashlib
import json
from pathlib import Path
import shutil
import sys
import zipfile

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "native-jvm"))
import prepare as jvm

PINS = json.loads((HERE / "pins.json").read_text())
TOOLBAR = "org.chromium.chrome.browser.toolbar.adaptive.settings.ToolbarProbe"
PANEL = "org.chromium.brave.browser.extensions.PanelProbe"
PATHS = {
    TOOLBAR: ("BraveRadioButtonGroupAdaptiveToolbarPreference.java", "AppearancePreferences.java"),
    PANEL: ("BraveSidePanelPopupFitter.java", "BraveExtensionPopupBounds.java"),
}


def library(item, shared, destination):
    """Recheck the plain JAR or AAR. Never reuse generated classes or an unverified JAR."""
    url, digest = item
    original = shared / Path(url).name
    if not original.exists():
        jvm.fetch_library(item, destination)
        return
    if original.is_symlink() or not original.is_file():
        raise ValueError("Invalid shared dependency")
    # Copy only the locked dependency, then verify exactly what the isolated runner will see.
    target = destination / original.name
    shutil.copyfile(original, target)
    with target.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != digest:
            target.unlink()
            raise ValueError("Changed shared dependency")
    if target.suffix == ".aar":
        with zipfile.ZipFile(target) as archive, target.with_suffix(".jar").open("xb") as output:
            output.write(archive.read("classes.jar"))


def assemble_toolbar(raw):
    """Keep release setters, policy/reset methods and complete onBindViewHolder body."""
    toolbar, appearance = [(raw / name).read_text().splitlines(keepends=True) for name in PATHS[TOOLBAR]]
    template = (HERE / "ToolbarProbe.java.in").read_text()
    code = (template.replace("/* APPEARANCE */", "".join(appearance[489:511]))
            .replace("/* TOOLBAR */", "".join(toolbar[32:45] + toolbar[54:100])))
    if hashlib.sha256(code.encode()).hexdigest() != PINS["toolbar_sha256"]:
        raise ValueError("Unreviewed toolbar compile input")
    return code


def stage(report, directory):
    plan = jvm.plan(report)
    del plan["suites"]
    directory.mkdir(mode=0o700)
    raw, src, deps = (directory / name for name in ("raw", "src", "deps"))
    for folder in (raw, src, deps):
        folder.mkdir()
    accepted = {}
    for path, pin in PINS["sources"].items():
        target = raw / Path(path).name
        try:
            jvm.download("https://raw.githubusercontent.com/brave/brave-core/" + plan["tag_sha"] + "/" + path,
                         target, pin["sha256"])
        except ValueError:
            print("Changed release input needs review", path)
            continue
        accepted[target.name] = path
    classes = []
    sources = {}
    for name, files in PATHS.items():
        if not set(files).issubset(accepted):
            continue
        if name == TOOLBAR:
            (src / "ToolbarProbe.java").write_text(assemble_toolbar(raw))
            plan["toolbar_sha256"] = PINS["toolbar_sha256"]
        elif name == PANEL:
            for file in files:
                shutil.copyfile(raw / file, src / file)
            shutil.copyfile(HERE / "PanelProbe.java", src / "PanelProbe.java")
        classes.append(name)
        for file in files:
            path = accepted[file]
            sources[path] = PINS["sources"][path]
    if classes:
        shared = directory.parent / "native-jvm" / "deps"
        with concurrent.futures.ThreadPoolExecutor(4) as pool:
            list(pool.map(lambda item: library(item, shared, deps), jvm.PINS["libraries"].items()))
    (directory / "classes.list").write_text("".join(c + "\n" for c in classes))
    (directory / "plan.json").write_text(json.dumps(dict(plan, sources=sources, classes=classes)))


if __name__ == "__main__":
    stage(json.loads(Path(sys.argv[1]).read_text()), Path(sys.argv[2]))
