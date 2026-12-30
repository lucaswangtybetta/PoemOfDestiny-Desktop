// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { RegexScript } from '../core/types';
import { isActionWidget } from '../core/story-panels';
import { InlineArt, useArtSlots } from './illustration/FloorArt';
import { illustrationParts } from './illustration/placement';
import { ReasoningCard } from './reader/ReasoningCard';
import { bindProseFrame } from './reader/typography/frames';
import { StoryInfoCard } from './reader/StoryInfoCard';
import { CharacterSheet, ActionSheet } from './reader/StoryPanels';
import { floorFields, withoutFloorFields } from '../core/floor-fields';
import { SceneHeader, BodyEdit, FloorNotes, type FloorFieldControls } from './reader/Astrolabe';
import { bindCardViewport } from './reader/card-viewport';
import { handleMapMessage } from './reader/map-viewer';
import { panelImages } from './pod-panel-client';
import { prepareMessageSegment } from './reader/message-controls';
import { useWidgetHostReady } from './reader/core-panels';
import { replyToApiProxy, type SandboxApiProxy } from './sandbox-api-proxy';
import type { SandboxExportHandler } from './export-bridge';
import {
  applyRegexScripts,
  closeDanglingCotTags,
  foldUnknownCustomTags,
  readReasoningMarkup,
  splitFloorSegments,
} from '../core/regex-engine';
import { extractMemorySummary, stripMemorySummaryTags } from '../core/memory-engine';
import {
  buildProseBeautifierSrcDoc,
  buildSandboxedSrcDoc,
  normalizeSandboxMessageOps,
  parseSlashCommandAction,
  replyToHelperControl,
  type SandboxHelperControlHandler,
  type SandboxMessageMutator,
  type SandboxScopedVariables,
  proseTextToStMesHtml,
  isCoreSpeakerLine,
  type SandboxWorldbookEntry,
  type SandboxWorldbookSnapshot,
  type SandboxShimOptions,
  type SandboxStatUpdate,
} from './sandbox-shim';

interface FloorRendererProps {
  artRef?: string;
  extensionMessage?: boolean;
  cardContext?: Pick<SandboxShimOptions, 'cardId' | 'chatSlot' | 'charData' | 'customExtensions' | 'presetNames' | 'activePresetName' | 'activeTavernPreset'> & {reasoningTitle?: string};
  onApiProxy?: SandboxApiProxy;
  onHelperControl?: SandboxHelperControlHandler;
  onExportFile?: SandboxExportHandler;
  narrative: string;
  displayNarrative?: string;
  /** SillyTavern regex placement id: 1 = User Input, 2 = AI Output (default 2). */
  placement?: 1 | 2;
  messageId: number;
  depth: number;
  regexScripts: RegexScript[];
  enableRegex: boolean;
  proseBeautifierScripts?: Array<{ name: string; content: string }>;
  /** Limits active sandbox iframes to recent floors (default true) so expanding 50+ floors stays lightweight */
  allowSandboxIframe?: boolean;
  onActivateWidgets?: () => void;
  widgetsReady?: boolean;
  unknownTagMode?: 'fold' | 'keep' | 'hide';
  fieldControls?: FloorFieldControls;
  memorySummary?: string;
  memorySummaryDisplayMode?: 'fold' | 'hide';
  charName: string;
  userName: string;
  statData: Record<string, unknown>;
  scopedVariables?: SandboxScopedVariables;
  storyTurns?: Array<{ index: number; userMessage?: string; narrative: string; statData?: Record<string, unknown> }>;
  greetings?: string[];
  activeGreetingIndex?: number;
  worldbooks?: SandboxWorldbookSnapshot[];
  worldbookNames?: string[];
  charWorldbookName?: string | null;
  onSendMessage: (text: string) => void;
  onSetInput?: (text: string) => void;
  onUpdateStatData?: SandboxStatUpdate;
  onGetWorldbook?: (bookName: string) => Promise<{ found: boolean; entries: SandboxWorldbookEntry[] }>;
  onReplaceWorldbook?: (bookName: string, entries: SandboxWorldbookEntry[], allowEmpty?: boolean) => void;
  onSelectGreeting?: (index: number) => void;
  onOpenPersonas?: () => void;
  onMutateMessages?: SandboxMessageMutator;
}

function renderProseText(text: string, keyPrefix: string) {
  const paragraphs = text
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);

  return (
    <div key={keyPrefix} className="story-prose">
      {paragraphs.map((p, i) => {
        const isDialogue =
          (p.startsWith('「') && p.endsWith('」')) ||
          (p.startsWith('『') && p.endsWith('』')) ||
          (p.startsWith('“') && p.endsWith('”')) ||
          p.startsWith('>');
        if (isDialogue) {
          const line=p.replace(/^>\s*/, '');
          return (
            <blockquote key={i} className="story-quote" data-core-speaker={p.startsWith('>') && isCoreSpeakerLine(line)?'':undefined}>
              {line}
            </blockquote>
          );
        }
        return <p key={i}>{p.split(/(“[^”\n]+”|「[^」\n]+」|『[^』\n]+』|"[^"\n]+")/g)
          .map((part,j)=>j%2?<q key={j}>{part}</q>:part)}</p>;
      })}
    </div>
  );
}

/**
 * Lazily mounts off-screen historical floor iframes only once they scroll within 400px of the viewport.
 * Recent floors (`eager === true`, i.e. latest 2 floors) mount immediately on the first frame.
 * Once mounted, the iframe stays mounted so scrolling back and forth never flickers or re-runs scripts.
 */
function useLazyIframeMount(eager: boolean) {
  const [mounted, setMounted] = useState<boolean>(eager);
  const placeholderRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (eager && !mounted) {
      setMounted(true);
    }
  }, [eager, mounted]);

  useEffect(() => {
    if (mounted) return;
    const el = placeholderRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setMounted(true);
      return;
    }
    let observer: IntersectionObserver | null = null;
    let cancelled = false;
    let raf1 = 0;
    let raf2 = 0;
    const attach = () => {
      if (cancelled) return;
      observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((entry) => entry.isIntersecting)) {
            setMounted(true);
            observer?.disconnect();
          }
        },
        { rootMargin: '400px 0px' },
      );
      observer.observe(el);
    };
    // Wait two frames so initial scroll-to-bottom settles before observing off-screen floors.
    if (typeof requestAnimationFrame === 'function') {
      raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(attach);
      });
    } else {
      attach();
    }
    return () => {
      cancelled = true;
      if (typeof cancelAnimationFrame === 'function') {
        if (raf1) cancelAnimationFrame(raf1);
        if (raf2) cancelAnimationFrame(raf2);
      }
      observer?.disconnect();
    };
  }, [mounted]);

  return { mounted, placeholderRef };
}

/**
 * Sandboxed inline iframe for HTML+CSS+JS regex widgets
 * (e.g. preset option cards, styled CoT panels, MVU status bars).
 * Strictly isolates CSS & JS per floor, auto-resizes height, bridges `triggerSlash` to side-pane direct chat,
 * and syncs `replaceVariables` / `insertOrAssignVariables` back to MVU state.
 */
export function InlineRegexWidget({
  snapshotOnly = false,
  eager = true,
  cardContext,
  onApiProxy,
  onHelperControl,
  onExportFile,
  html,
  title,
  messageId,
  rawNarrative,
  charName,
  userName,
  statData,
  scopedVariables,
  storyTurns,
  greetings,
  activeGreetingIndex,
  worldbooks,
  worldbookNames,
  charWorldbookName,
  regexScripts,
  onSendMessage,
  onSetInput,
  onUpdateStatData,
  onGetWorldbook,
  onReplaceWorldbook,
  onSelectGreeting,
  onOpenPersonas,
  onMutateMessages,
}: {
  snapshotOnly?: boolean;
  eager?: boolean;
  cardContext?: FloorRendererProps['cardContext'];
  onApiProxy?: SandboxApiProxy;
  onHelperControl?: SandboxHelperControlHandler;
  onExportFile?: SandboxExportHandler;
  html: string;
  title?: string;
  messageId: number;
  rawNarrative: string;
  charName: string;
  userName: string;
  statData: Record<string, unknown>;
  scopedVariables?: SandboxScopedVariables;
  storyTurns?: Array<{ index: number; userMessage?: string; narrative: string; statData?: Record<string, unknown> }>;
  greetings?: string[];
  activeGreetingIndex?: number;
  worldbooks?: SandboxWorldbookSnapshot[];
  worldbookNames?: string[];
  charWorldbookName?: string | null;
  regexScripts?: RegexScript[];
  onSendMessage: (text: string) => void;
  onSetInput?: (text: string) => void;
  onUpdateStatData?: SandboxStatUpdate;
  onGetWorldbook?: (bookName: string) => Promise<{ found: boolean; entries: SandboxWorldbookEntry[] }>;
  onReplaceWorldbook?: (bookName: string, entries: SandboxWorldbookEntry[], allowEmpty?: boolean) => void;
  onSelectGreeting?: (index: number) => void;
  onOpenPersonas?: FloorRendererProps['onOpenPersonas'];
  onMutateMessages?: SandboxMessageMutator;
}) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [height, setHeight] = useState<number>(120);
  const widgetId = useMemo(() => `w-${Math.random().toString(36).slice(2, 9)}`, []);
  const { mounted, placeholderRef } = useLazyIframeMount(eager);
  const hostReady = useWidgetHostReady(mounted, html);

  useEffect(() => {
    if (mounted && hostReady && iframeRef.current) return bindCardViewport(iframeRef.current, onOpenPersonas);
  }, [mounted, hostReady, onOpenPersonas]);

  useEffect(() => {
    if (!mounted) return;
    const onMessage = (evt: MessageEvent) => {
      if (evt.source !== iframeRef.current?.contentWindow) return;
      const msg = evt.data;
      if (!msg || typeof msg !== 'object' || msg.widgetId !== widgetId) return;
      if (handleMapMessage(evt)) return;
      if (msg.type === 'pod:atlas-record' && html.includes('STAR_ATLAS_V2')) {
        void panelImages(evt,cardContext?.cardId,snapshotOnly);
        return;
      }
      if (msg.type === 'tavern:apiProxy') {
        void replyToApiProxy(evt.source as Window, msg, onApiProxy);
      } else if (msg.type === 'tavern:helperControl') {
        replyToHelperControl(evt.source as Window, msg, onHelperControl);
      } else if (msg.type === 'tavern:exportFile' && typeof msg.filename === 'string' && typeof msg.content === 'string') {
        void onExportFile?.({
          filename: msg.filename,
          content: msg.content,
          encoding: msg.encoding === 'base64' ? 'base64' : 'utf8',
          mimeType: typeof msg.mimeType === 'string' ? msg.mimeType : undefined,
        });
      } else if (msg.type === 'tavern:resize' && typeof msg.height === 'number') {
        setHeight(Math.max(40, Math.min(12000, Math.ceil(msg.height) + 8)));
      } else if (msg.type === 'tavern:selectGreeting' && typeof msg.index === 'number') {
        onSelectGreeting?.(msg.index);
      } else if (msg.type === 'tavern:slash' && typeof msg.cmd === 'string') {
        const parsed = parseSlashCommandAction(msg.cmd);
        if (parsed?.action === 'selectGreeting' && typeof parsed.index === 'number') {
          onSelectGreeting?.(parsed.index);
        } else if (parsed?.action === 'setInput') {
          onSetInput?.(parsed.text);
        } else if (parsed?.action === 'send') {
          onSendMessage(parsed.text);
        } else {
          console.warn('[FloorRenderer] Unsupported slash command:', msg.cmd);
        }
      } else if (msg.type === 'tavern:updateStat' && msg.statData && typeof msg.statData === 'object') {
        onUpdateStatData?.(msg.statData as Record<string, unknown>, msg.scope);
      } else if (msg.type === 'tavern:worldbookGet' && typeof msg.requestId === 'string' && typeof msg.bookName === 'string') {
        const reqId = msg.requestId;
        const bName = msg.bookName;
        if (onGetWorldbook) {
          onGetWorldbook(bName).then((res) => {
            try {
              iframeRef.current?.contentWindow?.postMessage(
                { type: 'tavern:worldbookResponse', requestId: reqId, bookName: bName, found: res.found, entries: res.entries },
                '*',
              );
            } catch {
              // ignore
            }
          });
        } else {
          try {
            iframeRef.current?.contentWindow?.postMessage(
              { type: 'tavern:worldbookResponse', requestId: reqId, bookName: bName, found: false, entries: [] },
              '*',
            );
          } catch {
            // ignore
          }
        }
      } else if (msg.type === 'tavern:worldbookReplace' && typeof msg.bookName === 'string' && Array.isArray(msg.entries)) {
        onReplaceWorldbook?.(msg.bookName, msg.entries as SandboxWorldbookEntry[], Boolean(msg.allowEmpty));
      } else if (msg.type === 'tavern:mutateMessages' && typeof msg.requestId === 'string') {
        const requestId = msg.requestId;
        const ops = normalizeSandboxMessageOps(msg.ops);
        const reply = (results: Array<{ ok: boolean; reason?: string }>) => {
          try {
            iframeRef.current?.contentWindow?.postMessage(
              { type: 'tavern:mutateMessagesResult', requestId, results },
              '*',
            );
          } catch {
            // ignore
          }
        };
        if (!onMutateMessages) {
          reply(ops.map(() => ({ ok: false, reason: '宿主暂不支持楼层写回' })));
        } else if (ops.length === 0) {
          reply([]);
        } else {
          void onMutateMessages(ops).then(reply, (error) => {
            reply(ops.map(() => ({ ok: false, reason: String(error) })));
          });
        }
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [mounted, widgetId, onSendMessage, onSetInput, onUpdateStatData, onGetWorldbook, onReplaceWorldbook, onSelectGreeting, onMutateMessages, onApiProxy, onHelperControl, onExportFile]);

  // Push live stat updates into the mounted iframe without rebuilding srcDoc
  useEffect(() => {
    if (!mounted) return;
    try {
      iframeRef.current?.contentWindow?.postMessage(
        { type: 'tavern:statSync', statData },
        '*',
      );
    } catch {
      // ignore if iframe not yet ready
    }
  }, [mounted, statData]);

  useEffect(() => {
    if (!mounted || !worldbooks) return;
    try {
      iframeRef.current?.contentWindow?.postMessage(
        { type: 'tavern:worldbookSync', worldbooks },
        '*',
      );
    } catch {
      // ignore
    }
  }, [mounted, worldbooks]);

  const srcDoc = useMemo(
    () =>
      mounted && hostReady
        ? buildSandboxedSrcDoc(html, {
            ...cardContext,
            snapshotOnly,
            widgetId,
            charName,
            userName,
            statData,
            scopedVariables,
            currentMessageId: messageId,
            currentNarrative: rawNarrative,
            greetings,
            activeGreetingIndex,
            storyTurns,
            worldbooks,
            worldbookNames,
            charWorldbookName,
            regexScripts,
          })
        : '',
    // Intentionally keep statData out of srcDoc deps so live updates flow via postMessage without flickering
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mounted, hostReady, snapshotOnly, html, widgetId, charName, userName, messageId, rawNarrative, greetings?.length, activeGreetingIndex, cardContext],
  );

  // One action template renders battle and production alike. Its own section
  // headings identify the contents more accurately than the document title.
  const actionWidget = isActionWidget(html);
  const label = title && !actionWidget && <div className="inline-widget-label">{title}</div>;
  if (!mounted || !hostReady) {
    return (
      <div ref={placeholderRef} className="inline-widget-wrap">
        {label}
        <div className="inline-widget-frame" style={{ height }} aria-hidden="true" />
      </div>
    );
  }

  return (
    <div className="inline-widget-wrap">
      {label}
      <iframe
        ref={iframeRef}
        title={actionWidget ? '战斗与生产记录' : title || 'Preset / Card Widget'}
        data-action-widget={actionWidget || undefined}
        className="inline-widget-frame"
        sandbox="allow-scripts allow-same-origin allow-downloads"
        srcDoc={srcDoc}
        style={{ height }}
      />
    </div>
  );
}

/**
 * Isolated `sandbox="allow-scripts"` iframe for SillyTavern `#chat .mes .mes_text` prose beautifier scripts.
 * Omitting `allow-same-origin` ensures scripts cannot access outer React `window.parent.document`
 * and cleanly fall back to the local `#chat > .mes > .mes_block > .mes_text` stage.
 */
function SandboxedProseBlock({
  eager = true,
  cardContext,
  onApiProxy,
  onHelperControl,
  onExportFile,
  proseText,
  scripts,
  messageId,
  rawNarrative,
  charName,
  userName,
  statData,
  scopedVariables,
  storyTurns,
  greetings,
  activeGreetingIndex,
  regexScripts,
  onSendMessage,
  onSetInput,
  onUpdateStatData,
  onSelectGreeting,
}: {
  eager?: boolean;
  cardContext?: FloorRendererProps['cardContext'];
  onApiProxy?: SandboxApiProxy;
  onHelperControl?: SandboxHelperControlHandler;
  onExportFile?: SandboxExportHandler;
  proseText: string;
  scripts: Array<{ name: string; content: string }>;
  messageId: number;
  rawNarrative: string;
  charName: string;
  userName: string;
  statData: Record<string, unknown>;
  scopedVariables?: SandboxScopedVariables;
  storyTurns?: Array<{ index: number; userMessage?: string; narrative: string; statData?: Record<string, unknown> }>;
  greetings?: string[];
  activeGreetingIndex?: number;
  regexScripts?: RegexScript[];
  onSendMessage: (text: string) => void;
  onSetInput?: (text: string) => void;
  onUpdateStatData?: SandboxStatUpdate;
  onSelectGreeting?: (index: number) => void;
}) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [height, setHeight] = useState<number>(180);
  const widgetId = useMemo(() => `p-${Math.random().toString(36).slice(2, 9)}`, []);
  const { mounted, placeholderRef } = useLazyIframeMount(eager);

  useEffect(() => {
    if (mounted && iframeRef.current) return bindProseFrame(iframeRef.current);
  }, [mounted]);

  useEffect(() => {
    if (!mounted) return;
    const onMessage = (evt: MessageEvent) => {
      if (evt.source !== iframeRef.current?.contentWindow) return;
      const msg = evt.data;
      if (!msg || typeof msg !== 'object' || msg.widgetId !== widgetId) return;
      if (msg.type === 'tavern:apiProxy') {
        void replyToApiProxy(evt.source as Window, msg, onApiProxy);
      } else if (msg.type === 'tavern:helperControl') {
        replyToHelperControl(evt.source as Window, msg, onHelperControl);
      } else if (msg.type === 'tavern:exportFile' && typeof msg.filename === 'string' && typeof msg.content === 'string') {
        void onExportFile?.({
          filename: msg.filename,
          content: msg.content,
          encoding: msg.encoding === 'base64' ? 'base64' : 'utf8',
          mimeType: typeof msg.mimeType === 'string' ? msg.mimeType : undefined,
        });
      } else if (msg.type === 'tavern:resize' && typeof msg.height === 'number') {
        setHeight(Math.max(60, Math.min(12000, Math.ceil(msg.height) + 12)));
      } else if (msg.type === 'tavern:selectGreeting' && typeof msg.index === 'number') {
        onSelectGreeting?.(msg.index);
      } else if (msg.type === 'tavern:slash' && typeof msg.cmd === 'string') {
        const parsed = parseSlashCommandAction(msg.cmd);
        if (parsed?.action === 'selectGreeting' && typeof parsed.index === 'number') {
          onSelectGreeting?.(parsed.index);
        } else if (parsed?.action === 'setInput') {
          onSetInput?.(parsed.text);
        } else if (parsed?.action === 'send') {
          onSendMessage(parsed.text);
        } else {
          console.warn('[FloorRenderer] Unsupported slash command:', msg.cmd);
        }
      } else if (msg.type === 'tavern:updateStat' && msg.statData && typeof msg.statData === 'object') {
        onUpdateStatData?.(msg.statData as Record<string, unknown>, msg.scope);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [mounted, widgetId, onSendMessage, onSetInput, onUpdateStatData, onSelectGreeting, onApiProxy, onHelperControl, onExportFile]);

  useEffect(() => {
    if (!mounted) return;
    try {
      iframeRef.current?.contentWindow?.postMessage(
        { type: 'tavern:statSync', statData },
        '*',
      );
    } catch {
      // ignore if iframe not yet ready
    }
  }, [mounted, statData]);

  const scriptsKey = useMemo(() => scripts.map((s) => `${s.name}:${s.content.length}`).join('|'), [scripts]);

  const srcDoc = useMemo(
    () =>
      mounted
        ? buildProseBeautifierSrcDoc(proseText, scripts, {
            cardId: cardContext?.cardId,
            chatSlot: cardContext?.chatSlot,
            widgetId,
            charName,
            userName,
            statData,
            scopedVariables,
            currentMessageId: messageId,
            currentNarrative: rawNarrative,
            greetings,
            activeGreetingIndex,
            storyTurns,
            regexScripts,
          })
        : '',
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mounted, proseText, scriptsKey, widgetId, charName, userName, messageId, rawNarrative, greetings?.length, activeGreetingIndex, cardContext?.cardId, cardContext?.chatSlot],
  );

  if (!mounted) {
    return (
      <div
        ref={placeholderRef}
        className="story-prose"
        dangerouslySetInnerHTML={{ __html: proseTextToStMesHtml(proseText, true) }}
      />
    );
  }

  return (
    <div className="inline-widget-wrap">
      <iframe
        ref={iframeRef}
        title="Prose Beautifier"
        className="inline-widget-frame"
        sandbox="allow-scripts allow-downloads"
        srcDoc={srcDoc}
        style={{ height }}
      />
    </div>
  );
}

export function FloorRenderer({
  cardContext,
  onApiProxy,
  onHelperControl,
  onExportFile,
  narrative,
  displayNarrative,
  placement = 2,
  messageId,
  depth,
  regexScripts,
  extensionMessage,
  artRef,
  enableRegex,
  proseBeautifierScripts,
  allowSandboxIframe = true,
  onActivateWidgets,
  widgetsReady = true,
  unknownTagMode = 'fold',
  memorySummary,
  fieldControls,
  memorySummaryDisplayMode = 'fold',
  charName,
  userName,
  statData,
  scopedVariables,
  storyTurns,
  greetings,
  activeGreetingIndex,
  worldbooks,
  worldbookNames,
  charWorldbookName,
  onSendMessage,
  onSetInput,
  onUpdateStatData,
  onGetWorldbook,
  onReplaceWorldbook,
  onSelectGreeting,
  onOpenPersonas,
  onMutateMessages,
}: FloorRendererProps) {
  const useFields = !!fieldControls && placement === 2 && messageId > 0;
  const fields = useMemo(() => useFields
    ? floorFields(displayNarrative ?? narrative,memorySummary)
      .filter(field=>field.kind!=='memory' || memorySummaryDisplayMode!=='hide')
    : [], [useFields,narrative,displayNarrative,memorySummary,memorySummaryDisplayMode]);
  const folio = fields.some(field=>field.kind!=='body') ? fieldControls : undefined;
  const { cleanNarrative, resolvedSummary, rawForWidget } = useMemo(() => {
    if (placement === 1) {
      return { cleanNarrative: narrative, resolvedSummary: '', rawForWidget:narrative };
    }
    const healed = closeDanglingCotTags(narrative);
    if (fields.some(field=>field.kind!=='body')) {
      const source = displayNarrative ?? narrative;
      // Retire only these owned blocks from the visual pass. Keep the card's real message intact.
      return {
        cleanNarrative:stripMemorySummaryTags(closeDanglingCotTags(withoutFloorFields(source, fields))),
        rawForWidget:stripMemorySummaryTags(closeDanglingCotTags(source)), resolvedSummary:'',
      };
    }
    const extracted = extractMemorySummary(healed);
    const displayText = enableRegex && displayNarrative !== undefined && displayNarrative !== narrative
      ? closeDanglingCotTags(displayNarrative)
      : healed;
    const cleaned = stripMemorySummaryTags(displayText);
    return {
      cleanNarrative: cleaned, rawForWidget:cleaned,
      resolvedSummary: (memorySummary && memorySummary.trim()) || extracted.summary || '',
    };
  }, [narrative, displayNarrative, enableRegex, memorySummary, placement, fields]);

  // The two Foreigner portrait sets use the card's numeric skin suffix.
  const systemSkin = Number(scopedVariables?.chat?.system_skin) === 1 ? '1' : '0';
  const { segments, readsVariables, reasoning } = useMemo(() => {
    if (!enableRegex) {
      return { segments: [{ kind: 'text' as const, content: cleanNarrative }], readsVariables: false };
    }
    let readsVariables = false;

    const reasoning = placement === 2 ? readReasoningMarkup(cleanNarrative) : null;
    // 1. Run display regexes in the supplied Global → Preset → Card order before generic tag handling.
    const afterRegex =
      regexScripts.length > 0
        ? applyRegexScripts(cleanNarrative, regexScripts, {
            placement,
            target: 'display',
            depth,
            supplyMissingStatusPlaceholder: placement === 2 && messageId > 0,
            staticActionPanels: !allowSandboxIframe,
            macroCtx: {
              char: charName,
              user: userName,
              vars: {system_skin: systemSkin},
              get statData() {
                readsVariables = true;
                return statData;
              },
            },
          })
        : cleanNarrative;

    // 2. Generic post-regex fallback: unwrap prose containers (<content>/<narrative>),
    //    clean unconsumed empty placeholders (<StatusPlaceHolderImpl/>), and handle ANY
    //    unseen custom XML tag not matched by regexes according to unknownTagMode.
    const afterGenericFallback = foldUnknownCustomTags(
      afterRegex,
      placement === 1 ? 'keep' : unknownTagMode,
      placement === 2 && displayNarrative !== undefined,
    );
    if (placement === 2 && unknownTagMode !== 'keep' && /<[A-Z][\w:-]*\s*\/>/.test(afterRegex) && !/<[A-Z][\w:-]*\s*\/>/.test(afterGenericFallback)) {
      const stripped = afterRegex.match(/<[A-Z][\w:-]*\s*\/>/g);
      if (stripped && stripped.length > 0) {
        console.debug('[FloorRenderer] Unconsumed custom placeholder stripped:', stripped.join(', '));
      }
    }

    // 3. Keep passive info cards separate from both prose and interactive widgets.
    return {
      segments: splitFloorSegments(afterGenericFallback, placement).flatMap(prepareMessageSegment), readsVariables,
      reasoning: reasoning && !readReasoningMarkup(afterRegex) ? reasoning : null,
    };
  }, [cleanNarrative, displayNarrative, placement, messageId, depth, regexScripts, enableRegex, unknownTagMode, charName, userName, statData, systemSkin, allowSandboxIframe]);

  const effectiveBeautifierScripts = placement === 2 ? proseBeautifierScripts : undefined;

  useEffect(() => {
    if (allowSandboxIframe && !widgetsReady && (readsVariables || segments.some(seg =>
      seg.kind === 'widget' || (seg.kind === 'text' && enableRegex && effectiveBeautifierScripts?.length)))) {
      onActivateWidgets?.();
    }
  }, [allowSandboxIframe, widgetsReady, readsVariables, segments, enableRegex, effectiveBeautifierScripts, onActivateWidgets]);

  const slots = useArtSlots(artRef);
  const isolatedProse = !!(allowSandboxIframe && widgetsReady && enableRegex && effectiveBeautifierScripts?.length);
  const illustrated = useMemo(() => illustrationParts(segments, slots, isolatedProse), [segments, slots, isolatedProse]);
  const content = (
    <div className={'floor-segments'+(extensionMessage?' mes_text':'')+(folio?' astrolabe-floor':'')}>
      {folio && <SceneHeader fields={fields} controls={folio} title={cardContext?.reasoningTitle || charName || '场景'}/>}
      {reasoning && <ReasoningCard value={reasoning} title={cardContext?.reasoningTitle || charName || '思考'} />}
      {fieldControls && fields.length>0 && <BodyEdit fields={fields} controls={fieldControls}/>}
      {illustrated.map(part => {
        if ('slot' in part) return artRef && <InlineArt key={'art-' + part.slot.id} floorRef={artRef} slot={part.slot} />;
        const { seg, idx } = part;
        if (seg.kind === 'text') {
          if (allowSandboxIframe && widgetsReady && enableRegex && effectiveBeautifierScripts && effectiveBeautifierScripts.length > 0) {
            return (
              <SandboxedProseBlock
                eager={depth < 2}
                cardContext={cardContext}
                onApiProxy={onApiProxy}
                onHelperControl={onHelperControl}
                onExportFile={onExportFile}
                key={`prose-${idx}`}
                proseText={seg.content}
                scripts={effectiveBeautifierScripts}
                messageId={messageId}
                rawNarrative={rawForWidget}
                charName={charName}
                userName={userName}
                statData={statData}
                scopedVariables={scopedVariables}
                storyTurns={storyTurns}
                greetings={greetings}
                activeGreetingIndex={activeGreetingIndex}
                regexScripts={regexScripts}
                onSendMessage={onSendMessage}
                onSetInput={onSetInput}
                onUpdateStatData={onUpdateStatData}
                onSelectGreeting={onSelectGreeting}
              />
            );
          }
          if (!enableRegex) return renderProseText(seg.content, `txt-${idx}`);
          return <div key={`txt-${idx}`} className="story-prose" dangerouslySetInnerHTML={{ __html: proseTextToStMesHtml(seg.content, true) }} />;
        }
        if (seg.kind === 'info') {
          return <StoryInfoCard key={`info-${idx}`} tag={seg.tag} html={seg.html} />;
        }
        if (seg.kind === 'panel') {
          return seg.tag === 'char_info' ? <CharacterSheet key={'char-' + idx} content={seg.content} floorRef={artRef} />
            : <ActionSheet key={'action-' + idx} content={seg.content} />;
        }
        if (seg.kind === 'html') {
          return (
            <div
              key={`html-${idx}`}
              className="story-html-block"
              dangerouslySetInnerHTML={{ __html: seg.html }}
            />
          );
        }
        if (!allowSandboxIframe) {
          return onActivateWidgets && (
            <button key={`wid-skip-${idx}`} className="btn btn-xs" onClick={onActivateWidgets}>展开本楼组件</button>
          );
        }
        if (!widgetsReady) return null;
        return (
          <InlineRegexWidget
            eager={depth < 2}
            cardContext={cardContext}
            onApiProxy={onApiProxy}
            onHelperControl={onHelperControl}
            onExportFile={onExportFile}
            key={`wid-${idx}`}
            html={seg.html}
            title={seg.title}
            messageId={messageId}
            rawNarrative={rawForWidget}
            charName={charName}
            userName={userName}
            statData={statData}
            scopedVariables={scopedVariables}
            storyTurns={storyTurns}
            greetings={greetings}
            activeGreetingIndex={activeGreetingIndex}
            worldbooks={worldbooks}
            worldbookNames={worldbookNames}
            charWorldbookName={charWorldbookName}
            regexScripts={regexScripts}
            onSendMessage={onSendMessage}
            onSetInput={onSetInput}
            onUpdateStatData={onUpdateStatData}
            onGetWorldbook={onGetWorldbook}
            onReplaceWorldbook={onReplaceWorldbook}
            onSelectGreeting={onSelectGreeting}
            onOpenPersonas={onOpenPersonas}
            onMutateMessages={onMutateMessages}
          />
        );
      })}
      {!allowSandboxIframe && !widgetsReady && readsVariables && !segments.some(seg => seg.kind === 'widget') && (
        <button className="btn btn-xs" onClick={onActivateWidgets}>读取本楼变量</button>
      )}
      {folio && <FloorNotes fields={fields} controls={folio}/>}
      {resolvedSummary && memorySummaryDisplayMode !== 'hide' && (
        <details className="memory-summary-fold">
          <summary>记忆摘要 · {resolvedSummary.length} 字</summary>
          <div className="memory-summary-body">{resolvedSummary}</div>
        </details>
      )}
    </div>
  );
  // 扩展沿 .mes_text 的两级父节点读取 mesid。开场白已有 st-opening-body 承担中间层。
  return extensionMessage && messageId !== 0 ? <div className="mes_block">{content}</div> : content;
}
