import * as http from 'http';
import type { AddressInfo } from 'net';
import { useModelCallTimeout } from '../../src/runtime/model-http';

/** Node's fetch, as the model providers use it, follows the office's limit. */
describe('the model call timeout of the HTTP client', () => {
  let server: http.Server;
  let url: string;

  beforeAll(async () => {
    // Headers only after 3 s, as a slow model's answer
    server = http.createServer((_req, res) => {
      setTimeout(() => res.end('ok'), 3000);
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  });
  afterAll(async () => {
    useModelCallTimeout(600_000);
    await new Promise(resolve => server.close(resolve));
  });

  // The client checks its limits about once a second
  it('waits as long as it is set to, and no longer', async () => {
    useModelCallTimeout(500);
    const error = await fetch(url).catch((e: Error) => e);
    expect(error).toBeInstanceOf(Error);
    expect(String((error as Error).cause)).toMatch(/HeadersTimeout/);

    useModelCallTimeout(10_000);
    expect(await (await fetch(url)).text()).toBe('ok');
  }, 15_000);
});
