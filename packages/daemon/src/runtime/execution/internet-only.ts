/**
 * A network that reaches the internet and nothing of the user's own (ADR-038).
 * The rules are the kernel's, in a network namespace that the program in the
 * sandbox shares but has no rights over. They look at each packet, so neither
 * a name that changes nor a program that picks its own way gets around them.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import * as fs from 'node:fs';
import { isIPv4 } from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import type { Readable } from 'node:stream';
import { errorMessage } from '@svanschooten/ai-office-core/errors';
import { hostToolEnv } from './process';

/**
 * Who looks up names, unless the user turned it off: Quad9, a public service.
 * This computer's own name server is often the router itself.
 */
export const QUAD9 = '9.9.9.9';

/** Of systemd-resolved: where programs ask it, and whom it asks itself. */
const RESOLVED_STUBS = ['127.0.0.53', '127.0.0.54'];
const RESOLVED_FILE = '/run/systemd/resolve/resolv.conf';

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

/** With Quad9 off: why this computer's name server can't be used. Nothing ran. */
export class NameServerError extends Error {
  constructor(why: string) {
    super(
      `Nothing ran: Quad9 is off, so names are looked up at this computer's own name server, and ${why}. Turn Quad9 on (ai-office office quad9 on), or put the address of a name server that can be reached, such as your router's, in /etc/resolv.conf.`
    );
  }
}

/**
 * This computer's own name server, for a sandbox. `sameComputer` says that the
 * sandbox's network starts from here, not from Docker's.
 */
export function ownNameServer(
  sameComputer: boolean,
  file = '/etc/resolv.conf',
  interfaces = os.networkInterfaces()
): string {
  const serversIn = (at: string): string[] => {
    try {
      return [
        ...fs.readFileSync(at, 'utf8').matchAll(/^\s*nameserver\s+(\S+)/gm),
      ].map(found => found[1]!);
    } catch {
      return [];
    }
  };
  const named = serversIn(file);
  const servers = named.some(at => RESOLVED_STUBS.includes(at))
    ? serversIn(RESOLVED_FILE)
    : named;
  const usual = servers.filter(at => isIPv4(at));
  if (usual.length === 0) {
    throw new NameServerError(
      servers.length === 0
        ? `${file} names none`
        : `it only has an IPv6 address (${servers.join(', ')}), which sandboxes don't have`
    );
  }
  // Only programs of this computer itself can ask it there, such as WSL's own
  const local = Object.values(interfaces)
    .flatMap(found => found ?? [])
    .filter(({ internal }) => internal)
    .map(({ address }) => address);
  const found = usual.find(
    at => !at.startsWith('127.') && (sameComputer || !local.includes(at))
  );
  if (found === undefined) {
    throw new NameServerError(
      `${usual.join(', ')} only answers on this computer, not in ${sameComputer ? 'a sandbox' : "Docker's network"}`
    );
  }
  return found;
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
 * addresses there, so none of it can be told from the internet. Of a name
 * server of your own only what answers for names is open.
 */
export function internetOnlyRules(
  /** This computer's own name server, where names are looked up there. */
  nameServer?: string,
  interfaces = os.networkInterfaces()
): string {
  const refused = [...new Set([...NOT_INTERNET, ...ownNetworks(interfaces)])];
  const names =
    nameServer === undefined
      ? ''
      : `
    ip daddr ${nameServer} meta l4proto { tcp, udp } th dport 53 accept
    ip daddr ${nameServer} reject`;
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
    meta nfproto ipv6 reject${names}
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

/** The container the office itself runs in, by id; undefined outside one. */
export function ownContainer(
  mounts = '/proc/self/mountinfo',
  mark = '/.dockerenv'
): string | undefined {
  if (!fs.existsSync(mark)) return undefined;
  // Docker mounts a few files of its own there, from the container's folder
  const found = /\/containers\/([0-9a-f]{64})\/hostname /.exec(
    fs.readFileSync(mounts, 'utf8')
  );
  return found?.[1] ?? os.hostname();
}

/** `AF_VSOCK`: straight to the host of a virtual machine, past any network. */
const AF_VSOCK = 40;
const EPERM = 1;
const ENOSYS = 38;

/** By processor, and its 32-bit kin: its number, and that of `socket`. */
const SYSCALLS: Record<string, [arch: number, socket: number][]> = {
  x64: [
    [0xc000003e, 41],
    [0x40000003, 359],
  ],
  arm64: [
    [0xc00000b7, 198],
    [0x40000028, 281],
  ],
};
const IO_URING_SETUP = 425;
/** Of 32-bit x86: does the same as `socket`, but hides for what. */
const SOCKETCALL = 102;
const X86_32 = 0x40000003;

/**
 * A seccomp filter against the ways around a sandbox's network: sockets to the
 * host of a virtual machine, made directly, by a 32-bit program or through
 * io_uring. Docker's own filter has these already. Undefined for a processor
 * it isn't made for.
 */
export function socketFilter(arch: string = process.arch): Buffer | undefined {
  const kinds = SYSCALLS[arch];
  if (kinds === undefined) return undefined;
  const [load, equal, and, ret] = [0x20, 0x15, 0x54, 0x06];
  const [allow, errno] = [0x7fff0000, 0x00050000];
  // Each: code, value, and the names of where to go if it equals, or not
  type Step = {
    is?: string;
    code: number;
    value: number;
    yes?: string;
    no?: string;
  };
  const steps: Step[] = [
    { code: load, value: 4 }, // the processor's kind
    ...kinds.map(([kind], i) => ({
      code: equal,
      value: kind,
      yes: `kind${i}`,
    })),
    { code: ret, value: errno | ENOSYS },
    ...kinds.flatMap(([kind, socket], i): Step[] => [
      { is: `kind${i}`, code: load, value: 0 }, // the call
      { code: and, value: 0xbfffffff }, // x32's calls have a bit more
      { code: equal, value: IO_URING_SETUP, yes: 'missing' },
      ...(kind === X86_32
        ? [{ code: equal, value: SOCKETCALL, yes: 'missing' }]
        : []),
      { code: equal, value: socket, yes: 'family', no: 'fine' },
    ]),
    { is: 'family', code: load, value: 16 }, // the socket's family
    { code: equal, value: AF_VSOCK, yes: 'refused' },
    { is: 'fine', code: ret, value: allow },
    { is: 'refused', code: ret, value: errno | EPERM },
    { is: 'missing', code: ret, value: errno | ENOSYS },
  ];
  const skip = (from: number, to: string | undefined) =>
    to === undefined ? 0 : steps.findIndex(({ is }) => is === to) - from - 1;
  const bytes = Buffer.alloc(steps.length * 8);
  steps.forEach(({ code, value, yes, no }, i) => {
    bytes.writeUInt16LE(code, i * 8);
    bytes.writeUInt8(skip(i, yes), i * 8 + 2);
    bytes.writeUInt8(skip(i, no), i * 8 + 3);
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
  /** A folder with `resolv.conf` and `hosts`. */
  files: string;
  close(): void;
}

/**
 * A network namespace of the user's own, with the rules in it before it is
 * connected. Nobody needs root for it. It ends with `close`, or the daemon.
 */
export async function openInternetOnly(
  nameServer?: string
): Promise<OpenedNetwork> {
  const [nft, slirp, unshare, nsenter] = [
    hostTool('nft'),
    hostTool('slirp4netns'),
    hostTool('unshare'),
    hostTool('nsenter'),
  ];
  const files = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-office-net-'));
  const children: ChildProcess[] = [];
  const close = () => {
    for (const child of children) child.kill('SIGKILL');
    fs.rmSync(files, { recursive: true, force: true });
  };
  try {
    fs.writeFileSync(
      path.join(files, 'resolv.conf'),
      `nameserver ${nameServer ?? QUAD9}\n`
    );
    fs.writeFileSync(path.join(files, 'hosts'), '127.0.0.1 localhost\n');

    const env = hostToolEnv();
    const holder = spawn(
      unshare,
      [
        ...['--user', '--map-root-user', '--net', '--', 'sh', '-c'],
        // It stays for as long as its input is open
        '"$1" "$2" && echo ready && exec cat >/dev/null',
        ...['sh', nft, internetOnlyRules(nameServer)],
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
