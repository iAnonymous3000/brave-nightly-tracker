import React from "react";

const fallbackShellStyle = {
  minHeight: "100vh",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  padding: "32px 20px",
  background: "#08090c",
  color: "#d4d4da",
  fontFamily: "'Outfit', sans-serif",
};

const fallbackCardStyle = {
  width: "min(100%, 560px)",
  padding: "24px 22px",
  borderRadius: 16,
  border: "1px solid #2b1a1a",
  background: "linear-gradient(180deg, #140d0d 0%, #0b0c11 100%)",
  boxShadow: "0 16px 48px rgba(0, 0, 0, 0.28)",
};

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
      <div style={fallbackShellStyle}>
        <div style={fallbackCardStyle} role="alert">
          <div style={{
            marginBottom: 10,
            color: "#ff9b85",
            fontSize: 11,
            fontWeight: 700,
            letterSpacing: "0.08em",
            textTransform: "uppercase",
            fontFamily: "'JetBrains Mono', monospace",
          }}>
            tracker error
          </div>
          <h1 style={{ margin: "0 0 8px", fontSize: 22, color: "#fff" }}>
            The app hit an unexpected error
          </h1>
          <p style={{
            margin: "0 0 14px",
            lineHeight: 1.6,
            color: "#b7b7c1",
          }}>
            Reload the page to recover. If this keeps happening, open DevTools and capture the console error so we can trace the failing render path.
          </p>
          <pre style={{
            margin: 0,
            padding: "12px 14px",
            borderRadius: 12,
            background: "#090a0f",
            border: "1px solid #1a1b22",
            color: "#ffcfba",
            overflowX: "auto",
            whiteSpace: "pre-wrap",
            fontSize: 12,
            fontFamily: "'JetBrains Mono', monospace",
          }}>
            {this.state.error.message || "Unknown error"}
          </pre>
        </div>
      </div>
    );
  }
}
