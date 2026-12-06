import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createECDH, createDecipheriv, createPublicKey, hkdfSync, verify} from 'node:crypto';
import {
  splitAnswer,
  classify,
  buildOpinions,
  normalizeResponse,
  sheetRowsToRaw,
  markdownTable,
  tokens,
  wordFrequencies,
} from '../public/council/analysis.js';
import {encryptPayload, vapidHeader, generateVapidKeys} from '../server/work/web-push.mjs';
import {councilRoutes, cleanIncoming} from '../server/work/council.mjs';
import {canViewCouncil} from '../server/policy.mjs';

// 실제 응답이 아닌 시험용 문장입니다.
const HEADERS = [
  'Timestamp',
  'Email Address',
  '1-1. 현 시점에 회사에 묻고 싶은 안건이 있다면 제안해 주세요.',
  '2-1 제도/정책 (예: 근무 제도, 휴가 정책 등)',
  '2-2 복리후생 (예: 건강검진, 단체상해보험, 기술/특허 보상 등)',
  '3-1. 전달하거나 요청하고 싶은 고충 의견이 있다면 적어주세요. ',
  '4-1. 작성자의 소속을 선택해 주세요. ',
  '4-2. 작성자의 이름을 작성해 주세요. ',
];
const SHEET = [
  HEADERS,
  [
    '11/02/2026 10:00:00',
    'a@example.com',
    '1. 상장 일정\nIPO 일정이 궁금합니다.\n2. 승진 기준\n올해 승진 기준을 알고 싶습니다.',
    '[야근]\n야근 다음 날 늦게 출근해도 되는지 알고 싶습니다.',
    '- 건강검진 지원\n- 도서 구매 지원',
    '간식이 줄어 사기가 떨어졌습니다. 저는 지난달에 이 일을 겪었습니다.',
    '시험본부',
    '홍길동',
  ],
  ['11/03/2026 09:30:00', 'b@example.com', '', '', '', '', '시험본부', ''],
];

test('answers split into opinions by numbers, brackets and bullets', () => {
  assert.deepEqual(
    splitAnswer('1. 상장 일정\nIPO 일정이 궁금합니다.\n2. 승진\n기준이 궁금합니다.').map(p => [
      p.title,
      p.text,
    ]),
    [
      ['상장 일정', 'IPO 일정이 궁금합니다.'],
      ['승진', '기준이 궁금합니다.'],
    ],
  );
  assert.deepEqual(splitAnswer('[야근]\n늦게 출근해도 되나요?'), [
    {text: '늦게 출근해도 되나요?', context: '야근'},
  ]);
  assert.equal(splitAnswer('- 하나\n- 둘\n- 셋').length, 3);
  assert.equal(splitAnswer('그냥 한 문장입니다.').length, 1);
});

test('opinions get a topic, interview signals and a stable id', () => {
  const responses = sheetRowsToRaw(SHEET).map(normalizeResponse);
  assert.equal(responses.length, 2, 'rows count even when every answer is empty');
  assert.equal(responses[0].submittedAt, '2026-11-02T10:00:00+09:00');
  assert.equal(responses[0].department, '시험본부');
  const opinions = buildOpinions(responses);
  assert.equal(opinions.length, 6);
  assert.equal(opinions[0].topic, 'vision');
  assert.equal(opinions[1].topic, 'people');
  assert.equal(opinions[2].context, '야근');
  assert.equal(opinions[2].topic, 'work');
  const grievance = opinions.find(o => o.question === 'q3-1');
  assert.equal(grievance.interview, 'candidate');
  assert.deepEqual(
    grievance.reasons.map(r => r.key),
    ['grievance', 'experience', 'feeling'],
  );
  assert.equal(classify('아무 상관 없는 말').topic, 'other');
  const edited = buildOpinions(responses, {
    [opinions[0].id]: {topic: 'council', interview: 'need', note: '확인'},
  })[0];
  assert.deepEqual(
    [edited.topic, edited.topicEdited, edited.interview, edited.note],
    ['council', true, 'need', '확인'],
  );
});

test('markdown table matches the quarterly document and escapes pipes', () => {
  const table = markdownTable([
    {department: '시험본부', context: '야근', title: '', text: 'A | B\n다음 줄', note: '후속'},
  ]);
  assert.equal(
    table,
    '| 부서 | 근로자 의견 | 비고 |\n| --- | --- | --- |\n| 시험본부 | [야근]<br>A \\| B<br>다음 줄 | 후속 |',
  );
});

test('word counts drop particles, verb endings and filler words', () => {
  assert.deepEqual(tokens('점심 식대를 지원해 주셨으면 좋겠습니다'), ['점심', '식대', '지원']);
  const words = wordFrequencies([
    {id: '1', text: '식대 식대 식대', topic: 'food'},
    {id: '2', text: '식대가 필요합니다', topic: 'food'},
  ]);
  assert.equal(words[0].word, '식대');
  assert.equal(words[0].count, 2, 'one opinion counts a word once');
});

test('only the site owner may view council answers', () => {
  assert.equal(canViewCouncil({role: 'editor', mode: 'supabase', isOwner: true}), true);
  assert.equal(canViewCouncil({role: 'editor', mode: 'local'}), true);
  assert.equal(canViewCouncil({role: 'editor', mode: 'supabase', isOwner: false}), false);
  assert.equal(canViewCouncil({role: 'reader', mode: 'supabase', isOwner: true}), false);
  assert.equal(canViewCouncil({role: 'selectstar_reader', mode: 'supabase'}), false);
  assert.equal(canViewCouncil(null), false);
});

function decrypt(body, receiver, auth) {
  const salt = body.subarray(0, 16),
    idLength = body[20];
  const serverPublic = body.subarray(21, 21 + idLength);
  const shared = receiver.computeSecret(serverPublic);
  const info = Buffer.concat([
    Buffer.from('WebPush: info\0'),
    receiver.getPublicKey(),
    serverPublic,
  ]);
  const ikm = Buffer.from(hkdfSync('sha256', shared, auth, info, 32));
  const cek = Buffer.from(
    hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16),
  );
  const nonce = Buffer.from(
    hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12),
  );
  const data = body.subarray(21 + idLength);
  const decipher = createDecipheriv('aes-128-gcm', cek, nonce);
  decipher.setAuthTag(data.subarray(data.length - 16));
  const plain = Buffer.concat([
    decipher.update(data.subarray(0, data.length - 16)),
    decipher.final(),
  ]);
  assert.equal(plain.at(-1), 2, 'last record delimiter');
  return plain.subarray(0, -1).toString('utf8');
}
function browser() {
  const receiver = createECDH('prime256v1');
  receiver.generateKeys();
  const auth = Buffer.from('0123456789abcdef');
  return {
    receiver,
    auth,
    subscription: {
      endpoint: 'https://push.example.test/send/abc',
      keys: {
        p256dh: receiver.getPublicKey().toString('base64url'),
        auth: auth.toString('base64url'),
      },
    },
  };
}

test('web push payload decrypts with the browser keys and VAPID signs for the push origin', () => {
  const {receiver, auth, subscription} = browser();
  assert.equal(
    decrypt(encryptPayload(subscription, '{"title":"새 응답"}'), receiver, auth),
    '{"title":"새 응답"}',
  );
  const keys = generateVapidKeys();
  const header = vapidHeader(subscription.endpoint, {...keys, subject: 'mailto:owner@example.com'});
  const [, jwt, k] = header.match(/^vapid t=([^,]+), k=(.+)$/);
  assert.equal(k, keys.publicKey);
  const [h, c, s] = jwt.split('.');
  assert.equal(JSON.parse(Buffer.from(c, 'base64url')).aud, 'https://push.example.test');
  const pub = Buffer.from(keys.publicKey, 'base64url');
  const key = createPublicKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      x: pub.subarray(1, 33).toString('base64url'),
      y: pub.subarray(33).toString('base64url'),
    },
    format: 'jwk',
  });
  assert.ok(
    verify(
      'sha256',
      Buffer.from(`${h}.${c}`),
      {key, dsaEncoding: 'ieee-p1363'},
      Buffer.from(s, 'base64url'),
    ),
  );
});

async function harness(access, environment = {}) {
  const rootDir = await mkdtemp(path.join(tmpdir(), 'council-'));
  const sent = [];
  const out = {};
  const send = (res, status, value, type, extras = {}) =>
    Object.assign(out, {status, value, type, extras});
  const redirect = (res, location) => Object.assign(out, {status: 303, location});
  const handler = councilRoutes({
    authorize: async () => access,
    authFetch: async () => {
      throw new Error('no network in tests');
    },
    bearer: () => ({}),
    send,
    redirect,
    rootDir,
    environment,
    body: async req => req.body,
    fetcher: async (url, options) => {
      sent.push({url, options});
      return {status: 201};
    },
  });
  const call = async (method, pathname, {body = '', headers = {}} = {}) => {
    for (const key of Object.keys(out)) delete out[key];
    const handled = await handler({method, headers, body}, {}, new URL('http://local' + pathname));
    return {handled, ...out};
  };
  return {rootDir, call, sent};
}

test('council page and data refuse everyone but the owner', async () => {
  for (const access of [
    null,
    {role: 'editor', mode: 'supabase', isOwner: false, token: 't'},
    {role: 'selectstar_reader', mode: 'supabase', token: 't'},
  ]) {
    const {call} = await harness(access);
    const page = await call('GET', '/work/council');
    const data = await call('GET', '/api/council');
    assert.equal(page.status, access ? 403 : 303);
    assert.equal(data.status, access ? 403 : 401);
    assert.doesNotMatch(JSON.stringify(data.value), /example\.com/);
  }
  const {call} = await harness({role: 'editor', mode: 'local'});
  assert.equal((await call('GET', '/work/council')).status, 200);
  assert.equal((await call('GET', '/api/elsewhere')).handled, false);
});

test('webhook checks the secret, stores new rows and notifies devices once', async () => {
  const secret = 'local-test-secret-0123456789';
  const keys = generateVapidKeys();
  const {rootDir, call, sent} = await harness(
    {role: 'editor', mode: 'local'},
    {
      COUNCIL_WEBHOOK_SECRET: secret,
      VAPID_PUBLIC_KEY: keys.publicKey,
      VAPID_PRIVATE_KEY: keys.privateKey,
      VAPID_SUBJECT: 'mailto:owner@example.com',
    },
  );
  const {receiver, auth, subscription} = browser();
  await mkdir(path.join(rootDir, 'private/council'), {recursive: true});
  await writeFile(
    path.join(rootDir, 'private/council/subscriptions.json'),
    JSON.stringify([subscription]),
  );
  const rows = [
    {
      submittedAt: '2026-11-02T01:00:00.000Z',
      email: 'a@example.com',
      values: {
        Timestamp: '2026-11-02T01:00:00.000Z',
        'Email Address': 'a@example.com',
        '3-1. 고충': '시험 문장입니다.',
      },
    },
  ];
  const wrong = await call('POST', '/api/council/webhook', {
    body: JSON.stringify({rows}),
    headers: {'x-council-secret': 'wrong-secret-wrong-secret-00'},
  });
  assert.equal(wrong.status, 401);
  const first = await call('POST', '/api/council/webhook', {
    body: JSON.stringify({rows}),
    headers: {'x-council-secret': secret},
  });
  assert.deepEqual(first.value, {ok: true, inserted: 1, total: 1, notified: 1});
  assert.equal(sent.length, 1);
  const message = JSON.parse(decrypt(Buffer.from(sent[0].options.body), receiver, auth));
  assert.equal(message.url, '/work/council');
  assert.doesNotMatch(message.body, /시험 문장/, 'the notification never carries the answer');
  const again = await call('POST', '/api/council/webhook', {
    body: JSON.stringify({rows}),
    headers: {'x-council-secret': secret},
  });
  assert.deepEqual(again.value, {ok: true, inserted: 0, total: 1, notified: 0});
  assert.equal(sent.length, 1);
  const stored = JSON.parse(
    await readFile(path.join(rootDir, 'private/council/responses.json'), 'utf8'),
  );
  assert.equal(stored.length, 1);
  assert.equal(stored[0].id, cleanIncoming(rows)[0].id);
  const data = await call('GET', '/api/council');
  assert.equal(data.value.responses.length, 1);
  assert.equal(data.value.push.publicKey, keys.publicKey);
});

test('reviews save topic, interview state and note, and reject unknown values', async () => {
  const {call} = await harness({role: 'editor', mode: 'local'});
  const ok = await call('PUT', '/api/council/review', {
    body: JSON.stringify({
      opinionId: 'abc123def456:q1-1:0',
      topic: 'food',
      interview: 'need',
      note: '메모',
    }),
  });
  assert.equal(ok.status, 200);
  assert.deepEqual((await call('GET', '/api/council')).value.reviews, {
    'abc123def456:q1-1:0': {topic: 'food', interview: 'need', note: '메모'},
  });
  assert.equal(
    (
      await call('PUT', '/api/council/review', {
        body: JSON.stringify({opinionId: 'abc123def456:q1-1:0', topic: 'nope'}),
      })
    ).status,
    400,
  );
});

test('the setup button makes a sheet script whose secret and push keys work without any env', async () => {
  const {call, sent} = await harness({role: 'editor', mode: 'local'});
  assert.equal((await call('GET', '/api/council')).value.push.prepared, false);
  const made = await call('POST', '/api/council/prepare', {
    headers: {host: 'www.kyohoon.app', 'x-forwarded-proto': 'https'},
  });
  assert.equal(made.status, 200);
  const secret = made.value.script.match(/const COUNCIL_SECRET = '([^']+)'/)[1];
  assert.match(secret, /^[A-Za-z0-9_-]{43}$/);
  assert.match(
    made.value.script,
    /const COUNCIL_URL = 'https:\/\/www\.kyohoon\.app\/api\/council\/webhook'/,
  );
  assert.doesNotMatch(made.value.script, /__COUNCIL_(SECRET|URL)__'/);
  const publicKey = made.value.push.publicKey;
  assert.equal(Buffer.from(publicKey, 'base64url').length, 65);
  const status = (await call('GET', '/api/council')).value.push;
  assert.deepEqual([status.prepared, status.publicKey], [true, publicKey]);

  const {receiver, auth} = browser();
  const subscription = {
    endpoint: 'https://push.example.com/abc123',
    keys: {p256dh: receiver.getPublicKey().toString('base64url'), auth: auth.toString('base64url')},
  };
  assert.equal(
    (await call('POST', '/api/council/push', {body: JSON.stringify({subscription})})).status,
    200,
  );
  const rows = [
    {
      submittedAt: '2026-11-03T01:00:00.000Z',
      email: 'b@example.com',
      values: {'3-1. 고충': '문장'},
    },
  ];
  const hook = await call('POST', '/api/council/webhook', {
    body: JSON.stringify({rows}),
    headers: {'x-council-secret': secret},
  });
  assert.deepEqual(hook.value, {ok: true, inserted: 1, total: 1, notified: 1});
  assert.match(sent[0].options.headers.Authorization, new RegExp(`k=${publicKey}$`));

  // 다시 만들면 예전 비밀값은 끊기고, 알림 키는 그대로라 켜 둔 기기는 유지됩니다.
  const remade = await call('POST', '/api/council/prepare', {headers: {host: 'localhost:3000'}});
  assert.equal(remade.value.push.publicKey, publicKey);
  assert.match(remade.value.script, /'http:\/\/localhost:3000\/api\/council\/webhook'/);
  assert.equal(
    (
      await call('POST', '/api/council/webhook', {
        body: JSON.stringify({rows}),
        headers: {'x-council-secret': secret},
      })
    ).status,
    401,
  );
  assert.equal(
    (await call('POST', '/api/council/prepare', {headers: {host: 'evil.example/x'}})).status,
    400,
  );
});

test('the setup button is owner only', async () => {
  for (const access of [null, {role: 'editor', mode: 'supabase', isOwner: false, token: 't'}]) {
    const {call} = await harness(access);
    const made = await call('POST', '/api/council/prepare', {headers: {host: 'www.kyohoon.app'}});
    assert.equal(made.status, access ? 403 : 401);
    assert.equal(made.value.script, undefined);
  }
});
