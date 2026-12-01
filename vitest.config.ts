import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(__dirname) } },
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    // Tests share one Firestore emulator database.
    fileParallelism: false,
    testTimeout: 20_000,
  },
});
