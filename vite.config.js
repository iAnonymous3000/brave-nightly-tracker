import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// `src/lib/classifier.js` is kept for experimental server-side integrations.
// The browser build intentionally limits `connect-src` to GitHub and local dev.
const DEV_CSP = "default-src 'self'; script-src 'self' 'unsafe-inline'; base-uri 'self'; object-src 'none'; form-action 'self'; frame-src 'none'; img-src 'self' data: https:; font-src 'self' https://fonts.gstatic.com data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; connect-src 'self' https://api.github.com ws://localhost:5173 ws://127.0.0.1:5173;";
const PROD_CSP = "default-src 'self'; script-src 'self'; base-uri 'self'; object-src 'none'; form-action 'self'; frame-src 'none'; img-src 'self' data: https:; font-src 'self' https://fonts.gstatic.com data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; connect-src 'self' https://api.github.com;";

export default defineConfig(({ command }) => ({
  base: "./",
  plugins: [
    react(),
    {
      name: "inject-csp-meta",
      transformIndexHtml(html) {
        const csp = command === "serve" ? DEV_CSP : PROD_CSP;
        return html.replace("__CSP_CONTENT__", csp);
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
