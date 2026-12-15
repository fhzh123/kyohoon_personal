// 상단바의 내 정보 버튼과 카드. 로그인한 화면에서 설정과 로그아웃 사이에 놓입니다.
// 카드에는 프로필 사진, 닉네임, 로그인한 이메일, 회원 등급(Owner, Editor, Reader, Selectstar)이 나옵니다.
// 사진이 따로 정해진 계정은 그 사진을, 그 밖의 Owner는 Resume 사진을, 나머지는 사람 실루엣을 씁니다.
import {memberGrade} from '../server/policy.mjs';

const OWNER_PHOTO = '/profile/owner.webp';
const OWNER_NAME = '진교훈';
const MEMBER_PHOTOS = {
  'ehfrhfo75@naver.com': '/profile/ehfrhfo75.webp',
  'junnyeong.jeong@selectstar.ai': '/profile/junnyeong.webp',
  'rkdqkfha123@selectstar.ai': '/profile/rkdqkfha123.webp',
};
const MEMBER_NAMES = {
  'ehfrhfo75@naver.com': '뚀닝❤️',
};

const GRADES = [
  {id: 'owner', label: 'Owner'},
  {id: 'editor', label: 'Editor'},
  {id: 'reader', label: 'Reader'},
  {id: 'selectstar', label: 'Selectstar'},
];
const GRADE_NOTES = {
  owner: '모든 공간을 쓰고 설정까지 바꿀 수 있습니다.',
  editor: '열린 공간에서 글과 자료를 고칠 수 있습니다.',
  reader: '열린 공간을 읽기 전용으로 봅니다.',
  selectstar: 'Selectstar 공간만 읽기 전용으로 봅니다.',
};

const esc = value =>
  String(value).replace(
    /[&<>"']/g,
    c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c],
  );

const silhouette = size =>
  `<svg class="profile-silhouette" viewBox="0 0 64 64" width="${size}" height="${size}" aria-hidden="true"><circle cx="32" cy="24" r="11" fill="currentColor"/><path d="M11 58c1.6-12 10.4-19 21-19s19.4 7 21 19" fill="currentColor"/></svg>`;

/** @param {{role:string, mode?:string, isOwner?:boolean, email?:string, nickname?:string} | null | undefined} access */
export function profileOf(access) {
  const grade = memberGrade(access);
  if (!grade) return null;
  const email = access.mode === 'local' ? 'localhost' : String(access.email || '');
  const normalizedEmail = email.trim().toLowerCase();
  // 계정별 사진과 이름이 먼저입니다. Owner 등급이 주인 한 사람만은 아니어서(가족 계정도 Owner일 수 있음),
  // 등급만 보고 주인 사진과 이름을 붙이면 다른 사람 화면에 주인 프로필이 뜹니다.
  const fallback =
    MEMBER_NAMES[normalizedEmail] ||
    (grade === 'owner' ? OWNER_NAME : email.split('@')[0] || '회원');
  const photo = MEMBER_PHOTOS[normalizedEmail] || (grade === 'owner' ? OWNER_PHOTO : '');
  return {
    grade,
    email,
    nickname: String(access.nickname || '').trim() || fallback,
    photo,
    note: GRADE_NOTES[grade],
  };
}

const avatar = (profile, size, className) =>
  profile.photo
    ? `<span class="${className}"><img src="${profile.photo}" alt="" width="${size}" height="${size}" decoding="async"></span>`
    : `<span class="${className} is-silhouette">${silhouette(Math.round(size * 0.72))}</span>`;

/** The button and its card. Returns '' for visitors who are not signed in. */
export function profileMenu(access) {
  const profile = profileOf(access);
  if (!profile) return '';
  const id = 'profile-card';
  const steps = GRADES.map(
    g => `<li${g.id === profile.grade ? ' aria-current="true"' : ''}>${g.label}</li>`,
  ).join('');
  const current = GRADES.find(g => g.id === profile.grade).label;
  return (
    `<link rel="stylesheet" href="/profile-menu.css"><div class="profile-menu" data-profile-menu data-grade="${profile.grade}">` +
    `<button class="profile-trigger" type="button" aria-haspopup="dialog" aria-expanded="false" aria-controls="${id}" aria-label="내 정보" title="내 정보" data-profile-trigger>${avatar(profile, 28, 'profile-trigger-avatar')}</button>` +
    `<section class="profile-card" id="${id}" role="dialog" aria-labelledby="${id}-name" hidden data-profile-card>` +
    `<div class="profile-card-band" aria-hidden="true"></div>` +
    `<div class="profile-card-head">${avatar(profile, 76, 'profile-card-avatar')}<span class="profile-grade-badge">${current}</span></div>` +
    `<div class="profile-card-body"><p class="profile-card-name" id="${id}-name">${esc(profile.nickname)}</p><p class="profile-card-email">${esc(profile.email)}</p></div>` +
    `<div class="profile-card-grade"><p class="profile-card-label">회원 등급</p><ol class="profile-grade-scale" aria-label="회원 등급: ${current}">${steps}</ol><p class="profile-card-note">${profile.note}</p></div>` +
    `</section></div><script src="/profile-menu.js" defer></script>`
  );
}
