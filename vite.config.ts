import path from "path"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"
import gameBuildOutput from "./scripts/build-output"
import { createRuntime, apiPlugin } from "./server/http.mjs"

export default defineConfig(async ({ command }) => {
  const plugins = [react(), gameBuildOutput()]
  if (command === 'serve') {
    const { core, runtime } = await createRuntime(process.env.AI_COMMONS_DATA || path.resolve(__dirname, "./data"))
    plugins.push(apiPlugin(core, runtime))
  }
  return {
    base: '/',
    clearScreen: false,
    plugins,
    server: { fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/data/**', '**/.commons-key', '**/commons-db.json*'] }, host: process.env.HOST || '127.0.0.1', port: 7100 },
    preview: { host: process.env.HOST || '127.0.0.1', port: 7100 },
    resolve: { alias: { "@": path.resolve(__dirname, "./src") } },
  }
})
