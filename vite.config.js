import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The browser build intentionally limits `connect-src` to GitHub and local dev.
const CSP_PLACEHOLDER = "__CSP_CONTENT__";
const DEV_CSP = "default-src 'self'; script-src 'self' 'unsafe-inline'; base-uri 'self'; object-src 'none'; form-action 'self'; frame-src 'none'; img-src 'self' data:; font-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' https://api.github.com https://raw.githubusercontent.com/iAnonymous3000/brave-nightly-tracker/scan-data/data/queue-snapshot.json https://raw.githubusercontent.com/iAnonymous3000/brave-nightly-tracker/scan-data/data/verification-history.json https://raw.githubusercontent.com/iAnonymous3000/brave-nightly-tracker/scan-data/data/native-evidence.json https://raw.githubusercontent.com/iAnonymous3000/brave-nightly-tracker/scan-data/data/platforms/macOS.json https://raw.githubusercontent.com/iAnonymous3000/brave-nightly-tracker/scan-data/data/platforms/Windows.json ws://localhost:5173 ws://127.0.0.1:5173;";
const PROD_CSP = "default-src 'self'; script-src 'self'; base-uri 'self'; object-src 'none'; form-action 'self'; frame-src 'none'; img-src 'self' data:; font-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' https://api.github.com https://raw.githubusercontent.com/iAnonymous3000/brave-nightly-tracker/scan-data/data/queue-snapshot.json https://raw.githubusercontent.com/iAnonymous3000/brave-nightly-tracker/scan-data/data/verification-history.json https://raw.githubusercontent.com/iAnonymous3000/brave-nightly-tracker/scan-data/data/native-evidence.json https://raw.githubusercontent.com/iAnonymous3000/brave-nightly-tracker/scan-data/data/platforms/macOS.json https://raw.githubusercontent.com/iAnonymous3000/brave-nightly-tracker/scan-data/data/platforms/Windows.json;";

export default defineConfig(({ command }) => ({
  base: "./",
  plugins: [
    react(),
    {
      name: "inject-csp-meta",
      transformIndexHtml(html) {
        const csp = command === "serve" ? DEV_CSP : PROD_CSP;
        return html.replace(CSP_PLACEHOLDER, csp).replace(DEV_CSP, csp);
      },
    },
  ],
  server: {
    host: "localhost",
    port: 5173,
  },
  preview: {
    host: "localhost",
    port: 4173,
  },
  test: {
    environment: "jsdom",
    globals: true,
    include: ["src/**/*.test.{js,jsx}"],
  },
}));
