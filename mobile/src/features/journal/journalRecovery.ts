import type { Journal, JournalSource } from '../../../../backend/src/shared/journalContract';
import type { JournalDraft } from './journalDraft';
import { journalSourceKey } from './journalEdits';
import { editableJournal } from './journalSets';
import { emptyRun, isRunField, projectRun } from './runEdits';

export function selectJournalDraft(
  all: JournalDraft[],
  {
    draftKey,
    journalId,
    repeat,
    source,
  }: {
    draftKey?: string;
    journalId?: string;
    repeat: boolean;
    source?: JournalSource;
  },
) {
  return draftKey
    ? all.find((d) => d.key === draftKey)
    : journalId
      ? all.find((d) => d.journal?.id === journalId)
      : !repeat && source
        ? all
            .filter((d) => journalSourceKey(d.source) === journalSourceKey(source))
            .sort((a, b) => b.savedAt - a.savedAt)[0]
        : undefined;
}

export function reapplyJournalDraft(
  draft: JournalDraft,
  latest: Journal,
  id: () => string,
): JournalDraft | undefined {
  if (!draft.document) return;
  const document = structuredClone(draft.document);
  const prepared = editableJournal(latest, id);
  const previous = draft.baseline ?? draft.journal?.document;
  if ((document.effort ?? null) === (previous?.effort ?? null)) {
    if (prepared.effort === undefined) delete document.effort;
    else document.effort = prepared.effort;
  }
  const localRun = document.run ? projectRun(document.run, draft.fields) : null;
  const baseRun = draft.baseline?.run ?? emptyRun;
  const editedRun = localRun?.run ?? emptyRun;
  const keepRun =
    !!localRun?.invalid.length ||
    editedRun.distance !== baseRun.distance ||
    editedRun.elapsedSeconds !== baseRun.elapsedSeconds ||
    editedRun.unit !== baseRun.unit ||
    editedRun.recorded !== baseRun.recorded;
  const fields = { ...draft.fields };
  if (!keepRun) {
    for (const key of Object.keys(fields)) if (isRunField(key)) delete fields[key];
    if (prepared.run === undefined) delete document.run;
    else document.run = prepared.run;
  }
  for (const r of prepared.results) {
    const mine = document.results.find((x) => x.id === r.id);
    if (!mine) document.results.push(r);
    else {
      if (r.swap && !mine.swap) mine.swap = r.swap;
      for (const g of r.groups) if (!mine.groups.some((x) => x.id === g.id)) mine.groups.push(g);
    }
  }
  return {
    ...draft,
    journal: latest,
    baseline: prepared,
    document,
    fields,
    pending: null,
    dirty: true,
    conflicted: false,
  };
}
