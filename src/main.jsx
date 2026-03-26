import React from "react";
import ReactDOM from "react-dom/client";
import BraveNightlyTracker from "./BraveNightlyTracker.jsx";
import ErrorBoundary from "./ErrorBoundary.jsx";

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <ErrorBoundary>
      <BraveNightlyTracker />
    </ErrorBoundary>
  </React.StrictMode>
);
