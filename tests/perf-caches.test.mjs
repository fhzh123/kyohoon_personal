import test from 'node:test';
import assert from 'node:assert/strict';
import {createLedgerReader} from '../server/ledger/links.mjs';

// The ledger read that Calendar, Today and the home plan share keeps the last full read per owner
// and reuses it only while the revision (read again on every request) is unchanged.

const owner = id => ({
  mode: 'supabase',
  role: 'editor',
  isOwner: true,
  userId: id,
  token: 'tok-' + id,
});

function fakeLedger() {
  const state = {revision: 'r1', readable: new Set(['u1', 'u2']), calls: []};
  const authFetch = async (url, options) => {
    const token = options.headers.Authorization.replace('Bearer tok-', '');
    state.calls.push(
      url.split('?')[0] +
        (url.includes('select=revision') && !url.includes('book,') ? '#revision' : ''),
    );
    const rows = !state.readable.has(token)
      ? []
      : url.startsWith('/rest/v1/ledger_book')
        ? [{book: {owner: token}, revision: state.revision}]
        : [{data: {id: 'tx-' + state.revision, date: '2026-12-01', kind: 'expense', amount: 1}}];
    return new Response(JSON.stringify(rows));
  };
  const reader = createLedgerReader({authFetch, bearer: t => ({Authorization: `Bearer ${t}`})});
  return {state, reader};
}

test('a kept ledger read is reused only while the revision is the same', async () => {
  const {state, reader} = fakeLedger();
  const first = await reader.load(owner('u1'));
  assert.equal(first.transactions[0].id, 'tx-r1');
  state.calls = [];
  const again = await reader.load(owner('u1'));
  assert.deepEqual(state.calls, ['/rest/v1/ledger_book#revision'], 'only the revision is read');
  assert.equal(again, first);
  assert.ok(Object.isFrozen(again.transactions[0]), 'shared objects cannot be changed');

  state.revision = 'r2';
  state.calls = [];
  const changed = await reader.load(owner('u1'));
  assert.equal(changed.transactions[0].id, 'tx-r2');
  assert.ok(state.calls.length > 1, 'a new revision reads everything again');
});

test('a visitor who can no longer read the ledger never gets the kept copy', async () => {
  const {state, reader} = fakeLedger();
  assert.ok(await reader.load(owner('u1')));
  state.readable.delete('u1');
  assert.equal(await reader.load(owner('u1')), null);
  state.readable.add('u1');
  state.calls = [];
  assert.ok(await reader.load(owner('u1')));
  assert.ok(state.calls.length > 1, 'the copy was dropped, so it is read again');
});

test('kept reads are per user and only for the owner', async () => {
  const {state, reader} = fakeLedger();
  const a = await reader.load(owner('u1'));
  state.calls = [];
  const b = await reader.load(owner('u2'));
  assert.notEqual(a, b);
  assert.equal(b.book.owner, 'u2');
  assert.ok(state.calls.length > 1, 'another user does not reuse the first one');
  assert.equal(
    await reader.load({mode: 'supabase', role: 'reader', userId: 'u1', token: 'tok-u1'}),
    null,
  );
});
