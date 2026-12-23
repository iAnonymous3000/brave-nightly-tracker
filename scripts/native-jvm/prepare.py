"""Fetch fixed, reviewed release paths and libraries. Never execute downloaded code here."""
import argparse
import concurrent.futures
import hashlib
import io
import json
from pathlib import Path
import re
import subprocess
import zipfile


PINS = json.loads(Path(__file__).with_name("pins.json").read_text())


def download(url, dest, expected):
    if dest.exists():
        raise ValueError("Refusing an existing download")
    subprocess.run(["/usr/bin/curl", "-q", "-fsSL", "--proto", "=https", "--proto-redir", "=https",
                    "--max-redirs", "4", "--max-time", "120", "--retry", "2", "--max-filesize",
                    "250000000" if expected else "1000000", "-o", str(dest), url],
                   check=True, env={"PATH": "/usr/bin:/bin"})
    with dest.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()
        if expected is not None and digest != expected:
            print("Rejected", dest.name, dest.stat().st_size, "bytes, SHA-256", digest)
            dest.unlink()
            raise ValueError("Release pin changed for " + dest.name)
    return digest


def fetch_library(item, directory):
    url, sha = item
    central = "https://repo.maven.apache.org/maven2/"
    mirror = "https://maven-central.storage-download.googleapis.com/maven2/"
    if not url.startswith((central, "https://dl.google.com/dl/android/maven2/")):
        raise ValueError("Unknown dependency origin")
    path = directory / Path(url).name
    if url.startswith(central):
        try:
            download(mirror + url[len(central):], path, sha)
        except (ValueError, subprocess.CalledProcessError):
            print("Retrying with identical pin via Maven Central", path.name)
            path.unlink(missing_ok=True)
            download(url, path, sha)
    else:
        download(url, path, sha)
    if path.suffix == ".aar":
        with zipfile.ZipFile(path) as archive, path.with_suffix(".jar").open("xb") as target:
            target.write(archive.read("classes.jar"))


def prepare_xml_resources(root, pin):
    """Expose only Google's compiled framework attributes, never SDK classes or tools."""
    archive = root / "platform.zip"
    download(pin["url"], archive, pin["sha256"])
    with zipfile.ZipFile(archive) as sdk:
        with zipfile.ZipFile(io.BytesIO(sdk.read("android-12/android.jar"))) as jar:
            data = jar.read("resources.arsc")
    archive.unlink()
    if hashlib.sha256(data).hexdigest() != pin["resource_sha256"]:
        raise ValueError("Unexpected Android resource table")
    with zipfile.ZipFile(root / "deps" / "attributes.apk", "x") as table:
        table.writestr("resources.arsc", data)


def prepare_aapt2(root, pin):
    """Stage the reviewed Linux resource compiler. Execution is confined to the offline child."""
    archive = root / "aapt2.jar"
    download(pin["url"], archive, pin["sha256"])
    with zipfile.ZipFile(archive) as tools:
        binary = tools.read("aapt2")
    archive.unlink()
    if hashlib.sha256(binary).hexdigest() != pin["binary_sha256"]:
        raise ValueError("Unexpected Android resource compiler")
    target = root / "aapt2"
    with target.open("xb") as output:
        output.write(binary)
    target.chmod(0o500)


def select(path, *sections):
    lines = path.read_text().splitlines(keepends=True)
    return "".join(section if isinstance(section, str) else "".join(lines[section[0]-1:section[1]])
                   for section in sections)


def reduce_ntp(source):
    """Only slice SHA-256 checked sources, verify the resulting compile inputs separately."""
    adapter = source / "BraveNtpAdapter.java"
    height = source / "NTPImageUtil.java"
    unsupported = 'throw new UnsupportedOperationException("Not part of the disclosure fixture");\n'
    # Preserve constructor, top sites, image credit binding, notifications, view holders and sizing.
    adapter.write_text(select(adapter,
        (1, 35), (38, 42), (46, 46), (49, 49), (51, 55), (57, 57), (59, 59), (63, 63),
        (75, 192), '        if (holder instanceof TopSitesViewHolder) {\n',
        (253, 271), (293, 296), '                    && mSponsoredTab != null) {\n',
        unsupported, (336, 341), unsupported, (357, 420), '        } else {\n', unsupported,
        (488, 517), (528, 537), (543, 547), '            default:\n', unsupported,
        (568, 778), (889, 894), (909, 938), '}\n'))
    height.write_text(select(height, (1, 6), (13, 13), (32, 32), (252, 256)))

    for name, expected in PINS["ntp_reduced"].items():
        if hashlib.sha256((source / name).read_bytes()).hexdigest() != expected:
            raise ValueError("Disclosure adapter reduction differs from review")


def plan(report):
    native = report["native_plan"]
    uid = ("version", "tag_sha", "browser_sha", "run_id", "attempt", "batch_id")
    if (native.get("repository") != "brave/brave-core"
            or any(report[k] != native[k] for k in uid)
            or not re.fullmatch(r"[a-f0-9]{40}", report["tag_sha"])):
        raise ValueError("Unbound native release plan")
    files = {f["path"]: f for f in native["files"] if f["framework"] == "junit"}
    chosen = []
    for suite in PINS["suites"]:
        path = suite["paths"][0]
        entry = files.get(path)
        if not entry:
            continue
        if entry["release_blob"] != PINS["sources"][path]["blob"]:
            print("Test pin needs review", path)
            continue
        candidates = {c["name"]: c["matches"] for c in entry["candidates"] if c["name"] in suite["methods"]}
        if candidates:
            chosen.append(dict(suite, matches=candidates))
    return {**{key: report[key] for key in uid}, "suites": chosen}


def chromium_version(manifest, release):
    version = manifest["config"]["projects"]["chrome"]["tag"]
    if (manifest["name"] != "brave-core" or "v" + manifest["version"] != release
            or not re.fullmatch(r"[0-9]+(?:\.[0-9]+){3}", version)):
        raise ValueError("Invalid Chromium release metadata")
    return version


def apply_chromium_patch(path, pin, version):
    """Only the reviewed release diff on its exact Chromium base can produce the Java input."""
    target = path.parent / Path(pin["path"]).name
    base = target.with_suffix(".java.base")
    chromium = "https://raw.githubusercontent.com/chromium/chromium/" + version + "/"
    download(chromium + pin["path"], base, pin["base_sha256"])
    for source, digest in pin.get("dependencies", {}).items():
        download(chromium + source, path.parent / Path(source).name, digest)
    subprocess.run(["/usr/bin/patch", "-s", "-F", "0", "-o", str(target), str(base)],
                   input=path.read_bytes(), check=True, env={"PATH": "/usr/bin:/bin"}, timeout=15)
    if hashlib.sha256(target.read_bytes()).hexdigest() != pin["patched_sha256"]:
        target.unlink()
        raise ValueError("Patched Chromium bytes differ from review")


def prepare(report, root):
    selection = plan(report)
    root.mkdir(mode=0o700)
    src = root / "src"
    deps = root / "deps"
    src.mkdir()
    deps.mkdir()
    approved = set()

    def source(path):
        pin = PINS["sources"][path]
        try:
            download("https://raw.githubusercontent.com/brave/brave-core/" + report["tag_sha"] + "/" + path,
                     src / Path(path).name, pin["sha256"])
        except ValueError:
            print("Withholding changed source", path)
            return None
        return path

    with concurrent.futures.ThreadPoolExecutor(5) as pool:
        inputs = sorted({path for suite in selection["suites"] for path in suite["paths"]})
        approved.update(pool.map(source, inputs))
        patches = [path for path in inputs if path in approved and "chromium" in PINS["sources"][path]]
        if patches:
            package = root / "package.json"
            selection["package_sha256"] = download("https://raw.githubusercontent.com/brave/brave-core/" +
                                                   report["tag_sha"] + "/package.json", package, None)
            version = chromium_version(json.loads(package.read_bytes()), report["version"])
            selection["chromium_version"] = version
            for path in patches:
                try:
                    apply_chromium_patch(src / Path(path).name, PINS["sources"][path]["chromium"], version)
                except ValueError:
                    print("Withholding changed Chromium input", path)
                    approved.remove(path)
        selection["suites"] = [s for s in selection["suites"] if approved.issuperset(s["paths"])]
        needed = {path for suite in selection["suites"] for path in suite["paths"]}
        for path in inputs:
            if path not in needed:
                (src / Path(path).name).unlink(missing_ok=True)
                if "chromium" in PINS["sources"][path]:
                    pin = PINS["sources"][path]["chromium"]
                    for source in [pin["path"], *pin.get("dependencies", {})]:
                        (src / Path(source).name).unlink(missing_ok=True)
        if needed:
            popup = (src / "BraveExtensionsMenuCoordinatorTest.java").exists()
            disclosure = (src / "BraveNtpAdapterNewTabTakeoverDisclosureTest.java").exists()
            if disclosure:
                reduce_ntp(src)
                selection["ntp_reduced"] = PINS["ntp_reduced"]
                selection["ntp_libraries"] = PINS["ntp_libraries"]
                list(pool.map(lambda item: fetch_library(item, deps), PINS["ntp_libraries"].items()))
            if (src / "DelayedButtonTest.java").exists() or popup or disclosure:
                selection["xml_resources"] = PINS["xml_resources"]
                prepare_xml_resources(root, selection["xml_resources"])
            if popup or disclosure:
                selection["aapt2"] = PINS["aapt2"]
                prepare_aapt2(root, selection["aapt2"])
            list(pool.map(lambda item: fetch_library(item, deps), PINS["libraries"].items()))
    selection["sources"] = {path: PINS["sources"][path] for path in sorted(needed)}
    (root / "classes.list").write_text("".join(s["class"] + "\n" for s in selection["suites"]))
    (root / "plan.json").write_text(json.dumps(selection))
    print("Prepared", len(selection["suites"]), "pinned JUnit classes from", report["version"])


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--report", type=Path, required=True)
    parser.add_argument("--directory", type=Path, required=True)
    args = parser.parse_args()
    prepare(json.loads(args.report.read_text()), args.directory)
