// 웹 푸시 보내기 (RFC 8291 암호화, RFC 8292 VAPID). 외부 패키지 없이 node:crypto만 씁니다.
// 알림 내용에는 응답 원문을 넣지 않습니다. 잠금 화면에 보여도 괜찮은 문장만 보냅니다.
import {
  createECDH,
  createCipheriv,
  createPrivateKey,
  hkdfSync,
  randomBytes,
  sign,
} from 'node:crypto';

const b64u = buffer => Buffer.from(buffer).toString('base64url');
const fromB64u = text => Buffer.from(String(text || ''), 'base64url');

/** 새 VAPID 키 한 쌍. `node -e "import('./server/work/web-push.mjs').then(m=>console.log(m.generateVapidKeys()))"` */
export function generateVapidKeys() {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return {publicKey: b64u(ecdh.getPublicKey()), privateKey: b64u(ecdh.getPrivateKey())};
}

function vapidKey({publicKey, privateKey}) {
  const pub = fromB64u(publicKey);
  if (pub.length !== 65 || pub[0] !== 4)
    throw new Error('VAPID public key must be an uncompressed P-256 point');
  return createPrivateKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      d: b64u(fromB64u(privateKey)),
      x: b64u(pub.subarray(1, 33)),
      y: b64u(pub.subarray(33, 65)),
    },
    format: 'jwk',
  });
}

export function vapidHeader(endpoint, vapid, now = Date.now()) {
  const header = b64u(JSON.stringify({typ: 'JWT', alg: 'ES256'}));
  const claims = b64u(
    JSON.stringify({
      aud: new URL(endpoint).origin,
      exp: Math.floor(now / 1000) + 12 * 3600,
      sub: vapid.subject,
    }),
  );
  const signature = sign('sha256', Buffer.from(`${header}.${claims}`), {
    key: vapidKey(vapid),
    dsaEncoding: 'ieee-p1363',
  });
  return `vapid t=${header}.${claims}.${b64u(signature)}, k=${vapid.publicKey}`;
}

/** 브라우저가 준 구독 키로 내용을 암호화합니다 (aes128gcm, 레코드 하나). */
export function encryptPayload(
  subscription,
  payload,
  {salt = randomBytes(16), serverKeys = null} = {},
) {
  const userPublic = fromB64u(subscription.keys?.p256dh);
  const authSecret = fromB64u(subscription.keys?.auth);
  if (userPublic.length !== 65 || authSecret.length < 16)
    throw new Error('Invalid subscription keys');
  const ecdh = serverKeys || createECDH('prime256v1');
  if (!serverKeys) ecdh.generateKeys();
  const serverPublic = ecdh.getPublicKey();
  const shared = ecdh.computeSecret(userPublic);
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), userPublic, serverPublic]);
  const ikm = Buffer.from(hkdfSync('sha256', shared, authSecret, keyInfo, 32));
  const cek = Buffer.from(
    hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16),
  );
  const nonce = Buffer.from(
    hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12),
  );
  const cipher = createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([
    cipher.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(4096, 16);
  header.writeUInt8(serverPublic.length, 20);
  return Buffer.concat([header, serverPublic, body]);
}

/** 구독마다 알림을 보냅니다. 만료된 구독(404, 410)은 gone 목록으로 돌려줍니다. */
export async function sendPush(subscriptions, message, vapid, fetcher = fetch) {
  const payload = JSON.stringify(message);
  const results = await Promise.allSettled(
    subscriptions.map(async subscription => {
      const response = await fetcher(subscription.endpoint, {
        method: 'POST',
        headers: {
          Authorization: vapidHeader(subscription.endpoint, vapid),
          TTL: '86400',
          Urgency: 'normal',
          'Content-Encoding': 'aes128gcm',
          'Content-Type': 'application/octet-stream',
        },
        body: encryptPayload(subscription, payload),
        signal: AbortSignal.timeout(8000),
      });
      return {endpoint: subscription.endpoint, status: response.status};
    }),
  );
  const done = results.map((r, i) =>
    r.status === 'fulfilled' ? r.value : {endpoint: subscriptions[i].endpoint, status: 0},
  );
  return {
    sent: done.filter(r => r.status >= 200 && r.status < 300).length,
    gone: done.filter(r => r.status === 404 || r.status === 410).map(r => r.endpoint),
  };
}
