/** The encryption and signature of Web Push, by the examples in the RFCs. */
import {
  createDecipheriv,
  createECDH,
  createPublicKey,
  hkdfSync,
  verify,
} from 'crypto';
import { expect, it } from 'vitest';
import {
  aes128gcm,
  encryptFor,
  OfficeKey,
} from '../../../src/runtime/push/web-push';

const bytes = (text: string) => Buffer.from(text, 'base64url');

const RECEIVER = {
  secret: 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94',
  p256dh:
    'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
};

it('encrypts the example of RFC 8188, section 3.1', () => {
  expect(
    aes128gcm(
      Buffer.from('I am the walrus'),
      bytes('yqdlZ-tYemfogSmv7Ws5PQ'),
      bytes('I1BsxtFttlv3u_Oo94xnmw')
    ).toString('base64url')
  ).toBe(
    'I1BsxtFttlv3u_Oo94xnmwAAEAAA-NAVub2qFgBEuQKRapoZu-IxkIva3MEB1PD-ly8Thjg'
  );
});

it('encrypts the example of RFC 8291, section 5', () => {
  const sender = createECDH('prime256v1');
  sender.setPrivateKey(bytes('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'));
  expect(
    encryptFor(RECEIVER, 'When I grow up, I want to be a watermelon', {
      sender,
      salt: bytes('DGv6ra1nlYgDCS1FRnbzlw'),
    }).toString('base64url')
  ).toBe(
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN'
  );
});

it('has a key and a salt of its own for each message, that the browser can read', () => {
  const read = (body: Buffer) => {
    const receiver = createECDH('prime256v1');
    receiver.setPrivateKey(bytes(RECEIVER.secret));
    const salt = body.subarray(0, 16);
    const sender = body.subarray(21, 86);
    const hkdf = (
      key: Buffer,
      by: Buffer,
      info: string | Buffer,
      size: number
    ) => Buffer.from(hkdfSync('sha256', key, by, info, size));
    const key = hkdf(
      receiver.computeSecret(sender),
      bytes(RECEIVER.auth),
      Buffer.concat([
        Buffer.from('WebPush: info\0'),
        bytes(RECEIVER.p256dh),
        sender,
      ]),
      32
    );
    const decipher = createDecipheriv(
      'aes-128-gcm',
      hkdf(key, salt, 'Content-Encoding: aes128gcm\0', 16),
      hkdf(key, salt, 'Content-Encoding: nonce\0', 12)
    );
    decipher.setAuthTag(body.subarray(-16));
    const text = Buffer.concat([
      decipher.update(body.subarray(86, -16)),
      decipher.final(),
    ]);
    return text.subarray(0, -1).toString();
  };
  const [one, two] = [encryptFor(RECEIVER, 'é'), encryptFor(RECEIVER, 'é')];
  expect([read(one), read(two)]).toEqual(['é', 'é']);
  expect(one.subarray(0, 86).equals(two.subarray(0, 86))).toBe(false);
});

it('refuses keys that no browser gives, and what is too long', () => {
  expect(() => encryptFor({ ...RECEIVER, auth: 'AAAA' }, 'x')).toThrow();
  const offCurve = Buffer.alloc(65, 1);
  offCurve[0] = 4;
  expect(() =>
    encryptFor({ ...RECEIVER, p256dh: offCurve.toString('base64url') }, 'x')
  ).toThrow();
  expect(() => encryptFor(RECEIVER, 'x'.repeat(4096))).toThrow('Too long');
});

/** Checks the signature with the key in it, and returns the claims. */
function readAuthorization(header: string) {
  const [, head, claims, signature, key] = header.match(
    /^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/
  )!;
  const point = bytes(key!);
  const good = verify(
    'sha256',
    Buffer.from(`${head}.${claims}`),
    {
      key: createPublicKey({
        format: 'jwk',
        key: {
          kty: 'EC',
          crv: 'P-256',
          x: point.subarray(1, 33).toString('base64url'),
          y: point.subarray(33).toString('base64url'),
        },
      }),
      dsaEncoding: 'ieee-p1363',
    },
    bytes(signature!)
  );
  return {
    good,
    key,
    head: JSON.parse(bytes(head!).toString()),
    claims: JSON.parse(bytes(claims!).toString()),
  };
}

it('checks the example of RFC 8292, section 2.4, and signs the same way', () => {
  // A signature differs each time: that this check takes the RFC's own says
  // that it is a good check of ours
  const example = readAuthorization(
    'vapid t=eyJ0eXAiOiJKV1QiLCJhbGciOiJFUzI1NiJ9.eyJhdWQiOiJodHRwczovL3B1c2guZXhhbXBsZS5uZXQiLCJleHAiOjE0NTM1MjM3NjgsInN1YiI6Im1haWx0bzpwdXNoQGV4YW1wbGUuY29tIn0.i3CYb7t4xfxCDquptFOepC9GAu_HLGkMlMuCGSK2rpiUfnK9ojFwDXb1JrErtmysazNjjvW2L9OkSSHzvoD1oA, k=BA1Hxzyi1RUM1b5wjxsn7nGxAszw2u61m164i3MrAIxHF6YK5h4SDYic-dRuU_RCPCfA5aq9ojSwk5Y2EmClBPs'
  );
  expect(example.good).toBe(true);

  const now = Date.parse('2026-01-01T00:00:00.000Z');
  const office = OfficeKey.create();
  const ours = readAuthorization(
    office.authorization(
      'https://push.example.net/p/secret',
      'mailto:push@example.com',
      now
    )
  );
  expect(ours).toEqual({
    good: true,
    key: office.publicKey,
    head: example.head,
    claims: {
      aud: 'https://push.example.net',
      exp: now / 1000 + 12 * 3600,
      sub: 'mailto:push@example.com',
    },
  });
  expect(new OfficeKey(office.secret).publicKey).toBe(office.publicKey);
});

it('takes a private key that starts with zeros', () => {
  const small = Buffer.alloc(32);
  small[31] = 5;
  const key = new OfficeKey(small.toString('base64url'));
  expect(
    readAuthorization(key.authorization('https://a.example', 'mailto:a@b.c'))
      .good
  ).toBe(true);
});
