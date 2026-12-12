import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv } from "vite";
import { fileURLToPath } from "node:url";

export default defineConfig(({ mode }) => {
  const rootEnv = fileURLToPath(new URL("../", import.meta.url));
  const env = loadEnv(mode, rootEnv, "CROWDOS_");
  const proxy = {
    "/api": env.CROWDOS_API_TARGET ?? "http://127.0.0.1:8000",
  };
  return {
    plugins: [react(), tailwindcss()],
    server: { proxy, strictPort: true },
    preview: { proxy, strictPort: true },
  };
});
