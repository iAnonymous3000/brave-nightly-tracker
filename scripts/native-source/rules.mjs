// Read only a small set of declarations and literal values. These checks do
// not run the source, the schema compiler, GN or the rewrite engine.
import { mobileRules } from "./mobile.mjs";
import { iosRules } from "./ios.mjs";
import { privacyRules } from "./privacy.mjs";
import { nativeRules } from "./native.mjs";

import { servicesExtra } from "./services-extra.mjs";
import { uiExtra } from "./ui-extra.mjs";
import { valuesRules } from "./values.mjs";
import { androidExtra } from "./android-extra.mjs";

const unique = (text, pattern) => {
  const matches = [...text.matchAll(pattern)];
  return matches.length === 1 ? matches[0][1] : undefined;
};
const directory = (path) => path.slice(0, path.lastIndexOf("/") + 1);
const activeGn = (text) => text.replace(/#[^\n]*/g, "");
function gnSources(text) {
  return [...activeGn(text).matchAll(/\bsources\s*\+?=\s*\[([^[\]]*)\]/g)]
    .flatMap((m) => [...m[1].matchAll(/"([^"]+)"/g)].map((file) => file[1]));
}
const rule = (check, paths, evaluate) => ({ check, paths: [...new Set(paths)], evaluate });

function webidl(paths, attributes) {
  const inputs = paths.flatMap((path) => [path, directory(path) + "BUILD.gn"]);
  if (attributes) inputs.push(".gitattributes");
  return rule("webidl", inputs, (data) => {
    if (attributes && !/^\*\.webidl[ \t]+text[ \t]+eol=lf$/m.test(data[".gitattributes"])) return;
    let count = 0, fields = 0;
    for (const path of paths) {
      if (data[path].includes("\r")) return;
      const text = data[path].replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "");
      const name = unique(text, /^\s*interface\s+(\w+)\s*\{\s*\};/gm);
      if (!name || name !== unique(text, /^\s*partial\s+interface\s+Browser\s*\{\s*static\s+attribute\s+(\w+)\s+\w+;\s*\};/gm)) return;
      const types = [...text.matchAll(/\bdictionary\s+(\w+)\s*\{([^{}]*)\};/g)];
      if (!types.length || new Set(types.map((t) => t[1])).size !== types.length
        || types.length !== text.match(/\bdictionary\s+/g)?.length) return;
      for (const [, , body] of types) {
        const members = body.trim().split(";");
        if (members.pop() !== "") return;
        const names = members.map((field) => /\s+([a-zA-Z_]\w*)$/.exec(field.trim())?.[1]);
        if (names.some((name) => !name) || new Set(names).size !== names.length) return;
        fields += names.length;
      }
      count += types.length;
      const files = gnSources(data[directory(path) + "BUILD.gn"]);
      const filename = path.split("/").at(-1);
      if (files.filter((p) => p === filename).length !== 1 || files.includes(filename.replace(/\.webidl$/, ".idl"))) return;
    }
    return "Checked " + paths.length + " WebIDL " + (paths.length === 1 ? "file" : "files") +
      " for LF line endings, matching Browser interfaces and local GN source entries. Field names were unique within each dictionary (" +
      count + " total, " + fields + " fields). Generated types were not compared.";
  });
}

const packageVersion = rule("package-version", ["package.json", "snapcraft.yaml"], (data, version) => {
  const pkg = JSON.parse(data["package.json"]);
  const snap = unique(data["snapcraft.yaml"], /^version: (\d+\.\d+\.\d+)$/gm);
  if (pkg.name === "brave-core" && pkg.version === snap && "v" + snap === version) {
    return "The package and Snap manifests both specify " + snap + ", matching the release tag. No package was built.";
  }
});

function section(text, key) {
  const blocks = text.split(/\n(?=[\w-]+:)/).filter((part) => part.startsWith(key + ":\n"));
  return blocks.length === 1 ? blocks[0] : "";
}
const protobuf = rule("protobufjs", ["pnpm-workspace.yaml", "pnpm-lock.yaml"], (data) => {
  const lock = data["pnpm-lock.yaml"];
  const pin = unique(section(data["pnpm-workspace.yaml"], "overrides"), /^ {2}'protobufjs': '(\d+\.\d+\.\d+)'$/gm);
  if (!pin || pin !== unique(section(lock, "overrides"), /^ {2}protobufjs: (\S+)$/gm)) return;
  for (const key of ["packages", "snapshots"]) {
    if (unique(section(lock, key), /^ {2}protobufjs@([^:\n]+):/gm) !== pin) return;
  }
  const refs = [...section(lock, "snapshots").matchAll(/^ {6}protobufjs: (\S+)$/gm)];
  if (refs.length && refs.every((entry) => entry[1] === pin)) {
    return "The workspace override, lockfile package, snapshot and " + refs.length +
      " dependency references agree on protobufjs " + pin + ". No installation was performed.";
  }
});

const updater = rule("mac-updater", ["EXTRA_DEPS"], (data) => {
  const manifests = data.EXTRA_DEPS.split(/^ {4}'(?=src\/)/m).slice(1);
  const versions = [], hashes = new Set();
  for (const arch of ["universal", "x64", "arm64"]) {
    const key = arch === "universal" ? "src/brave/third_party/updater/mac" :
      "src/third_party/updater/chromium_mac_" + (arch === "x64" ? "amd64" : arch) + "/cipd/BraveUpdater_test.app";
    const entries = manifests.filter((block) => block.startsWith(key + "': {"));
    if (entries.length !== 1) return;
    const block = entries[0];
    const hash = unique(block, /^ +'sha256sum': '([a-f0-9]{64})',/gm);
    const file = unique(block, /^ +'object_name': '([^']+)',/gm);
    if (!hash || /^0+$/.test(hash) || !/^ +'size_bytes': [1-9]\d*,/m.test(block)) return;
    const info = arch === "universal" ? /^BraveUpdater-v(\d+\.\d+\.\d+)-mac-universal\.zip$/.exec(file)
      : /^BraveUpdater_test-\d+\.(\d+\.\d+\.\d+)-mac-(x64|arm64)-([0-9a-f]{12})\.zip$/.exec(file);
    if (!info || (arch !== "universal" && (info[2] !== arch || !hash.startsWith(info[3])))) return;
    versions.push(info[1]);
    hashes.add(hash);
  }
  if (hashes.size === 3 && new Set(versions).size === 1) {
    return "The Mac updater archive and both test entries specify " + versions[0] +
      " with distinct digest pins and positive sizes. No update or sleep cycle was run.";
  }
});

const adblock = "components/brave_shields/core/common/adblock/rs/";
const cargoLock = "third_party/rust/chromium_crates_io/Cargo.lock";
function rustVersion(readme) {
  return rule("adblock-version", [adblock + "Cargo.toml", adblock + "BUILD.gn", cargoLock, readme], (data) => {
    const version = unique(data[adblock + "Cargo.toml"], /^adblock = \{ version = "(\d+\.\d+\.\d+)",/gm);
    if (!version || version !== unique(data[cargoLock], /^\[\[package\]\]\nname = "adblock"\nversion = "([^"]+)"/gm)
      || version !== unique(data[readme], /^Version: (\S+)$/gm)) return;
    const folder = "third_party/rust/adblock/v" + version.split(".").slice(0, 2).join("_");
    if (readme === folder + "/README.chromium" && activeGn(data[adblock + "BUILD.gn"]).includes('"//brave/' + folder + ':lib"')) {
      return "Cargo, the lockfile and the vendor record agree on adblock " + version +
        " and GN references its version directory. This checks dependency selection only.";
    }
  });
}

const compiler = "chromium_src/tools/json_schema_compiler/web_idl_schema.py";
const option = rule("webidl-compiler-option", [compiler], (data) => {
  if (/^ {4}if HasExtendedAttribute\(self\.namespace, 'none_as_absent_optional'\):\n {8}result\['compiler_options'\]\['none_as_absent_optional'\] = True$/m.test(data[compiler])) {
    return "The WebIDL override maps none_as_absent_optional to the corresponding compiler option. The compiler was not run.";
  }
});

const blinkPatch = "patches/third_party-blink-renderer-platform-runtime_enabled_features.json5.patch";
const blinkRewrite = "rewrite/third_party/blink/renderer/platform/runtime_enabled_features.json5.yaml";
const blink = rule("blink-ime-rewrite", [blinkPatch, blinkRewrite], (data) => {
  if (/^ +name: "EditContextBeforeInputForIme",\n- +status: "stable",\n\+ +status: "test",$/m.test(data[blinkPatch])
    && data[blinkRewrite].includes("re_pattern: '(\\bname: \"EditContextBeforeInputForIme\",\\s+status: )\"stable\"'\n      replace: '\\1\"test\"'")) {
    return "The Blink rewrite and generated patch both change EditContextBeforeInputForIme from stable to test. This source check does not exercise an input method.";
  }
});

const keyPatch = "patches/components-permissions-request_type.cc.patch";
const keyRewrite = "rewrite/components/permissions/request_type.cc.yaml";
const keys = rule("permission-keys", [keyPatch, keyRewrite], (data) => {
  const patch = data[keyPatch].split(/^@@ /m).find((chunk) => chunk.includes("PermissionKeyForRequestType("));
  const rewrite = data[keyRewrite].split(/^ {2}- description:/m).find((chunk) => chunk.includes("PermissionKeyForRequestType\\("));
  if (!patch || !rewrite) return;
  const pairs = (text) => [...text.replace(/^\+/gm, "").matchAll(/^ +case permissions::RequestType::(\w+):\n +return "(\w+)";/gm)]
    .map((m) => m[1] + "=" + m[2]);
  const a = pairs(patch.split("\n").filter((line) => line.startsWith("+")).join("\n")), b = pairs(rewrite);
  if (a.length && a.length === new Set(a).size && a.join(",") === b.join(",")
    && !/#if/.test(patch + rewrite) && a.includes("kBraveEthereum=brave_ethereum")) {
    return "The rewrite and patch agree on " + a.length +
      " permission key mappings without a local conditional build guard. The wallet-disabled build remains untested.";
  }
});

const guards = [
  ["incognito_allowed_url.cc", "IsURLAllowedInIncognito"],
  ["safety_hub/password_status_check_service.cc", "PasswordStatusCheckService::GetPasswordCardData"],
].map(([path, name]) => ({
  patch: "patches/chrome-browser-ui-" + path.replaceAll("/", "-") + ".patch",
  rewrite: "rewrite/chrome/browser/ui/" + path + ".yaml",
  name,
}));
const hooks = rule("hook-targets", guards.flatMap(({ patch, rewrite }) => [patch, rewrite]), (data) => {
  for (const { patch, rewrite, name } of guards) {
    if (unique(data[rewrite], /^ {6}function_name: ([\w:]+)$/gm) !== name) return;
    const expected = unique(data[rewrite], /^ {4}count: (\d+)$/gm) ?? "1";
    const matches = data[patch].split("\n").filter((line) => line.startsWith(" ") && line.includes(" " + name + "("));
    if (matches.length !== Number(expected)) return;
  }
  return "The private-window and Safety Hub rewrite targets appear in the generated patches at the expected counts. Execution order is untested.";
});

const drawable = "android/java/brave-res/drawable/new_tab_takeover_disclosure_tooltip_background.xml";
const dimensions = "android/java/res/values/brave_dimens.xml";
const border = rule("tooltip-border", [drawable, dimensions], (data) => {
  const clean = (s) => s.replace(/<!--[\s\S]*?-->/g, "");
  const width = unique(clean(data[dimensions]), /<dimen name="new_tab_takeover_disclosure_tooltip_border_width">([1-9]\d*dp)<\/dimen>/g);
  if (width && /<stroke\s+android:width="@dimen\/new_tab_takeover_disclosure_tooltip_border_width"\s+android:color="@color\/divider_subtle"\s*\/>/.test(clean(data[drawable]))) {
    return "The Android tooltip stroke references a " + width + " width and the subtle divider color. Rendering was not checked.";
  }
});

const android = "android/java/org/chromium/chrome/browser/";
const oldExtra = rule("android-extra", [android + "BraveConstants.java", android + "app/BraveActivity.java"], (data) => {
  if (/class BraveConstants\b/.test(data[android + "BraveConstants.java"])
    && /class BraveActivity\b/.test(data[android + "app/BraveActivity.java"])
    && Object.values(data).every((value) => !/open_url/i.test(value))) {
    return "Neither BraveConstants nor BraveActivity contains the old open_url name. Android intent handling was not exercised.";
  }
});

function testSources(paths) {
  const file = directory(paths[0]) + "BUILD.gn";
  return rule("gn-tests", [file], (data) => {
    const sources = gnSources(data[file]);
    if (paths.every((path) => sources.includes(path.split("/").at(-1)))) {
      return "The local GN source lists include " + paths.length + " changed native test " +
        (paths.length === 1 ? "file" : "files") + ". Compilation and execution remain unverified.";
    }
  });
}

export function sourceRules(pr, hasCandidates = false) {
  const paths = pr.file_paths;
  const jobs = [...mobileRules(pr), ...iosRules(pr), ...nativeRules(pr), ...privacyRules(pr),
    ...servicesExtra(pr), ...uiExtra(pr), ...valuesRules(pr), ...androidExtra(pr)];
  const idls = paths.filter((path) => /^components\/(?:[\w-]+\/)+[\w-]+\.webidl$/.test(path));
  if (idls.length && idls.length <= 40) jobs.push(webidl(idls, paths.includes(".gitattributes")));
  for (const item of [packageVersion, protobuf, blink, keys, border, oldExtra, hooks]) {
    if (item.paths.every((path) => paths.includes(path))) jobs.push(item);
  }
  if (paths.includes(compiler) && paths.includes("patches/tools-json_schema_compiler-idl_schema.py.patch")) jobs.push(option);
  if (paths.includes("EXTRA_DEPS") && /\b(?:omaha|updater)\b/i.test(pr.title) && /\bmac\b/i.test(pr.title)) jobs.push(updater);
  const record = paths.find((p) => /^third_party\/rust\/adblock\/v\d+_\d+\/README\.chromium$/.test(p));
  if (record && paths.includes(adblock + "Cargo.toml") && paths.includes(cargoLock)) jobs.push(rustVersion(record));
  const tests = paths.filter((path) => /^(?:browser|components)\/(?:[\w-]+\/)+\w+_(?:browsertest|interactive_uitest)\.cc$/.test(path));
  if (!hasCandidates && tests.length && tests.every((path) => directory(path) === directory(tests[0])) && paths.includes(directory(tests[0]) + "BUILD.gn")) {
    jobs.push(testSources(tests));
  }
  return jobs;
}
