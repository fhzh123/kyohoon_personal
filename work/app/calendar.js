/* Month layout and workload counts use inclusive calendar days, not effort estimates. */
(() => {
  'use strict';
  const P = window.ResearchPeriods;
  const ownersOf = task => [
    ...new Set(
      String(task.owner || '')
        .split(/[,，;；/|\n]+/)
        .map(name => name.trim())
        .filter(Boolean),
    ),
  ];
  const ownerNames = task => (ownersOf(task).length ? ownersOf(task) : ['담당 미정']);
  const scheduled = task =>
    P.validDate(task.start) && P.validDate(task.end) && task.start <= task.end;
  function workItems(tasks) {
    const scheduledTasks = tasks.filter(scheduled),
      ids = new Set(scheduledTasks.map(task => task.id)),
      hasScheduledChild = new Set();
    // Omit a summary only when an actual scheduled descendant is in this view.
    const all = new Map(tasks.map(task => [task.id, task]));
    for (const task of scheduledTasks) {
      const seen = new Set([task.id]);
      let parent = task.parentId;
      while (parent && !seen.has(parent)) {
        seen.add(parent);
        if (ids.has(parent)) hasScheduledChild.add(parent);
        parent = all.get(parent)?.parentId;
      }
    }
    return scheduledTasks.filter(task => !hasScheduledChild.has(task.id));
  }
  function summary(tasks, start, end) {
    const days = {};
    let peak = 0,
      overlapDays = 0;
    const selected = tasks.filter(
      task => scheduled(task) && task.start <= end && task.end >= start,
    );
    for (let day = start; day <= end; day = P.addDays(day, 1)) {
      const count = selected.filter(task => task.start <= day && task.end >= day).length;
      days[day] = count;
      peak = Math.max(peak, count);
      if (count > 1) overlapDays++;
    }
    return {count: selected.length, peak, overlapDays, days};
  }
  function ownerSummary(tasks, start, end) {
    const names = [
      ...new Set(
        tasks
          .filter(task => scheduled(task) && task.start <= end && task.end >= start)
          .flatMap(ownerNames),
      ),
    ];
    return names
      .map(owner => ({
        owner,
        ...summary(
          tasks.filter(task => ownerNames(task).includes(owner)),
          start,
          end,
        ),
      }))
      .sort(
        (a, b) =>
          b.peak - a.peak || b.overlapDays - a.overlapDays || a.owner.localeCompare(b.owner, 'ko'),
      );
  }
  function packWeek(tasks, start, end) {
    const segments = tasks
      .filter(task => scheduled(task) && task.start <= end && task.end >= start)
      .map(task => ({
        task,
        start: task.start < start ? start : task.start,
        end: task.end > end ? end : task.end,
      }))
      .sort(
        (a, b) =>
          a.start.localeCompare(b.start) ||
          b.end.localeCompare(a.end) ||
          a.task.id.localeCompare(b.task.id),
      );
    const lanes = [];
    for (const segment of segments) {
      let lane = lanes.findIndex(last => last < segment.start);
      if (lane < 0) lane = lanes.length;
      lanes[lane] = segment.end;
      segment.lane = lane;
    }
    return {segments, lanes: lanes.length};
  }
  let selectedOwner = '',
    visibleOnly = true,
    selectedDay = '';
  function render(host, api) {
    const {escape: esc, month, state, hierarchy: H, colors, openTask, onMonthChange} = api;
    const start = month + '-01',
      end = P.monthEnd(start),
      today = P.iso(new Date());
    let items = api.tasks.filter(task => !visibleOnly || H.isRoadmapVisible(state.tasks, task.id));
    const actual = workItems(items);
    // Test for descendants using all visible dates, then restrict to the displayed month.
    const monthTasks = actual.filter(task => task.start <= end && task.end >= start);
    const people = ownerSummary(monthTasks, start, end);
    if (selectedOwner && !people.some(row => row.owner === selectedOwner)) selectedOwner = '';
    const tasks = selectedOwner
      ? monthTasks.filter(task => ownerNames(task).includes(selectedOwner))
      : monthTasks;
    const counts = summary(tasks, start, end);
    const first = P.startOfWeek(start),
      last = P.endOfWeek(end),
      weeks = [];
    for (let week = first; week <= last; week = P.addDays(week, 7)) weeks.push(week);
    const title = task =>
      `${task.parentId ? 'L5 하위 연구' : 'L4 기술'} / ${task.title} / 담당: ${ownerNames(task).join(', ')} / ${task.start} — ${task.end}`;
    host.innerHTML = `<section class="month-planning" aria-label="월간 연구 캘린더"><div class="month-planning-toolbar"><div><h2>월간 연구 일정</h2></div><div class="month-controls"><button type="button" class="icon-button" data-month-step="-1" aria-label="이전 월" ${month <= '2026-11' ? 'disabled' : ''}>‹</button><label><span class="sr-only">캘린더 기준 월</span><input type="month" data-calendar-month value="${month}" min="2026-11" max="9998-12" aria-label="캘린더 기준 월"></label><button type="button" class="icon-button" data-month-step="1" aria-label="다음 월" ${month >= '9998-12' ? 'disabled' : ''}>›</button></div></div><div class="month-calendar-filters"><label>담당자 <select data-calendar-owner aria-label="캘린더 담당자"><option value="">전체 담당자</option>${people.map(row => `<option value="${esc(row.owner)}" ${row.owner === selectedOwner ? 'selected' : ''}>${esc(row.owner)}</option>`).join('')}</select></label><label class="calendar-visibility"><input type="checkbox" data-calendar-visible ${visibleOnly ? 'checked' : ''}> 로드맵에서 숨긴 연구 제외</label></div><p class="calendar-count-note">기간이 정해진 하위 연구가 있으면 상위 전체 기간은 집계에서 제외합니다.</p><div class="overlap-summary" aria-label="선택한 일정의 겹침 요약"><div><span>이 달의 연구</span><strong>${counts.count}<small>개</small></strong></div><div><span>최대 동시 진행</span><strong>${counts.peak}<small>개</small></strong></div><div><span>일정이 겹치는 날</span><strong>${counts.overlapDays}<small>일</small></strong></div></div><div class="month-calendar-scroll"><div class="month-calendar"><div class="calendar-weekdays">${['월', '화', '수', '목', '금', '토', '일'].map(day => `<span>${day}</span>`).join('')}</div>${weeks
      .map(week => {
        const weekEnd = P.addDays(week, 6),
          a = week < start ? start : week,
          b = weekEnd > end ? end : weekEnd,
          {segments, lanes} = packWeek(tasks, a, b);
        return `<section class="calendar-week${P.startOfWeek(today) === week ? ' is-current-week' : ''}" aria-label="${week} 주간 연구"><div class="calendar-week-dates">${Array.from(
          {length: 7},
          (_, i) => {
            const day = P.addDays(week, i),
              inside = day >= start && day <= end;
            return `<button type="button" class="calendar-date ${inside ? '' : 'is-outside'}${day === today ? ' is-today' : ''}" ${day === today ? 'aria-current="date"' : ''} data-calendar-day="${day}" ${inside ? '' : 'disabled'} aria-label="${day} 연구 일정 보기"><span>${Number(day.slice(8))}</span></button>`;
          },
        ).join(
          '',
        )}</div><div class="calendar-week-events" style="--week-lanes:${Math.max(1, lanes)}">${segments
          .map(segment => {
            const task = segment.task;
            return `<button type="button" class="calendar-research-bar ${task.parentId ? 'is-subtask' : ''} status-${esc(task.status || 'planned')}" data-calendar-task="${esc(task.id)}" style="grid-column:${P.daysBetween(segment.start, week) + 1} / span ${P.daysBetween(segment.end, segment.start) + 1};grid-row:${segment.lane + 1};--event-color:${colors[task.category] || '#3479e9'}" title="${esc(title(task))}" aria-label="${esc(title(task))}"><span><b class="calendar-level">${task.parentId ? '↳ L5' : 'L4'}</b> ${segment.start > task.start ? '‹ ' : ''}${esc(task.title)}${segment.end < task.end ? ' ›' : ''}</span><small>담당: ${esc(ownerNames(task).join(', '))}</small></button>`;
          })
          .join('')}</div></section>`;
      })
      .join(
        '',
      )}</div></div><div data-calendar-resources></div><div data-calendar-day-detail class="calendar-day-detail" hidden></div></section>`;
    renderResources(host.querySelector('[data-calendar-resources]'), {
      tasks: state.tasks,
      start,
      end,
      escape: esc,
      owners: selectedOwner ? [selectedOwner] : null,
      ownerOrder: state.settings?.resourceOwnerOrder,
      readOnly: api.readOnly,
      onReorder: api.onReorder,
    });
    const open = id => openTask(id);
    host
      .querySelectorAll('[data-calendar-task]')
      .forEach(button => (button.onclick = () => open(button.dataset.calendarTask)));
    const showDay = day => {
      selectedDay = day;
      const detail = host.querySelector('[data-calendar-day-detail]'),
        list = tasks.filter(task => task.start <= day && task.end >= day);
      detail.hidden = false;
      detail.innerHTML = `<h3>${esc(day)} 연구 일정</h3>${list.map(task => `<button type="button" class="calendar-day-task" data-day-task="${esc(task.id)}"><span>${task.parentId ? '↳ L5' : 'L4'} ${esc(task.title)}</span><strong>담당: ${esc(ownerNames(task).join(', '))}</strong></button>`).join('') || '<p class="field-help">이 날짜에는 배치된 연구가 없습니다.</p>'}`;
      detail
        .querySelectorAll('[data-day-task]')
        .forEach(button => (button.onclick = () => open(button.dataset.dayTask)));
      host
        .querySelectorAll('[data-calendar-day]')
        .forEach(button =>
          button.setAttribute('aria-pressed', String(button.dataset.calendarDay === day)),
        );
    };
    host
      .querySelectorAll('[data-calendar-day]')
      .forEach(button => (button.onclick = () => showDay(button.dataset.calendarDay)));
    host.querySelector('[data-calendar-owner]').onchange = event => {
      selectedOwner = event.target.value;
      render(host, api);
    };
    host.querySelector('[data-calendar-visible]').onchange = event => {
      visibleOnly = event.target.checked;
      render(host, api);
    };
    host.querySelector('[data-calendar-month]').onchange = event => {
      const value = event.target.value;
      if (/^\d{4}-\d{2}$/.test(value) && value >= '2026-11' && value <= '9998-12')
        onMonthChange(value);
    };
    host
      .querySelectorAll('[data-month-step]')
      .forEach(
        button =>
          (button.onclick = () =>
            onMonthChange(P.step(start, Number(button.dataset.monthStep), 'month').slice(0, 7))),
      );
    if (selectedDay >= start && selectedDay <= end) showDay(selectedDay);
  }
  // Allocations are explicit per person. An absent entry is unknown, never 0%.
  function normalizeAllocations(owner, values, maxPercent = 100) {
    if (values === undefined) return [];
    if (!Array.isArray(values)) throw Error('담당자 리소스 형식을 확인해 주세요.');
    const names = new Set(ownersOf({owner})),
      seen = new Set();
    return values
      .map(row => {
        if (
          !row ||
          typeof row.owner !== 'string' ||
          typeof row.percent !== 'number' ||
          !Number.isFinite(row.percent) ||
          row.percent < 0 ||
          row.percent > maxPercent ||
          seen.has(row.owner)
        )
          throw Error('담당자 리소스는 중복 없이 0~100%로 입력해 주세요.');
        seen.add(row.owner);
        return {owner: row.owner, percent: Math.round(row.percent * 10) / 10};
      })
      .filter(row => names.has(row.owner));
  }
  function allocationsOf(task) {
    const values = normalizeAllocations(
      task.owner,
      task.ownerAllocations,
      task.parentId ? 100 : Infinity,
    );
    return ownersOf(task).map(owner => ({
      owner,
      percent: values.find(row => row.owner === owner)?.percent ?? null,
    }));
  }
  const round = value => Math.round(value * 10) / 10;
  function businessDays(start, end) {
    if (start > end) return 0;
    const count = P.daysBetween(end, start) + 1,
      weeks = Math.floor(count / 7),
      first = P.date(start).getDay();
    let days = weeks * 5;
    for (let i = 0; i < count % 7; i++) {
      const weekday = (first + i) % 7;
      if (weekday !== 0 && weekday !== 6) days++;
    }
    return days;
  }
  function monthEquivalent(start, end) {
    let mm = 0;
    for (let month = P.monthStart(start); month <= end; month = P.step(month, 1, 'month')) {
      const last = P.monthEnd(month),
        a = start > month ? start : month,
        b = end < last ? end : last;
      mm += businessDays(a, b) / businessDays(month, last);
    }
    return mm;
  }
  // A task is finished when it, or anything above it, is marked 완료.
  const isDone = (tasks, task) =>
    task.status === 'done' ||
    window.ResearchHierarchy.ancestorsOf(tasks, task.id).some(a => a.status === 'done');
  // 완료 work no longer takes anyone's time, in MM or in any percent shown.
  function resourceSummary(tasks, start, end) {
    if (!P.validDate(start) || !P.validDate(end) || start > end) return [];
    const groups = new Map();
    for (const task of tasks) {
      if (!task.parentId || task.status === 'paused') continue;
      if (isDone(tasks, task)) continue;
      const range = task;
      if (!scheduled(range) || range.start > end || range.end < start) continue;
      for (const row of allocationsOf(task)) {
        if (!groups.has(row.owner)) groups.set(row.owner, []);
        groups.get(row.owner).push({
          ...row,
          id: task.id,
          start: range.start < start ? start : range.start,
          end: range.end > end ? end : range.end,
        });
      }
    }
    return [...groups]
      .map(([owner, rows]) => {
        const points = [...new Set(rows.flatMap(row => [row.start, P.addDays(row.end, 1)]))].sort();
        let peak = 0,
          mm = 0,
          overDays = 0,
          firstOver = '',
          estimatedDays = 0;
        for (let i = 0; i < points.length - 1; i++) {
          const a = points[i],
            b = P.addDays(points[i + 1], -1),
            active = rows.filter(row => row.start <= a && row.end >= a && row.percent !== null);
          const actual = active;
          const percent = round(actual.reduce((sum, row) => sum + row.percent, 0));
          peak = Math.max(peak, percent);
          mm += (monthEquivalent(a, b) * percent) / 100;
          const days = businessDays(a, b);
          if (actual.length) estimatedDays += days;
          if (percent > 100) {
            overDays += days;
            if (!firstOver) firstOver = a;
          }
        }
        return {
          owner,
          peak,
          mm: Math.round(mm * 100) / 100,
          overDays,
          firstOver,
          estimatedDays,
          missing: rows.filter(row => row.percent === null).length,
          assigned: rows.filter(row => row.percent !== null).length,
        };
      })
      .sort((a, b) => b.peak - a.peak || a.owner.localeCompare(b.owner, 'ko'));
  }
  function taskAllocations(task, tasks = []) {
    if (task.parentId || task.allocationMode === 'manual') return allocationsOf(task);
    const children = window.ResearchHierarchy.descendantsOf(tasks, task.id).filter(t => t.parentId);
    const scheduledChildren = children.filter(scheduled);
    const start = scheduledChildren.reduce((a, t) => (a && a < t.start ? a : t.start), ''),
      end = scheduledChildren.reduce((b, t) => (b > t.end ? b : t.end), '');
    // 완료 여부는 위 L4까지 봐야 하므로 전체 목록(tasks)으로 거릅니다.
    const open = children.filter(child => !isDone(tasks, child));
    const summary = resourceSummary(open, start, end),
      names = [...new Set([...ownersOf(task), ...children.flatMap(ownersOf)])];
    return names.map(owner => {
      const row = summary.find(row => row.owner === owner);
      const mine = list => list.some(child => ownersOf(child).includes(owner));
      return {
        owner,
        percent: row?.assigned ? row.peak : null,
        done: !mine(open) && mine(children),
      };
    });
  }
  function currentResourcePeriod(unit, day = P.iso(new Date())) {
    if (unit === 'month')
      return {start: P.monthStart(day), end: P.monthEnd(day), periodTitle: '이번 달'};
    if (unit === 'year') return {start: P.yearStart(day), end: P.yearEnd(day), periodTitle: '올해'};
    return {
      start: P.startOfWeek(day),
      end: P.endOfWeek(day),
      periodTitle: '이번 주 / ' + P.toWeek(day),
    };
  }
  function allocationHTML(task, esc, tasks = []) {
    const rows = taskAllocations(task, tasks);
    if (!rows.length) return '<span class="timeline-row-owner is-unassigned">담당 미정</span>';
    const finished = isDone(tasks, task);
    return `<span class="task-allocation-list timeline-row-owner" title="${task.parentId ? 'L5 리소스' : task.allocationMode === 'manual' ? 'L4 직접 입력 / MM 집계 제외' : '하위 L5의 동시 배정 최대값 / 완료 제외'}">${rows
      .map(row => (finished || row.done ? {owner: row.owner, percent: 0, label: '완료'} : row))
      .map(
        row =>
          `<span class="task-allocation${row.percent > 100 ? ' is-over' : ''}" style="--allocation:${Math.min(100, row.percent ?? 0)}%"><span class="task-allocation-name">${esc(row.owner)}</span><span class="task-allocation-track" aria-hidden="true"><i></i></span><span class="task-allocation-percent">${row.label || (row.percent === null ? '미입력' : row.percent + '%')}</span></span>`,
      )
      .join('')}</span>`;
  }
  function renderResources(
    host,
    {
      tasks,
      start,
      end,
      escape: esc,
      owners = null,
      ownerOrder = [],
      periodTitle = '',
      readOnly = true,
      onReorder = null,
    },
  ) {
    const rank = new Map(ownerOrder.map((owner, index) => [owner, index]));
    const totals = new Map(resourceSummary(tasks, start, end).map(row => [row.owner, row]));
    // The roster is independent of the active L5 period. Owners assigned only
    // to L4, future or unscheduled work still need a visible resource card.
    const names = [...new Set(tasks.flatMap(ownersOf))];
    const rows = names
      .map(
        owner =>
          totals.get(owner) || {
            owner,
            peak: 0,
            mm: 0,
            overDays: 0,
            firstOver: '',
            missing: 0,
            assigned: 0,
            periodEmpty: true,
          },
      )
      .filter(row => owners === null || owners.includes(row.owner))
      .sort(
        (a, b) =>
          (rank.get(a.owner) ?? Infinity) - (rank.get(b.owner) ?? Infinity) ||
          a.owner.localeCompare(b.owner, 'ko'),
      );
    const canReorder = !readOnly && typeof onReorder === 'function';
    host.innerHTML = `<section class="resource-summary" aria-label="담당자별 리소스와 MM"><div class="resource-summary-heading"><div><h3>담당자 리소스${periodTitle ? ' / ' + esc(periodTitle) : ''} <span class="resource-owner-count">${rows.length}명${owners !== null ? ' / 필터 적용' : ''}</span></h3><p>${esc(start)} ~ ${esc(end)} / L5 기준</p></div><span>기간 내 최대 동시 배정${canReorder ? ' / 끌기 또는 화살표로 순서 변경' : ''}</span></div><div class="resource-people">${rows.map((row, index) => `<div class="resource-person${row.peak > 100 ? ' is-over' : ''}" data-resource-owner="${esc(row.owner)}">${canReorder ? `<div class="resource-order-controls"><button type="button" class="resource-order-handle" draggable="true" data-resource-drag="${esc(row.owner)}" aria-label="${esc(row.owner)} 순서 변경" title="끌어서 이동 / 키보드 화살표로 이동">⠿</button><button type="button" class="resource-order-button" data-resource-move="up" data-owner="${esc(row.owner)}" aria-label="${esc(row.owner)} 앞으로 이동" ${index === 0 ? 'disabled' : ''}>←</button><button type="button" class="resource-order-button" data-resource-move="down" data-owner="${esc(row.owner)}" aria-label="${esc(row.owner)} 뒤로 이동" ${index === rows.length - 1 ? 'disabled' : ''}>→</button></div>` : ''}<div class="resource-person-heading"><strong>${esc(row.owner)}</strong><span class="resource-percent">${row.assigned || row.periodEmpty ? row.peak + '%' : '미입력'}</span></div><div class="resource-meter" role="meter" aria-label="${esc(row.owner)} 최대 동시 배정${row.peak > 100 ? ', ' + round(row.peak - 100) + '% 초과' : ''}" aria-valuemin="0" aria-valuemax="${Math.max(100, row.peak)}" aria-valuenow="${row.peak}" aria-valuetext="${row.peak}%${row.missing ? ', 미입력 과업 있음' : ''}" style="--allocation:${Math.min(100, row.peak)}%"><i></i><span></span></div><div class="resource-person-detail"><span>${row.assigned || row.periodEmpty ? row.mm.toFixed(2) + ' MM' : 'MM 미산정'}</span>${row.peak > 100 ? `<strong>! ${round(row.peak - 100)}% 초과</strong>` : '<span>기준 100%</span>'}</div>${row.periodEmpty ? '<p class="resource-period-empty">이 기간에 집계할 L5 없음</p>' : ''}${row.firstOver ? `<p class="resource-over-date">${esc(row.firstOver)}부터 초과${row.overDays ? ' / 평일 ' + row.overDays + '일' : ''}</p>` : ''}${row.missing ? `<p class="resource-missing">리소스 미입력 ${row.missing}개</p>` : ''}</div>`).join('') || '<p class="field-help">연구에 담당자를 입력하면 리소스 목록에 표시됩니다.</p>'}</div><p class="resource-reorder-status sr-only" aria-live="polite"></p><details class="resource-method"><summary>MM 계산 기준</summary><div class="resource-method-content"><p><strong>계산 대상</strong>L5에 입력한 리소스만 합산합니다. L4의 리소스를 직접 수정해도 MM 합계에는 영향을 주지 않습니다. 현재 기간에 L5 배정이 없는 담당자도 목록에 표시합니다.</p><p><strong>월별 평일 기준</strong>해당 월의 평일에 100% 배정하면 1 MM입니다. 주말을 제외하며 공휴일과 휴가는 반영하지 않습니다. 여러 달에 걸친 연구는 각 월의 평일 수로 나누어 계산합니다.</p><p><strong>집계 범위와 미입력</strong>보류와 완료 연구는 제외합니다. L4가 완료면 그 아래 L5도 제외합니다. 각 담당자의 수치는 연구 필터와 숨김에 관계없이 전체 L5를 합산합니다. 리소스가 빈칸인 과업은 미산정으로 구분하며, 0% 입력과 다르게 취급합니다.</p></div></details></section>`;
    if (!canReorder) return;
    const moveOwner = (owner, direction) => {
      const at = rows.findIndex(row => row.owner === owner),
        target = rows[at + direction];
      if (target) onReorder(owner, target.owner, direction < 0 ? 'before' : 'after');
    };
    host
      .querySelectorAll('[data-resource-move]')
      .forEach(
        button =>
          (button.onclick = () =>
            moveOwner(button.dataset.owner, button.dataset.resourceMove === 'up' ? -1 : 1)),
      );
    host.querySelectorAll('[data-resource-drag]').forEach(
      button =>
        (button.onkeydown = event => {
          if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) {
            event.preventDefault();
            moveOwner(
              button.dataset.resourceDrag,
              ['ArrowUp', 'ArrowLeft'].includes(event.key) ? -1 : 1,
            );
          }
        }),
    );
    let dragged = '';
    const clear = () => {
      host
        .querySelectorAll('.is-resource-drop,.is-resource-dragging')
        .forEach(card => card.classList.remove('is-resource-drop', 'is-resource-dragging'));
      dragged = '';
    };
    host.ondragstart = event => {
      const handle = event.target.closest('[data-resource-drag]');
      if (!handle) return;
      dragged = handle.dataset.resourceDrag;
      handle.closest('[data-resource-owner]').classList.add('is-resource-dragging');
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', dragged);
      }
    };
    host.ondragover = event => {
      const card = event.target.closest('[data-resource-owner]');
      if (!dragged || !card || card.dataset.resourceOwner === dragged) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
      host
        .querySelectorAll('.is-resource-drop')
        .forEach(item => item.classList.remove('is-resource-drop'));
      card.classList.add('is-resource-drop');
    };
    host.ondrop = event => {
      const card = event.target.closest('[data-resource-owner]'),
        source = dragged;
      if (!source || !card) {
        clear();
        return;
      }
      event.preventDefault();
      const rect = card.getBoundingClientRect(),
        placement = event.clientY > rect.top + rect.height / 2 ? 'after' : 'before',
        target = card.dataset.resourceOwner;
      clear();
      if (source !== target) onReorder(source, target, placement);
    };
    host.ondragend = clear;
  }

  window.ResearchCalendar = {
    render,
    workItems,
    summary,
    ownerSummary,
    packWeek,
    ownersOf,
    normalizeAllocations,
    allocationsOf,
    businessDays,
    resourceSummary,
    isDone,
    taskAllocations,
    currentResourcePeriod,
    allocationHTML,
    renderResources,
  };
})();
