"""Pinned configuration and policy callback tests. All destinations are inert strings."""

import hashlib
import json
import re
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path

HERE = Path(__file__).resolve().parent
PROXY = "net/proxy_resolution/proxy_config_service_tor"
POLICY = "browser/psst/psst_tab_web_contents_observer"
RULE = "components/psst/core/browser/"
SUITES = {
    PROXY: ("ProxyConfigServiceTorTest", [
        "SetProxyAuthorizationOpaqueWithPrecursor", "SetProxyAuthorizationOpaqueNoPrecursor"]),
    POLICY: ("PsstTabWebContentsObserverUnitTest", ["PolicyScriptNextUrlValidation"]),
}
LIMITATIONS = (
    "Release functions with inert proxy objects, synthetic site identities, clock and byte inputs, "
    "simple ASCII URL handling and an in-memory recorder for the final policy callback. "
    "No actual Tor, network requests, browser navigation, scripts or consent UI."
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


def fixture_endpoint(test):
    """Pass only the upstream fixture's inert loopback literal to the value adapter."""
    uri, = re.findall(r'proxy_uri_\("([^"]+)"\)', test)
    if uri != "socks5://127.0.0.1:5566":
        raise ValueError("Review upstream proxy fixture")
    return json.dumps(uri)


def fixture_patterns(test):
    """Take only URL patterns from the original CreateTestPsstRule fixture."""
    block = extract(test, "PsstRule CreateTestPsstRule()")
    raw, = re.findall(r'kRulesJson\[\] = R"\((.*?)\)";', block, re.S)
    rule, = json.loads(raw)
    if rule["exclude"] != [] or len(rule["include"]) != 3 or len(set(rule["include"])) != 3:
        raise ValueError("Review PSST test rule")
    patterns = []
    for pattern in rule["include"]:
        if not re.fullmatch(r"https://\*\.[a-z0-9.]+/\*", pattern):
            raise ValueError("Review PSST test pattern")
        patterns.append("PsstUrlPattern::Create(" + json.dumps(pattern) + ").value()")
    return ", ".join(patterns)


def assemble(sources):
    proxy = sources[PROXY + ".cc"]
    proxy_test = sources[PROXY + "_unittest.cc"]
    observer = sources[POLICY + ".cc"]
    rule = sources[RULE + "psst_rule.cc"]
    patterns = fixture_patterns(sources[POLICY + "_unittest.cc"])
    parts = [
        '#include "proxy.h"',
        "namespace net {",
        proxy[proxy.index("class TorProxyMap {"):proxy.index("void ProxyConfigServiceTor::AddObserver(")],
        extract(proxy, "ProxyConfigServiceTor::ConfigAvailability\nProxyConfigServiceTor::GetLatestProxyConfig("),
        proxy[proxy.index("TorProxyMap::TorProxyMap() = default;"):],
        "namespace net { struct ProxyConfigServiceTorTest : testing::Test {",
        "ProxyResolutionService inert; auto* service() { return &inert; }",
        "void TearDown() override { ProxyConfigServiceTor::ClearProxyAuthorization(service()); }",
        "std::string proxy_uri() const { return " + fixture_endpoint(proxy_test) + "; }",
        extract(proxy_test, "  void CheckProxyServer(", "\n  }"),
        "}; }",
        '#include "policy.h"',
        "namespace psst {",
        extract(sources[RULE + "psst_rule.h"], "struct PsstUrlPattern {", "\n};"),
        extract(rule, "std::optional<PsstUrlPattern> PsstUrlPattern::Create("),
        extract(rule, "bool PsstUrlPattern::Matches("),
        "struct PsstRule { std::vector<PsstUrlPattern> include_patterns_, exclude_patterns_;"
        " bool ShouldInsertScript(const GURL&) const; };",
        extract(rule, "bool PsstRule::ShouldInsertScript("),
        "struct MatchedRule { PsstRule rule_;",
        extract(sources[RULE + "matched_rule.h"], "  bool ShouldInsertScript(", "\n  }"),
        "};",
        extract(observer, "bool IsPsstAllowedScheme("),
        extract(observer, "void PsstTabWebContentsObserver::OnPolicyScriptResult("),
        "struct PsstTabWebContentsObserverUnitTest : testing::Test {",
        "std::optional<GURL> RunPolicyScriptFlowAndGetNavigatedUrl(const std::string& next) {",
        "  auto rule = std::make_unique<MatchedRule>();",
        "  rule->rule_.include_patterns_ = {" + patterns + "};",
        "  PsstTabWebContentsObserver observer;",
        "  observer.OnPolicyScriptResult(std::move(rule), base::Value{next});",
        "  EXPECT_TRUE(observer.sink.updated);",
        "  return observer.sink.pending;",
        "} }; }",
    ]
    expected = {}
    for base, (suite, names) in SUITES.items():
        path = base + "_unittest.cc"
        text = sources[path]
        parts.append("namespace net {" if base == PROXY else "namespace psst {")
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
        raise ValueError("Unexpected navigation test inventory")
    results = []
    seen = set()
    for case in root.findall("./testsuite/testcase"):
        name = case.attrib["classname"] + "." + case.attrib["name"]
        if name in seen or name not in expected or case.get("file") != expected[name]:
            raise ValueError("Unexpected navigation test result")
        seen.add(name)
        passed = case.get("status") == "run" and case.get("result") == "completed" and not len(case)
        results.append({"path": expected[name], "name": name, "status": "passed" if passed else "failed"})
    if seen != set(expected):
        raise ValueError("Missing navigation test")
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
                        "-lgtest_main", "-lgtest", "-lcrypto", "-pthread"],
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
        (output / "navigation-results.json").write_text(json.dumps(result, indent=2) + "\n")
    if result["status"] != "passed":
        sys.exit(1)
