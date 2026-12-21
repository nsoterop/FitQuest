// Keep the latest question and composer together when they fit. For long questions,
// keep the composer reachable and let the single outer scroll view expose the rest.
export function visibleAnswerOffset(
  current: number,
  viewport: number,
  composerTop: number,
  composerHeight: number,
  questionTop: number,
  preferReplyStart = false,
) {
  const gap = 12;
  const minimum = Math.max(0, composerTop + composerHeight + gap - viewport);
  const replyStart = Math.max(0, questionTop - gap);
  if (preferReplyStart && minimum > replyStart)
    return Math.max(replyStart, Math.min(current, minimum));
  const maximum = Math.max(minimum, replyStart);
  return Math.max(minimum, Math.min(current, maximum));
}
