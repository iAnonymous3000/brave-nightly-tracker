import React from "react";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/app.css";

/**
 * Last-resort shell. It shares the app's tokens so a crash still looks like
 * this product, and it imports the stylesheets itself in case the boundary is
 * what rendered instead of the tracker.
 */
export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, errorInfo) {
    console.error("Uncaught application error:", error, errorInfo);
  }

  render() {
    if (!this.state.error) return this.props.children;

    return (
      <div className="shell crashshell">
        <div className="crashcard" role="alert">
          <div className="eyebrow" style={{ color: "var(--danger)" }}>Tracker error</div>
          <h1 className="crashcard__title">The app hit an unexpected error</h1>
          <p className="crashcard__body">
            Reload the page to recover. Your queue, stars, and reviewed state are stored locally and
            are not lost. If it keeps happening, open DevTools and capture the console error so the
            failing render path can be traced.
          </p>
          <pre className="crashcard__detail">{this.state.error.message || "Unknown error"}</pre>
          <button
            type="button"
            className="btn btn--primary"
            onClick={() => window.location.reload()}
            style={{ marginTop: "var(--s-4)" }}
          >
            Reload the tracker
          </button>
        </div>
      </div>
    );
  }
}
