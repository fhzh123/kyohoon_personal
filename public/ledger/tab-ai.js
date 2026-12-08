// AI: questions about the ledger and a monthly spending report, answered by the site's LLM
// settings. Spec 8-6: the server sends the model only totals, never transaction names, memos,
// merchants or account names, and the screen says so (and to which provider) before anything is
// sent. Answers are drawn with the site's sanitised markdown renderer (markdown-it + DOMPurify,
// passed in as ctx.renderMarkdown); without it they are shown as escaped text.
import {dates, formatMonth} from './state.js';
import {card, icon, miniMarkdown} from './ui.js';

const PROVIDERS = {openai: 'OpenAI', anthropic: 'Anthropic', gemini: 'Google Gemini'};
const EXAMPLES = [
  '이번 달 어디에 가장 많이 썼어?',
  '지난달보다 지출이 늘어난 카테고리는?',
  '예산을 넘을 것 같은 항목이 있어?',
  '목표는 지금 속도면 언제 달성해?',
  '구독과 고정비를 줄일 만한 곳은?',
];
const HISTORY_LIMIT = 10;
const TEXT_LIMIT = 2000;

/** What goes to the server: the last 10 turns, each at most 2,000 characters. */
export const trimHistory = history =>
  history
    .slice(-HISTORY_LIMIT)
    .map(m => ({role: m.role, text: String(m.text).slice(0, TEXT_LIMIT)}));

async function loadProvider(ctx) {
  const ui = ctx.ui.ai;
  if (ui.provider !== undefined || ui.providerLoading) return;
  // GET /api/ledger already says which provider and whether a key is set (spec 8-16).
  if (ctx.llm) {
    ui.provider = {
      name: PROVIDERS[ctx.llm.provider] || ctx.llm.provider || '설정한 제공사',
      model: ctx.llm.model || '',
      configured: Boolean(ctx.llm.configured),
    };
    return;
  }
  ui.providerLoading = true;
  try {
    const r = await ctx.api('/api/settings/llm', {error: 'LLM 설정을 읽지 못했습니다.'});
    const p = r.settings?.provider;
    ui.provider = {
      name: PROVIDERS[p] || p || '설정한 제공사',
      configured: Boolean(r.settings?.keys?.[p]?.configured),
    };
  } catch {
    ui.provider = null;
  } finally {
    ui.providerLoading = false;
    if (ctx.tab === 'ai') ctx.render();
  }
}

function notice(ctx) {
  const p = ctx.ui.ai.provider;
  const who = p
    ? `<strong>${ctx.esc(p.name)}</strong>${p.model ? ` (${ctx.esc(p.model)})` : ''}`
    : '설정에서 고른 LLM 제공사';
  return `<p class="lg-ai-notice" role="note">${icon('eye')}<span>질문하거나 리포트를 만들면 ${who}로 이 가계부의 <strong>집계만</strong> 보냅니다: 기간별 합계, 총자산·총부채·순자산, 카테고리별 합계(카테고리 이름), 예산 진행, 청구서 개수·합계, 목표 진행률(목표 이름 없이), 인사이트 유형. <strong>질문과 최근 대화도 함께 전송</strong>됩니다. 거래명·메모·가맹점·계좌 이름은 보내지 않습니다.${p && !p.configured ? ' <span class="lg-warn-text">아직 API 키가 없습니다. <a href="/settings">설정</a>에서 등록해 주세요.</span>' : ''}</span></p>`;
}

export default {
  id: 'ai',
  label: 'AI',
  render(ctx) {
    const {esc, today} = ctx;
    const ui = ctx.ui.ai;
    ui.history = ui.history || [];
    loadProvider(ctx);
    const log = ui.history.length
      ? ui.history
          .map((m, i) =>
            m.role === 'user'
              ? `<li class="lg-msg is-user"><span class="sr-only">나:</span><p>${esc(m.text)}</p></li>`
              : `<li class="lg-msg is-ai${m.error ? ' is-error' : ''}"><img src="/mascot/ledger-assistant.webp" alt="" width="32" height="32" loading="lazy"><span class="sr-only">AI:</span><div class="lg-md" data-md-index="${i}"></div></li>`,
          )
          .join('')
      : `<li class="lg-msg-empty"><img src="/mascot/ledger-assistant.webp" alt="" width="96" height="96" loading="lazy"><p>가계부에 대해 물어보세요. 아래 예시를 눌러도 됩니다.</p></li>`;
    const month = ui.reportMonth || dates.shiftMonth(dates.month(today), -1);
    const monthOptions = Array.from({length: 12}, (_, i) =>
      dates.shiftMonth(dates.month(today), -i),
    )
      .map(
        m =>
          `<option value="${m}"${m === month ? ' selected' : ''}>${esc(formatMonth(m))}</option>`,
      )
      .join('');
    return `<div class="lg-ai">${notice(ctx)}
      <div class="lg-grid-ai">
        <section class="lg-card lg-chat" aria-labelledby="lg-chat-title"><div class="lg-card-head"><h2 id="lg-chat-title">재무 질문</h2>${ui.history.length ? '<button type="button" class="lg-text-btn" data-act="ai-clear">대화 지우기</button>' : ''}</div>
          <ol class="lg-chat-log" aria-live="polite" aria-busy="${Boolean(ui.busy)}">${log}${ui.busy ? '<li class="lg-msg is-ai is-pending"><span class="lg-typing" aria-label="답을 쓰는 중"><i></i><i></i><i></i></span></li>' : ''}</ol>
          <div class="lg-chips" role="group" aria-label="예시 질문">${EXAMPLES.map(q => `<button type="button" class="lg-chip is-suggest" data-act="ai-example" data-q="${esc(q)}"${ui.busy ? ' disabled' : ''}>${esc(q)}</button>`).join('')}</div>
          <form class="lg-chat-form" data-form="ai-ask"><label for="lg-ai-q" class="sr-only">질문</label><textarea id="lg-ai-q" name="question" rows="2" maxlength="${TEXT_LIMIT}" placeholder="예: 이번 달 식비가 평소보다 많아?" data-ai-input></textarea><button type="submit" class="btn btn--primary"${ui.busy ? ' disabled' : ''}>${icon('send')}<span>보내기</span></button></form>
        </section>
        <section class="lg-card lg-ai-report" aria-labelledby="lg-ai-report-title"><div class="lg-card-head"><h2 id="lg-ai-report-title">월간 소비 리포트</h2></div>
          <form class="lg-inline-form" data-form="ai-report"><label for="lg-ai-month">달</label><select id="lg-ai-month" name="month">${monthOptions}</select><button type="submit" class="btn btn--secondary"${ui.reportBusy ? ' disabled' : ''}>${ui.reportBusy ? '만드는 중…' : '리포트 만들기'}</button></form>
          ${ui.report ? `<article class="lg-md lg-report-md" data-md-report></article>` : '<p class="lg-muted">한 달의 소비를 요약하고 다음 달에 해 볼 일을 제안합니다.</p>'}
        </section>
      </div></div>`;
  },
  after(ctx, panel) {
    const ui = ctx.ui.ai;
    const put = (el, text) => {
      if (!el) return;
      if (typeof ctx.renderMarkdown === 'function') {
        el.textContent = '';
        el.appendChild(ctx.renderMarkdown(text));
      } else el.innerHTML = miniMarkdown(ctx.esc, text);
    };
    for (const el of panel.querySelectorAll('[data-md-index]'))
      put(el, ui.history[Number(el.dataset.mdIndex)]?.text || '');
    put(panel.querySelector('[data-md-report]'), ui.report || '');
    const log = panel.querySelector('.lg-chat-log');
    if (log) log.scrollTop = log.scrollHeight;
    const q = panel.querySelector('[data-ai-input]');
    q?.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        q.form.requestSubmit
          ? q.form.requestSubmit()
          : q.form.dispatchEvent(
              new q.ownerDocument.defaultView.Event('submit', {bubbles: true, cancelable: true}),
            );
      }
    });
  },
  actions: {
    'ai-example': (ctx, el) => ask(ctx, el.dataset.q),
    'ai-ask': (ctx, form) => ask(ctx, form.elements.question.value),
    'ai-clear': ctx => {
      ctx.ui.ai.history = [];
      ctx.render();
    },
    'ai-report': async (ctx, form) => {
      const ui = ctx.ui.ai;
      ui.reportMonth = form.elements.month.value;
      ui.reportBusy = true;
      ctx.render();
      try {
        const r = await ctx.api('/api/ledger/report', {
          method: 'POST',
          body: {month: ui.reportMonth},
          error: '리포트를 만들지 못했습니다.',
        });
        ui.report = r.markdown || '';
      } catch (error) {
        ctx.toast(error.message, {error: true});
      } finally {
        ui.reportBusy = false;
        ctx.render();
      }
    },
  },
};

async function ask(ctx, text) {
  const ui = ctx.ui.ai;
  const question = String(text || '')
    .trim()
    .slice(0, TEXT_LIMIT);
  if (!question || ui.busy) return;
  const history = trimHistory(ui.history || []);
  ui.history = [...(ui.history || []), {role: 'user', text: question}];
  ui.busy = true;
  ctx.render();
  try {
    const r = await ctx.api('/api/ledger/assistant', {
      method: 'POST',
      body: {question, history},
      error: '답을 받지 못했습니다.',
    });
    ui.history.push({role: 'assistant', text: r.answer || '(빈 답)'});
  } catch (error) {
    ui.history.push({role: 'assistant', text: error.message, error: true});
  } finally {
    ui.busy = false;
    ctx.render();
    ctx.root.querySelector('#lg-ai-q')?.focus();
  }
}
