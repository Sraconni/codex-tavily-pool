import { createRoot } from "react-dom/client";
import { isTauri } from "@tauri-apps/api/core";
import { App } from "./App";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  isTauri() ? (
    <App />
  ) : (
    <main className="unavailable">
      <strong>codex-tavily-pool</strong>
      <p>请从 Windows 桌面应用打开管理器。网页无法访问本地密钥库。</p>
      <p lang="en">Open the Windows desktop app to access your local key vault.</p>
    </main>
  ),
);
