import * as http from 'http';
import type { AddressInfo } from 'net';
import { getGlobalDispatcher } from 'undici';
import { ModelCallTimeout } from '../../src/runtime/model-http';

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
    await new Promise(resolve => server.close(resolve));
  });

  // The client checks its limits about once a second
  it('waits as long as it is set to, and no longer', async () => {
    const limits = new ModelCallTimeout(500);
    try {
      const error = await fetch(url).catch((e: Error) => e);
      expect(error).toBeInstanceOf(Error);
      expect(String((error as Error).cause)).toMatch(/HeadersTimeout/);

      limits.set(10_000);
      expect(await (await fetch(url)).text()).toBe('ok');
    } finally {
      await limits.close();
    }
  }, 15_000);

  it('puts back the dispatcher it found when the office stops', async () => {
    const before = getGlobalDispatcher();
    const limits = new ModelCallTimeout(1_000);
    expect(getGlobalDispatcher()).not.toBe(before);
    limits.set(2_000);
    await limits.close();
    expect(getGlobalDispatcher()).toBe(before);
  });

  it('stays usable when offices stop out of order', async () => {
    const before = getGlobalDispatcher();
    const first = new ModelCallTimeout(10_000);
    const second = new ModelCallTimeout(10_000);
    // The second office's stays in place
    await first.close();
    expect(getGlobalDispatcher()).not.toBe(before);
    // and puts back the first's, which still works
    await second.close();
    expect(await (await fetch(url)).text()).toBe('ok');
    await first.close();
    expect(getGlobalDispatcher()).toBe(before);
  }, 15_000);

  it("leaves another office's in place when the timeout changes", async () => {
    const before = getGlobalDispatcher();
    const first = new ModelCallTimeout(10_000);
    const second = new ModelCallTimeout(10_000);
    const seconds = getGlobalDispatcher();
    first.set(20_000);
    expect(getGlobalDispatcher()).toBe(seconds);
    // The second puts back the first's agent, which still works
    await second.close();
    expect(await (await fetch(url)).text()).toBe('ok');
    await first.close();
    expect(getGlobalDispatcher()).toBe(before);
  }, 15_000);
});
