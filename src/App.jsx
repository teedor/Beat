import { useState } from "react";
import BeatSync from "./BeatSync";
import Visualizer from "./Visualizer";

export default function App() {
  const [tab, setTab] = useState("sync"); // sync | visualizer

  const S = {
    app: {
      minHeight: "100vh",
      background: "#0a0a0f",
      color: "#e0e0e8",
      fontFamily: "'JetBrains Mono', 'SF Mono', 'Fira Code', monospace",
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      padding: "20px 16px",
      boxSizing: "border-box",
    },
    title: {
      fontSize: "28px",
      fontWeight: 800,
      letterSpacing: "6px",
      textTransform: "uppercase",
      background: "linear-gradient(135deg, #ff2d55, #bf5af2, #5e5ce6)",
      WebkitBackgroundClip: "text",
      WebkitTextFillColor: "transparent",
      marginBottom: "4px",
      cursor: "default",
    },
    subtitle: {
      fontSize: "11px",
      letterSpacing: "4px",
      color: "#666",
      textTransform: "uppercase",
      marginBottom: "20px",
    },
    tabBar: {
      display: "flex",
      gap: "4px",
      background: "#0d0d15",
      border: "1px solid #1e1e30",
      borderRadius: "10px",
      padding: "4px",
      marginBottom: "24px",
    },
    tab: (active) => ({
      background: active
        ? "linear-gradient(135deg, #1e1e35, #1a1a2e)"
        : "transparent",
      border: active ? "1px solid #2a2a50" : "1px solid transparent",
      color: active ? "#bf5af2" : "#555",
      borderRadius: "8px",
      padding: "8px 24px",
      fontSize: "11px",
      fontFamily: "inherit",
      letterSpacing: "2px",
      cursor: "pointer",
      textTransform: "uppercase",
      transition: "all 0.2s",
    }),
    content: {
      width: "100%",
    },
  };

  return (
    <div style={S.app}>
      <div style={S.title}>BEAT SYNC</div>
      <div style={S.subtitle}>
        {tab === "sync" ? "Video × Audio Tempo Lock" : "Reactive Audio Visuals"}
      </div>

      <div style={S.tabBar}>
        <button style={S.tab(tab === "sync")} onClick={() => setTab("sync")}>
          Sync
        </button>
        <button
          style={S.tab(tab === "visualizer")}
          onClick={() => setTab("visualizer")}
        >
          Visualizer
        </button>
      </div>

      <div style={S.content}>
        {tab === "sync" && <BeatSync />}
        {tab === "visualizer" && <Visualizer />}
      </div>
    </div>
  );
}
