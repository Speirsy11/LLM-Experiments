import { type LLMResult } from "./result.js";

export type LLMMessageRole = "system" | "user" | "assistant" | "tool";

export type JSONSchema = boolean | { [key: string]: JSONSchema | JSONSchema[] | unknown };

export interface LLMTextPart {
  type: "text";
  text: string;
}

export interface LLMToolCallPart {
  type: "tool_call";
  toolCall: LLMToolCall;
}

export interface LLMToolResultPart {
  type: "tool_result";
  toolCallId: string;
  toolName: string;
  result: unknown;
}

export type LLMMessagePart = LLMTextPart | LLMToolCallPart | LLMToolResultPart;

export interface LLMMessage {
  role: LLMMessageRole;
  content: string | LLMMessagePart[];
  name?: string;
  toolCallId?: string;
  providerMetadata?: Record<string, unknown>;
}

export interface LLMToolDefinition {
  name: string;
  description?: string;
  parameters?: JSONSchema;
}

export interface LLMToolCall {
  id: string;
  name: string;
  arguments: unknown;
}

export interface LLMToolContext {
  sessionId?: string;
  providerName: string;
  messages: LLMMessage[];
  signal?: AbortSignal;
}

export type LLMToolHandler = (
  args: unknown,
  context: LLMToolContext,
) => unknown | Promise<unknown>;

export interface LLMTool {
  definition: LLMToolDefinition;
  execute: LLMToolHandler;
}

export interface LLMUsage {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
}

export interface LLMTurnRequest {
  messages: LLMMessage[];
  tools?: LLMToolDefinition[];
  sessionId?: string;
  resume?: boolean;
  model?: string;
  temperature?: number;
  maxOutputTokens?: number;
  signal?: AbortSignal;
  providerOptions?: Record<string, unknown>;
}

export interface LLMTurnResponse {
  text: string;
  messages?: LLMMessage[];
  toolCalls: LLMToolCall[];
  sessionId?: string;
  usage?: LLMUsage;
  providerMetadata?: Record<string, unknown>;
  providerSession?: unknown;
}

export type LLMStreamEvent =
  | { type: "text_delta"; text: string }
  | { type: "tool_call"; toolCall: LLMToolCall }
  | { type: "message"; message: LLMMessage }
  | { type: "done"; response: LLMTurnResponse }
  | { type: "error"; error: string; providerMetadata?: Record<string, unknown> };

export interface LLMProvider {
  readonly name: string;
  runTurn(request: LLMTurnRequest): Promise<LLMResult<LLMTurnResponse>>;
  streamTurn?(request: LLMTurnRequest): AsyncIterable<LLMStreamEvent>;
}

export interface RunAgentOptions {
  provider: LLMProvider;
  messages: LLMMessage[];
  tools?: LLMTool[];
  sessionId?: string;
  model?: string;
  temperature?: number;
  maxOutputTokens?: number;
  maxIterations?: number;
  signal?: AbortSignal;
  providerOptions?: Record<string, unknown>;
}

export interface RunAgentResponse {
  text: string;
  messages: LLMMessage[];
  sessionId?: string;
  usage?: LLMUsage;
  providerMetadata?: Record<string, unknown>;
  providerSession?: unknown;
}
