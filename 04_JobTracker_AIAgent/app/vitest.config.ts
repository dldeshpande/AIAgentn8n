import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    fileParallelism: false,
    env: {
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgres://pathwise_app:app_dev@localhost:5432/pathwise_test",
      TEST_DATABASE_OWNER_URL:
        process.env.TEST_DATABASE_OWNER_URL ?? "postgres://pathwise_owner:owner_dev@localhost:5432/pathwise_test",
    },
  },
});
