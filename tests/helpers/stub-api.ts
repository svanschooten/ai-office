import * as http from 'http';
import type { AddressInfo } from 'net';

/** What the stub says to one request; `drop` closes the connection instead. */
export type StubAnswer = { status?: number; body: unknown } | 'drop';

export interface StubApi {
  /** For `runCli`: the environment that names this daemon. */
  env: NodeJS.ProcessEnv;
  /** What was asked, in order: `POST /office/restart {"when":"now"}`. */
  asked: string[];
  close(): Promise<void>;
}

/**
 * A daemon that only answers `METHOD /path` as told, for answers a real one
 * is hard to bring to. The path is without `/api/v1` and the query.
 */
export async function stubApi(
  answer: (route: string, query: URLSearchParams) => StubAnswer
): Promise<StubApi> {
  const asked: string[] = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', chunk => (body += chunk));
    req.on('end', () => {
      const url = new URL(req.url!, 'http://stub');
      const route = `${req.method} ${url.pathname.replace('/api/v1', '')}`;
      asked.push(body === '' ? route : `${route} ${body}`);
      const said = answer(route, url.searchParams);
      if (said === 'drop') {
        req.socket.destroy();
        return;
      }
      res.writeHead(said.status ?? 200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(said.body));
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    env: {
      AI_OFFICE_URL: `http://127.0.0.1:${port}`,
      AI_OFFICE_TOKEN: 'a-token',
    },
    asked,
    close: () => {
      server.closeAllConnections();
      return new Promise(resolve => server.close(() => resolve()));
    },
  };
}
