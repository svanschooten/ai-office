/**
 * Talks to an MCP server for the office (ADR-033): reads its list of tools
 * and calls one. All it can ask of a client is a question for the user, and
 * what it says goes to a model only as a marked result.
 */
import { isIP } from 'node:net';
import { lookup } from 'node:dns/promises';
import {
  Client,
  ProtocolError,
  SdkHttpError,
  StreamableHTTPClientTransport,
  UnauthorizedError,
  type ContentBlock,
  type Tool,
} from '@modelcontextprotocol/client';
import { isPrivateAddress } from '@svanschooten/ai-office-core/addresses';
import type { ToolClaim } from '@svanschooten/ai-office-core/connections';
import type { McpCaller, McpServer } from '../runtime/connections';
import { UpstreamError } from '@svanschooten/ai-office-core/errors';
import { pathHint, unreachableHint } from './mcp-address';
import { questionOf } from './mcp-question';
import {
  DEFAULT_WEB_POLICY,
  WebGuardError,
  guardedFetch,
  type Resolver,
} from './web-guard';

const CONNECT_MS = 20_000;
/** How long the server may take, not counting the time the user takes. */
const CALL_MS = 60_000;
/** Longer than any call with its questions: `patience` ends it before this. */
const FLOW_MS = 2 * 60 * 60_000;
/** Questions in one call; more is not a service that wants to get on. */
const MAX_QUESTIONS = 5;
/** Most that one answer of a server may hold. */
const MAX_BYTES = 5_000_000;
/** Most of a result that a model gets. */
export const MAX_RESULT_CHARS = 40_000;
/** A tool's text goes in every prompt, and the user has to read it. */
const MAX_TOOLS = 500;

const resolve: Resolver = async host =>
  (await lookup(host, { all: true })).map(({ address, family }) => ({
    address,
    family: family === 6 ? 6 : 4,
  }));

/** Its answer, refused once it is too large. */
function limited(response: Response): Response {
  if (response.body === null) return response;
  let seen = 0;
  const body = response.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        seen += chunk.byteLength;
        if (seen > MAX_BYTES) {
          controller.error(new WebGuardError('its answer is too large'));
        } else controller.enqueue(chunk);
      },
    })
  );
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers as unknown as Headers,
  });
}

/** Only to the address the user gave, and never on to another. */
function fetchOf(
  server: McpServer,
  failed: (error: unknown) => void,
  timeoutMs: number
): typeof fetch {
  const own = new URL(server.url);
  const send: typeof fetch = async (input, init = {}) => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.origin !== own.origin) {
      throw new WebGuardError('it asked for another address');
    }
    // A stream on which the server would speak by itself
    if ((init.method ?? 'GET') === 'GET') {
      return new Response(null, { status: 405 });
    }
    // Without TLS a key can be read on the way: at home only
    const plain = url.protocol !== 'https:';
    if (plain && !server.local) {
      throw new WebGuardError(
        'it needs https, unless it is on your own network and you say so (--local, or the box in the form)'
      );
    }
    const check = (address: string) => {
      if (!server.local && isPrivateAddress(address)) {
        throw new WebGuardError(
          'it has a private address: if it is on your own network, say so (--local, or the box in the form)'
        );
      }
      if (plain && !isPrivateAddress(address)) {
        throw new WebGuardError('an address on the internet needs https');
      }
    };
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (isIP(host) !== 0) check(host);
    return limited(
      await guardedFetch(
        url.toString(),
        init,
        {
          ...DEFAULT_WEB_POLICY,
          allow_private: server.local,
          max_redirects: 0,
          timeout_ms: timeoutMs,
        },
        {
          resolver: async name => {
            const found = await resolve(name);
            for (const { address } of found) check(address);
            return found;
          },
        }
      )
    );
  };
  return (input, init) =>
    send(input, init).catch((error: unknown) => {
      failed(error);
      throw error;
    });
}

/** Nothing answers there: it is off, elsewhere, or behind a firewall. */
const NOT_THERE = /^(ECONNREFUSED|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH)$/;

/** What went wrong in our own words: a server's could steer a model. */
export function problemOf(error: unknown, server: McpServer): string {
  const refused =
    server.key === undefined ? 'it needs a key' : 'it refuses the key';
  if (error instanceof UnauthorizedError) return refused;
  if (SdkHttpError.isInstance(error)) {
    return error.status === 401 || error.status === 403
      ? `${refused} (HTTP ${error.status})`
      : `it answered with HTTP ${error.status}${error.status === 404 || error.status === 405 ? pathHint(server.url) : ''}`;
  }
  for (let e = error; e instanceof Error; e = e.cause) {
    if (e instanceof WebGuardError) return e.message;
    const { code } = e as NodeJS.ErrnoException;
    if (code === 'UND_ERR_CONNECT_TIMEOUT') {
      return `it could not be reached: nothing answered${unreachableHint(server)}`;
    }
    if (code === 'CLIENT_HTTP_UNEXPECTED_CONTENT') {
      return `it answered, but not as an MCP server${pathHint(server.url)}`;
    }
    if (typeof code === 'string' && /^E[A-Z]+$/.test(code)) {
      return `it could not be reached (${code})${NOT_THERE.test(code) ? unreachableHint(server) : ''}`;
    }
    if (e.name === 'TimeoutError' || code === 'REQUEST_TIMEOUT') {
      return 'it did not answer in time';
    }
  }
  return ProtocolError.isInstance(error)
    ? `it answered with error ${error.code}`
    : 'its answer could not be read';
}

async function connected<T>(
  server: McpServer,
  act: (client: Client) => Promise<T>,
  signal?: AbortSignal,
  { questions = false } = {}
): Promise<T> {
  const client = new Client(
    { name: 'ai-office', version: '1' },
    {
      capabilities: questions ? { elicitation: { form: {} } } : {},
      versionNegotiation: { mode: 'auto' },
    }
  );
  // The client can answer with an error of its own instead of this one
  let unsent: unknown;
  const transport = new StreamableHTTPClientTransport(new URL(server.url), {
    fetch: fetchOf(
      server,
      error => {
        unsent = error;
      },
      questions ? FLOW_MS : DEFAULT_WEB_POLICY.timeout_ms
    ),
    requestInit:
      server.key === undefined
        ? {}
        : { headers: { Authorization: `Bearer ${server.key}` } },
  });
  try {
    await client.connect(transport, {
      timeout: CONNECT_MS,
      ...(signal === undefined ? {} : { signal }),
    });
    return await act(client);
  } catch (error) {
    signal?.throwIfAborted();
    throw new UpstreamError(problemOf(unsent ?? error, server));
  } finally {
    // The session too, where the server keeps one; it is no matter if not
    void transport
      .terminateSession()
      .catch(() => undefined)
      .finally(() => client.close().catch(() => undefined));
  }
}

function claimOf({ annotations }: Tool): ToolClaim {
  if (annotations?.readOnlyHint === true) return 'reads';
  return annotations?.readOnlyHint === false ||
    annotations?.destructiveHint === true
    ? 'changes'
    : 'none';
}

/** One part of a result as text; a link is named and never followed. */
function textOf(block: ContentBlock): string {
  switch (block.type) {
    case 'text':
      return block.text;
    case 'resource':
      return 'text' in block.resource
        ? block.resource.text
        : `[a file, not shown: ${block.resource.uri}]`;
    case 'resource_link':
      return `[a link: ${block.name} ${block.uri}]`;
    default:
      return `[${block.type}, not shown]`;
  }
}

/** A server knows its key, and could say it back in anything it sends. */
const withoutKey = ({ key }: McpServer, text: string): string =>
  key === undefined ? text : text.replaceAll(key, '[key]');

/** Gives up on the server after a while, but not while the user thinks. */
function patience(ms: number) {
  const over = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  let thinking = 0;
  let ended = false;
  const wait = () => {
    clearTimeout(timer);
    timer = setTimeout(
      () => over.abort(new WebGuardError('it did not answer in time')),
      ms
    );
  };
  wait();
  return {
    signal: over.signal,
    /** The time that the user takes; questions may overlap. */
    during: async <T>(answer: () => Promise<T>): Promise<T> => {
      thinking += 1;
      clearTimeout(timer);
      try {
        return await answer();
      } finally {
        thinking -= 1;
        if (thinking === 0 && !ended) wait();
      }
    },
    end: () => {
      ended = true;
      clearTimeout(timer);
    },
  };
}

export const mcpClient: McpCaller = {
  tools: server =>
    connected(server, async client => {
      const { tools } = await client.listTools(undefined, {
        timeout: CONNECT_MS,
      });
      if (tools.length > MAX_TOOLS) {
        throw new WebGuardError(`it has more than ${MAX_TOOLS} tools`);
      }
      return tools.map(tool => ({
        name: tool.name,
        description: withoutKey(server, tool.description ?? tool.title ?? ''),
        inputSchema: JSON.parse(
          withoutKey(server, JSON.stringify(tool.inputSchema))
        ) as Record<string, unknown>,
        claim: claimOf(tool),
      }));
    }),

  call: (server, { name, inputSchema }, args, signal, sending, ask) =>
    connected(
      server,
      async client => {
        const redacted = (text: string) => withoutKey(server, text);
        const patient = patience(CALL_MS);
        let asked = 0;
        if (ask !== undefined) {
          client.setRequestHandler('elicitation/create', async ({ params }) => {
            const question =
              'requestedSchema' in params && ++asked <= MAX_QUESTIONS
                ? questionOf(
                    redacted(params.message),
                    JSON.parse(redacted(JSON.stringify(params.requestedSchema)))
                  )
                : undefined;
            if (question === undefined) return { action: 'cancel' };
            return patient.during(() => ask(question));
          });
        }
        // From here on the service may have it
        sending?.();
        try {
          const result = await client.callTool(
            { name, arguments: args },
            {
              timeout: FLOW_MS,
              signal: AbortSignal.any([
                patient.signal,
                ...(signal === undefined ? [] : [signal]),
              ]),
              // Else it would ask for the whole list first
              toolDefinition: {
                name,
                inputSchema: inputSchema as Tool['inputSchema'],
              },
            }
          );
          const text = redacted(
            result.content.map(textOf).join('\n\n') ||
              (result.structuredContent === undefined
                ? ''
                : JSON.stringify(result.structuredContent))
          );
          return {
            ok: result.isError !== true,
            text:
              text.length <= MAX_RESULT_CHARS
                ? text
                : `${text.slice(0, MAX_RESULT_CHARS)}\n\n[Cut off: ${text.length} characters in all. Ask for less at a time.]`,
          };
        } catch (error) {
          // The server's own answer, such as an argument that is wrong
          if (ProtocolError.isInstance(error)) {
            return { ok: false, text: redacted(error.message).slice(0, 2000) };
          }
          throw patient.signal.aborted ? patient.signal.reason : error;
        } finally {
          patient.end();
        }
      },
      signal,
      { questions: ask !== undefined }
    ),
};
