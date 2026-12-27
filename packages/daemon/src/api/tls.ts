/** The server's certificate: yours, or one it makes and keeps. */
import { X509Certificate } from 'crypto';
import * as fs from 'fs';
import * as net from 'net';
import * as os from 'os';
import * as path from 'path';
import { createSecureContext } from 'tls';
import { generate } from 'selfsigned';
import {
  ConfigurationError,
  errorMessage,
} from '@svanschooten/ai-office-core/errors';
import { Logger } from '@svanschooten/ai-office-core/logger';

export type TlsSettings = 'self-signed' | { cert: string; key: string };

export interface TlsMaterial {
  cert: string;
  key: string;
  /** SHA-256 of the certificate, for clients to pin. */
  fingerprint: string;
}

/** Long, as changing the certificate breaks every client's pin. */
const SELF_SIGNED_DAYS = 3650;

export function selfSignedFiles(home: string): { cert: string; key: string } {
  return {
    cert: path.join(home, 'tls', 'self-signed.crt'),
    key: path.join(home, 'tls', 'self-signed.key'),
  };
}

/** Read a certificate and its key, and check that they belong together. */
export function loadCertificate(files: {
  cert: string;
  key: string;
}): TlsMaterial {
  try {
    const cert = fs.readFileSync(files.cert, 'utf8');
    const key = fs.readFileSync(files.key, 'utf8');
    createSecureContext({ cert, key });
    return {
      cert,
      key,
      fingerprint: new X509Certificate(cert).fingerprint256,
    };
  } catch (error) {
    throw new ConfigurationError(
      `Can not use the TLS certificate ${files.cert} with key ${files.key}: ${errorMessage(error)}`
    );
  }
}

async function create(
  files: { cert: string; key: string },
  names: readonly string[]
): Promise<void> {
  const all = new Set([
    'localhost',
    '127.0.0.1',
    '::1',
    os.hostname(),
    ...names.map(n => n.replace(/^\[|\]$/g, '')),
  ]);
  const notAfter = new Date();
  notAfter.setDate(notAfter.getDate() + SELF_SIGNED_DAYS);
  const made = await generate([{ name: 'commonName', value: 'ai-office' }], {
    keyType: 'ec',
    algorithm: 'sha256',
    notAfterDate: notAfter,
    extensions: [
      { name: 'basicConstraints', cA: false, critical: true },
      { name: 'keyUsage', digitalSignature: true, critical: true },
      { name: 'extKeyUsage', serverAuth: true },
      {
        name: 'subjectAltName',
        altNames: Array.from(all, name =>
          net.isIP(name) === 0
            ? { type: 2 as const, value: name }
            : { type: 7 as const, ip: name }
        ),
      },
    ],
  });
  fs.mkdirSync(path.dirname(files.key), { recursive: true, mode: 0o700 });
  fs.rmSync(files.key, { force: true });
  fs.writeFileSync(files.key, made.private, { mode: 0o600 });
  fs.writeFileSync(files.cert, made.cert);
}

/**
 * The certificate to serve with. A self-signed one is made on first use, for
 * `names` besides this machine's own, and kept.
 */
export async function loadTls(
  settings: TlsSettings,
  home: string,
  names: readonly string[] = []
): Promise<TlsMaterial> {
  if (settings !== 'self-signed') return loadCertificate(settings);
  const files = selfSignedFiles(home);
  if (!fs.existsSync(files.cert) || !fs.existsSync(files.key)) {
    await create(files, names);
  } else {
    const expires = new X509Certificate(fs.readFileSync(files.cert)).validTo;
    if (Date.parse(expires) <= Date.now()) {
      Logger.warn(
        'API: the self-signed certificate expired; clients need the new fingerprint'
      );
      await create(files, names);
    }
  }
  return loadCertificate(files);
}
