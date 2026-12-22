import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  define: {
    __STANDALONE_HTML__: "false",
  },
});
