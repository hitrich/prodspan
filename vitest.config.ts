import { defineConfig } from "vitest/config";
export default defineConfig({
  test: { include: ["**/*.test.{ts,tsx}"], exclude: ["**/node_modules/**", "**/dist/**", "**/desktop/runtime/**", "**/.prodspan/**"], maxWorkers: 4 },
});
