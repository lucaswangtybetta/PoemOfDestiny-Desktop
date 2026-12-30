import type { CodexWriterStatus } from '../../core/types';

// A bootstrap started at the beginning of a turn can resolve *after* live
// tokens. Only compare snapshots of the same submission, never two floors.
export function latestWriterStatus(
  current: CodexWriterStatus | undefined, incoming: CodexWriterStatus | undefined, pendingId?: string,
) {
  if (!current || !incoming || current.submissionId !== incoming.submissionId) return incoming;
  if ((incoming.updatedAt ?? incoming.startedAt) < (current.updatedAt ?? current.startedAt)) return current;
  // Keep the text on screen between the completion signal and the actual floor
  // arriving. It must disappear once the transcript replaces the draft.
  if (incoming.phase === 'complete' && pendingId === incoming.submissionId && current.preview) {
    return { ...incoming, preview:current.preview, finishedSections:current.finishedSections };
  }
  return incoming;
}
