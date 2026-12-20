import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { registerHooks } from 'node:module';
registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context);
    } catch (error) {
      if (specifier.startsWith('.') && !specifier.endsWith('.ts'))
        return next(specifier + '.ts', context);
      throw error;
    }
  },
});
const { journalSourceKey, editedDocument, acknowledgeJournal, journalProjection } =
  await import('../src/features/journal/journalEdits.ts');
const { emptyRun, runInputs, runPaceLabel, runTotalsLabel, convertRunDistance, isRunningActivity } =
  await import('../src/features/journal/runEdits.ts');
function fixture() {
  const document = {
    version: 1,
    title: 'Synthetic',
    performedDate: '2026-10-04',
    timeZone: 'UTC',
    outcome: 'in_progress',
    notes: '',
    results: [
      {
        id: randomUUID(),
        name: 'Practice',
        mode: 'weighted_reps',
        completed: null,
        removed: false,
        groups: [
          { id: randomUUID(), weight: null, sets: null, reps: null, unit: 'lb', removed: false },
        ],
      },
    ],
  };
  const source = { planId: randomUUID(), revision: 2, date: '2026-10-04', sessionIndex: 1 };
  const journal = { id: randomUUID(), revision: 1, document, snapshot: { source } };
  return {
    key: journal.id,
    journal,
    source,
    document: structuredClone(document),
    pending: null,
    fields: {},
    dirty: false,
    savedAt: 1,
  };
}
test('run edits retain hours and seconds across autosave, finish once and can reopen or clear', () => {
  const d = fixture();
  d.document.version = 2;
  d.document.results[0].notes = '';
  d.document.results[0].groups[0].confirmed = false;
  d.document.run = { ...emptyRun };
  assert.deepEqual(Object.values(runInputs(emptyRun, {})), ['', '', '', '']);
  assert.equal(isRunningActivity('Walk/jog intervals + mobility'), true);
  assert.equal(isRunningActivity('Incline walk and calf raises'), false);
  d.fields = { ...runInputs(emptyRun, {}), 'run:distance': '3.10', 'run:minutes': '30' };
  const initial = journalProjection(d);
  assert.equal(initial.document.run.recorded, false);
  assert.equal(runPaceLabel(initial.document.run), '9:41 /mi');
  let draft = acknowledgeJournal(d, d, { ...d.journal, revision: 2, document: initial.document });
  assert.deepEqual(Object.values(runInputs(draft.document.run, draft.fields)), [
    '3.10',
    '',
    '30',
    '',
  ]);
  draft.fields = { ...draft.fields, 'run:hours': '1', 'run:minutes': '2', 'run:seconds': '03' };
  const draftTotals = journalProjection(draft).document.run;
  assert.equal(draftTotals.elapsedSeconds, 3723);
  assert.equal(draftTotals.recorded, false);
  assert.equal(convertRunDistance(convertRunDistance(3.1, 'mi', 'km'), 'km', 'mi'), 3.1);
  draft.document.outcome = 'finished';
  draft.finishRequested = true;
  const row = draft.document.results[0];
  const range = `${row.id}:${row.groups[0].id}:reps`;
  draft.fields[range] = '8–10';
  assert.equal(journalProjection(draft).document.run.recorded, false);
  delete draft.fields[range];
  const finished = journalProjection(draft);
  assert.equal(finished.document.run.recorded, true);
  assert.match(runTotalsLabel(finished.document.run), /3\.1 mi · 1:02:03 · /);
  draft = acknowledgeJournal(draft, draft, {
    ...draft.journal,
    revision: 3,
    document: finished.document,
  });
  assert.deepEqual(draft.fields, {});
  draft.document.outcome = 'in_progress';
  assert.equal(journalProjection(draft).document.run.elapsedSeconds, 3723);
  draft.document.run = null;
  assert.equal(journalProjection(draft).document.run, null);
  assert.equal(journalProjection(draft).document.results[0].groups[0].confirmed, false);
});

test('malformed duration is retained for correction instead of recording a different pace', () => {
  const d = fixture();
  d.document = {
    ...d.document,
    version: 2,
    results: [],
    run: {
      distance: 5,
      unit: 'km',
      elapsedSeconds: 3630,
      recorded: false,
    },
  };
  d.fields = { 'run:minutes': '60' };
  const projected = journalProjection(d);
  assert.equal(runPaceLabel(projected.document.run), '—');
  const draft = acknowledgeJournal(d, d, { ...d.journal, document: projected.document });
  assert.deepEqual(Object.values(runInputs(draft.document.run, draft.fields)), [
    '5',
    '1',
    '60',
    '30',
  ]);
  draft.fields['run:minutes'] = '12';
  assert.equal(journalProjection(draft).document.run.elapsedSeconds, 4350);
});
test('reproduces JSONB key-order lookup loss; exact semantic source identity excludes other sessions and revisions', () => {
  const a = fixture().source,
    b = { date: a.date, sessionIndex: a.sessionIndex, revision: a.revision, planId: a.planId };
  assert.notEqual(JSON.stringify(a), JSON.stringify(b));
  assert.equal(journalSourceKey(a), journalSourceKey(b));
  for (const patch of [
    { revision: 3 },
    { sessionIndex: 2 },
    { date: '2026-10-05' },
    { planId: randomUUID() },
  ])
    assert.notEqual(journalSourceKey(a), journalSourceKey({ ...a, ...patch }));
});
test('raw partial/invalid numbers remain local, blank differs from explicit zero and valid fields compile without mutation', () => {
  const d = fixture(),
    r = d.document.results[0],
    g = r.groups[0],
    key = `${r.id}:${g.id}:weight`;
  for (const v of ['.', '12.', '-1', 'NaN', 'Infinity']) {
    d.fields[key] = v;
    assert.equal(editedDocument(d), null);
    assert.equal(d.fields[key], v);
  }
  d.fields[key] = '0';
  assert.equal(editedDocument(d).results[0].groups[0].weight, 0);
  d.fields[key] = '';
  assert.equal(editedDocument(d).results[0].groups[0].weight, null);
  d.fields[key] = '12.5';
  assert.equal(editedDocument(d).results[0].groups[0].weight, 12.5);
  assert.equal(g.weight, null);
});
test('an old acknowledged save advances the revision without replacing newer raw edits, notes or pending finish intent', () => {
  const sent = fixture(),
    newer = {
      ...sent,
      dirty: true,
      fields: { raw: '12.' },
      document: { ...sent.document, notes: 'newer note' },
    };
  const saved = { ...sent.journal, revision: 2 };
  const merged = acknowledgeJournal(sent, newer, saved);
  assert.equal(merged.journal.revision, 2);
  assert.deepEqual(merged.fields, { raw: '12.' });
  assert.equal(merged.document.notes, 'newer note');
  assert.equal(merged.dirty, true);
  assert.equal(merged.pending, null);
  const clean = acknowledgeJournal(sent, sent, saved);
  assert.equal(clean.dirty, false);
  assert.deepEqual(clean.fields, {});
});

test('replayed durable commands cannot replace edits already persisted before relaunch', () => {
  const d = fixture();
  d.pending = {
    kind: 'save',
    operationId: randomUUID(),
    journalId: d.journal.id,
    expectedRevision: 1,
    document: structuredClone(d.document),
  };
  d.document.notes = 'Newer note persisted while the request was in flight';
  d.dirty = true;
  const saved = { ...d.journal, revision: 2, document: structuredClone(d.pending.document) };
  const merged = acknowledgeJournal(d, d, saved);
  assert.equal(merged.document.notes, d.document.notes);
  assert.equal(merged.dirty, true);
  assert.equal(merged.pending, null);
  assert.equal(merged.journal.revision, 2);
  assert.equal(merged.baseline.notes, '');
});
