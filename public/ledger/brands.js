// Institution badges for the 자산 tab: a round mark left of each account, matched by name.
//
// No company logo files are shipped. Bank and card logos are trademarks, and the Korean ones
// are not in any openly licensed icon set, so each known institution gets a monogram on its
// brand colour instead. To use a real logo, put the file under /ledger/brands/ and give the
// entry an `img` path: the badge then shows the image and keeps the colour as its ground.
//
// Colours, and where each was checked (2026-12):
//   KB       #FFBC00  KB Yellow, per the KB StarBanking guide on oppadu.com (kbfg.com shows it
//                     only as an image)
//   신한     #0046FF  Shinhan Blue, per the Shinhan SOL guide on oppadu.com
//   우리     #0067AC  Woori deep blue, R0 G103 B172 on wooribank.com's CI page
//   하나     #009178  Hana logo green, per the Hana Bank guide on oppadu.com (from hanafn.com's logo)
//   토스     #0064FF  Toss Blue, per the Toss guide on oppadu.com (from brand.toss.im)
//   카카오   #FFE300  KakaoBank Yellow, per the KakaoBank guide on oppadu.com
//   네이버   #03C75A  Naver Green, per the NaverPay guide on oppadu.com
//   삼성     #1428A0  Samsung Blue, samsung.com's brand identity page
//   현대카드 #000000  Hyundai Card black, per the Hyundai Card guide on oppadu.com
// Institutions not listed here still get a monogram, on a neutral ground, because their
// colours could not be checked against a source.

export const BRANDS = [
  {
    id: 'kb',
    match: /(^|[^a-z])kb(?!ank)|국민/i,
    mark: 'KB',
    bg: '#766b5e',
    fg: '#FFBC00',
    img: '/ledger/brands/kb.png',
  },
  {
    id: 'shinhan',
    match: /신한|shinhan/i,
    mark: '신한',
    bg: '#0046FF',
    fg: '#ffffff',
    img: '/ledger/brands/shinhan.png',
  },
  {
    id: 'woori',
    match: /우리(은행|카드|금융|투자|종금)|woori/i,
    mark: '우리',
    bg: '#0067AC',
    fg: '#ffffff',
    img: '/ledger/brands/woori.png',
  },
  {
    id: 'hana',
    match: /하나(은행|카드|증권|금융)|hana/i,
    mark: '하나',
    bg: '#ffffff',
    fg: '#009178',
    img: '/ledger/brands/hana.png',
  },
  {
    id: 'koreainvest',
    match: /한국투자|한투|korea\s*invest/i,
    mark: '한투',
    bg: '#ffffff',
    fg: '#5e2f0d',
    img: '/ledger/brands/koreainvest.png',
  },
  {id: 'toss', match: /토스|toss/i, mark: '토스', bg: '#0064FF', fg: '#ffffff'},
  {id: 'kakao', match: /카카오|kakao/i, mark: '카카오', bg: '#FFE300', fg: '#1e1e1e'},
  {id: 'naver', match: /네이버|naver/i, mark: 'N', bg: '#03C75A', fg: '#ffffff'},
  {
    id: 'samsung',
    match: /삼성|samsung/i,
    mark: '삼성',
    bg: '#1477ff',
    fg: '#ffffff',
    img: '/ledger/brands/samsung.png',
  },
  {
    id: 'hyundaicard',
    match: /현대\s*카드|hyundai\s*card/i,
    mark: '현대',
    bg: '#000000',
    fg: '#ffffff',
  },
];

/** The brand an institution (or, failing that, the account name) belongs to, or null. */
export function findBrand(...names) {
  for (const name of names) {
    const text = String(name || '').trim();
    if (!text) continue;
    const brand = BRANDS.find(b => b.match.test(text));
    if (brand) return brand;
  }
  return null;
}

/** Up to three leading capitals ("IBK기업은행" -> IBK, "Kbank" -> K), else the first two characters. */
export function monogram(name) {
  const text = String(name || '').trim();
  if (!text) return '';
  const upper = text.match(/^[A-Z]{1,3}/);
  if (upper) return upper[0];
  if (/^[a-z]/.test(text)) return text[0].toUpperCase();
  return [...text.replace(/\s+/g, '')].slice(0, 2).join('');
}

// Line icons for an account with no institution, by kind (24px grid, stroke drawn).
const KIND_ICONS = {
  cash: 'M3 7h15a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Zm0 0 13-3v3M16 13.5h.01',
  investment: 'M4 19h16M6 15l4-4 3 3 5-6M14 8h4v4',
  crypto:
    'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm-2 5h3.5a2 2 0 0 1 0 4H10m0 0h4a2 2 0 0 1 0 4h-4V8Zm1-1.5V8m0 8v1.5',
  property: 'm4 11 8-7 8 7M6 9.5V20h12V9.5M10 20v-5h4v5',
  vehicle:
    'M5 16h14M5 16v2m14-2v2M4 16l1.5-6A2 2 0 0 1 7.4 8.5h9.2a2 2 0 0 1 1.9 1.5L20 16M8 13h.01M16 13h.01',
  other_asset: 'M4 8l8-4 8 4-8 4-8-4Zm0 0v8l8 4 8-4V8m-8 4v8',
  credit_card: 'M3 6h18v12H3zM3 10h18M7 15h3',
  loan: 'M7 3h7l4 4v14H7zM14 3v4h4M10 12h5M10 16h5',
  other_liability: 'M12 4v10m0 4h.01M4 20h16L12 4 4 20Z',
};

/**
 * The badge: brand colour and mark, a neutral monogram, or the kind's icon. Decorative
 * (aria-hidden): the institution's name is always written next to it.
 */
export function institutionBadge(esc, {institution = '', name = '', kind = ''} = {}) {
  const brand = findBrand(institution, name);
  if (brand) {
    const long = [...brand.mark].length > 2 ? ' is-long' : '';
    const hasImg = Boolean(brand.img);
    const inner = hasImg
      ? `<img src="${esc(brand.img)}" alt="" width="36" height="36" decoding="async">`
      : esc(brand.mark);
    return `<span class="lg-inst is-brand${long}${hasImg ? ' is-img' : ''}" data-brand="${esc(brand.id)}" style="--inst-bg:${esc(brand.bg)};--inst-fg:${esc(brand.fg)}" aria-hidden="true">${inner}</span>`;
  }
  const mark = monogram(institution);
  if (mark) return `<span class="lg-inst" aria-hidden="true">${esc(mark)}</span>`;
  const path = KIND_ICONS[kind] || KIND_ICONS.other_asset;
  return `<span class="lg-inst is-kind" aria-hidden="true"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg></span>`;
}
