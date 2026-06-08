import path from "node:path";
import { loadEnvConfig } from "@next/env";
import { createEnv } from "@t3-oss/env-nextjs";
import { z } from "zod";

const workspaceRoot = path.resolve(process.cwd(), "../..");

loadEnvConfig(workspaceRoot);

const apiKey = z.string().min(1).optional();

export const env = createEnv({
  server: {
    OPENAI_API_KEY: apiKey,
    OPENROUTER_API_KEY: apiKey,
  },
  client: {},
  experimental__runtimeEnv: process.env,
  emptyStringAsUndefined: true,
});
