"""Run account response, request lifetime and state observer tests offline."""

import hashlib
import json
import re
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path

HERE = Path(__file__).resolve().parent
FLOW = "components/brave_account/flows/flow_base"
ENDPOINT = "components/brave_account/endpoints/"
CLIENT = "components/endpoint_client/"
ACCOUNT = "components/brave_account/"
OBSERVER = ACCOUNT + "brave_account_service_unittest.cc"
SUITES = {
    "accounts_delete": 3, "auth_logout": 2, "auth_validate": 4,
    "login_finalize": 4, "login_init": 4, "password_finalize": 5, "password_init": 5,
}
LIMITATIONS = (
    "Original account GoogleTests with in-memory replies, a single-task loop and "
    "standalone WebIDL field bindings. Exercises Brave response handling, request "
    "lifetime and observer notifications with synthetic prefs and synchronous Mojo "
    "substitutes. No Chromium schema compiler, request serialization, networking, "
    "authentication, credentials, cryptography, live services or browser."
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


def bindings(text):
    """Bind only the flat response dictionaries in the pinned WebIDL subset."""
    (name, body), = re.findall(r"dictionary (\w+SuccessBody|ErrorBody)\s*\{([^{}]*)\};",
                               re.sub(r"//.*", "", text))
    fields, read, write = [], [], []
    for field in body.splitlines():
        if not field.strip():
            continue
        match = re.fullmatch(r"(required )?(DOMString|any) ([a-zA-Z]\w*);", field.strip())
        if not match:
            raise ValueError("Unsupported response schema")
        required, kind, key = match.groups()
        attr = re.sub("([a-z])([A-Z])", r"\1_\2", key).lower()
        cpp = "std::string" if kind == "DOMString" else "base::Value"
        fields.append(f'  {cpp if required else "std::optional<" + cpp + ">"} {attr};')
        read.append(f'    if (v.contains("{key}")) {{')
        if kind == "DOMString":
            read.append(f'      if (!v["{key}"].is_string()) return std::nullopt;')
        read.append(f'      result.{attr} = v["{key}"].get<{cpp}>();')
        read.append('    }' + (' else return std::nullopt;' if required else ''))
        if required:
            write.append(f'    value["{key}"] = {attr};')
        else:
            write.append(f'    if ({attr}) value["{key}"] = *{attr};')
    return "\n".join([f"struct {name} {{", *fields,
                      f"  static std::optional<{name}> FromValue(const base::Value& v) {{",
                      "    if (!v.is_object()) return std::nullopt;", f"    {name} result;",
                      *read, "    return result;", "  }",
                      "  base::Value ToValue() const {", "    auto value = base::Value::object();",
                      *write, "    return value;", "  }", "};"])


def explicit_empty_loader(header):
    # libstdc++ 13 checks constructibility of the nested deleter before its
    # enclosing class is complete. Supply the same empty initial state
    # explicitly so unique_ptr doesn't have to infer a default deleter.
    field = "std::unique_ptr<network::SimpleURLLoader, Deleter> loader_;"
    if header.count(field) != 1:
        raise ValueError("Unexpected RequestHandle storage")
    return header.replace(field, field[:-1] + "{nullptr, Deleter(nullptr)};")


def observer_suite(sources, namespace):
    def module(name):
        return namespace(ACCOUNT + name, "brave_account")

    pref = sources[ACCOUNT + "brave_account_state_prefs.cc"]
    header = sources[ACCOUNT + "state_base.h"]
    state = sources[ACCOUNT + "state_base.cc"]
    parts = [
        '#include "lifecycle.h"',
        namespace(ACCOUNT + "pref_names.h", "brave_account::prefs"),
        "namespace brave_account::prefs {",
        extract(sources[ACCOUNT + "prefs.cc"], "void RegisterPrefs("), "}",
        module("brave_account_state_prefs.h"),
        "namespace brave_account {",
        extract(pref, "template <typename VerificationPtr>"),
        *[extract(pref, "void AccountStatePrefs::" + method + "(")
          for method in ("StartObserving", "SetLoggedOut", "SetLoggedIn", "AddVerification", "UpdateEmail")],
        extract(pref, "mojom::AccountStatePtr AccountStatePrefs::GetAccountState("),
        extract(header, "class StateBase : public mojom::Authentication {", "observer) final;"),
        extract(header, "  const AddObserverCallback add_observer_;", "\n};"),
        extract(state, "void StateBase::AddReceiver(", "StateBase::~StateBase() = default;"),
        extract(state, "void StateBase::AddObserver("), "}",
        module("initializing_state.h"), module("initializing_state.cc"),
        '#include "observer.h"',
        module("brave_account_service.h"), module("brave_account_service.cc"),
        module("mock_brave_account_authentication_observer.h"),
        module("mock_brave_account_authentication_observer.cc"),
        '#include "observer_fixture.h"', namespace(OBSERVER, "brave_account"),
    ]
    suite = "BraveAccountServiceAuthenticationObserverTest.OnAccountStateChanged"
    variants = re.findall(r'\.test_name\s*=\s*"(\w+)"', sources[OBSERVER])
    if len(variants) != 5 or len(set(variants)) != 5:
        raise ValueError("Unexpected observer parameter inventory")
    expected = {f"BraveAccountServiceTests/{suite}/{variant}": (OBSERVER, suite)
                for variant in variants}
    return parts, expected


def assemble(sources):
    def namespace(path, name):
        text = sources[path]
        start = f"namespace {name} {{"
        line = text.count("\n", 0, text.index(start)) + 1
        return f'#line {line} "{path}"\n' + extract(text, start, "\n}  // namespace " + name + "\n")

    flow_h, flow_cc = sources[FLOW + ".h"], sources[FLOW + ".cc"]
    flow_test = sources[FLOW + "_unittest.cc"]
    helpers = sources[CLIENT + "test_support.h"]
    parts = [
        '#include "adapters.h"',
        namespace(CLIENT + "response.h", "endpoint_client"),
        explicit_empty_loader(namespace(CLIENT + "request_handle.h", "endpoint_client")),
        namespace(CLIENT + "request_handle.cc", "endpoint_client"),
        namespace(CLIENT + "client.h", "endpoint_client"),
        "namespace endpoint_client { namespace internal {",
        extract(helpers, "template <typename Body>\n  requires(HasToValue",
                "\n}  // namespace internal"),
        extract(helpers, "template <typename Response>\n  requires internal::IsResponse"),
        "}", (HERE / "fixture.h").read_text().replace(
            '#include "ownership.inc"',
            extract(flow_h, "  template <typename Endpoint, typename Request, typename Response>",
                    "\n  // Unowned:") + "\n").replace(
            '#include "fields.inc"', extract(flow_h, "  std::list<endpoint_client::RequestHandle> in_flight_;",
                                             "weak_factory_{this};")).replace(
            '#include "flow.inc"', "\n".join([
                extract(flow_cc, "FlowBase::~FlowBase()", ";"),
                extract(flow_cc, "void FlowBase::RemoveRequestHandle("),
                extract(flow_test, "struct TestEndpoint {", "\n};"),
                extract(flow_test, "class TestFlow :", "\n};")])),
        "namespace brave_account {",
    ]
    expected = {}
    for name in ("FlowOwnedRequest_DeliversResponse", "FlowOwnedRequest_DestructionCancelsPendingRequest"):
        header = f"TEST_F(FlowBaseTest, {name})"
        path = FLOW + "_unittest.cc"
        line = flow_test.count("\n", 0, flow_test.index(header)) + 1
        parts.extend([f'#line {line} "{path}"', extract(flow_test, header)])
        expected["FlowBaseTest." + name] = (path, "FlowBaseTest." + name)
    parts += ["}", namespace(ENDPOINT + "endpoint_test.h", "brave_account::endpoints"),
              "namespace brave_account::endpoints {", bindings(sources[ENDPOINT + "error_body.webidl"]), "}"]
    for base, count in SUITES.items():
        endpoint = "".join(word.title() for word in base.split("_"))
        suite = endpoint + "Test"
        path = ENDPOINT + base + "_unittest.cc"
        tests = sources[path]
        if base != "auth_logout":
            parts += ["namespace brave_account::endpoints {", f"struct {endpoint}RequestBody;",
                      bindings(sources[ENDPOINT + base + "_bodies.webidl"]), "}"]
        parts.append(namespace(ENDPOINT + base + ".h", "brave_account::endpoints"))
        # Each upstream file defines a local Success() etc. Preserve their
        # anonymous namespaces by wrapping the translation units separately.
        line = tests.count("\n", 0, tests.index("namespace {")) + 1
        parts += ["namespace brave_account::endpoints { namespace " + base + " {",
                  f'#line {line} "{path}"', extract(tests, "namespace {", "::kNameGenerator);"), "}}"]
        variants = re.findall(r'\.test_name = "(\w+)"', tests)
        if len(set(variants)) != count or len(variants) != count:
            raise ValueError("Unexpected parameter inventory")
        for variant in variants:
            key = f"{suite}Cases/{suite}.HandlesReplies/{variant}"
            expected[key] = (path, suite + ".HandlesReplies")
    extra, observers = observer_suite(sources, namespace)
    expected.update(observers)
    return "\n".join(parts + extra), expected


def parse_results(xml, expected, exit_code):
    root = ET.parse(xml).getroot()
    if root.tag != "testsuites" or int(root.attrib["tests"]) != len(expected):
        raise ValueError("Unexpected account test inventory")
    results = {}
    seen = set()
    for case in root.findall("./testsuite/testcase"):
        key = case.attrib["classname"] + "." + case.attrib["name"]
        if key in seen or key not in expected or case.get("file") != expected[key][0]:
            raise ValueError("Unexpected account test result " + key)
        seen.add(key)
        path, name = expected[key]
        row = results.setdefault(name, {"path": path, "name": name, "status": "passed"})
        if case.get("status") != "run" or case.get("result") != "completed" or len(case):
            row["status"] = "failed"
    if seen != set(expected):
        raise ValueError("Missing account test")
    clean = exit_code == 0 and all(root.get(k) == "0" for k in ("errors", "failures", "disabled"))
    clean = clean and all(case["status"] == "passed" for case in results.values())
    return {"status": "passed" if clean else "failed", "results": list(results.values()),
            "instances": len(seen), "limitations": LIMITATIONS}


def run(root):
    code, expected = assemble(load_sources(root))
    with tempfile.TemporaryDirectory() as directory:
        work = Path(directory)
        (work / "cases.cc").write_text(code)
        env = {"PATH": "/usr/bin:/bin", "HOME": directory, "TMPDIR": directory, "LANG": "C"}
        subprocess.run(["/usr/bin/g++-13", "-std=c++23", "-I", str(HERE), "cases.cc", "-o", "cases",
                        "-lgmock", "-lgtest_main", "-lgtest", "-pthread"],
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
        (output / "account-results.json").write_text(json.dumps(result, indent=2) + "\n")
    if result["status"] != "passed":
        sys.exit(1)
