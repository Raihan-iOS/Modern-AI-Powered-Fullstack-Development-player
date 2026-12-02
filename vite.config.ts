import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"
import { googleHlsRelay } from "./server/google-hls"

export default defineConfig({ base: "./", plugins: [react(), googleHlsRelay()] })
