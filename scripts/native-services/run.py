"""Isolated origin selection and PDF callback tests. No browser, network or files under test."""

import hashlib
import json
import re
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path

HERE = Path(__file__).resolve().parent
SHIELDS = "components/brave_shields/content/browser/shields_settings_origin"
PDF = "browser/ai_chat/pdf_text_extractor"
SUITES = {
    SHIELDS: ("ShieldsSettingsOriginTest", [
        "ForFrameWithoutValueUsesCommittedUrlOrigin", "CommittingDocumentWithoutOpenerData"]),
    PDF: ("PdfTextExtractorListenerlessPdfHostTest", [
        "DocumentLoadCompleteAfterRegistration_NoUseAfterFree",
        "DocumentLoadCompleteBeforeRegistration_NoDestroyDuringNotification",
        "FinishBeforeDeferredDocumentReady_NoCrash"]),
}
LIMITATIONS = (
    "Pinned Brave methods and unchanged unit cases with synthetic top-level HTTPS navigation, "
    "an in-memory PDF host, a manual task queue and a simulated process exit. No real frames, "
    "browser observers, renderer, document viewer or live PDF. Checks selection and callback "
    "ordering only. Does not establish Chromium object lifetime or browser behavior."
)


def load_sources(root):
    sources = {}
    for path, expected in json.loads((HERE / "pins.json").read_text()).items():
        data = (root / path).read_bytes()
        if hashlib.sha256(data).hexdigest() != expected:
            raise ValueError(f"Unreviewed source bytes in {path}")
        sources[path] = data.decode("utf-8")
    return sources


def extract(text, start, end="\n}"):
    if text.count(start) != 1:
        raise ValueError("Expected one reviewed definition")
    pos = text.index(start)
    return text[pos:text.index(end, pos) + len(end)]


def assemble(sources):
    shields = sources[SHIELDS + ".cc"]
    pdf = sources[PDF + ".cc"]
    base = sources["browser/ai_chat/file_text_extractor_base.cc"]
    helper = sources["components/ai_chat/content/browser/pdf_text_helper.cc"]
    parts = [
        '#include "origins.h"',
        "namespace brave_shields { class BraveShieldsWebContentsObserver;",
        extract(sources[SHIELDS + ".h"], "class ShieldsSettingsOrigin {", "\n};"),
        extract(shields, "struct ShieldsSettingsOrigin::DocumentValues {", "\n};"),
        extract(shields, "struct ShieldsSettingsOrigin::NavigationCommitSettingsOrigin", "\n};"),
        extract(shields, "class DocumentSettingsOrigin\n", "\n};"),
        extract(shields, "struct NavigationOpenerSettingsOrigin\n", "\n};"),
        extract(shields, "struct NavigationEntrySettingsOrigin :", "\n};"),
        extract(shields, "NavigationEntrySettingsOrigin* GetEntryData("),
        extract(shields, "const NavigationEntrySettingsOrigin* GetSavedValues("),
        extract(shields, "bool IsKey("),
        extract(shields, "bool ShouldTrack("),
        extract(shields, "ShieldsSettingsOrigin ShieldsSettingsOrigin::ForFrame("),
        extract(shields, "ShieldsSettingsOrigin ShieldsSettingsOrigin::ForCommittingDocument("),
        extract(shields, "ShieldsSettingsOrigin::ShieldsSettingsOrigin(", "\n}  // namespace brave_shields"),
        '#include "pdf.h"',
        "namespace ai_chat {",
        extract(base, "FileTextExtractorBase::~FileTextExtractorBase()"),
        extract(base, "void FileTextExtractorBase::Finish("),
        extract(base, "void FileTextExtractorBase::PrimaryMainFrameRenderProcessGone("),
        extract(base, "void FileTextExtractorBase::Cleanup()"),
        extract(sources[PDF + ".h"], "class PdfTextExtractor :", "\n};"),
        extract(helper, "void OnAllPagesTextReceived("),
        extract(helper, "void OnGetPdfPageCount("),
        extract(helper, "void ExtractTextFromLoadedPdf("),
        extract(pdf, "PdfTextExtractor::PdfTextExtractor()", "\n}  // namespace ai_chat"),
        '#include "pdf_fixture.h"',
    ]
    expected = {}
    for base, (suite, names) in SUITES.items():
        path = base + "_unittest.cc"
        text = sources[path]
        if base == SHIELDS:
            parts.append("namespace brave_shields { using ShieldsSettingsOriginTest = content::RenderViewHostTestHarness;")
        else:
            parts.append("namespace ai_chat {")
        for name in names:
            header, = re.findall(rf"^TEST_F\({suite},\s*{name}\) \{{", text, re.M)
            line = text.count("\n", 0, text.index(header)) + 1
            parts.extend([f'#line {line} "{path}"', extract(text, header)])
            expected[f"{suite}.{name}"] = path
        parts.append("}")
    return "\n".join(parts), expected


def parse_results(xml, expected, exit_code):
    root = ET.parse(xml).getroot()
    if root.tag != "testsuites" or int(root.attrib["tests"]) != len(expected):
        raise ValueError("Unexpected services test inventory")
    results = []
    seen = set()
    for case in root.findall("./testsuite/testcase"):
        name = case.attrib["classname"] + "." + case.attrib["name"]
        if name in seen or name not in expected or case.get("file") != expected[name]:
            raise ValueError("Unexpected services test result")
        seen.add(name)
        passed = case.get("status") == "run" and case.get("result") == "completed" and not len(case)
        results.append({"path": expected[name], "name": name, "status": "passed" if passed else "failed"})
    if seen != set(expected):
        raise ValueError("Missing services test")
    clean = exit_code == 0 and all(root.get(k) == "0" for k in ("errors", "failures", "disabled"))
    clean = clean and all(case["status"] == "passed" for case in results)
    return {"status": "passed" if clean else "failed", "results": results, "limitations": LIMITATIONS}


def run(root):
    code, expected = assemble(load_sources(root))
    with tempfile.TemporaryDirectory() as directory:
        work = Path(directory)
        (work / "cases.cc").write_text(code)
        env = {"PATH": "/usr/bin:/bin", "HOME": directory, "TMPDIR": directory, "LANG": "C"}
        subprocess.run(["/usr/bin/g++-13", "-std=c++23", "-I", str(HERE), "cases.cc", "-o", "cases",
                        "-lgtest_main", "-lgtest", "-pthread"],
                       cwd=work, env=env, timeout=120, check=True)
        proc = subprocess.run([str(work / "cases"), "--gtest_output=xml:cases.xml"],
                              cwd=work, env=env, timeout=30)
        return parse_results(work / "cases.xml", expected, proc.returncode)


if __name__ == "__main__":
    source, output = map(Path, sys.argv[1:])
    result = {"status": "failed", "results": [], "limitations": LIMITATIONS}
    try:
        result = run(source)
    finally:
        (output / "services-results.json").write_text(json.dumps(result, indent=2) + "\n")
    if result["status"] != "passed":
        sys.exit(1)
