import { defineConfig } from "vite";
import path from "node:path";

export default defineConfig({
  // GitHub Pages serves this project under /exegesis/ rather than domain root.
  base: "/exegesis/",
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
      "@ecology": path.resolve(__dirname, "src/ecology"),
      "@cosmos": path.resolve(__dirname, "src/cosmos"),
      "@chemistry": path.resolve(__dirname, "src/chemistry"),
      "@planet": path.resolve(__dirname, "src/planet"),
      "@atmosphere": path.resolve(__dirname, "src/atmosphere"),
    },
  },
  server: {
    host: true,
  },
});
