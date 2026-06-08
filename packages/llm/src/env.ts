import { createEnv } from "@t3-oss/env-core";
import { z } from "zod";

const apiKey = z.string().min(1).optional();

export function getEnv() {
  return createEnv({
    server: {
      OPENAI_API_KEY: apiKey,
      OPENROUTER_API_KEY: apiKey,
    },
    runtimeEnv: process.env,
    emptyStringAsUndefined: true,
  });
}
