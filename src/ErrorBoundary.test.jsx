import React from "react";
import { act } from "react";
import ReactDOM from "react-dom/client";
import ErrorBoundary from "./ErrorBoundary.jsx";

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function Crash() {
  throw new Error("Boom");
}

describe("ErrorBoundary", () => {
  let container;
  let root;
  let consoleError;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = ReactDOM.createRoot(container);
    consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(async () => {
    await act(async () => { root.unmount(); });
    container.remove();
    consoleError.mockRestore();
  });

  test("renders a fallback UI when a child throws", async () => {
    await act(async () => {
      root.render(
        <ErrorBoundary>
          <Crash />
        </ErrorBoundary>
      );
    });

    expect(container.textContent).toContain("The app hit an unexpected error");
    expect(container.textContent).toContain("Boom");
  });
});
