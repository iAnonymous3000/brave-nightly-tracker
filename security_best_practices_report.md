# Security Best Practices Report

## Executive Summary

Security review completed for the Brave Nightly Change Tracker on March 26, 2026.

Confirmed findings:

- 1 high-severity application issue
- 2 moderate-severity issues
- 1 low-severity defense-in-depth issue

All confirmed repo-level issues found during this review were fixed. The dependency audit is now clean (`npm audit` reports `0` vulnerabilities), and the full test/build flow still passes.

Follow-up hardening added after the initial review:

- ESLint is part of the default project check.
- `scripts/security-check.mjs` blocks common dangerous DOM APIs and accidental GitHub token persistence patterns.
- CI and Pages deployment now run the full project check instead of only testing/building selected steps.

## High Severity

### SEC-001: GitHub personal access token was persisted in browser storage

- Severity: High
- Status: Fixed
- Location: `src/BraveNightlyTracker.jsx:132-145`, `src/BraveNightlyTracker.jsx:850-900`, `src/BraveNightlyTracker.jsx:1174-1206`
- Evidence:
  - Settings were previously loaded from persisted settings and a dedicated `githubToken` storage key.
  - Token save/clear flows are now constrained to session-only state and explicitly remove the legacy storage key.
- Impact:
  - A GitHub PAT stored in `localStorage` or equivalent app storage can be recovered by any successful XSS payload, compromised extension, or local browser storage access.
  - Because the PAT authenticates directly to the GitHub API, token theft could expose private repository data or permit API actions within the token's scope.
- Fix:
  - Stopped persisting the GitHub token in settings storage.
  - Added legacy token scrubbing on startup.
  - Kept the token only in current-tab memory.
  - Updated UI copy to accurately describe the new session-only behavior.
- Mitigation:
  - Continue using least-privilege GitHub PAT scopes.
  - Prefer a backend/BFF or GitHub OAuth/device flow if long-lived authenticated access is needed.
- False positive notes:
  - Even after this fix, any token entered into a browser-delivered app remains exposed to active-session XSS or hostile extensions. This is reduced risk, not perfect secret handling.

## Moderate Severity

### SEC-002: Browser hardening headers were absent in the static entrypoint

- Severity: Moderate
- Status: Fixed in-app, verify at hosting layer
- Location: `index.html:6-10`
- Evidence:
  - The app now defines a restrictive meta-delivered CSP and a `strict-origin-when-cross-origin` referrer policy.
  - Before this change, the static entrypoint had no visible CSP or referrer policy.
- Impact:
  - Without CSP, any future DOM injection bug has fewer browser-enforced limits.
  - Without a clear referrer policy, outbound requests and links can leak more URL context than necessary.
- Fix:
  - Added a meta CSP that restricts scripts to self, disallows plugin/object content, limits network connections, and only allows the external Google Fonts/GitHub API origins actually used by the app.
  - Added a referrer policy meta tag.
- Mitigation:
  - Set stronger response headers at the hosting edge when deploying publicly.
  - If public deployment is expected, prefer a header-delivered CSP so `frame-ancestors`, `sandbox`, and reporting can be enforced.
- False positive notes:
  - Meta CSP cannot enforce every directive that a response header can. Runtime/edge verification is still required for complete header posture.

### SEC-003: Dependabot-relevant vulnerabilities in Vite/Vitest toolchain

- Severity: Moderate
- Status: Fixed
- Location: `package.json:18-23`, `package-lock.json`
- Evidence:
  - Initial audit findings affected `vite`, `vitest`, `vite-node`, `@vitest/mocker`, and transitive `esbuild`.
  - Current dev dependency versions are `vite ^6.4.1` and `vitest ^3.2.4`.
  - Final `npm audit --json` result reports zero vulnerabilities.
- Impact:
  - Vulnerable dev tooling can expose local development servers or CI environments to known issues and increases supply-chain risk.
- Fix:
  - Upgraded the vulnerable Vite/Vitest chain and refreshed the lockfile.
- Mitigation:
  - Keep Dependabot enabled and merge future security updates promptly.
  - Periodically rerun `npm audit` and CI verification together.
- False positive notes:
  - These findings were genuine and confirmed by audit output, not speculative version staleness.

## Low Severity

### SEC-004: External PR links lacked explicit `noopener`

- Severity: Low
- Status: Fixed
- Location: `src/BraveNightlyTracker.jsx:539-543`
- Evidence:
  - External PR links now use `rel="noopener noreferrer"` with `target="_blank"`.
- Impact:
  - Without `noopener`, a newly opened page can retain a `window.opener` relationship in some contexts.
- Fix:
  - Added explicit `noopener` alongside `noreferrer`.
- Mitigation:
  - Keep this combination for all future untrusted external links opened in a new tab.
- False positive notes:
  - Modern browsers often make `noreferrer` sufficient in practice, but explicit `noopener` is the safer and clearer baseline.

## Additional Review Notes

Searched for common frontend security hazards and did not find evidence of:

- `dangerouslySetInnerHTML`
- `innerHTML` / `document.write`
- `eval` / `new Function`
- client-bundled runtime secrets
- `postMessage` trust-boundary handling
- service worker or PWA-specific security concerns

The experimental Anthropic classifier module remains present in `src/lib/classifier.js`, but it is not wired into the main UI flow described in the README and was not identified as an active exploit path in this app.

## Verification

Executed successfully after fixes:

- `npm run lint`
- `npm run security:check`
- `npm test`
- `npm run build`
- `npm audit --json`

Observed final audit state:

- total vulnerabilities: `0`
- high: `0`
- moderate: `0`
- low: `0`
- critical: `0`

## Residual Risks

These are not code regressions, but they still matter operationally:

- Any PAT entered into a browser app is only as safe as the active session. A backend proxy or OAuth flow is the stronger long-term design.
- The repo cannot prove response-header protections supplied by GitHub Pages, a CDN, or another host. Verify deployed headers separately if this will be public-facing.
