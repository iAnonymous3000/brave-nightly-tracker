"""Exercise the pinned upstream state machines and test bodies without live IPC."""

import hashlib
import json
import re
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path

HERE = Path(__file__).resolve().parent
VPN = "components/brave_vpn/"
COMMON = VPN + "common/v2/"
AGENT = VPN + "app/v2/agent/"
BROWSER = VPN + "browser/v2/agent/"
BACKOFF = "chromium/net/base/backoff_entry"
LIMITATIONS = (
    "Standalone state machines using upstream fake connectors and fake connection API. "
    "Virtual time, sequential tasks, simulated power/network events and in-memory "
    "Mojo substitutes with direct fake provider calls and queued disconnects. "
    "No real VPN, process identity, IPC, operating system, service or browser coverage."
)


def read_sources(root):
    sources = {}
    for path, digest in json.loads((HERE / "pins.json").read_text()).items():
        raw = (root / path).read_bytes()
        if hashlib.sha256(raw).hexdigest() != digest:
            raise ValueError("Unreviewed dependency " + path)
        sources[path] = raw.decode("utf-8")
    return sources


def section(text, start, stop=None):
    first = text.index(start)
    return text[first:text.index(stop, first) if stop else len(text)]


def assemble(sources):
    def body(path):
        original = sources[path]
        namespace = "net" if path.startswith("chromium/") else "brave_vpn::v2"
        code = section(original, f"namespace {namespace} {{")
        if path.endswith(".h"):
            code = code[:code.rindex("#endif")]
        line = original[:original.index(code)].count("\n") + 1
        return f'#line {line} "{path}"\n' + code + '\n#line 1 "standalone.cc"\n'

    shared = ['#include "task_environment.h"', 'namespace brave_vpn::mojom {']
    for path, names in [
        ("handshake", ("InitializeResult", "BindHostResult")),
        ("browser_agent", ("VpnConnectionState", "RegionPrecision")),
    ]:
        data = sources[VPN + "common/mojom/" + path + ".mojom"]
        for name in names:
            enum = section(data, "enum " + name + " {", "};")
            shared.append(enum.replace("enum ", "enum class ", 1) + "};")
    agent_mojom = sources[VPN + "common/mojom/browser_agent.mojom"]
    protocol = re.search(r"^const uint32 kProtocolVersion = ([0-9]+);", agent_mojom, re.M)
    shared.append("inline constexpr uint32_t kProtocolVersion = " + protocol[1] + ";")
    shared.extend(["}", '#include "devices.h"', body(BACKOFF + ".h")])
    # The adapter supplies the generated method declarations. Refuse changed
    # interfaces even when a declaration would otherwise be unused.
    helper_mojom = sources[VPN + "common/mojom/agent_helper.mojom"]
    if "interface AgentHost {};" not in helper_mojom or "interface AgentEndpoint {};" not in helper_mojom:
        raise ValueError("Unexpected helper interface")

    # Only the upstream fake implements Verify. Drop all OS identity operations.
    identity = sources[COMMON + "server_process_identity.h"]
    shared.append(section(identity, "namespace brave_vpn::v2 {", "// Captures the identity"))
    shared.append("""
      virtual ~ServerProcessIdentity() = default;
      virtual void Verify(VerificationResponseCallback callback) = 0;
      mojo::PlatformHandle TakeSendHandle() { return {}; }
     protected:
      ServerProcessIdentity(AccountScope, int, base::Time, bool) {}
    };
    }
    """)
    shared.append(body(COMMON + "client_base.h"))

    shared.extend(['#include "bindings.h"', body(COMMON + "test/fake_server_process_identity.h"),
                   body(AGENT + "helper_client.h")])
    client = [*shared, body(BACKOFF + ".cc")]
    client.append(body(COMMON + "test/fake_server_process_identity.cc"))
    # The only linked transports are FakeConnector, FakeAgent and FakeHelper.
    production = body(COMMON + "client_base.cc")
    transport = section(production, "std::optional<ClientBase::Transport> ClientBase::ConnectToServer(",
                        "base::OnceClosure ClientBase::GetProviderDisconnectHandler()")
    client.append(production.replace(transport, ""))
    manager = [*shared]
    for stem in ["connection_api", "connection_manager", "test/fake_connection_api",
                 "test/fake_connection_manager", "test/vpn_region_test_util"]:
        manager.extend([body(AGENT + stem + ".h"), body(AGENT + stem + ".cc")])

    # Compile the real injected-connector constructors, provider handlers and
    # observer forwarding. Production constructors and OS connectors are omitted.
    def provider(prefix, filename, cls, endpoint, fake):
        code = sources[prefix + filename + ".cc"]
        parts = [*shared]
        if prefix == BROWSER:
            parts.append(body(prefix + filename + ".h"))
        parts.append("namespace brave_vpn::v2 {")
        constructor = f"{cls}::{cls}(mojom::{endpoint}Endpoint* {endpoint.lower()}_endpoint,"
        parts.append(section(code, constructor, f"std::optional<{cls}::Transport>"))
        parts.append(section(code, f"void {cls}::BindProviderAndInitialize("))
        parts.extend([body(prefix + "test/" + fake + ext) for ext in (".h", ".cc")])
        return parts

    helper = provider(AGENT, "helper_client", "HelperClient", "Agent", "fake_helper")
    browser = provider(BROWSER, "agent_client", "AgentClient", "Browser", "fake_agent")
    expected = {}
    for parts, path, count in [
        (client, COMMON + "client_base_unittest.cc", 45),
        (manager, AGENT + "connection_manager_unittest.cc", 86),
        (helper, AGENT + "helper_client_unittest.cc", 6),
        (browser, BROWSER + "agent_client_unittest.cc", 3),
    ]:
        tests = body(path)
        if path.startswith(BROWSER):
            # Do not test IPC delivery, ordering, multiple sessions or real Mojo
            # with this adapter. Preserve the fixture and three complete cases.
            original = sources[path]
            tests = tests[:tests.index("TEST_F(")]
            for name in ["HandshakeSucceeds", "ConnectionFailureReachesObservers",
                         "HostPipeLossDuringHandshakeIsNoticed"]:
                start = original.index(f"TEST_F(AgentClientTest, {name})")
                stop = original.index("\n}", start) + 2
                line = original[:start].count("\n") + 1
                tests += f'#line {line} "{path}"\n' + original[start:stop] + "\n"
            tests += "}"
        names = re.findall(r"^TEST_F\((\w+),\s*(\w+)\)", tests, re.M)
        if len(names) != count:
            raise ValueError("Unexpected inventory " + path)
        for suite, case in names:
            key = suite + "." + case
            if key in expected:
                raise ValueError("Duplicate test " + key)
            expected[key] = path
        parts.append(tests)
    return {"client.cc": "\n".join(client), "manager.cc": "\n".join(manager),
            "helper.cc": "\n".join(helper), "browser.cc": "\n".join(browser)}, expected


def parse(path, expected, returncode):
    root = ET.parse(path).getroot()
    if root.tag != "testsuites" or int(root.attrib["tests"]) != len(expected):
        raise ValueError("Unexpected test count")
    remaining = dict(expected)
    results = []
    for case in root.findall("./testsuite/testcase"):
        name = case.attrib["classname"] + "." + case.attrib["name"]
        if name not in remaining or case.get("file") != remaining.pop(name):
            raise ValueError("Unrecognized or duplicate case " + name)
        if case.find("failure") is not None or case.find("error") is not None:
            status = "failed"
        elif case.get("status") != "run" or case.get("result") != "completed" or len(case):
            status = "skipped"
        else:
            status = "passed"
        results.append({"name": name, "path": expected[name], "status": status})
    if remaining:
        raise ValueError("Incomplete receipt")
    passed = (returncode == 0 and all(root.get(k) == "0" for k in ("failures", "errors", "disabled"))
              and all(item["status"] == "passed" for item in results))
    return {"status": "passed" if passed else "failed", "results": results,
            "limitations": LIMITATIONS}


def run(source):
    units, expected = assemble(read_sources(source))
    with tempfile.TemporaryDirectory() as directory:
        work = Path(directory)
        for path, code in units.items():
            (work / path).write_text(code)
        env = {"PATH": "/usr/bin:/bin", "HOME": directory, "TMPDIR": directory, "LANG": "C"}
        subprocess.run(["/usr/bin/g++-13", "-std=c++23", "-I", str(HERE), *units,
                        "-o", "cases", "-lgtest_main", "-lgtest", "-latomic", "-pthread"],
                       cwd=work, env=env, check=True, timeout=150)
        result = subprocess.run([str(work / "cases"), "--gtest_output=xml:cases.xml"],
                                cwd=work, env=env, timeout=30)
        return parse(work / "cases.xml", expected, result.returncode)


if __name__ == "__main__":
    source, output = map(Path, sys.argv[1:])
    report = {"status": "failed", "results": [], "limitations": LIMITATIONS}
    try:
        report = run(source)
    finally:
        (output / "client-results.json").write_text(json.dumps(report, indent=2) + "\n")
    sys.exit(0 if report["status"] == "passed" else 1)
