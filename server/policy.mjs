/** @param {string | undefined} host */
export function isLocalHost(host) {
  return /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host || '');
}
/** @param {string | undefined} address */
export function isLoopback(address) {
  return ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(address || '');
}
/** @param {{enabled:boolean,development:boolean,vercel:boolean,host?:string,address?:string}} context */
export function previewAllowed(context) {
  return (
    context.enabled &&
    context.development &&
    !context.vercel &&
    isLocalHost(context.host) &&
    isLoopback(context.address)
  );
}
/** @param {string} pathname */
export function safeRelativePath(pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (
    decoded.includes('\\') ||
    decoded.includes('\0') ||
    decoded.split('/').some(p => p === '..' || p.startsWith('.'))
  )
    return null;
  return decoded.replace(/^\/+/, '');
}
/** Only known site destinations may receive a post-login redirect.
 * @param {unknown} value
 */
export function safeLoginDestination(value) {
  if (
    typeof value !== 'string' ||
    !value.startsWith('/') ||
    value.startsWith('//') ||
    /[\\\u0000-\u0020\u007f]/.test(value)
  )
    return '/';
  try {
    const url = new URL(value, 'https://local.invalid');
    if (url.origin !== 'https://local.invalid') return '/';
    const allowed = [
      '/',
      '/work',
      '/work/',
      '/work/demos',
      '/work/demos/',
      '/work/app/index.html',
      '/work/team-resources',
      '/work/team-resources/',
      '/work/expenses',
      '/work/expenses/',
      '/work/expenses/index.html',
      '/work/api-usage',
      '/work/api-usage/',
      '/work/council',
      '/work/council/',
      '/work/automations',
      '/work/automations/',
      '/personal',
      '/personal/',
      '/personal/travel',
      '/personal/travel/',
      '/personal/ledger',
      '/personal/ledger/',
    ];
    if (
      /^\/work\/demos\/(?:ontology|document-parsing|ax-k2)(?:\/(?:index\.html|outputs\/(?:evaluation_results|hits5_case_analysis)\.html)?)?$/.test(
        url.pathname,
      )
    )
      return url.pathname + url.search + url.hash;
    return [
      ...allowed,
      '/paper',
      '/paper/',
      '/settings',
      '/settings/',
      '/personal/gallery',
      '/personal/gallery/',
      '/personal/markdown',
      '/personal/markdown/',
      '/calendar',
      '/calendar/',
      '/today',
      '/today/',
      '/resume',
      '/resume/',
    ].includes(url.pathname)
      ? url.pathname + url.search + url.hash
      : '/';
  } catch {
    return '/';
  }
}

/** @param {{role:string} | null | undefined} access */
export function isSelectstarReader(access) {
  return access?.role === 'selectstar_reader';
}

/** @param {{role:string, mode:string, isOwner?:boolean} | null | undefined} access */
export function canManageHomeSettings(access) {
  return !isSelectstarReader(access) && (access?.isOwner === true || access?.mode === 'local');
}

/** 연구 로드맵과 품의 사용내역 편집은 사이트 주인만 할 수 있습니다.
 * @param {{role:string, mode?:string, isOwner?:boolean} | null | undefined} access */
export function canEditWork(access) {
  return memberGrade(access) === 'owner';
}

/** 품의 사용내역은 일반 Reader를 제외한 계정(Selectstar, Editor, Owner)만 열람할 수 있습니다.
 * @param {{role:string, mode?:string, isOwner?:boolean} | null | undefined} access */
export function canViewExpenses(access) {
  return Boolean(access && access.role !== 'reader');
}

/** 설정의 모든 탭(홈·캘린더·배경·LLM·용량)은 Editor와 Owner가 사용할 수 있습니다.
 * @param {{role:string, mode?:string, isOwner?:boolean} | null | undefined} access */
export function canManageSiteSettings(access) {
  return access?.role === 'editor';
}

/** @param {{role:string, mode:string, isOwner?:boolean} | null | undefined} access */
export function canAccessMarkdown(access) {
  return access?.role === 'editor' && (access.mode === 'local' || access.isOwner === true);
}

/** 노사협의회 설문 원문은 민감하므로 사이트 주인만 봅니다.
 * @param {{role:string, mode:string, isOwner?:boolean} | null | undefined} access */
export function canViewCouncil(access) {
  return access?.role === 'editor' && (access.mode === 'local' || access.isOwner === true);
}

/** 자동화 관리(예약 작업 실행 기록)는 사이트 주인만 봅니다.
 * @param {{role:string, mode:string, isOwner?:boolean} | null | undefined} access */
export function canViewAutomations(access) {
  return access?.role === 'editor' && (access.mode === 'local' || access.isOwner === true);
}

/** The grade shown in the profile card: Owner, Editor, Reader or Selectstar (company accounts).
 * @param {{role:string, mode?:string, isOwner?:boolean} | null | undefined} access */
export function memberGrade(access) {
  if (!access) return null;
  if (isSelectstarReader(access)) return 'selectstar';
  if (access.mode === 'local' || (access.isOwner === true && access.role === 'editor'))
    return 'owner';
  return access.role === 'editor' ? 'editor' : 'reader';
}

/** Settings → 용량 (Supabase/Vercel usage) is available to Editor and Owner.
 * @param {{role:string, mode?:string, isOwner?:boolean} | null | undefined} access */
export function canViewStorageUsage(access) {
  return canManageSiteSettings(access);
}

/** A nickname the account set in Supabase (user_metadata), cut to a sane length.
 * @param {unknown} metadata */
export function profileNickname(metadata) {
  if (!metadata || typeof metadata !== 'object') return '';
  const value = /** @type {Record<string,unknown>} */ (metadata);
  for (const key of ['nickname', 'name', 'full_name', 'display_name']) {
    const raw = value[key];
    const text = typeof raw === 'string' ? raw.trim() : '';
    if (text) return text.slice(0, 40);
  }
  return '';
}

/** @param {string} next @param {{role:string}} membership */
export function memberLoginDestination(next, membership) {
  return isSelectstarReader(membership) && !/^\/work(?:[/?#]|$)/.test(next) ? '/work' : next;
}
/** @param {unknown} state */
export function validState(state) {
  if (!state || typeof state !== 'object') return false;
  const value = /** @type {Record<string,unknown>} */ (state);
  return ['goals', 'phases', 'tasks', 'notes', 'references'].every(k => Array.isArray(value[k]));
}
