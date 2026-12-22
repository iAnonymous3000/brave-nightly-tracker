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
      { find: /^(\$web-common\/(locale|loadTimeData)|\.\.\/\.\.\/shared\/lib\/external_wallet|\.\/(mojom|download|file_ops))$/, replacement: "/work/harness/bindings.mjs" },
    ],
  },
  plugins: [{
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
