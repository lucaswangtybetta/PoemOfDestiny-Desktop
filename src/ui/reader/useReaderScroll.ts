// Modified for PoemOfDestiny-Desktop. See NOTICE.md for licensing.
import { useLayoutEffect, useRef } from 'react';
import { isReaderPhone } from '../companion-client';
import { placePhoneReply } from './phone-scroll';
import type { BootstrapData } from '../app-model';

// scope 只在正文可见且完整数据已载入时有效。上下文变化时不能用旧档楼号判断新回复。
export function useReaderScroll(scope: string | null, data: BootstrapData | null, waiting: boolean) {
  const chatEndRef = useRef<HTMLDivElement>(null);
  const latestReplyRef = useRef<HTMLDivElement>(null);
  const phoneAnchor = useRef<'latest' | 'end' | 'reading'>('end');
  const previous = useRef<{
    scope: string; turnId?: string; index: number; waiting: boolean; pendingSwipe?: string;
  } | null>(null);
  const { turnId, index = 0, userOnly } = data?.storyTurns?.at(-1) ?? {};
  const pendingSwipe = data?.pendingSwipe;
  const fromStart = data?.config.scrollToReplyStart;

  useLayoutEffect(() => {
    const prev = previous.current;
    previous.current = scope ? { scope, turnId, index, waiting, pendingSwipe } : null;
    if (!scope) return;
    if (isReaderPhone()) {
      // The new turn and the removal of the streaming draft can arrive in
      // separate renders. Keep that turn as the target across both commits.
      if (!prev || scope !== prev.scope) phoneAnchor.current = 'end';
      else if (turnId !== prev.turnId && !userOnly && turnId && index >= prev.index) phoneAnchor.current = 'latest';
      else if ((waiting && !prev.waiting) || index < prev.index) phoneAnchor.current = 'end';
      const end = chatEndRef.current;
      if (!end) return;
      return placePhoneReply(end, latestReplyRef.current, phoneAnchor.current, () => { phoneAnchor.current = 'reading'; });
    }
    if (!prev || (fromStart && scope !== prev.scope)) {
      // 进入正文时直接到底，避免平滑滚动依次触发历史楼层的 iframe 懒加载。
      chatEndRef.current?.scrollIntoView({ behavior: 'auto' });
      return;
    }
    if (turnId === prev.turnId && !(waiting && !prev.waiting)) return;

    // 历史窗口满后数组长度不再增加。切候选沿用楼号，中断后恢复则重新追加原 turnId。
    const newReply = !waiting && !userOnly && index > prev.index && turnId !== prev.pendingSwipe;
    const end = chatEndRef.current;
    const stream = end?.parentElement;
    const paper = latestReplyRef.current;
    if (!fromStart || !newReply || !end || !stream || !paper) {
      end?.scrollIntoView({ behavior: 'smooth' });
      return;
    }

    // 短回复借用末尾标记补足可滚动空间。编辑时正文会换成文本框。
    // 只在收到新回复时定位一次，组件和窗口变高后不能抢走用户的阅读位置。
    const fitSpace = () => {
      const body = paper.querySelector<HTMLElement>(
        ':scope > .floor-segments, :scope > .mes_block > .floor-segments',
      );
      const space = body ? stream.clientHeight - body.offsetHeight : 0;
      end.style.flex = space > 0 ? `0 0 ${space}px` : '';
      return body;
    };
    fitSpace()?.scrollIntoView({ block: 'start', behavior: 'instant' });
    const observer = new ResizeObserver(fitSpace);
    observer.observe(stream);
    observer.observe(paper);
    return () => {
      observer.disconnect();
      end.style.flex = '';
    };
  }, [scope, turnId, index, userOnly, pendingSwipe, waiting, fromStart]);

  return { chatEndRef, latestReplyRef };
}
