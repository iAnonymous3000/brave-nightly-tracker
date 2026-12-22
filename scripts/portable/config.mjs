// Vitest loads this configuration from the isolated runner. The only test
// transform maps Jest's module-mocking name to its Vitest equivalent so
// that the mock factories are hoisted before the modules under test.
export default {
  cacheDir: "/tmp/vite",
  resolve: {
    alias: [
      { find: /^(\$web-common\/api|\.\.\/state\/(mock_context|ai_chat_context))$/, replacement: "/work/harness/events.mjs" },
      { find: "$web-common/mojomUtils", replacement: "/work/components/common/mojomUtils.ts" },
      { find: /^(\.\/page_handler|gen\/brave\/components\/ai_chat\/core\/common\/mojom\/leo_workspace\.mojom\.m\.js)$/, replacement: "/work/harness/remote.mjs" },
      { find: /^(\$web-common\/loadTimeData|\.\.\/\.\.\/shared\/lib\/external_wallet|\.\/(mojom|download|file_ops))$/, replacement: "/work/harness/bindings.mjs" },
    ],
  },
  plugins: [{
    name: "wallet-link-fixtures",
    enforce: "pre",
    resolveId(id, importer) {
      if (importer && /\/brave_wallet_ui\/utils\/block-explorer-utils(\.test)?\.ts$/.test(importer)) {
        if (id === "./amount") return "\0unused-amount";
        if (["$wallet/constants/types", "$wallet/common/constants/mocks", "$web-common/locale",
          "../common/async/bridge"].includes(id)) return "/work/harness/wallet.mjs";
      }
      if (id === "$web-common/locale") return "/work/harness/bindings.mjs";
    },
    load(id) {
      if (id === "\0unused-amount") return 'export default () => { throw new Error("Unexpected amount conversion"); }';
    },
  }, {
    name: "upstream-jest-mocks",
    enforce: "pre",
    transform(code, id) {
      if (id.endsWith(".test.ts") && code.includes("jest.mock(")) {
        return code.replaceAll("jest.mock(", "vi.mock(");
      }
    },
  }],
  test: {
    globals: true, environment: "jsdom", setupFiles: ["./harness/setup.mjs"],
    cache: false, maxWorkers: 1, include: ["components/**/*.test.ts", "components/**/*.test.tsx", "browser/**/*.test.ts"],
  },
};
