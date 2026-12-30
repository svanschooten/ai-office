/**
 * A network that reaches the internet and nothing of the user's own (ADR-038).
 * The rules are the kernel's, in a network namespace that the program in the
 * sandbox shares but has no rights over. They look at each packet, so neither
 * a name that changes nor a program that picks its own way gets around them.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { Readable } from 'node:stream';
import { errorMessage } from '@svanschooten/ai-office-core/errors';
import { hostToolEnv } from './process';

/**
 * Who looks up names: Quad9, a public service. The network's own would tell
 * the names of the devices in the house, and is often the router itself.
 */
export const RESOLVER = '9.9.9.9';

/** What is not the internet, or is a cloud provider's own service. */
const NOT_INTERNET = [
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10', // carriers and Tailscale
  '127.0.0.0/8',
  '168.63.129.16/32', // Azure's service for its machines
  '169.254.0.0/16', // link-local, and the metadata of most clouds
  '172.16.0.0/12',
  '192.0.0.0/24',
  '192.0.2.0/24',
  '192.88.99.0/24',
  '192.168.0.0/16',
  '198.18.0.0/15',
  '198.51.100.0/24',
  '203.0.113.0/24',
  '224.0.0.0/4', // multicast
  '240.0.0.0/4', // reserved, and broadcast
];

const START_TIMEOUT_MS = 10_000;

/** Why the safe step can't be kept here. Nothing ran. */
export class InternetOnlyError extends Error {
  constructor(why: string) {
    super(
      `Nothing ran: this program may reach the internet but not your own network, and the office can't guarantee that here (${why}). Fix that, or set execution.network to none, or to own_network if it may reach your own network too.`
    );
  }
}

/** Why `open` fails, if it does. */
export async function problemOf(
  open: () => Promise<unknown>
): Promise<string | undefined> {
  try {
    await open();
    return undefined;
  } catch (error) {
    return errorMessage(error);
  }
}

/** The networks this computer is on, which may have public addresses. */
function ownNetworks(interfaces: ReturnType<typeof os.networkInterfaces>) {
  return Object.values(interfaces)
    .flatMap(found => found ?? [])
    .filter(({ family, internal }) => family === 'IPv4' && !internal)
    .map(({ address, cidr }) => {
      const bits = Number(cidr?.split('/')[1] ?? 32);
      // Not half the internet, for a VPN that says it is next door
      const kept = bits < 8 ? 32 : bits;
      const value = address
        .split('.')
        .reduce((sum, part) => sum * 256 + Number(part), 0);
      const start = value - (value % 2 ** (32 - kept));
      const parts = [24, 16, 8, 0].map(
        shift => Math.floor(start / 2 ** shift) % 256
      );
      return `${parts.join('.')}/${kept}`;
    });
}

/**
 * The rules, for `nft`. No IPv6 at all: the computers in a house have public
 * addresses there, so none of it can be told from the internet.
 */
export function internetOnlyRules(interfaces = os.networkInterfaces()): string {
  const refused = [...new Set([...NOT_INTERNET, ...ownNetworks(interfaces)])];
  return `table inet ai_office {
  set own {
    type ipv4_addr
    flags interval
    auto-merge
    elements = { ${refused.join(', ')} }
  }
  chain out {
    type filter hook output priority 0; policy accept;
    oif lo accept
    meta nfproto ipv6 reject
    ip daddr @own reject
  }
}`;
}

/** A program of this computer, also where only root has its folder in PATH. */
export function hostTool(name: string, dirs?: string[]): string {
  const found = (
    dirs ?? [
      ...(process.env['PATH'] ?? '').split(':').filter(path.isAbsolute),
      '/usr/sbin',
      '/sbin',
    ]
  )
    .map(dir => path.join(dir, name))
    .find(file => fs.existsSync(file));
  if (found === undefined) {
    const needed = name === 'nft' ? 'nft, of the package nftables' : name;
    throw new InternetOnlyError(`it needs ${needed}, which isn't installed`);
  }
  return found;
}

/** `AF_VSOCK`: straight to the host of a virtual machine, past any network. */
const AF_VSOCK = 40;
const EPERM = 1;
const ENOSYS = 38;

/** By processor: its number, and that of the call `socket`. */
const SYSCALLS: Record<string, [arch: number, socket: number]> = {
  x64: [0xc000003e, 41],
  arm64: [0xc00000b7, 198],
};

/**
 * A seccomp filter against the ways around the network's rules: sockets to
 * the host of a virtual machine, made directly, by a 32-bit program or
 * through io_uring. Docker's own filter has these already.
 */
export function socketFilter(arch: string = process.arch): Buffer {
  const known = SYSCALLS[arch];
  if (known === undefined) {
    throw new InternetOnlyError(`not for a processor of the kind ${arch}`);
  }
  const [audit, socket] = known;
  const [load, equal, and, ret] = [0x20, 0x15, 0x54, 0x06];
  const [allow, errno] = [0x7fff0000, 0x00050000];
  // Each: code, how many to skip if true, if false, value
  const steps: Array<[number, number, number, number]> = [
    [load, 0, 0, 4], // the processor's kind
    [equal, 0, 8, audit], // another: ENOSYS
    [load, 0, 0, 0], // the call
    [and, 0, 0, 0xbfffffff], // x32's calls have a bit more
    [equal, 5, 0, 425], // io_uring_setup: ENOSYS
    [equal, 0, 3, socket],
    [load, 0, 0, 16], // the socket's family
    [equal, 0, 1, AF_VSOCK],
    [ret, 0, 0, errno | EPERM],
    [ret, 0, 0, allow],
    [ret, 0, 0, errno | ENOSYS],
  ];
  const bytes = Buffer.alloc(steps.length * 8);
  steps.forEach(([code, yes, no, value], i) => {
    bytes.writeUInt16LE(code, i * 8);
    bytes.writeUInt8(yes, i * 8 + 2);
    bytes.writeUInt8(no, i * 8 + 3);
    bytes.writeUInt32LE(value, i * 8 + 4);
  });
  return bytes;
}

/** Resolves once `from` says something; rejects if the process ends first. */
function firstWord(child: ChildProcess, from: Readable): Promise<void> {
  return new Promise((resolve, reject) => {
    let said = '';
    const fail = (why: string) => {
      clearTimeout(timer);
      reject(new InternetOnlyError(why));
    };
    const timer = setTimeout(
      () => fail(`${path.basename(child.spawnfile)} did not start in time`),
      START_TIMEOUT_MS
    );
    child.stderr?.on('data', (chunk: Buffer) => {
      if (said.length < 2000) said += chunk.toString();
    });
    child.once('error', error => fail(error.message));
    child.once('close', code => {
      const [first = ''] = said.trim().split('\n');
      const name = path.basename(child.spawnfile);
      fail(first === '' ? `${name} ended with ${code}` : first);
    });
    from.once('data', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

export interface OpenedNetwork {
  /** What to run a program with, to have it in this network. */
  enter: string[];
  /** A folder with `resolv.conf`, `hosts` and the `filter` for sockets. */
  files: string;
  close(): void;
}

/**
 * A network namespace of the user's own, with the rules in it before it is
 * connected. Nobody needs root for it. It ends with `close`, or the daemon.
 */
export async function openInternetOnly(): Promise<OpenedNetwork> {
  const [nft, slirp, unshare, nsenter] = [
    hostTool('nft'),
    hostTool('slirp4netns'),
    hostTool('unshare'),
    hostTool('nsenter'),
  ];
  const filter = socketFilter();
  const files = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-net-'));
  const children: ChildProcess[] = [];
  const close = () => {
    for (const child of children) child.kill('SIGKILL');
    fs.rmSync(files, { recursive: true, force: true });
  };
  try {
    fs.writeFileSync(
      path.join(files, 'resolv.conf'),
      `nameserver ${RESOLVER}\n`
    );
    fs.writeFileSync(path.join(files, 'hosts'), '127.0.0.1 localhost\n');
    fs.writeFileSync(path.join(files, 'filter'), filter);

    const env = hostToolEnv();
    const holder = spawn(
      unshare,
      [
        ...['--user', '--map-root-user', '--net', '--', 'sh', '-c'],
        // It stays for as long as its input is open
        '"$1" "$2" && echo ready && exec cat >/dev/null',
        ...['sh', nft, internetOnlyRules()],
      ],
      { env, stdio: ['pipe', 'pipe', 'pipe'] }
    );
    children.push(holder);
    holder.stdin.on('error', () => undefined);
    await firstWord(holder, holder.stdout);

    const pid = String(holder.pid);
    const cable = spawn(
      slirp,
      [
        ...['--configure', '--mtu=65520', '--disable-host-loopback'],
        ...['--disable-dns', '--enable-sandbox', '--enable-seccomp'],
        ...['--ready-fd=3', '--exit-fd=4', pid, 'tap0'],
      ],
      { env, stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] }
    );
    children.push(cable);
    cable.stdio[4]?.on('error', () => undefined);
    await firstWord(cable, cable.stdio[3] as Readable);
    return {
      enter: [
        ...[nsenter, '--target', pid, '--user', '--net'],
        ...['--preserve-credentials', '--'],
      ],
      files,
      close,
    };
  } catch (error) {
    close();
    throw error;
  }
}
