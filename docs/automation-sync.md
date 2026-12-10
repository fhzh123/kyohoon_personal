# 자동화 목록 동기화 지침

kyohoon.app의 Selectstar → 자동화 관리(`/work/automations`) 화면은 Claude 예약 작업에 직접 닿지 못합니다. 그래서 "자동화 목록 동기화" 예약 작업이 매일 이 문서를 읽고, 계정의 예약 작업 목록과 실행 결과를 Supabase에 옮깁니다. 예약 작업 프롬프트는 "이 문서를 읽고 그대로 하라"는 한 줄뿐이므로, 동기화 방식을 바꿀 때는 이 문서만 고치면 됩니다.

테이블과 함수는 `supabase/automations.sql`에 있습니다. Supabase 프로젝트는 `vssnkmleyyiimxpbczxz`입니다.

## 절대 규칙

- Supabase에서는 `public.automation_jobs`와 `public.automation_runs`만 읽고 씁니다. 다른 테이블은 읽지도 쓰지도 않습니다.
- 다른 예약 작업을 만들거나, 고치거나, 끄거나, 실행하지 않습니다. `list_triggers`로 읽기만 합니다.
- 다른 세션에 메시지를 보내지 않습니다. 세션 기록은 읽기만 합니다.
- 저장소에 커밋하거나 푸시하지 않습니다. Slack, 메일 등 바깥으로 아무것도 보내지 않습니다.
- 비밀번호, 토큰, API 키, 이메일 주소, 개인 식별 번호(Notion user id, Slack id 등)는 어떤 칸에도 옮기지 않습니다.
- 글은 한국어 평서문으로 씁니다. 가운뎃점(·)으로 나열하지 말고 쉼표나 "와/과"를 씁니다. "세부사항"을 "세부"처럼 줄이지 않습니다.
- SQL의 문자열 값은 작은따옴표 대신 달러 인용(`$v$...$v$`)으로 감쌉니다. JSON 값은 `$v$[...]$v$::jsonb`로 넣습니다.
- 확신이 없는 값은 비워 둡니다. 틀린 값보다 빈 값이 낫습니다.

## 0. 준비

1. `date -u +%Y-%m-%dT%H:%M:%SZ`로 시작 시각을 적어 둡니다(6단계에 씁니다).
2. 환경변수 `CLAUDE_CODE_REMOTE_SESSION_ID`가 `cse_XXXX`이면 이 세션 주소는 `https://claude.ai/code/session_XXXX`입니다.
3. 지금 저장된 목록을 읽습니다.
   ```sql
   select id, prompt_hash from public.automation_jobs;
   ```

## 1. 예약 작업 목록 읽기

`list_triggers`를 `all_in_account: true`, `recurring: true`, `limit: 100`으로 부르고, `next_cursor`가 있으면 끝까지 받습니다. 한 번만 도는 예약(알림 등)은 넣지 않습니다. 꺼진 작업도 넣습니다.

목록 읽기가 실패하거나 권한이 없다고 나오면 아무것도 쓰지 말고 6단계 기록만 `failed`로 남긴 뒤 끝냅니다.

## 2. 작업마다 목록 행 만들기

각 예약 작업에서:

- `id`: 예약 작업 id(`trig_...`)
- `name`: 이름 그대로
- `cron`: `cron_expression` 그대로
- `enabled`, `next_run_at`, `last_fired_at`: 그대로(없으면 null)
- `runs_on`: `bound_device`가 있으면 `내 컴퓨터 (Cowork)`, 없으면 `Claude 클라우드`
- `prompt_hash`: 프롬프트(`derived_state.prompt`)의 sha256. 프롬프트를 파일로 쓴 뒤 `sha256sum`이나 node로 계산합니다.

`prompt_hash`가 0단계에서 읽은 값과 같으면 설명은 다시 만들지 않습니다. 새 작업이거나 값이 다르면 프롬프트를 읽고 아래 세 가지를 새로 씁니다.

- `description`: 이 작업이 무엇을 하는지 1~2문장, 200자 이내. 대상과 결과가 드러나게 씁니다.
- `output`: 결과물이 어디에 남는지 짧게(예: `flex 품의 상신`, `Notion 개별_MM_모음`, `kyohoon.app 팀 리소스`).
- `steps`: 실제 진행 순서대로 4~7개. 각 단계는 `{"name": "20자 이내 단계 이름", "detail": "80자 이내 설명"}`. 프롬프트에 적힌 단계를 따르고, 없는 단계를 지어내지 않습니다.

쓰기(작업마다 한 번):

```sql
insert into public.automation_jobs
  (id, name, cron, enabled, next_run_at, last_fired_at, runs_on, output, description, steps, prompt_hash, synced_at)
values ($v$<id>$v$, $v$<name>$v$, $v$<cron>$v$, <true|false>, <'...'::timestamptz | null>, <... | null>,
        $v$<runs_on>$v$, $v$<output>$v$, $v$<description>$v$, $v$<steps json>$v$::jsonb, $v$<hash>$v$, now())
on conflict (id) do update set
  name = excluded.name, cron = excluded.cron, enabled = excluded.enabled,
  next_run_at = excluded.next_run_at, last_fired_at = excluded.last_fired_at,
  runs_on = excluded.runs_on, synced_at = now()
  -- 설명을 새로 만든 경우에만 아래 네 줄을 덧붙입니다.
  , output = excluded.output, description = excluded.description,
  steps = excluded.steps, prompt_hash = excluded.prompt_hash;
```

설명을 새로 만들지 않은 작업은 마지막 네 줄을 빼서 기존 설명을 그대로 둡니다.

목록에 없는 작업(지워진 예약)은 정리합니다. 실행 기록은 남습니다.

```sql
select public.prune_automation_jobs(array[$v$trig_A$v$, $v$trig_B$v$, ...]);
```

## 3. 실행 결과 옮기기

`last_run`에 `session_id`가 있는 작업마다 한 번씩 합니다. 이 동기화 작업 자신은 건너뜁니다(자기 결과는 6단계에서 남깁니다).

1. `session_id`가 `cse_XXXX`이면 세션 주소는 `https://claude.ai/code/session_XXXX`, 세션 id는 `session_XXXX`입니다.
2. 이미 옮긴 실행이면 건너뜁니다.
   ```sql
   select 1 from public.automation_runs where session_url = $v$<세션 주소>$v$;
   ```
3. `last_run.fired_at`이 14일보다 오래됐거나 `finished_at`이 없으면(아직 도는 중) 건너뜁니다.
4. `list_events`를 `session_id: session_XXXX`, `kinds: ["result"]`, `limit: 100`으로 불러 마지막 결과 보고를 찾습니다. 없으면 `kinds: ["assistant"]`로 마지막 답변을 찾습니다. 둘 다 못 찾거나 도구가 없으면 이 작업은 건너뛰고 최종 보고에 적습니다.
5. 보고를 읽고 기록 한 건을 만듭니다.
   - `status`: `success`(목표를 이룸), `skipped`(할 일이 없었음. 이미 처리됨, 새 데이터 없음 등), `warning`(끝났지만 사람이 확인할 점이 남음), `failed`(중단, 오류, `last_run.status`가 실패). 애매하면 `warning`입니다.
   - `title`: 이 회차를 가리키는 짧은 이름(예: `2026-12 (1주차) 프로젝트 투입시간 보고`, `2026년 12월 1주차`). 모르면 비웁니다.
   - `summary`: 무슨 일이 있었는지 1~3문장.
   - `facts`: 보고에 나온 핵심 수치나 상태 최대 6개, `[{"label": "...", "value": "..."}]`.
   - `steps`: 2단계에서 정한 그 작업의 단계 이름을 그대로 쓰고, 보고를 근거로 `done`, `skipped`, `failed`, `pending` 중 하나를 붙입니다. 막힌 단계에는 `note`로 이유를 짧게 씁니다. 근거가 없으면 steps를 비웁니다.
   - `links`: 보고에 나온 결과물 주소(https만) 최대 4개, `[{"label": "...", "url": "..."}]`.
   ```sql
   select public.record_automation_run(
     p_job_id => $v$<trig id>$v$, p_status => $v$<status>$v$,
     p_started_at => $v$<last_run.fired_at>$v$, p_finished_at => $v$<last_run.finished_at>$v$,
     p_title => $v$...$v$, p_summary => $v$...$v$,
     p_facts => $v$[...]$v$::jsonb, p_steps => $v$[...]$v$::jsonb, p_links => $v$[...]$v$::jsonb,
     p_session_url => $v$<세션 주소>$v$);
   ```

`last_run`이 없는 작업(일부 Cowork 예약)은 결과를 옮길 수 없습니다. 그런 작업은 화면에 "실행됨, 결과 요약 없음"으로 보입니다. 작업 스스로 `record_automation_run`을 부르면 결과가 남습니다.

## 4. 확인

```sql
select count(*) as jobs, max(synced_at) as synced from public.automation_jobs;
select job_id, status, title from public.automation_runs order by created_at desc limit 5;
```

## 5. 최종 보고 (한국어, 짧게)

작업 수, 설명을 새로 만든 작업, 정리한 작업, 새로 옮긴 실행 결과, 건너뛴 작업과 이유.

## 6. 이 동기화의 기록

마지막에 한 번 남깁니다. 앞 단계가 실패해도 남깁니다.

```sql
select public.record_automation_run(
  p_job_id => $v$<이 동기화 예약 작업의 id>$v$, p_status => $v$<success | warning | failed>$v$,
  p_started_at => $v$<0단계 시작 시각>$v$,
  p_title => $v$예약 작업 <n>개 동기화$v$,
  p_summary => $v$<5단계 보고를 1~2문장으로>$v$,
  p_facts => $v$[{"label":"예약 작업","value":"<n>개"},{"label":"새 실행 결과","value":"<m>건"},{"label":"설명 새로 만듦","value":"<k>개"}]$v$::jsonb,
  p_steps => $v$[{"name":"예약 작업 목록 읽기","status":"done"},{"name":"목록 반영","status":"done"},{"name":"실행 결과 옮기기","status":"done"}]$v$::jsonb,
  p_session_url => $v$<0단계 세션 주소, 없으면 빈 문자열>$v$);
```

이 동기화 예약 작업의 id는 1단계 목록에서 이름이 "자동화 목록 동기화"인 작업입니다.
