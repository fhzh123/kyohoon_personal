// 자동화 관리: Claude 예약 작업이 잘 돌았는지와 단계별 진행을 봅니다.
// 사이트는 Claude 예약 작업에 직접 닿지 않습니다. "자동화 목록 동기화" 예약 작업
// (docs/automation-sync.md)이 계정의 예약 작업 목록을 public.automation_jobs에, 실행 결과를
// public.automation_runs에 올리고 (supabase/automations.sql), 이 화면은 주인 계정의 세션으로 읽습니다.
// 예약 작업을 추가하거나 고치면 다음 동기화 때 이 화면에 반영됩니다.
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {accessDeniedPage} from '../../views/pages.mjs';
import {automationsPage, RUN_STATUS, STEP_STATUS} from '../../views/automations.mjs';
import {canViewAutomations, isSelectstarReader} from '../policy.mjs';
import {cronTimes} from './cron.mjs';

const PAGE = '/work/automations';
const html = 'text/html; charset=utf-8';
const HOUR = 3_600_000;
// 예약 시각보다 이만큼 이른 실행도 그 회차로 칩니다 (예약 시각 보정, 수동 실행).
const EARLY = HOUR;
// 예약 시각에서 이만큼 지난 뒤의 동기화가 실행 흔적을 못 찾으면 "실행 안 됨"으로 봅니다.
export const MISSING_AFTER = 30 * 60_000;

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
const JOB_ID = /^trig_[A-Za-z0-9]+$/;

/** automation_jobs 행을 화면에 쓸 모양으로. id나 이름이 없으면 버립니다. */
export function cleanJob(row) {
  if (!row || !JOB_ID.test(row.id) || !text(row.name, 200)) return null;
  return {
    id: row.id,
    name: text(row.name, 200),
    cron: text(row.cron, 120),
    enabled: row.enabled !== false,
    nextRunAt: time(row.next_run_at),
    lastFiredAt: time(row.last_fired_at),
    runsOn: text(row.runs_on, 80),
    output: text(row.output, 200),
    description: text(row.description, 600),
    steps: list(row.steps, 12)
      .map(s => ({name: text(s?.name, 60), detail: text(s?.detail, 300)}))
      .filter(s => s.name),
    syncedAt: time(row.synced_at),
  };
}

/** automation_runs 행을 화면에 쓸 모양으로. 모르는 상태나 시각이 없는 행은 버립니다. */
export function cleanRun(row) {
  if (!row || !JOB_ID.test(row.job_id)) return null;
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

/**
 * 작업마다 최근 기록, 다음 실행, 이번 회차 상태(due)를 묶습니다.
 * due: recorded(결과 기록 있음), fired(실행은 됐지만 결과 요약 없음), missing(예약 시각이 지났는데
 * 실행 흔적이 없음), waiting(아직 확인 전), off(꺼짐), unknown(일정을 못 읽음).
 */
export function automationBoard(jobRows, runRows, now) {
  const runs = (Array.isArray(runRows) ? runRows : [])
    .map(cleanRun)
    .filter(Boolean)
    .sort((a, b) => b.startedAt - a.startedAt);
  const jobs = (Array.isArray(jobRows) ? jobRows : []).map(cleanJob).filter(Boolean);
  // 켜진 작업을 먼저, 그다음 다음 실행이 가까운 순서로.
  const board = jobs.map(job => {
    const own = runs.filter(run => run.jobId === job.id);
    const times = cronTimes(job.cron, now);
    const next = times?.next ?? (job.nextRunAt && job.nextRunAt > now ? job.nextRunAt : null);
    const previous = times?.previous ?? null;
    let due = 'unknown';
    if (!job.enabled) due = 'off';
    else if (previous != null) {
      if (own.some(run => run.startedAt >= previous - EARLY)) due = 'recorded';
      else if (job.lastFiredAt != null && job.lastFiredAt >= previous - EARLY) due = 'fired';
      else if (job.syncedAt != null && job.syncedAt >= previous + MISSING_AFTER) due = 'missing';
      else due = 'waiting';
    }
    return {...job, runs: own.slice(0, 8), latest: own[0] || null, previous, next, due};
  });
  return board.sort(
    (a, b) =>
      Number(b.enabled) - Number(a.enabled) ||
      (a.next ?? Infinity) - (b.next ?? Infinity) ||
      a.name.localeCompare(b.name, 'ko'),
  );
}

export function automationRoutes({authorize, authFetch, bearer, send, redirect, rootDir, clock}) {
  const now = () => (clock ? clock() : Date.now());
  async function localJson(name) {
    // 로컬 개발용 예시 파일. 없으면 빈 목록입니다.
    return readFile(path.join(rootDir, 'private/work', name), 'utf8')
      .then(JSON.parse)
      .catch(error => {
        if (error.code === 'ENOENT') return [];
        throw error;
      });
  }
  async function remote(access, query) {
    const result = await authFetch(query, {headers: bearer(access.token)});
    return result.ok ? result.json() : null;
  }
  async function load(access) {
    if (access.mode === 'local')
      return Promise.all([localJson('automation-jobs.json'), localJson('automation-runs.json')]);
    return Promise.all([
      remote(
        access,
        '/rest/v1/automation_jobs?select=id,name,cron,enabled,next_run_at,last_fired_at,runs_on,output,description,steps,synced_at',
      ),
      remote(
        access,
        '/rest/v1/automation_runs?select=job_id,status,started_at,finished_at,title,summary,facts,steps,links,session_url&order=started_at.desc&limit=200',
      ),
    ]);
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
    const [jobs, runs] = await load(access);
    const page = automationsPage({
      access,
      board: automationBoard(jobs || [], runs || [], now()),
      now: now(),
      unavailable: jobs == null || runs == null,
    });
    send(res, 200, req.method === 'HEAD' ? '' : page, html);
    return true;
  };
}
