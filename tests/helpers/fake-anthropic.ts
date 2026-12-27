import * as http from 'http';
import { createHash } from 'crypto';
import type { ModelResolver } from '@svanschooten/ai-office-daemon/runtime/backends/backend-service';

type Block = { type: string; [key: string]: unknown };
type Message = { role: string; content: string | Block[] };

export interface AnthropicRequest {
  system?: unknown;
  tools?: { name: string }[];
  messages: Message[];
  cache_control?: { type: string };
  context_management?: { edits: Record<string, unknown>[] };
}

export interface FakeAnthropic {
  requests: AnthropicRequest[];
  /** The refusals given for thinking that no longer fits what is before it. */
  refused: string[];
  /** The tool calls to answer with, in turn; then it answers with text. */
  calls: { name: string; input: unknown }[];
  /** The text it answers with; '' for a turn that ends without any. */
  answer: string;
  /** The tokens it reports for each request. */
  usage: Record<string, number>;
  /** Runs before the nth request is answered, counted from 1. */
  onRequest?: ((n: number) => Promise<void>) | undefined;
  /** For `ANTHROPIC_BASE_URL`: a backend with a `url` speaks OpenAI's API. */
  url: string;
  /** Whether the backend was given a `url` of its own since. */
  moved: boolean;
  models: ModelResolver;
  close(): Promise<void>;
}

/** A request without what the check leaves out: cache markers and thinking. */
function compared(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value
      .filter(v => (v as Block | null)?.type !== 'thinking')
      .map(compared);
  }
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => key !== 'cache_control')
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, v]) => [key, compared(v)])
  );
}

/** Stands for all that comes before a thinking block. */
function signature(request: AnthropicRequest, before: Message[]): string {
  const prefix = compared([request.system, request.tools ?? [], before]);
  return createHash('sha256').update(JSON.stringify(prefix)).digest('hex');
}

/**
 * Anthropic's Messages API on a loopback port, with the check of its models
 * since Claude Haiku 5.5: a thinking block is refused once the system prompt,
 * the tools or a message before it changed. Empty text is refused as well.
 */
export async function fakeAnthropic(): Promise<FakeAnthropic> {
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', chunk => (body += chunk));
    req.on('end', async () => {
      const request = JSON.parse(body) as AnthropicRequest;
      backend.requests.push(request);
      await backend.onRequest?.(backend.requests.length);
      const send = (status: number, answer: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(answer));
      };
      for (const [i, message] of request.messages.entries()) {
        const texts =
          typeof message.content === 'string'
            ? [message.content]
            : message.content
                .filter(b => b.type === 'text')
                .map(b => String(b['text']));
        if (texts.some(text => text.trim() === '')) {
          const why = `messages.${i}: text content blocks must be non-empty`;
          backend.refused.push(why);
          send(400, {
            type: 'error',
            error: { type: 'invalid_request_error', message: why },
          });
          return;
        }
        if (typeof message.content === 'string') continue;
        const thinking = message.content.find(b => b.type === 'thinking');
        if (
          thinking !== undefined &&
          thinking['signature'] !==
            signature(request, request.messages.slice(0, i))
        ) {
          const why = `messages.${i}.content.0: Invalid \`signature\` in \`thinking\` block. The block is bound to a different conversation.`;
          backend.refused.push(why);
          send(400, {
            type: 'error',
            error: { type: 'invalid_request_error', message: why },
          });
          return;
        }
      }
      const call = backend.calls.shift();
      send(200, {
        id: `msg_${backend.requests.length}`,
        type: 'message',
        role: 'assistant',
        model: 'claude-haiku-5-5',
        content: [
          {
            type: 'thinking',
            // As the API sends it by default
            thinking: '',
            signature: signature(request, request.messages),
          },
          ...(call !== undefined
            ? [
                {
                  type: 'tool_use',
                  id: `toolu_${backend.requests.length}`,
                  ...call,
                },
              ]
            : backend.answer === ''
              ? []
              : [{ type: 'text', text: backend.answer }]),
        ],
        stop_reason: call === undefined ? 'end_turn' : 'tool_use',
        stop_sequence: null,
        usage: backend.usage,
      });
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  const backend: FakeAnthropic = {
    requests: [],
    refused: [],
    calls: [],
    answer: 'Done.',
    usage: { input_tokens: 7, output_tokens: 3 },
    url: `http://127.0.0.1:${port}/v1`,
    moved: false,
    models: (_backend, id) => ({
      modelConfig: {
        id: `anthropic/${id}`,
        apiKey: 'test',
        ...(backend.moved ? { url: backend.url } : {}),
      },
      type: 'anthropic',
      seesImages: true,
    }),
    close: () =>
      new Promise(resolve => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
  return backend;
}
