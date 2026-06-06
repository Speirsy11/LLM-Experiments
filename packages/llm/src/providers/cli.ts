import { err, ok, type LLMResult } from "../result.js";
import { serializeMessagesForPrompt } from "../messages.js";
import {
  type LLMProvider,
  type LLMToolCall,
  type LLMTurnRequest,
  type LLMTurnResponse,
  type LLMUsage,
} from "../types.js";
import {
  nodeProcessRunner,
  type ProcessRunner,
  type ProcessRunRequest,
} from "./process.js";

export interface CliProviderOptions {
  command?: string;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  runner?: ProcessRunner;
  extraArgs?: string[];
}

interface ParsedCliResponse {
  text: string;
  toolCalls: LLMToolCall[];
  sessionId?: string;
  usage?: LLMUsage;
  providerMetadata?: Record<string, unknown>;
  providerSession?: unknown;
}

abstract class BaseCliLLMProvider implements LLMProvider {
  abstract readonly name: string;
  protected readonly command: string;
  protected readonly cwd?: string;
  protected readonly env?: NodeJS.ProcessEnv;
  protected readonly runner: ProcessRunner;
  protected readonly extraArgs: string[];

  protected constructor(defaultCommand: string, options: CliProviderOptions = {}) {
    this.command = options.command ?? defaultCommand;
    this.cwd = options.cwd;
    this.env = options.env;
    this.runner = options.runner ?? nodeProcessRunner;
    this.extraArgs = options.extraArgs ?? [];
  }

  async runTurn(request: LLMTurnRequest): Promise<LLMResult<LLMTurnResponse>> {
    if (request.resume && !request.sessionId) {
      return err("missing_session", `${this.name} resume requested without a session id.`);
    }

    const processRequest = this.createProcessRequest(request);
    let result;

    try {
      result = await this.runner(processRequest);
    } catch (cause) {
      return err("provider_error", `${this.name} process failed to start.`, { cause });
    }

    if (result.exitCode !== 0) {
      return err("provider_error", `${this.name} exited with code ${result.exitCode}.`, {
        providerMetadata: {
          stderr: result.stderr,
          stdout: result.stdout,
        },
      });
    }

    const parsed = this.parseResponse(result.stdout);

    return ok({
      ...parsed,
      providerMetadata: {
        stderr: result.stderr,
        ...parsed.providerMetadata,
      },
    });
  }

  protected abstract createArgs(request: LLMTurnRequest): string[];

  protected createProcessRequest(request: LLMTurnRequest): ProcessRunRequest {
    return {
      command: this.command,
      args: this.createArgs(request),
      input: this.createPrompt(request),
      cwd: this.cwd,
      env: this.env,
      signal: request.signal,
    };
  }

  protected createPrompt(request: LLMTurnRequest): string {
    return JSON.stringify(
      {
        messages: request.messages,
        tools: request.tools ?? [],
      },
      null,
      2,
    );
  }

  protected parseResponse(stdout: string): ParsedCliResponse {
    const jsonLines = stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.startsWith("{") && line.endsWith("}"));

    for (let index = jsonLines.length - 1; index >= 0; index -= 1) {
      const parsed = parseJsonRecord(jsonLines[index]);

      if (parsed) {
        const response = responseFromRecord(parsed);

        if (response) {
          return response;
        }
      }
    }

    return {
      text: stdout.trim(),
      toolCalls: [],
      providerMetadata: { raw: stdout },
    };
  }
}

export interface CodexLLMProviderOptions extends CliProviderOptions {
  sandbox?: "read-only" | "workspace-write" | "danger-full-access";
}

export class CodexLLMProvider extends BaseCliLLMProvider {
  readonly name = "codex";
  private readonly sandbox?: CodexLLMProviderOptions["sandbox"];

  constructor(options: CodexLLMProviderOptions = {}) {
    super(options.command ?? "codex", options);
    this.sandbox = options.sandbox;
  }

  protected createArgs(request: LLMTurnRequest): string[] {
    const args = request.resume
      ? ["exec", "resume", request.sessionId ?? "", "-"]
      : ["exec", "-"];

    args.splice(request.resume ? 3 : 1, 0, "--json");

    if (request.model) {
      args.splice(request.resume ? 5 : 3, 0, "--model", request.model);
    }

    if (this.sandbox) {
      args.splice(request.resume ? 5 : 3, 0, "--sandbox", this.sandbox);
    }

    return [...args, ...this.extraArgs];
  }
}

export interface ClaudeCodeLLMProviderOptions extends CliProviderOptions {
  permissionMode?: "acceptEdits" | "auto" | "bypassPermissions" | "default" | "dontAsk" | "plan";
}

export class ClaudeCodeLLMProvider extends BaseCliLLMProvider {
  readonly name = "claude-code";
  private readonly permissionMode?: ClaudeCodeLLMProviderOptions["permissionMode"];

  constructor(options: ClaudeCodeLLMProviderOptions = {}) {
    super(options.command ?? "claude", options);
    this.permissionMode = options.permissionMode;
  }

  protected createArgs(request: LLMTurnRequest): string[] {
    const args = ["--print", "--output-format", "json"];

    if (request.resume && request.sessionId) {
      args.push("--resume", request.sessionId);
    } else if (request.sessionId) {
      args.push("--session-id", request.sessionId);
    }

    if (request.model) {
      args.push("--model", request.model);
    }

    if (this.permissionMode) {
      args.push("--permission-mode", this.permissionMode);
    }

    args.push(...this.extraArgs);
    args.push("-");

    return args;
  }
}

function parseJsonRecord(line: string | undefined): Record<string, unknown> | undefined {
  if (!line) {
    return undefined;
  }

  try {
    const parsed = JSON.parse(line) as unknown;
    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function responseFromRecord(record: Record<string, unknown>): ParsedCliResponse | undefined {
  const text =
    stringValue(record.result) ??
    stringValue(record.response) ??
    stringValue(record.text) ??
    stringValue(record.message) ??
    "";
  const sessionId =
    stringValue(record.session_id) ??
    stringValue(record.sessionId) ??
    stringValue(record.conversation_id) ??
    stringValue(record.conversationId);
  const toolCalls = toolCallsFromUnknown(record.tool_calls ?? record.toolCalls);

  if (!text && toolCalls.length === 0 && !sessionId) {
    return undefined;
  }

  return {
    text,
    toolCalls,
    sessionId,
    usage: usageFromUnknown(record.usage),
    providerMetadata: record,
    providerSession: record.session ?? record.session_id ?? record.sessionId,
  };
}

function toolCallsFromUnknown(value: unknown): LLMToolCall[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value.flatMap((item, index) => {
    if (!isRecord(item)) {
      return [];
    }

    const name = stringValue(item.name);

    if (!name) {
      return [];
    }

    return [
      {
        id: stringValue(item.id) ?? `tool_call_${index}`,
        name,
        arguments: item.arguments ?? item.input ?? {},
      },
    ];
  });
}

function usageFromUnknown(value: unknown): LLMUsage | undefined {
  if (!isRecord(value)) {
    return undefined;
  }

  return {
    inputTokens: numberValue(value.input_tokens ?? value.inputTokens),
    outputTokens: numberValue(value.output_tokens ?? value.outputTokens),
    totalTokens: numberValue(value.total_tokens ?? value.totalTokens),
  };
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

export function createCliPromptPreview(messages: LLMTurnRequest["messages"]): string {
  return serializeMessagesForPrompt(messages);
}
