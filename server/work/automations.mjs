// 자동화 관리: Claude 예약 작업으로 돌아가는 Selectstar 업무의 실행 기록을 봅니다.
// 사이트는 Claude 예약 작업에 직접 닿지 않습니다. 각 작업이 끝날 때 Supabase의
// public.record_automation_run(...)으로 결과를 남기고 (supabase/automations.sql),
// 이 화면은 그 기록을 주인 계정의 세션으로 읽습니다. 작업 설명과 일정은 아래 AUTOMATIONS에 둡니다.
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {accessDeniedPage} from '../../views/pages.mjs';
import {automationsPage, RUN_STATUS, STEP_STATUS} from '../../views/automations.mjs';
import {canViewAutomations, isSelectstarReader} from '../policy.mjs';

const PAGE = '/work/automations';
const html = 'text/html; charset=utf-8';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const KST = 9 * HOUR;
// 예약 시각이 지나고 이만큼 기록이 없으면 "기록 없음"으로 봅니다. 실행은 보통 10분 안에 시작해 1시간 안에 끝납니다.
export const MISSING_AFTER = 3 * HOUR;

// 예약 작업 프롬프트의 단계를 사람이 읽을 말로 옮긴 것입니다. 프롬프트를 바꾸면 여기도 맞춰 주세요.
export const AUTOMATIONS = [
  {
    id: 'flex-report',
    name: '주간 프로젝트 투입시간 보고',
    short: '투입시간 보고',
    schedule: {day: 1, hour: 9, minute: 30},
    runsOn: '내 Mac (Cowork)',
    output: 'flex 품의 상신',
    description:
      '지난주 AI 연구 1팀의 프로젝트 투입시간을 admin에서 내려받아 엑셀로 정리하고, flex에 "[품의] 프로젝트 투입시간 보고"를 작성해 상신합니다.',
    steps: [
      [
        '주차 계산',
        '직전 월요일부터 일요일까지를 보고 대상으로 잡고, 그 주 목요일이 속한 달로 주차를 정합니다.',
      ],
      [
        'admin 데이터 확보',
        'admin에서 AI 연구 1팀만 골라 "주별 엑셀 추출" 파일을 브라우저 안에서 받습니다.',
      ],
      [
        '엑셀 정리와 저장',
        '보고 월 1주차부터 대상 주차까지만 남기고 총 투입시간을 계산해 드라이브에 저장합니다.',
      ],
      [
        'flex 문서 작성',
        '제목, 입력 항목, 첨부파일, 승인선, 본문과 표 캡처를 채웁니다. 같은 제목 문서가 있으면 새로 만들지 않습니다.',
      ],
      [
        '검증 후 상신',
        '합계, 첨부, 승인선, 본문을 다시 확인하고 모두 맞을 때만 보내기를 누릅니다.',
      ],
      ['카카오톡 알림', '결과를 카카오톡 나와의 채팅으로 보냅니다.'],
    ],
  },
  {
    id: 'mm-weekly',
    name: 'AI1팀 주간 MM 작성',
    short: '주간 MM 작성',
    schedule: {day: 4, hour: 5, minute: 47},
    runsOn: 'Claude 클라우드',
    output: 'Notion 개별_MM_모음',
    description:
      'Slack #ai1팀_data의 데일리 스크럼에서 지난주 근무 내역을 모아, Notion "개별_MM_모음"에 사람별 주차 페이지를 만듭니다.',
    steps: [
      ['대상 주 계산', '지난주 월요일부터 금요일까지를 잡고 공휴일을 확인합니다.'],
      ['이미 있는 페이지 확인', '같은 사람, 같은 주 페이지가 있으면 그 사람은 건너뜁니다.'],
      [
        'Slack 스크럼 수집',
        '각 근무일 다음 날 스크럼의 [전일 진행]을 그날의 실제 업무로 읽습니다.',
      ],
      [
        'Notion 페이지 작성',
        '날짜별 본문과 Task별 투입시간을 채웁니다. 연차, 반차, 공휴일, 시간 초과는 팀 규칙대로 처리합니다.',
      ],
      ['다시 읽어 검증', '속성과 5일치 본문이 모두 들어갔는지 확인합니다.'],
      [
        '확인 필요 항목 DM',
        '확인이 필요하거나 자동으로 처리한 항목이 있으면 Slack DM 한 건을 보냅니다.',
      ],
    ],
  },
  {
    id: 'team-resources',
    name: '팀 리소스 주간 갱신',
    short: '팀 리소스 갱신',
    schedule: {day: 4, hour: 7, minute: 0},
    runsOn: 'Claude 클라우드',
    output: 'kyohoon.app 팀 리소스',
    outputHref: '/work/team-resources',
    after: 'mm-weekly',
    description:
      'Notion의 주간 MM 기록과 과업 목록을 읽어 이 사이트의 팀 리소스 스냅샷을 새로 고칩니다.',
    steps: [
      ['최신 코드 받기', '저장소의 동기화 스크립트를 최신으로 받고 날짜 범위를 계산합니다.'],
      ['Notion 조회', '최근 5주 MM 기록과 과업 목록을 그대로 읽습니다.'],
      ['입력 파일 작성', '조회 결과를 고치지 않고 파일로 옮긴 뒤 행 수를 맞춰 봅니다.'],
      ['미리보기', '쓰기 전에 미리보기로 행 수가 줄지 않는지, 빠진 프로젝트가 없는지 확인합니다.'],
      ['스냅샷 반영', '조건을 모두 만족할 때만 Supabase 스냅샷을 바꿉니다.'],
      ['결과 확인', '다시 읽어 미리보기와 같은지 확인합니다.'],
    ],
  },
];

/** 한국 시간으로 매주 day요일 hour:minute인 예약의 직전 시각과 다음 시각(ms). */
export function weeklyTimes({day, hour, minute}, now) {
  const local = new Date(now + KST);
  const today = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  let due = today + ((day - local.getUTCDay() + 7) % 7) * DAY + hour * HOUR + minute * 60_000 - KST;
  if (due > now) due -= 7 * DAY;
  return {previous: due, next: due + 7 * DAY};
}

const text = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '');
const time = value => {
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
};
const httpsUrl = value => {
  if (typeof value !== 'string' || value.length > 2000) return '';
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.href : '';
  } catch {
    return '';
  }
};
const list = (value, max) => (Array.isArray(value) ? value.slice(0, max) : []);

/** Supabase 행을 화면에 쓸 모양으로 바꿉니다. 모르는 작업이나 상태, 시각이 없는 행은 버립니다. */
export function cleanRun(row) {
  if (!row || !AUTOMATIONS.some(job => job.id === row.job_id)) return null;
  if (!Object.hasOwn(RUN_STATUS, row.status)) return null;
  const startedAt = time(row.started_at);
  if (startedAt == null) return null;
  return {
    jobId: row.job_id,
    status: row.status,
    startedAt,
    finishedAt: time(row.finished_at),
    title: text(row.title, 200),
    summary: text(row.summary, 2000),
    facts: list(row.facts, 12)
      .map(f => ({label: text(f?.label, 40), value: text(String(f?.value ?? ''), 200)}))
      .filter(f => f.label && f.value),
    steps: list(row.steps, 12)
      .map(s => ({
        name: text(s?.name, 60),
        status: Object.hasOwn(STEP_STATUS, s?.status) ? s.status : 'done',
        note: text(s?.note, 300),
      }))
      .filter(s => s.name),
    links: list(row.links, 6)
      .map(l => ({label: text(l?.label, 40), url: httpsUrl(l?.url)}))
      .filter(l => l.label && l.url),
    sessionUrl: httpsUrl(row.session_url),
  };
}

/** 작업마다 최근 기록, 다음 실행, 이번 예약 시각의 상태를 묶습니다. */
export function automationBoard(rows, now) {
  const runs = (Array.isArray(rows) ? rows : [])
    .map(cleanRun)
    .filter(Boolean)
    .sort((a, b) => b.startedAt - a.startedAt);
  return AUTOMATIONS.map(job => {
    const own = runs.filter(run => run.jobId === job.id);
    const {previous, next} = weeklyTimes(job.schedule, now);
    // 예약 시각보다 조금 일찍 시작한 기록도 이번 회차로 칩니다 (수동 실행이나 지연 보정).
    const current = own.find(run => run.startedAt >= previous - HOUR);
    const due = current ? 'recorded' : now - previous >= MISSING_AFTER ? 'missing' : 'waiting';
    return {...job, runs: own.slice(0, 8), latest: own[0] || null, previous, next, due};
  });
}

export function automationRoutes({authorize, authFetch, bearer, send, redirect, rootDir, clock}) {
  const now = () => (clock ? clock() : Date.now());
  async function loadRuns(access) {
    if (access.mode === 'local') {
      // 로컬 개발용 예시 기록. 없으면 빈 화면을 봅니다.
      return readFile(path.join(rootDir, 'private/work/automation-runs.json'), 'utf8')
        .then(JSON.parse)
        .catch(error => {
          if (error.code === 'ENOENT') return [];
          throw error;
        });
    }
    const result = await authFetch(
      '/rest/v1/automation_runs?select=job_id,status,started_at,finished_at,title,summary,facts,steps,links,session_url&order=started_at.desc&limit=60',
      {headers: bearer(access.token)},
    );
    if (!result.ok) return null;
    return result.json();
  }

  return async (req, res, url) => {
    if (url.pathname !== PAGE && url.pathname !== PAGE + '/') return false;
    if (!['GET', 'HEAD'].includes(req.method)) {
      send(res, 405, {error: '허용되지 않은 요청입니다.'});
      return true;
    }
    const access = await authorize(req, res);
    if (!access) {
      redirect(res, '/login?next=' + encodeURIComponent(PAGE));
      return true;
    }
    if (!canViewAutomations(access)) {
      const denied = accessDeniedPage({
        automations: true,
        selectstarOnly: isSelectstarReader(access),
        access,
      });
      send(res, 403, req.method === 'HEAD' ? '' : denied, html);
      return true;
    }
    const rows = await loadRuns(access);
    const page = automationsPage({
      access,
      board: automationBoard(rows || [], now()),
      now: now(),
      unavailable: rows == null,
    });
    send(res, 200, req.method === 'HEAD' ? '' : page, html);
    return true;
  };
}
