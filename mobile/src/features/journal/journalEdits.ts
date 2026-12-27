import {
  validJournalDocument,
  journalHasWork,
  type Journal,
  type JournalSource,
} from '../../../../backend/src/shared/journalContract';
import type { JournalDraft } from './journalDraft';
import { confirmRun, isRunField, projectRun, runFields } from './runEdits';

// JSONB may reorder keys. Identity is values, never serialization order or session title.
export const journalSourceKey = (s: JournalSource | null | undefined) =>
  s ? `${s.planId}:${s.revision}:${s.date}:${s.sessionIndex}` : '';
export function journalProjection(d: JournalDraft) {
  const incomplete: Record<string, string> = {};
  const activeIncomplete: Record<string, string> = {};
  if (!d.document) return { document: null, incomplete, activeIncomplete, retained: {} };
  const doc = structuredClone(d.document);
  const recognized = new Set<string>();
  for (const key of runFields) recognized.add(key);
  if (doc.run) {
    const projected = projectRun(doc.run, d.fields);
    doc.run = projected.run;
    if (projected.invalid.length) {
      // Keep all typed duration parts together when any part needs correction.
      for (const key of runFields) {
        incomplete[key] = activeIncomplete[key] = projected.inputs[key];
      }
    }
  }
  for (const r of doc.results) {
    for (const g of r.groups) {
      for (const f of ['weight', 'sets', 'reps'] as const) {
        const key = `${r.id}:${g.id}:${f}`,
          raw = d.fields[key];
        recognized.add(key);
        if (raw === undefined) continue;
        if (doc.version === 2 && f === 'sets') {
          incomplete[key] = raw;
          if (!r.removed && !g.removed) activeIncomplete[key] = raw;
          continue;
        }
        if (!raw.trim()) g[f] = null;
        else {
          if (
            !(f === 'weight' ? /^\d+(\.\d+)?$/ : /^\d+$/).test(raw.trim()) ||
            Number(raw) > 1000000
          ) {
            incomplete[key] = raw;
            if (!r.removed && !g.removed) activeIncomplete[key] = raw;
            g[f] = null;
            if (doc.version === 2) g.confirmed = false;
            continue;
          }
          g[f] = Number(raw);
        }
      }
      if (
        doc.version === 2 &&
        g.sets === 1 &&
        g.weight === null &&
        g.reps === null &&
        ['weight', 'reps'].some((f) => Object.hasOwn(d.fields, `${r.id}:${g.id}:${f}`))
      )
        g.confirmed = false;
    }
  }
  for (const [key, raw] of Object.entries(d.fields))
    if (!recognized.has(key)) {
      incomplete[key] = raw;
      activeIncomplete[key] = raw;
    }
  if (
    (d.finishRequested || (doc.outcome === 'finished' && Object.keys(d.fields).some(isRunField))) &&
    !Object.keys(activeIncomplete).length &&
    (!doc.run || !projectRun(doc.run, {}).unfinished)
  )
    confirmRun(doc);
  const retained = {
    ...incomplete,
    ...Object.fromEntries(
      Object.entries(d.fields).filter(([key, raw]) =>
        isRunField(key) ? doc.run && doc.outcome === 'in_progress' : !raw.trim(),
      ),
    ),
  };
  return {
    document: validJournalDocument(doc) ? doc : null,
    incomplete,
    activeIncomplete,
    retained,
  };
}
export function editedDocument(d: JournalDraft) {
  const result = journalProjection(d);
  return Object.keys(result.incomplete).length ? null : result.document;
}
export function acknowledgeJournal(
  sent: JournalDraft,
  current: JournalDraft,
  journal: Journal,
): JournalDraft {
  const projection = journalProjection(current);
  // On relaunch the persisted draft can already contain edits made after the
  // pending command. Object identity alone cannot detect that durable history.
  const newer =
    current !== sent ||
    (sent.pending?.kind === 'save' &&
      JSON.stringify(projection.document) !== JSON.stringify(sent.pending.document));
  const waiting = Object.keys(projection.activeIncomplete).length > 0;
  const document = newer ? current.document : structuredClone(journal.document);
  if (document && current.finishRequested && waiting) document.outcome = 'finished';
  return {
    ...current,
    journal,
    source: journal.snapshot.source,
    document,
    baseline: structuredClone(journal.document),
    fields: newer ? current.fields : projection.retained,
    pending: null,
    dirty: newer || waiting,
    editFields: newer || waiting ? current.editFields : undefined,
    finishRequested: newer || waiting ? current.finishRequested : false,
    savedAt: Date.now(),
  };
}
export const hasJournalWork = (d: JournalDraft) =>
  !!d.document &&
  (!!d.document.notes.trim() ||
    Object.values(d.fields).some((v) => !!v.trim()) ||
    journalHasWork(d.document));
