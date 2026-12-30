// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import { useLayoutEffect, useRef, useState } from 'react';

// Drafts live only in this reader tab. A title-screen round trip can unmount
// the input, while a new game replaces its slot before the assistant opens.
export function useComposerDraft(cardId?: string | null, slotId = 'default', library?: string) {
  const [composerText, setComposerText] = useState('');
  const composerTextRef = useRef('');
  const drafts = useRef(new Map<string, string>());
  const scope = cardId ? JSON.stringify([cardId, slotId]) : undefined;
  const entry = scope && library ? 'pod-draft:' + library + ':' + scope : undefined;

  useLayoutEffect(() => { composerTextRef.current = composerText; }, [composerText]);
  useLayoutEffect(() => {
    if (!scope) return;
    // A plugin-owned process can end when its host exits. The next local
    // page has a new connection key, but must keep this tab's unsent draft.
    let restored = drafts.current.get(scope) ?? '';
    if (entry && !restored) {
      try { restored = sessionStorage.getItem(entry) || ''; } catch { /* Storage disabled. */ }
    }
    const remember = () => {
      if (!entry) return;
      try {
        if (composerTextRef.current) sessionStorage.setItem(entry,composerTextRef.current);
        else sessionStorage.removeItem(entry);
      } catch { /* Keep the in-memory fallback. */ }
    };
    if (entry) window.addEventListener('pagehide',remember);
    drafts.current.delete(scope);
    composerTextRef.current = restored;
    setComposerText(restored);
    return () => {
      if (entry) {
        window.removeEventListener('pagehide',remember);
        remember();
      }
      if (composerTextRef.current) drafts.current.set(scope, composerTextRef.current);
    };
  }, [scope,entry]);

  function discardDraft(card: string, slot: string) {
    const deleted = JSON.stringify([card, slot]);
    drafts.current.delete(deleted);
    if (library) {
      try { sessionStorage.removeItem('pod-draft:' + library + ':' + deleted); } catch { /* Optional. */ }
    }
    if (scope === deleted) {
      composerTextRef.current = '';
      setComposerText('');
    }
  }
  return { composerText, composerTextRef, setComposerText, discardDraft };
}
