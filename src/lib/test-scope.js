// Suggest a check, never an availability verdict. Only choose among fixed
// descriptions. PR text cannot supply instructions, URLs, flags or test data.
const scope = (group, description) => ({ group, description });
const strings = (list) => Array.isArray(list) ? list.filter((s) => typeof s === "string") : [];

// File names identify possible regression fixtures only. A changed test
// may have been removed and its presence cannot establish a passing run.
// Validate archived reports with the exact path selection used at the time.
const originalTest = /(?:_test|_browsertest|_unittest|_uitest|Tests?|\.test|\.spec)\.(?:cc|java|kt|swift|tsx?|jsx?|mm|py)$/;
const additionalTest = /(?:_(?:browser|unit|ui|interactive_ui_)?tests?(?:_(?:win|mac|linux|android|ios))?|TestCase)\.(?:cc|java|kt|swift|tsx?|jsx?|mm|py)$/;
function testPath(path, schema = 2) {
  return path.length <= 300
    && path.split("/").every((part) => /^[a-zA-Z0-9_][a-zA-Z0-9._-]*$/.test(part))
    && (originalTest.test(path) || (schema === 2 && additionalTest.test(path)));
}

// A normal scan reads up to two pages. Historical repairs can span thousands
// of files, so reserve space for late test files when sampling those changes.
export const MAX_STORED_PATHS = 200;
export function retainedFilePaths(files) {
  const paths = files.map((file) => file.filename);
  if (paths.length <= MAX_STORED_PATHS) return paths;
  return [...paths.slice(0, 40), ...paths.slice(40).filter((path) => testPath(path))].slice(0, MAX_STORED_PATHS);
}

export function allTestPaths(pr, schema = 2) {
  return [...new Set(strings(pr?.file_paths).filter((path) => testPath(path, schema)))].sort();
}

export function changedTestPaths(pr) {
  return allTestPaths(pr).slice(0, 3);
}

export function untestedScope(pr) {
  const title = typeof pr?.title === "string" ? pr.title : "";
  const paths = strings(pr?.file_paths);
  const files = paths.length ? paths : strings(pr?.key_paths);
  const hints = [title, ...strings(pr?.labels), ...files].join(" ");
  const mentions = (pattern) => pattern.test(title);
  const complete = paths.length > 0 && !pr.files_truncated && pr.file_evidence_complete !== false
    && pr.changed_files_count === paths.length && new Set(paths).size === paths.length;
  const all = (pattern) => complete && paths.every((path) => pattern.test(path));
  const internal = (text) => scope("Browser internals", text);
  const data = (text) => scope("Service or data", text);
  const desktop = (text) => scope("Desktop interaction", text);

  if (mentions(/\b(?:webidl|idl schema|mojo interface)\b/i)) {
    return internal("Exercise a caller of the changed interface and check the returned fields in a component test.");
  }
  if (mentions(/\b(?:componentisation|plaster|toolchains?|python(?:path)?|recipes|jest|build rule|cipd|move widevine signer|namespace|build windows installers|upgrade from chromium|packed_resources|branch migration|protobufjs)\b|^\[(?:node|bots|perf)\]/i)
    || all(/^(?:build|tools|infra|script|\.github)\/|\/BUILD\.gn$/)) {
    return internal("Build the affected target and run its regression checks. Compare the output with the previous revision.");
  }
  if (mentions(/\b(?:l10n|translations?)\b/i)) {
    if (mentions(/\bios\b/i)) return scope("iOS", "Check the translated screen on iOS with a changed locale and a narrow display.");
    return data("Switch a test profile to an affected locale and check the updated text in its original screen.");
  }

  // A shared patch may touch several platforms. Prefer a named target or a
  // consistent path signal over a single mobile file in a mixed change.
  const ios = mentions(/\b(?:ios|iphone|ipad)\b/i) || all(/(?:^|\/)ios\//i);
  const android = mentions(/\bandroid\b/i) || all(/(?:^|\/)android\/|_android\./i);
  if (ios && !android) {
    if (mentions(/wallet/i)) return scope("iOS", "Check the iOS Wallet flow with a disposable, unfunded test wallet. Never use a personal recovery phrase.");
    if (mentions(/voiceover|voice over/i)) return scope("iOS", "Use VoiceOver on an iOS test device and check focus and dismissal on the changed screen.");
    return scope("iOS", "Run the affected flow on an iOS test device or simulator and compare its behavior with the previous build.");
  }
  if (android && !ios) {
    if (mentions(/password|sync/i)) return scope("Android", "Use a fresh Android profile with dummy logins and verify the saved records before and after the change.");
    if (mentions(/codehealth|code health|unused/i)) return scope("Android", "Run Android regression tests for the affected component and check behavior after recreating the activity.");
    if (/wallet/i.test(hints)) return scope("Android", "Check the Android Wallet flow in a fresh profile using test data and no funds.");
    if (mentions(/extensions?/i)) return scope("Android", "Exercise the Android extension controls with a local test extension and check the result on a phone-sized screen.");
    return scope("Android", "Reproduce the affected flow on an Android test device or emulator and compare with the previous build.");
  }
  const win = mentions(/\b(?:Windows|win32)\b/) || all(/(?:^|\/)win\/|_win\./);
  const mac = mentions(/\b(?:Mac|macOS|OS X)\b/) || all(/(?:^|\/)mac\/|_mac\./);
  if (win || mac) {
    if (/brave_vpn|\bvpn\b/i.test(hints) && win && !mac) return scope("Native desktop", "Check the Windows VPN component with a simulated helper and network in an isolated test environment.");
    const os = win && mac ? "Windows and macOS" : win ? "Windows" : "macOS";
    return scope("Native desktop", `Exercise the OS integration on ${os} in an isolated test environment and compare the result across builds.`);
  }

  if (/\bwallet\b|brave_wallet|crypto_wallet|\b(?:zcash|polkadot)\b/i.test(hints)) {
    if (mentions(/card|funds/i)) return scope("Wallet", "Use a mock card account to inspect the Wallet screen without starting a payment or moving funds.");
    if (mentions(/disabled|policy/i)) return scope("Wallet", "Compare Wallet enabled and disabled in disposable profiles and check the affected control or permission.");
    return scope("Wallet", "Use an unfunded test wallet with simulated requests. Inspect the relevant UI or validation result without sending funds.");
  }
  if (/\bsync\b|brave_sync/i.test(hints)) {
    return scope("Accounts and sync", "Check how a synthetic record moves between two test profiles, including after restart.");
  }
  if (/^account:|brave_account|email[ _-]aliases/i.test(hints)) {
    return scope("Accounts and sync", "Use a test identity or mock account service to check the affected account state and error handling.");
  }
  if (/\bp3a\b/i.test(title)) return data("Use synthetic events with reporting disabled and inspect the local metric counts.");
  if (/\bads\b|brave_ads|brave_rewards/i.test(hints)) {
    return data("Replay synthetic events and inspect the local result with reporting disabled. Keep real purchases and ad traffic out of the test.");
  }
  if (/brave[ _]news/i.test(hints)) return data("Load a controlled News feed in a test profile and inspect the affected feed or customization view.");
  if (/ai[ _]chat/i.test(hints)) {
    if (mentions(/\b(?:pdf|files?)(?:\b|_)/i)) return data("Use a harmless sample document and a mock model to check the file handling without uploading personal data.");
    return data("Exercise the conversation with a scripted model response and check the resulting state in a temporary profile.");
  }
  if (/\bvpn\b|brave_vpn/i.test(hints)) return data("Check the VPN component against a test helper without changing the host network.");
  if (mentions(/Web Share|CopyCleanLinkFromJs/i)) {
    return desktop("Use a synthetic URL covered by the clean-link policy. Compare the clipboard or mock share target with a URL outside that policy.");
  }
  if (mentions(/Peek per tab/i)) {
    return desktop("Open two local pages with separate Peeks. Switch tabs and verify each Peek retains its own page, then move a tab to a new window.");
  }
  if (mentions(/WebPanel/i)) {
    return desktop("Open a built-in page in a side panel from a fresh desktop profile. Check that its tab exists before navigation and simulate a failed navigation.");
  }
  if (mentions(/Recap.*share text/i)) {
    return desktop("Load a test Recap with synthetic activity and inspect the generated share text and download link without sharing it.");
  }
  if (mentions(/redirect|cookie|proxy|circuit key|\btor\b|shields|scriptlet|malicious extension|adblock|de-amp/i)) {
    return internal("Run a focused browser regression test against local fixtures and inspect the resulting request or policy decision.");
  }
  if (mentions(/\b(?:tabs?|panel|webpanel|sidebar|toolbar|settings|layout|button|dialog|shortcut|menu|downloads?|desktop|peek|recap|copy clean|web share|tabcycling)\b/i)
    || files.some((path) => /^browser\/(?:ui\/views|resources)\//.test(path))) {
    return desktop("Exercise the changed control in a fresh desktop profile and compare the visible result before and after the interaction.");
  }
  if (all(/\.(?:cc|h|mm|rs|gn|mojom|patch|yaml)$/)) {
    return internal("Identify the affected caller and check its result with a focused component or browser regression test.");
  }
  return scope("Test design", "Identify the affected surface and a reproducible expected result before choosing a runtime check.");
}
