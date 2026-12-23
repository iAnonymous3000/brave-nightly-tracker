// Vitest loads this configuration from the isolated runner. The only test
// transform maps Jest's module-mocking name to its Vitest equivalent so
// that the mock factories are hoisted before the modules under test.
export default {
  cacheDir: "/tmp/vite",
  resolve: {
    alias: [
      { find: /^(\$web-common\/api|\.\.\/state\/mock_context)$/, replacement: "/work/harness/events.mjs" },
      { find: "$web-common/mojomUtils", replacement: "/work/components/common/mojomUtils.ts" },
      { find: "$web-common/state_store", replacement: "/work/components/common/state_store.ts" },
      { find: "$web-common/debounce", replacement: "/work/components/common/debounce.ts" },
      { find: /^(\.\/page_handler|gen\/brave\/components\/ai_chat\/core\/common\/mojom\/leo_workspace\.mojom\.m\.js)$/, replacement: "/work/harness/remote.mjs" },
      { find: /^(\$web-common\/loadTimeData|\.\.\/\.\.\/shared\/lib\/external_wallet|\.\/(mojom|download|file_ops))$/, replacement: "/work/harness/bindings.mjs" },
    ],
  },
  plugins: [{
    name: "reviewed-views",
    enforce: "pre",
    resolveId(id, importer) {
      if (!importer) return;
      if (id === "../state/ai_chat_context" || id === "../state/conversation_context") {
        return importer.endsWith("/useCanStartNewConversation.ts") ? "/work/harness/conversations.mjs" : "/work/harness/events.mjs";
      }
      if (importer.includes("/brave_new_tab_page_refresh/state/")) {
        if (id === "./new_tab_page_proxy") return "\0backgrounds:proxy";
        if (id.endsWith("/ntp_background_images.mojom.m.js")) return "\0backgrounds:events";
        if (id === "./background_images/preloaded" || id.endsWith("/brave_new_tab_page.mojom.m.js")
          || id.endsWith("/brave_ads.mojom.m.js")) return "/work/harness/backgrounds.mjs";
      }
      if (!/\/(ai_chat\/resources\/page\/components\/(conversations_list|attachment_button_menu|header|full_page)|email_aliases\/resources|brave_recap)\//.test(importer)) return;
      if (importer.includes("/page/components/full_page/") && id === "../main") return "\0leo:header";
      if (importer.includes("/page/components/header/") && id === "@brave/nala/react/icon") return "\0view:Icon";
      if (id === "$web-common/uploadFile") return "\0attachments:picker";
      const view = "/work/harness/presentation.mjs";
      if (/\/brave_recap\//.test(importer)) {
        if (id === "../open_tab" || id === "../share_card") return "\0recap:" + id;
        if (id === "../strings" || id === "$web-common/scoped_css"
          || /^\.\/(intro_slide|panels|stat_slide|dot_matrix|share_slide)\.style$/.test(id)) return view;
        if (id.startsWith("../images/") && id.endsWith(".webp")) return "\0recap:asset";
      }
      if (/^\.\.\/\.\.\/state\/(mock_context|ai_chat_context|active_chat_context|conversation_context)$/.test(id)
        || id === "../../../common/mojom") return "/work/harness/conversations.mjs";
      if (id === "$web-common/locale" || id === "$web-common/useRoute"
        || id === "@brave/nala/tokens/css/variables" || id === "./email_alias_limit_reached"
        || id === "gen/brave/components/email_aliases/email_aliases.mojom-webui.js"
        || id === "$test-utils/disable_custom_elements" || id === "./strings") return view;
      const adapters = {
        "./style.module.scss": "styles",
        "$web-common/classnames": "classnames",
        "styled-components": "styled",
        "./styles/Col": "container",
        "./styles/Row": "container",
        "./styles/Description": "container",
        "@brave/nala/react/button": "Button",
        "@brave/nala/react/label": "Wrapper",
        "../feature_button_menu": "Wrapper",
        "@brave/nala/react/input": "Input",
        "@brave/nala/react/icon": "Wrapper",
        "@brave/nala/react/alert": "Wrapper",
        "@brave/nala/react/buttonMenu": "Wrapper",
        "@brave/nala/react/dialog": "Wrapper",
        "@brave/nala/react/tooltip": "Tooltip",
        "@brave/nala/react/progressRing": "Wrapper",
      };
      if (Object.hasOwn(adapters, id)) return "\0view:" + adapters[id];
    },
    load(id) {
      // These are dependencies that the upstream suite mocks before use.
      // Mount the actual header without the unrelated body of the chat.
      if (id === "\0leo:header") return 'export { ConversationHeader as default } from "/work/components/ai_chat/resources/page/components/header/index.tsx"';
      if (id === "\0attachments:picker") return 'export function pickFiles() { throw new Error("Unexpected file picker"); }';
      if (id === "\0backgrounds:proxy") return 'export const NewTabPageProxy = { getInstance() { throw new Error("Unexpected new tab proxy"); } }';
      if (id === "\0backgrounds:events") return 'export const SponsoredContentAdEventHandler = { getRemote() { throw new Error("Unexpected ad event"); } }';
      if (id === "\0recap:../open_tab") return 'export function openTab() { throw new Error("Unexpected navigation"); }';
      if (id === "\0recap:../share_card") return 'export function renderShareCard() { throw new Error("Unexpected drawing"); }';
      if (id === "\0recap:asset") return 'export default "test-file-stub"';
      if (id.startsWith("\0view:")) return 'export { ' + id.slice(6) + ' as default } from "/work/harness/presentation.mjs"';
    },
  }, {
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
      if (/\.test\.tsx?$/.test(id) && code.includes("jest.mock(")) {
        return code.replaceAll("jest.mock(", "vi.mock(");
      }
    },
  }],
  test: {
    globals: true, environment: "jsdom", setupFiles: ["./harness/setup.mjs"],
    cache: false, maxWorkers: 1, include: ["components/**/*.test.ts", "components/**/*.test.tsx", "browser/**/*.test.ts", "browser/**/*.test.tsx"],
  },
};
