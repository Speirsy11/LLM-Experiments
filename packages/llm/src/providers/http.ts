import { err, ok, type LLMResult } from "../result.js";
import {
  type LLMMessage,
  type LLMProvider,
  type LLMToolCall,
  type LLMTurnRequest,
  type LLMTurnResponse,
  type LLMUsage,
} from "../types.js";
import { getMessageText } from "../messages.js";

export interface HttpLLMProviderOptions {
  baseUrl?: string;
  apiKey?: string;
  defaultModel?: string;
  fetcher?: typeof fetch;
  headers?: HeadersInit;
}

export class HttpLLMProvider implements LLMProvider {
  readonly name = "http";
  private readonly baseUrl: string;
  private readonly apiKey?: string;
  private readonly defaultModel: string;
  private readonly fetcher: typeof fetch;
  private readonly headers?: HeadersInit;

  constructor(options: HttpLLMProviderOptions = {}) {
    this.baseUrl = options.baseUrl ?? "https://api.openai.com/v1";
    this.apiKey = options.apiKey ?? process.env.OPENAI_API_KEY;
    this.defaultModel = options.defaultModel ?? "gpt-5.5";
    this.fetcher = options.fetcher ?? fetch;
    this.headers = options.headers;
  }

  async runTurn(request: LLMTurnRequest): Promise<LLMResult<LLMTurnResponse>> {
    const response = await this.postResponse(request);

    if (!response.ok) {
      return err(response.error.code, response.error.message, {
        cause: response.error.cause,
        providerMetadata: response.error.providerMetadata,
      });
    }

    return ok(parseHttpResponse(response.value));
  }

  private async postResponse(
    request: LLMTurnRequest,
  ): Promise<LLMResult<Record<string, unknown>>> {
    const body = {
      model: request.model ?? this.defaultModel,
      input: request.messages.map(toHttpMessage),
      tools: (request.tools ?? []).map((tool) => ({
        type: "function",
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters ?? { type: "object", properties: {} },
      })),
      temperature: request.temperature,
      max_output_tokens: request.maxOutputTokens,
      previous_response_id: request.resume ? request.sessionId : undefined,
      ...request.providerOptions,
    };

    let response: Response;

    try {
      response = await this.fetcher(`${this.baseUrl}/responses`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(this.apiKey ? { authorization: `Bearer ${this.apiKey}` } : {}),
          ...this.headers,
        },
        body: JSON.stringify(body),
        signal: request.signal,
      });
    } catch (cause) {
      return err("provider_error", "HTTP provider request failed.", { cause });
    }

    const text = await response.text();
    const json = parseJson(text);

    if (!response.ok) {
      return err("http_error", `HTTP provider returned ${response.status}.`, {
        providerMetadata: {
          status: response.status,
          body: json ?? text,
        },
      });
    }

    if (!json) {
      return err("parse_error", "HTTP provider returned non-JSON response.", {
        providerMetadata: { body: text },
      });
    }

    return ok(json);
  }
}

function toHttpMessage(message: LLMMessage): Record<string, unknown> {
  if (message.role === "tool") {
    return {
      role: "tool",
      tool_call_id: message.toolCallId,
      content: getMessageText(message) || JSON.stringify(message.content),
    };
  }

  return {
    role: message.role,
    content: getMessageText(message),
  };
}

function parseHttpResponse(record: Record<string, unknown>): LLMTurnResponse {
  return {
    text: outputText(record),
    messages: undefined,
    toolCalls: outputToolCalls(record),
    sessionId: stringValue(record.id) ?? stringValue(record.response_id),
    usage: usageFromUnknown(record.usage),
    providerMetadata: record,
    providerSession: record.id,
  };
}

function outputText(record: Record<string, unknown>): string {
  const direct = stringValue(record.output_text);

  if (direct) {
    return direct;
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

function outputToolCalls(record: Record<string, unknown>): LLMToolCall[] {
  const output = Array.isArray(record.output) ? record.output : [];

  return output.flatMap((item, index) => {
    if (!isRecord(item)) {
      return [];
    }

    const type = stringValue(item.type);
    const name = stringValue(item.name);

    if (type !== "function_call" || !name) {
      return [];
    }

    return [
      {
        id: stringValue(item.call_id) ?? stringValue(item.id) ?? `tool_call_${index}`,
        name,
        arguments: parseJson(stringValue(item.arguments) ?? "") ?? item.arguments ?? {},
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

function parseJson(text: string): Record<string, unknown> | undefined {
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
