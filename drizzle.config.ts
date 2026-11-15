import { defineConfig } from "drizzle-kit";
import path from "path";

export default defineConfig({
  schema: "./drizzle/schema.ts",
  out: "./drizzle",
  dialect: "turso",
  dbCredentials: {
    url: `file:${path.join(process.cwd(), "playout.db")}`,
  },
});
