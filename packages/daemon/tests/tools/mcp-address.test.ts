import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { mcpClient, problemOf } from '../../src/tools/mcp-client';
import {
  officePlace,
  pathHint,
  unreachableHint,
} from '../../src/tools/mcp-address';

const at = (url: string, local = true) => ({ url, local });

describe('what to look at when an MCP server is not there', () => {
  it('knows where the office runs', () => {
    const wsl = '6.18.58.1-microsoft-standard-WSL2';
    expect(officePlace(wsl, () => false)).toBe('wsl');
    expect(officePlace(wsl, file => file === '/.dockerenv')).toBe('container');
    expect(officePlace('6.8.0-generic', () => false)).toBe('computer');
  });

  it('says what 127.0.0.1 is there', () => {
    for (const host of ['localhost', '127.0.0.1', '[::1]']) {
      const server = at(`http://${host}:8000/mcp`);
      expect(unreachableHint(server, 'wsl')).toContain(
        `in WSL, where ${host} is usually not the Windows`
      );
      expect(unreachableHint(server, 'container')).toContain(
        'the container itself'
      );
      expect(unreachableHint(server, 'computer')).toBe('. Is it running?');
    }
  });

  it('asks of another computer whether it listens, and of a service nothing', () => {
    expect(unreachableHint(at('http://192.168.1.20/mcp'), 'wsl')).toContain(
      'the firewall there'
    );
    expect(unreachableHint(at('https://example.com/mcp', false), 'wsl')).toBe(
      ''
    );
  });

  it('asks whether an address is complete only when it seems not', () => {
    expect(pathHint('http://127.0.0.1:8000/')).toContain('/mcp');
    expect(pathHint('http://127.0.0.1:8000/mcp')).toBe('');
    expect(pathHint('https://gmailmcp.googleapis.com/mcp/v1')).toBe('');
  });
});

describe('what went wrong with an MCP server', () => {
  const failed = (code: string) =>
    new TypeError('fetch failed', {
      cause: Object.assign(new Error('its own words'), { code }),
    });

  it('says that it could not be reached, and what to look at', () => {
    const server = at('http://192.168.1.20:8000/mcp');
    // A firewall that drops the connection, as that of Windows does
    expect(problemOf(failed('UND_ERR_CONNECT_TIMEOUT'), server)).toMatch(
      /^it could not be reached: nothing answered\. .*firewall/
    );
    for (const code of ['ECONNREFUSED', 'ETIMEDOUT', 'EHOSTUNREACH']) {
      expect(problemOf(failed(code), server)).toMatch(
        new RegExp(`^it could not be reached \\(${code}\\)\\. .*firewall`)
      );
    }
    expect(problemOf(failed('ENOTFOUND'), server)).toBe(
      'it could not be reached (ENOTFOUND)'
    );
  });

  it('asks for the whole address where a web page answers', async () => {
    const pages = http.createServer((_req, res) =>
      res.writeHead(200, { 'content-type': 'text/html' }).end('<p>Hello</p>')
    );
    await new Promise<void>(done => pages.listen(0, '127.0.0.1', done));
    const { port } = pages.address() as AddressInfo;
    await expect(
      mcpClient.tools(at(`http://127.0.0.1:${port}/`))
    ).rejects.toThrow(
      'it answered, but not as an MCP server. Is the address complete?'
    );
    await new Promise(done => pages.close(done));
  });
});
