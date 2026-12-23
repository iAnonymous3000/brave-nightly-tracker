"""Build reviewed Swift slices without running upstream package manifests."""

import argparse
import hashlib
from http.client import HTTPSConnection, HTTPException
import json
import os
from pathlib import Path
import re
import shutil
import socket
import subprocess
import sys
import tempfile


HERE = Path(__file__).resolve().parent
PINS = json.loads((HERE / "pins.json").read_text())
META = ("version", "tag_sha", "browser_sha", "run_id", "attempt", "batch_id")
LIMIT = 256 * 1024


def require(condition):
    if not condition:
        raise ValueError("Unverified Swift input or result")


def valid_oid(value):
    return isinstance(value, str) and bool(re.fullmatch(r"[0-9a-f]{40}", value)) and value != "0" * 40


def suite_rows(suite, upstream):
    """Prefer the reviewed merge. Reuse only original methods linked in the current plan."""
    rows = upstream["results"]
    pinned = [row for row in rows if row["pr"] == suite["pr"] and row["merge"] == suite["merge"]]
    if pinned or suite["basis"] != "upstream-methods":
        return pinned

    path = suite["files"][0]["path"]
    methods = {case.split(".")[-1] for case in suite["tests"]}
    links = set()
    for file in (upstream.get("native_plan") or {}).get("files", []):
        if file.get("path") != path or file.get("framework") != "xctest":
            continue
        for candidate in file["candidates"]:
            if candidate["name"] in methods:
                links.update((match["pr"], match["merge_sha"], file["release_blob"])
                             for match in candidate["matches"])
        break

    for row in rows:
        if type(row["pr"]) is not int or not 0 < row["pr"] < 2**53 or not valid_oid(row["merge"]):
            continue
        for file in row.get("files", []):
            blob = file.get("tagBlob")
            if (file.get("filename") == path and file.get("hasDiff") is True and valid_oid(blob)
                    and file.get("mergeBlob") == blob and (row["pr"], row["merge"], blob) in links):
                return [row]
    return []


def download(commit, path):
    conn = HTTPSConnection("raw.githubusercontent.com", timeout=15)
    try:
        conn.request("GET", f"/brave/brave-core/{commit}/{path}")
        response = conn.getresponse()
        require(response.status == 200)
        return response.read(LIMIT + 1)
    finally:
        conn.close()


def verified_files(suite, row, source, commit, acquire):
    tests = [f for f in row["files"] if f["filename"] == suite["files"][0]["path"]]
    require(len(tests) == 1 and tests[0]["hasDiff"] is True)
    contents = []
    for item in suite["files"]:
        path = source / item["path"]
        fetch = acquire and not path.exists()
        if fetch:
            blob = download(commit, item["path"])
        else:
            require(path.resolve() == path and path.is_file())
            with path.open("rb") as stream:
                blob = stream.read(LIMIT + 1)
        require(len(blob) <= LIMIT and hashlib.sha256(blob).hexdigest() == item["sha256"])
        if not contents:
            oid = hashlib.sha1(f"blob {len(blob)}\0".encode() + blob).hexdigest()
            require(tests[0]["tagBlob"] == oid == tests[0]["mergeBlob"])
        if fetch:
            path.parent.mkdir(parents=True, exist_ok=True)
            with path.open("xb") as stream:
                stream.write(blob)
        contents.append(blob.decode("utf-8"))
    return contents


def generate(suite, files, linux):
    template = suite["template"]
    code = (HERE / (template + ".swift")).read_text()
    # Inclusive line ranges in the digest-checked files. Preserve original
    # method bodies and comments. Never evaluate a release package manifest.
    templates = {
        "TabState": {"getters": (1, [(53, 58), (329, 336), (410, 412)])},
        "Privacy": {"pageGuard": (1, [(80, 89)]), "shieldGuard": (2, [(111, 123)])},
        "Recovery": {
            "recovery": (1, [(120, 120), (148, 148), (158, 158), (168, 174), (187, 189),
                             (313, 329), (615, 674), (869, 872)]),
            "upstreamTests": (0, [(114, 324)]),
        },
        "TabManager": {
            "profile": (6, [(9, 36)]),
            "protocol": (4, [(83, 99), (103, 105), (112, 112), (152, 156), (162, 164),
                             (176, 176), (183, 191), (278, 280), (286, 301)]),
            "metadata": (4, [(402, 421)]),
            "fakeTab": (5, [(16, 29), (31, 32), (37, 37), (57, 72), (75, 76), (81, 81), (86, 87)]),
            "ordering": (3, [(8, 30)]),
            "group": (2, [(8, 21)]),
            "urls": (7, [(117, 132), (159, 188), (286, 291)]),
            "delegates": (1, [(19, 53)]),
            "manager": (1, [(57, 98), (169, 207), (218, 249), (366, 474), (500, 509),
                            (543, 746), (769, 784), (1199, 1302), (1328, 1345), (1429, 1494)]),
            "groupMethods": (1, [(1799, 1903), (1928, 1944)]),
            "testHelpers": (0, [(14, 134)]),
            "tabTests": (0, [(178, 768), (846, 1095), (1182, 1302)]),
        },
    }
    for name, (index, ranges) in templates[template].items():
        lines = files[index].splitlines(keepends=True)
        require(len(lines) >= ranges[-1][1])
        snippet = "".join("".join(lines[first-1:last]) for first, last in ranges)
        marker = "    // INSERT " + name + "\n"
        require(code.count(marker) == 1)
        code = code.replace(marker, snippet)
    if linux:
        entries = []
        for test in suite["tests"]:
            owner, method = test.split(".")
            function = test
            if template == "Recovery":
                # Cross to the @MainActor method inside the async closure.
                function = f"asyncTest {{ (instance: {owner}) in {{ await instance.{method}() }} }}"
            if template == "TabManager":
                function = f"onMain {{ $0.{method}() }}"
            entries.append(f'("{method}", {function})')
        code += "\nXCTMain([testCase([\n" + ",\n".join(entries) + "\n])])\n"
    return code


def named_passes(output, expected):
    passed = []
    for line in output.splitlines():
        if match := re.fullmatch(r"Test Case '-\[TrackerSwift\.(\w+) (\w+)\]' passed .*", line):
            passed.append(".".join(match.groups()))
        elif match := re.fullmatch(r"Test Case '(\w+\.\w+)' passed .*", line):
            passed.append(match[1])
    return sorted(passed) == sorted(expected) and not re.search(r"' (?:failed|skipped) ", output) and bool(re.search(
        rf"Executed {len(expected)} tests?, with 0 failures \(0 unexpected\)", output))


def execute(suite, files):
    linux = sys.platform == "linux"
    require(linux or sys.platform == "darwin")
    if linux:
        require(os.geteuid() != 0 and all(name == "lo" for _, name in socket.if_nameindex()))
    with tempfile.TemporaryDirectory(prefix="swift-case-") as temp:
        work = Path(temp)
        env = {"HOME": temp, "TMPDIR": temp, "PATH": "/usr/bin:/bin", "LANG": "C"}
        main = work / "main.swift"
        main.write_text(generate(suite, files, linux))
        flags = ["-swift-version", "5", "-module-cache-path", work / "cache", "-module-name", "TrackerSwift"]
        if linux:
            swiftc = shutil.which("swiftc")
            require(swiftc is not None)
            env["PATH"] = str(Path(swiftc).parent) + ":" + env["PATH"]
            binary = target = work / "checks"
            run = [target]
        else:
            dev = Path("/Applications/Xcode.app/Contents/Developer")
            mac = dev / "Platforms/MacOSX.platform/Developer"
            swiftc = dev / "Toolchains/XcodeDefault.xctoolchain/usr/bin/swiftc"
            env.update(DEVELOPER_DIR=str(dev), PATH=str(swiftc.parent) + ":" + env["PATH"])
            frameworks, lib = mac / "Library/Frameworks", mac / "usr/lib"
            flags += ["-sdk", mac / "SDKs/MacOSX.sdk", "-I", lib, "-L", lib, "-F", frameworks,
                      "-Xlinker", "-rpath", "-Xlinker", frameworks, "-Xlinker", "-rpath",
                      "-Xlinker", lib, "-emit-library"]
            target = work / "Checks.xctest"
            binary = target / "Contents/MacOS/Checks"
            binary.parent.mkdir(parents=True)
            run = [mac / "Library/Xcode/Agents/xctest", target]

        def launch(command, timeout):
            return subprocess.run(command, cwd=work, env=env, timeout=timeout, stdin=subprocess.DEVNULL,
                                  stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, check=True)
        launch([swiftc, *flags, main, "-o", binary], 90)
        completed = launch(run, 20)
        require(named_passes(completed.stdout, suite["tests"]))


def report(upstream, source, acquire):
    result = {key: upstream[key] for key in META}
    for key in ("tag_sha", "browser_sha"):
        require(valid_oid(result[key]))
    require(re.fullmatch(r"v[0-9]+\.[0-9]+\.[0-9]+", result["version"]))
    require(upstream["schema"] == 2)
    result.update(schema=1, scope="swift-plan" if acquire else "swift-component", results=[])
    for suite in PINS:
        rows = suite_rows(suite, upstream)
        if not rows:
            continue
        receipt = {"pr": rows[0]["pr"], "merge": rows[0]["merge"], "basis": suite["basis"],
                   "status": "unavailable", "tests": [], "files": []}
        result["results"].append(receipt)
        try:
            require(len(rows) == 1)
            files = verified_files(suite, rows[0], source, upstream["tag_sha"], acquire)
            if not acquire:
                execute(suite, files)
            receipt.update(status="selected" if acquire else "passed",
                           tests=suite["tests"], files=suite["files"])
        except (ValueError, OSError, KeyError, TypeError, HTTPException, subprocess.SubprocessError) as exc:
            stage = type(exc).__name__
            if isinstance(exc, subprocess.CalledProcessError):
                stage = "compiler" if "-module-name" in exc.cmd else "XCTest"
            print(f"Swift suite {receipt['pr']} unavailable ({stage}).", file=sys.stderr)
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--report", required=True, type=Path)
    parser.add_argument("--source", required=True, type=Path)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--download", action="store_true")
    mode.add_argument("--run", action="store_true")
    args = parser.parse_args()
    source = args.source.resolve()
    if args.download:
        source.mkdir(parents=True, exist_ok=True)
        require(not any(source.iterdir()))
    output = report(json.loads(args.report.read_text()), source, args.download)
    print(json.dumps(output, indent=2))


if __name__ == "__main__":
    main()
