// The signed-in user's LLM settings (provider, model, encrypted API key), shared by Paper and Ledger.
// The settings live in Paper's storage: the paper_settings row in Supabase, or the `settings` of
// private/paper/state.json on the local dev server. Errors use Paper's `fail` (paperMessage).
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fail, publicSettings, decryptKey} from './paper/core.mjs';

/** The raw settings row ({config, encrypted_keys, revision}) or null. */
export async function readLlmSettings({access, authFetch, bearer, rootDir}) {
  if (access.mode === 'local') {
    try {
      return JSON.parse(await readFile(path.join(rootDir, 'private/paper/state.json'), 'utf8'))
        .settings;
    } catch (e) {
      if (e.code === 'ENOENT') return null;
      throw e;
    }
  }
  const r = await authFetch(
    '/rest/v1/paper_settings?user_id=eq.' +
      encodeURIComponent(access.userId) +
      '&select=config,encrypted_keys,revision',
    {headers: bearer(access.token)},
  );
  if (!r.ok)
    throw fail(
      'Paper 저장소에 연결하지 못했습니다. 서버 설정과 데이터베이스 준비 상태를 확인해 주세요.',
      503,
    );
  return (await r.json())[0] || null;
}

/** What the browser may know before calling: the chosen provider and model, and whether a key is saved. */
export function llmSummary(row, environment) {
  const config = publicSettings(row, environment);
  return {
    provider: config.provider,
    model: config.models[config.provider],
    configured: Boolean(row?.encrypted_keys?.[config.provider]) && config.encryptionReady,
  };
}

/**
 * The chosen provider, model and effort, and its saved (still encrypted) key record.
 * Throws a friendly message when no key is saved. Decrypt later with `withKey`, after the request
 * itself has been checked, so an input error is reported before a key error (Paper's order).
 */
export function llmChoice(row, environment, missingMessage) {
  const config = publicSettings(row, environment);
  const provider = config.provider;
  const record = row?.encrypted_keys?.[provider];
  if (!record)
    throw fail(missingMessage || '설정에서 선택한 제공사의 API 키를 먼저 저장해 주세요.');
  return {provider, record, model: config.models[provider], effort: config.efforts[provider]};
}

/** {provider, key, model, effort} for providers.generate. */
export function withKey(choice, owner, environment) {
  return {
    provider: choice.provider,
    key: decryptKey(choice.record, owner, choice.provider, environment),
    model: choice.model,
    effort: choice.effort,
  };
}

/** llmChoice and withKey at once, for callers with nothing else to check first. */
export function llmCredentials(row, owner, environment, missingMessage) {
  return withKey(llmChoice(row, environment, missingMessage), owner, environment);
}
