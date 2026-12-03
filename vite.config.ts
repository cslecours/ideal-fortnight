import { resolve } from "node:path"
import { defineConfig } from "vite"

// https://vitejs.dev/config/
export default defineConfig({
  esbuild: {
    sourcemap: true,
  },
  build: {
    target: "esnext",
    lib: {
      entry: resolve(import.meta.dirname, "src/lib/index.ts"),
      formats: ["es"],
      fileName: "index",
    },
    rollupOptions: {
      external: ["rxjs", "rxjs/operators", "@xmldom/xmldom", "node:crypto"],
    },
  },
})
