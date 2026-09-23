import { config as loadEnv } from "dotenv";
import { defineConfig } from "prisma/config";

loadEnv({ path: ".env.local" });
loadEnv();

export default defineConfig({
  schema: "./prisma/schema.prisma",
  datasource: {
    // Prisma resolves file: URLs from the schema directory.
    url: process.env.AI_THENA_NEXT_LOCAL_DATABASE_URL || "file:./next.db",
  },
});
