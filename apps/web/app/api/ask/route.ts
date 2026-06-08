import { spawn } from "node:child_process";
import { NextResponse } from "next/server";
import { env } from "../../../env";

export const runtime = "nodejs";

type ProviderName = "http" | "codex" | "claude-code";

interface AskRequestBody {
  question?: unknown;
  provider?: unknown;
}

interface ProviderResponse {
  answer: string;
  provider: ProviderName;
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
    totalTokens?: number;
  };
}

const providerNames = new Set<ProviderName>(["http", "codex", "claude-code"]);

export async function POST(request: Request) {
  let body: AskRequestBody;

  try {
    body = (await request.json()) as AskRequestBody;
  } catch {
    return NextResponse.json({ error: "Invalid JSON request body." }, { status: 400 });
  }

  const question = typeof body.question === "string" ? body.question.trim() : "";
  const provider =
    typeof body.provider === "string" && providerNames.has(body.provider as ProviderName)
      ? (body.provider as ProviderName)
      : undefined;

  if (!question) {
    return NextResponse.json({ error: "Enter a question before sending." }, { status: 400 });
  }

  if (!provider) {
    return NextResponse.json({ error: "Choose a valid LLM provider." }, { status: 400 });
  }

  try {
    const response = await askProvider(provider, question);
    return NextResponse.json(response);
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : "The provider returned an error.";
    return NextResponse.json({ error: message }, { status: 502 });
  }
}

async function askProvider(provider: ProviderName, question: string): Promise<ProviderResponse> {
  switch (provider) {
    case "http":
      return askHttpProvider(question);
    case "codex":
      return askCliProvider(provider, "codex", ["exec", "--json", "-"], question);
    case "claude-code":
      return askCliProvider(
        provider,
        "claude",
        ["--print", "--output-format", "json", "-"],
        question,
      );
  }
}

async function askHttpProvider(question: string): Promise<ProviderResponse> {
  const openRouterApiKey = env.OPENROUTER_API_KEY;
  const openAiApiKey = env.OPENAI_API_KEY;
  const provider = openRouterApiKey
    ? {
        apiKey: openRouterApiKey,
        endpoint: "https://openrouter.ai/api/v1/chat/completions",
        body: {
          model: "openrouter/auto",
          messages: [{ role: "user", content: question }],
        },
      }
    : {
        apiKey: openAiApiKey,
        endpoint: "https://api.openai.com/v1/responses",
        body: {
          model: "gpt-5.5",
          input: [{ role: "user", content: question }],
        },
      };

  if (!provider.apiKey) {
    throw new Error("OPENROUTER_API_KEY or OPENAI_API_KEY is required for the HTTP provider.");
  }

  const response = await fetch(provider.endpoint, {
    method: "POST",
    headers: {
      authorization: `Bearer ${provider.apiKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(provider.body),
  });
  const text = await response.text();
  const json = parseJsonRecord(text);

  if (!response.ok) {
    throw new Error(`HTTP provider returned ${response.status}.`);
  }

  if (!json) {
    throw new Error("HTTP provider returned a non-JSON response.");
  }

  return {
    answer: outputText(json),
    provider: "http",
    usage: usageFromUnknown(json.usage),
  };
}

async function askCliProvider(
  provider: ProviderName,
  command: string,
  args: string[],
  question: string,
): Promise<ProviderResponse> {
  const prompt = JSON.stringify({
    messages: [{ role: "user", content: question }],
    tools: [],
  });
  const result = await runProcess(command, args, prompt);

  if (result.exitCode !== 0) {
    throw new Error(`${provider} exited with code ${result.exitCode}: ${result.stderr}`);
  }

  return {
    answer: outputText(parseCliJson(result.stdout)) || result.stdout.trim(),
    provider,
  };
}

function runProcess(
  command: string,
  args: string[],
  input: string,
): Promise<{ exitCode: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: ["pipe", "pipe", "pipe"],
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];

    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
    child.on("error", reject);
    child.on("close", (exitCode) => {
      resolve({
        exitCode,
        stdout: Buffer.concat(stdout).toString("utf8"),
        stderr: Buffer.concat(stderr).toString("utf8"),
      });
    });

    child.stdin.end(input);
  });
}

function parseCliJson(stdout: string): Record<string, unknown> | undefined {
  const lines = stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith("{") && line.endsWith("}"));

  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const json = parseJsonRecord(lines[index]);

    if (json) {
      return json;
    }
  }

  return undefined;
}

function outputText(record: Record<string, unknown> | undefined): string {
  if (!record) {
    return "";
  }

  const direct =
    stringValue(record.output_text) ??
    stringValue(record.result) ??
    stringValue(record.response) ??
    stringValue(record.text) ??
    stringValue(record.message);

  if (direct) {
    return direct;
  }

  const choices = Array.isArray(record.choices) ? record.choices : [];
  const firstChoice = choices.find(isRecord);
  const message = isRecord(firstChoice?.message) ? firstChoice.message : undefined;

  if (message) {
    return stringValue(message.content) ?? "";
  }

  const output = Array.isArray(record.output) ? record.output : [];

  return output
    .flatMap((item) => {
      if (!isRecord(item)) {
        return [];
      }

      const content = Array.isArray(item.content) ? item.content : [];

      return content.flatMap((part) => {
        if (!isRecord(part)) {
          return [];
        }

        return stringValue(part.text) ?? stringValue(part.output_text) ?? [];
      });
    })
    .join("");
}

function usageFromUnknown(value: unknown): ProviderResponse["usage"] {
  if (!isRecord(value)) {
    return undefined;
  }

  return {
    inputTokens: numberValue(value.input_tokens ?? value.inputTokens ?? value.prompt_tokens),
    outputTokens: numberValue(
      value.output_tokens ?? value.outputTokens ?? value.completion_tokens,
    ),
    totalTokens: numberValue(value.total_tokens ?? value.totalTokens),
  };
}

function parseJsonRecord(text: string | undefined): Record<string, unknown> | undefined {
  if (!text) {
    return undefined;
  }

  try {
    const parsed = JSON.parse(text) as unknown;
    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function numberValue(value: unknown): number | undefined {
  return typeof value === "number" ? value : undefined;
}
