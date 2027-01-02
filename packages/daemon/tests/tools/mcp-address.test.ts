import { describe, expect, it } from 'vitest';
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
      'listen on more than its own computer'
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
