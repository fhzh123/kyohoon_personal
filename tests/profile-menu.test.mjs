import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {JSDOM} from 'jsdom';
import {createHandler} from '../server/app.mjs';
import {homePage, workPage, loginPage, accessDeniedPage} from '../views/pages.mjs';
import {settingsPage} from '../views/settings.mjs';
import {profileMenu, profileOf} from '../views/profile-menu.mjs';
import {memberGrade, profileNickname} from '../server/policy.mjs';

const owner = {
  mode: 'supabase',
  role: 'editor',
  isOwner: true,
  email: 'owner@example.com',
  nickname: '',
};
const editor = {
  mode: 'supabase',
  role: 'editor',
  isOwner: false,
  email: 'editor@example.com',
  nickname: '편집자',
};
const reader = {mode: 'supabase', role: 'reader', email: 'reader@example.com'};
const company = {mode: 'supabase', role: 'selectstar_reader', email: 'company@example.com'};
const card = html => new JSDOM(html).window.document;

test('grades map to Owner, Editor, Reader and Selectstar', () => {
  assert.equal(memberGrade(owner), 'owner');
  assert.equal(memberGrade({mode: 'local', role: 'editor'}), 'owner');
  assert.equal(memberGrade(editor), 'editor');
  assert.equal(memberGrade(reader), 'reader');
  assert.equal(memberGrade(company), 'selectstar');
  assert.equal(memberGrade({...company, isOwner: true}), 'selectstar');
  assert.equal(
    memberGrade({role: 'reader', isOwner: true}),
    'reader',
    'only an editor can be the owner',
  );
  assert.equal(memberGrade(null), null);
});

test('nickname comes from the account metadata and is cut to 40 characters', () => {
  assert.equal(profileNickname({nickname: '  교훈 '}), '교훈');
  assert.equal(profileNickname({full_name: 'Full Name'}), 'Full Name');
  assert.equal(profileNickname({nickname: 42, name: 'Name'}), 'Name');
  assert.equal(profileNickname({name: 'x'.repeat(60)}).length, 40);
  assert.equal(profileNickname(null), '');
});

test('the owner card shows the Resume photo, the owner name, the email and the Owner grade', () => {
  const d = card(profileMenu(owner));
  assert.equal(d.querySelector('.profile-trigger img').getAttribute('src'), '/profile/owner.webp');
  assert.equal(
    d.querySelector('.profile-card-avatar img').getAttribute('src'),
    '/profile/owner.webp',
  );
  assert.ok(existsSync(new URL('../public/profile/owner.webp', import.meta.url)));
  assert.equal(d.querySelector('.profile-card-name').textContent, '진교훈');
  assert.equal(d.querySelector('.profile-card-email').textContent, 'owner@example.com');
  assert.equal(d.querySelector('.profile-grade-badge').textContent, 'Owner');
  assert.deepEqual(
    [...d.querySelectorAll('.profile-grade-scale li')].map(li => li.textContent),
    ['Owner', 'Editor', 'Reader', 'Selectstar'],
  );
  assert.equal(
    d.querySelector('.profile-grade-scale li[aria-current="true"]').textContent,
    'Owner',
  );
  const trigger = d.querySelector('[data-profile-trigger]');
  assert.equal(trigger.getAttribute('aria-expanded'), 'false');
  assert.equal(trigger.getAttribute('aria-controls'), d.querySelector('[data-profile-card]').id);
  assert.ok(d.querySelector('[data-profile-card]').hidden);
});

test('other members get a silhouette, their nickname or email name, and their grade', () => {
  const e = card(profileMenu(editor));
  assert.equal(e.querySelector('.profile-card img'), null);
  assert.ok(e.querySelector('.profile-card-avatar.is-silhouette svg'));
  assert.equal(e.querySelector('.profile-card-name').textContent, '편집자');
  assert.equal(e.querySelector('.profile-grade-badge').textContent, 'Editor');
  const r = card(profileMenu(reader));
  assert.equal(r.querySelector('.profile-card-name').textContent, 'reader');
  assert.equal(r.querySelector('.profile-grade-badge').textContent, 'Reader');
  const c = card(profileMenu(company));
  assert.equal(c.querySelector('.profile-grade-badge').textContent, 'Selectstar');
  assert.equal(
    c.querySelector('.profile-grade-scale li[aria-current="true"]').textContent,
    'Selectstar',
  );
  assert.match(profileOf(company).note, /Selectstar/);
  assert.equal(
    card(profileMenu({...editor, nickname: '<b>x</b>'})).querySelector('.profile-card-name b'),
    null,
    'nickname is escaped',
  );
});

test('an Owner account with its own profile shows that profile, not the site owner photo and name', () => {
  const wife = {
    mode: 'supabase',
    role: 'editor',
    isOwner: true,
    email: 'ehfrhfo75@naver.com',
    nickname: '',
  };
  const d = card(profileMenu(wife));
  assert.equal(
    d.querySelector('.profile-trigger img').getAttribute('src'),
    '/profile/ehfrhfo75.webp',
  );
  assert.equal(
    d.querySelector('.profile-card-avatar img').getAttribute('src'),
    '/profile/ehfrhfo75.webp',
  );
  assert.equal(d.querySelector('.profile-card-name').textContent, '뚀닝❤️');
  assert.equal(d.querySelector('.profile-card-email').textContent, 'ehfrhfo75@naver.com');
  assert.equal(d.querySelector('.profile-grade-badge').textContent, 'Owner');
  assert.equal(profileOf({...wife, nickname: '직접 정한 이름'}).nickname, '직접 정한 이름');
});

test('the two Selectstar teammates get their own photos', () => {
  for (const [email, photo] of [
    ['junnyeong.jeong@selectstar.ai', '/profile/junnyeong.webp'],
    ['rkdqkfha123@selectstar.ai', '/profile/rkdqkfha123.webp'],
  ]) {
    const member = {mode: 'supabase', role: 'reader', email};
    const d = card(profileMenu(member));
    assert.equal(d.querySelector('.profile-trigger img').getAttribute('src'), photo);
    assert.equal(d.querySelector('.profile-card-avatar img').getAttribute('src'), photo);
    assert.equal(d.querySelector('.profile-grade-badge').textContent, 'Reader');
    assert.ok(existsSync(new URL('../public' + photo, import.meta.url)));
  }
});

test('ehfrhfo75@naver.com gets its dedicated face portrait avatar, nickname and home mascot', () => {
  const member = {mode: 'supabase', role: 'reader', email: 'ehfrhfo75@naver.com'};
  const d = card(profileMenu(member));
  assert.equal(
    d.querySelector('.profile-trigger img').getAttribute('src'),
    '/profile/ehfrhfo75.webp',
  );
  assert.equal(
    d.querySelector('.profile-card-avatar img').getAttribute('src'),
    '/profile/ehfrhfo75.webp',
  );
  assert.equal(d.querySelector('.profile-card-avatar.is-silhouette'), null);
  assert.equal(d.querySelector('.profile-card-name').textContent, '뚀닝❤️');
  assert.equal(
    profileOf({...member, email: 'EHFRHFO75@NAVER.COM'}).photo,
    '/profile/ehfrhfo75.webp',
  );
  assert.equal(profileOf({...member, email: 'EHFRHFO75@NAVER.COM'}).nickname, '뚀닝❤️');
  assert.ok(existsSync(new URL('../public/profile/ehfrhfo75.webp', import.meta.url)));
  assert.ok(existsSync(new URL('../public/mascot/ddyonning.webp', import.meta.url)));
  const wifeHome = card(homePage({authenticated: true, access: member}));
  assert.equal(
    wifeHome.querySelector('[data-default-pose]').getAttribute('src'),
    '/mascot/ddyonning.webp',
  );
  const ownerHome = card(homePage({authenticated: true, manageHome: true, access: owner}));
  assert.equal(
    ownerHome.querySelector('[data-default-pose]').getAttribute('src'),
    '/mascot/original.webp',
  );
});

test('signed-in headers put the profile button between settings and log out; visitors see none', () => {
  for (const html of [
    homePage({authenticated: true, manageHome: true, access: owner}),
    workPage(editor),
    settingsPage({authenticated: true, access: owner}),
    accessDeniedPage({today: true, access: reader}),
  ]) {
    const d = card(html),
      header = d.querySelector('header');
    const actions = [
      ...header.querySelectorAll(
        '[data-global-settings], [data-profile-trigger], form[action="/api/auth/logout"]',
      ),
    ];
    const kinds = actions.map(el =>
      el.matches('[data-global-settings]')
        ? 'settings'
        : el.matches('[data-profile-trigger]')
          ? 'profile'
          : 'logout',
    );
    assert.deepEqual(
      kinds.filter(k => k !== 'settings'),
      ['profile', 'logout'],
    );
    if (kinds.includes('settings')) assert.deepEqual(kinds, ['settings', 'profile', 'logout']);
    assert.equal(d.querySelectorAll('[data-profile-menu]').length, 1);
  }
  assert.equal(card(homePage()).querySelector('[data-profile-menu]'), null);
  assert.equal(card(settingsPage()).querySelector('[data-profile-menu]'), null);
});

test('the login screen says a login is needed, where it leads, and what is open without one', () => {
  const d = card(loginPage({configured: true, preview: false}));
  assert.equal(d.querySelector('#login-title').textContent, '로그인이필요합니다.');
  assert.doesNotMatch(d.querySelector('.login-art').textContent, /연구 로드맵|나의 공간/);
  assert.deepEqual(
    [...d.querySelectorAll('.login-public a')].map(a => a.getAttribute('href')),
    ['/resume', '/personal'],
  );
  assert.match(
    card(loginPage({configured: true, preview: false, next: '/paper#rebuttal'})).querySelector(
      '.login-lede',
    ).textContent,
    /^Paper는 /,
  );
  assert.match(
    card(loginPage({configured: true, preview: false, next: '/personal/markdown'})).querySelector(
      '.login-lede',
    ).textContent,
    /^마크다운 에디터는 /,
  );
});

test('the server passes the signed-in email and nickname to the card', async () => {
  const handler = createHandler({
    environment: {
      NODE_ENV: 'production',
      SUPABASE_URL: 'https://project.supabase.co',
      SUPABASE_ANON_KEY: 'fixture',
    },
    fetcher: async raw => {
      const url = new URL(raw);
      if (url.pathname === '/auth/v1/user')
        return Response.json({
          id: 'u1',
          email: 'member@example.com',
          user_metadata: {nickname: '멤버'},
        });
      if (url.pathname === '/rest/v1/workspace_members')
        return Response.json([{user_id: 'u1', role: 'editor'}]);
      if (url.pathname === '/rest/v1/home_preferences') return Response.json([]);
      return Response.json([]);
    },
  });
  const res = {
    headers: {},
    setHeader(k, v) {
      this.headers[k] = v;
    },
    writeHead(s, h) {
      this.status = s;
      Object.assign(this.headers, h);
    },
    end(v) {
      this.text = String(v);
    },
  };
  await handler(
    {
      url: '/work',
      method: 'GET',
      headers: {host: 'test.invalid', cookie: 'kh_access=token'},
      socket: {},
    },
    res,
  );
  assert.equal(res.status, 200);
  const d = card(res.text);
  assert.equal(d.querySelector('.profile-card-email').textContent, 'member@example.com');
  assert.equal(d.querySelector('.profile-card-name').textContent, '멤버');
  assert.equal(d.querySelector('.profile-grade-badge').textContent, 'Editor');
});
