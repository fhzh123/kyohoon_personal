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

/**
 * Review 7: model output may not drive the page or load anything. DOMPurify keeps data-*
 * attributes (the ledger's actions read data-act and friends) and remote images, so both go:
 * every data-* attribute is removed, and an image becomes its alt text. Links stay, opened in a
 * new tab without a referrer. The containers also carry data-lg-untrusted, which the action
 * delegation ignores.
 */
export function scrubAnswer(root) {
  for (const el of root.querySelectorAll('*')) {
    for (const name of [...el.getAttributeNames()])
      if (name.startsWith('data-') || name.startsWith('on') || name === 'id' || name === 'form')
        el.removeAttribute(name);
    const tag = el.tagName.toLowerCase();
    if (['img', 'picture', 'source', 'video', 'audio', 'iframe', 'object', 'embed'].includes(tag)) {
      const alt = el.getAttribute('alt');
      el.replaceWith(root.ownerDocument.createTextNode(alt ? `[이미지: ${alt}]` : ''));
    } else if (tag === 'a') {
      el.setAttribute('target', '_blank');
      el.setAttribute('rel', 'noopener noreferrer nofollow');
    }
  }
  return root;
}

/** {name, model, configured, key} from GET /api/ledger's llm (spec 8-16) or the settings API. */
export function providerInfo(llm) {
  if (!llm || !llm.provider) return null;
  return {
    name: PROVIDERS[llm.provider] || llm.provider,
    model: llm.model || '',
    configured: Boolean(llm.configured),
    key: `${llm.provider}|${llm.model || ''}`,
  };
}

// Only when the ledger answer had no llm: ask the settings API once.
// Final review A7: what an AI answer may contain, applied by DOMPurify in its own inert
// document before anything reaches this page. No images, media, SVG, frames or forms; links only
// to http(s) and mailto.
const AI_TAGS = [
  'p',
  'br',
  'hr',
  'strong',
  'em',
  'b',
  'i',
  'del',
  's',
  'code',
  'pre',
  'blockquote',
  'ul',
  'ol',
  'li',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
  'a',
];
const AI_ATTRS = ['href', 'title', 'align', 'colspan', 'rowspan', 'start'];
const AI_DROP_WITH_CONTENT = [
  'img',
  'picture',
  'video',
  'audio',
  'source',
  'track',
  'svg',
  'math',
  'iframe',
  'object',
  'embed',
  'canvas',
  'form',
  'style',
  'script',
  'template',
];

/** Markdown -> a fragment for this document, through the AI allow-list. */
export function createAiRenderer(markdownit, DOMPurify, doc) {
  const md = markdownit({html: false, linkify: true, breaks: true});
  const config = {
    ALLOWED_TAGS: AI_TAGS,
    ALLOWED_ATTR: AI_ATTRS,
    ALLOW_DATA_ATTR: false,
    ALLOWED_URI_REGEXP: /^(?:https?:|mailto:)/i,
    FORBID_CONTENTS: AI_DROP_WITH_CONTENT,
    KEEP_CONTENT: true,
    RETURN_DOM_FRAGMENT: true,
  };
  return text => {
    const fragment = DOMPurify.sanitize(md.render(String(text || '')), config);
    scrubAnswer(fragment);
    return doc.importNode(fragment, true);
  };
}

async function loadProvider(ctx) {
  const ui = ctx.ui.ai;
  if (ctx.llm || ui.fallbackLoaded || ui.providerLoading) return;
  ui.providerLoading = true;
  try {
    ctx.llm = await latestLlm(ctx);
  } catch {
    // The notice then names no provider; sending still checks again first.
  } finally {
    ui.providerLoading = false;
    ui.fallbackLoaded = true;
    if (ctx.tab === 'ai') ctx.render();
  }
}

/** The provider as the settings API says now. Throws when it cannot be read. */
async function latestLlm(ctx) {
  const r = await ctx.api('/api/settings/llm', {error: 'LLM 설정을 읽지 못했습니다.'});
  const p = r?.settings?.provider;
  if (!p) throw new Error('LLM 설정에 제공사가 없습니다.');
  return {
    provider: p,
    model: r.settings?.models?.[p] || '',
    configured: Boolean(r.settings?.keys?.[p]?.configured),
  };
}

/**
 * Review 8 / final A8: right before sending, read the provider again. It must be the one the
 * notice named; if it changed, the notice is redrawn and nothing is sent until the person sends
 * again. If it cannot be read, nothing is sent either. Answers the confirmed {provider, model},
 * which go with the request so the server can refuse when its setting moved on in between.
 */
async function confirmProvider(ctx, shownKey) {
  let latest;
  try {
    latest = await latestLlm(ctx);
  } catch {
    ctx.toast('AI 설정을 확인하지 못해 보내지 않았습니다. 잠시 뒤 다시 시도해 주세요.', {
      error: true,
    });
    return null;
  }
  const now = providerInfo(latest);
  if (now.key !== shownKey) {
    ctx.llm = latest;
    ctx.render();
    ctx.toast(`AI 제공사가 ${now.name}(으)로 바뀌었습니다. 위 안내를 확인한 뒤 다시 보내 주세요.`, {
      error: true,
    });
    return null;
  }
  ctx.llm = latest;
  return {confirmedProvider: latest.provider, confirmedModel: latest.model};
}

/**
 * The server answers 409 (code llm_changed, with llm {provider, model}) when its setting moved on
 * after the confirm. The notice is redrawn for that provider and nothing is sent until the person
 * sends again. KH.fetchJson keeps only .status, so the llm is read from the error when present
 * and from the settings API otherwise. Answers true when it handled the error.
 */
async function llmChanged(ctx, error) {
  if (error?.status !== 409) return false;
  let llm = error.llm?.provider ? {configured: true, ...error.llm} : null;
  if (!llm)
    try {
      llm = await latestLlm(ctx);
    } catch {
      llm = null;
    }
  if (llm) ctx.llm = llm;
  ctx.ui.ai.shownKey = '';
  ctx.toast(
    `AI 설정이 바뀌었습니다${llm ? ` (${providerInfo(llm).name})` : ''}. 위 안내를 확인한 뒤 다시 보내 주세요.`,
    {error: true},
  );
  return true;
}

function notice(ctx) {
  // Always the latest ctx.llm, never a copy kept from an earlier render.
  const p = providerInfo(ctx.llm);
  ctx.ui.ai.shownKey = p?.key || '';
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
              : `<li class="lg-msg is-ai${m.error ? ' is-error' : ''}"><img src="/mascot/ledger-assistant.webp" alt="" width="32" height="32" loading="lazy"><span class="sr-only">AI:</span><div class="lg-md" data-lg-untrusted data-md-index="${i}"></div></li>`,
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
          ${ui.report ? `<article class="lg-md lg-report-md" data-lg-untrusted data-md-report></article>` : '<p class="lg-muted">한 달의 소비를 요약하고 다음 달에 해 볼 일을 제안합니다.</p>'}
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
      scrubAnswer(el);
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
      // Final-2 A8: this request is held to the provider on screen when it was asked for, in a
      // local, so another request in flight cannot change what it is checked against.
      const shownKey = ui.shownKey;
      ui.reportMonth = form.elements.month.value;
      if (ui.reportBusy) return;
      ui.reportBusy = true;
      const confirmed = await confirmProvider(ctx, shownKey);
      if (!confirmed) {
        ui.reportBusy = false;
        return ctx.render();
      }
      ctx.render();
      try {
        const r = await ctx.api('/api/ledger/report', {
          method: 'POST',
          body: {month: ui.reportMonth, ...confirmed},
          error: '리포트를 만들지 못했습니다.',
        });
        ui.report = r.markdown || '';
      } catch (error) {
        if (!(await llmChanged(ctx, error))) ctx.toast(error.message, {error: true});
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
  // Final-2 A8: fixed at the click, see ai-report.
  const shownKey = ui.shownKey;
  ui.busy = true;
  const confirmed = await confirmProvider(ctx, shownKey);
  if (!confirmed) {
    ui.busy = false;
    ctx.render();
    const box = ctx.root.querySelector('#lg-ai-q');
    if (box) box.value = question;
    return;
  }
  const history = trimHistory(ui.history || []);
  ui.history = [...(ui.history || []), {role: 'user', text: question}];
  ui.busy = true;
  ctx.render();
  try {
    const r = await ctx.api('/api/ledger/assistant', {
      method: 'POST',
      body: {question, history, ...confirmed},
      error: '답을 받지 못했습니다.',
    });
    ui.history.push({role: 'assistant', text: r.answer || '(빈 답)'});
  } catch (error) {
    if (await llmChanged(ctx, error)) {
      // Not sent after all: the question goes back into the box, off the log.
      ui.history.pop();
      ui.busy = false;
      ctx.render();
      const box = ctx.root.querySelector('#lg-ai-q');
      if (box) {
        box.value = question;
        box.focus();
      }
      return;
    }
    ui.history.push({role: 'assistant', text: error.message, error: true});
  } finally {
    if (ui.busy) {
      ui.busy = false;
      ctx.render();
      ctx.root.querySelector('#lg-ai-q')?.focus();
    }
  }
}
