import { defineConfig } from "vite";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "@ias": path.resolve(__dirname, "src/ias"),
      "@biology": path.resolve(__dirname, "src/biology"),
      "@caf": path.resolve(__dirname, "src/caf"),
      "@language": path.resolve(__dirname, "src/language"),
      "@npc": path.resolve(__dirname, "src/npc"),
      "@knot": path.resolve(__dirname, "src/knot"),
      "@world": path.resolve(__dirname, "src/world"),
      "@sim": path.resolve(__dirname, "src/sim"),
      "@core": path.resolve(__dirname, "src/core"),
    },
  },
  server: {
    host: true,
  },
});
