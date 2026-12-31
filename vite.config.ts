import { fileURLToPath, URL } from "node:url";
import { mkdirSync, writeFileSync } from "node:fs";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    {
      name: "bundled-package-list",
      apply: "build",
      writeBundle(_, bundle) {
        // Record the packages with rendered JS, including nested installs.
        // Keep the report outside dist so it is never shipped to the WebView.
        const packages = new Set<string>();
        for (const chunk of Object.values(bundle)) {
          if (chunk.type !== "chunk") continue;
          for (const [id, mod] of Object.entries(chunk.modules)) {
            if (!mod.renderedLength) continue;
            const path = id.replaceAll("\\", "/");
            const pkg = path.match(/(?:^|\/)(node_modules\/(?:.*\/node_modules\/)?(?:@[^/]+\/)?[^/]+)/);
            if (pkg) packages.add(pkg[1]);
          }
        }
        mkdirSync("build", { recursive: true });
        writeFileSync("build/frontend-packages.json", JSON.stringify([...packages].sort()));
      },
    },
  ],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  server: {
    host: "127.0.0.1",
    port: 1420,
    strictPort: true,
    watch: { ignored: ["**/src-tauri/**", "**/build/**", "**/outputs/**"] },
  },
  build: {
    target: "chrome111",
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: "react", test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
            { name: "motion", test: /node_modules[\\/](motion|motion-dom|motion-utils|framer-motion)[\\/]/ },
            { name: "controls", test: /node_modules[\\/](@radix-ui|radix-ui|@floating-ui)[\\/]/ },
          ],
        },
      },
    },
  },
  test: { include: ["tests/**/*.test.ts"] },
});
