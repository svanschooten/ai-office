/**
 * What Web Push needs, with Node's own crypto: a message only the browser can
 * read (RFC 8291, in the encoding of RFC 8188), and the office's signature for
 * the push service (VAPID, RFC 8292).
 */
import {
  createCipheriv,
  createECDH,
  createPrivateKey,
  hkdfSync,
  randomBytes,
  sign,
  type ECDH,
} from 'crypto';

const CURVE = 'prime256v1';
const RECORD_SIZE = 4096;
/** Ends the last, and only, record. */
const LAST_RECORD = 2;
const TAG_BYTES = 16;
/** A push service refuses one that is good for longer than a day. */
const SIGNATURE_SECONDS = 12 * 60 * 60;

const base64url = (data: string | Buffer) =>
  Buffer.from(data).toString('base64url');

const hkdf = (
  key: Buffer,
  salt: Buffer,
  info: string | Buffer,
  bytes: number
) => Buffer.from(hkdfSync('sha256', key, salt, info, bytes));

/** RFC 8188, in one record. `keyId` says which key it is made from. */
export function aes128gcm(
  text: Buffer,
  key: Buffer,
  salt: Buffer,
  keyId: Buffer = Buffer.alloc(0)
): Buffer {
  if (text.length + 1 + TAG_BYTES > RECORD_SIZE) {
    throw new RangeError('Too long for one record');
  }
  const cipher = createCipheriv(
    'aes-128-gcm',
    hkdf(key, salt, 'Content-Encoding: aes128gcm\0', 16),
    hkdf(key, salt, 'Content-Encoding: nonce\0', 12)
  );
  const size = Buffer.alloc(4);
  size.writeUInt32BE(RECORD_SIZE);
  return Buffer.concat([
    salt,
    size,
    Buffer.from([keyId.length]),
    keyId,
    cipher.update(text),
    cipher.update(Buffer.from([LAST_RECORD])),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
}

/** The keys a browser gave with its address, base64url. */
export interface BrowserKeys {
  p256dh: string;
  auth: string;
}

/** What only this browser can read. Throws when its keys are none. */
export function encryptFor(
  { p256dh, auth }: BrowserKeys,
  text: string,
  // Only the example in the RFC has these fixed
  {
    sender = newKeyPair(),
    salt = randomBytes(16),
  }: { sender?: ECDH; salt?: Buffer } = {}
): Buffer {
  const theirs = Buffer.from(p256dh, 'base64url');
  const secret = Buffer.from(auth, 'base64url');
  if (theirs.length !== 65 || secret.length !== 16) {
    throw new RangeError('Not the keys of a browser');
  }
  const ours = sender.getPublicKey();
  const info = Buffer.concat([Buffer.from('WebPush: info\0'), theirs, ours]);
  const key = hkdf(sender.computeSecret(theirs), secret, info, 32);
  return aes128gcm(Buffer.from(text), key, salt, ours);
}

function newKeyPair(): ECDH {
  const pair = createECDH(CURVE);
  pair.generateKeys();
  return pair;
}

/** The key that says to push services that a notification is from this office. */
export class OfficeKey {
  /** What a browser is given: it then takes notifications from this office only. */
  readonly publicKey: string;
  private readonly key;

  /** `secret` is the private key, base64url. */
  constructor(readonly secret: string) {
    const pair = createECDH(CURVE);
    pair.setPrivateKey(secret, 'base64url');
    const point = pair.getPublicKey();
    this.publicKey = base64url(point);
    this.key = createPrivateKey({
      format: 'jwk',
      key: {
        kty: 'EC',
        crv: 'P-256',
        x: base64url(point.subarray(1, 33)),
        y: base64url(point.subarray(33)),
        d: base64url(leftPadded(pair.getPrivateKey())),
      },
    });
  }

  static create(): OfficeKey {
    return new OfficeKey(base64url(leftPadded(newKeyPair().getPrivateKey())));
  }

  /** The `Authorization` for a push service: `contact` is whom it can ask. */
  authorization(endpoint: string, contact: string, now = Date.now()): string {
    const head = base64url(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
    const claims = base64url(
      JSON.stringify({
        aud: new URL(endpoint).origin,
        exp: Math.floor(now / 1000) + SIGNATURE_SECONDS,
        sub: contact,
      })
    );
    const signature = sign('sha256', Buffer.from(`${head}.${claims}`), {
      key: this.key,
      dsaEncoding: 'ieee-p1363',
    });
    return `vapid t=${head}.${claims}.${base64url(signature)}, k=${this.publicKey}`;
  }
}

/** Node leaves out zeros at the start, which a JWK has to have. */
const leftPadded = (key: Buffer) =>
  Buffer.concat([Buffer.alloc(32 - key.length), key]);
