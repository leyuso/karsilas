import { useEffect, useRef } from 'react';

interface UseSwipeBackOptions {
  enabled: boolean;
  onSwipeBack: () => void;
  /**
   * Optional screen identifier for lightweight `window.history.pushState` / `popstate`
   * integration so iOS Safari's native edge-swipe and Android's back gesture navigate
   * smoothly back to the previous in-app screen instead of exiting the site.
   */
  historyKey?: string;
  /**
   * Optional relative URL to associate with the pushed history entry
   * (e.g. `/?tab=chat&match=<id>`) so hardware back pops cleanly to the prior URL.
   */
  historyUrl?: string;
  /**
   * When `false`, programmatic close (via in-app Back button) clears the history marker
   * via `replaceState` instead of calling `window.history.back()`, preventing stray
   * `popstate` events on flat deep-link histories. Defaults to `true`.
   */
  unwindWithHistoryBack?: boolean;
  edgePx?: number;
  thresholdPx?: number;
}

interface HistoryBackEntry {
  id: number;
  screen: string;
  onBack: () => void;
}

const historyStack: HistoryBackEntry[] = [];
let nextHistoryEntryId = 1;
let popstateListenerAttached = false;
let suppressNextPopCount = 0;

function handleGlobalPopState() {
  if (suppressNextPopCount > 0) {
    suppressNextPopCount -= 1;
    return;
  }

  const top = historyStack.pop();
  if (top) {
    top.onBack();
  }
}

function ensurePopstateListener() {
  if (popstateListenerAttached || typeof window === 'undefined') return;
  window.addEventListener('popstate', handleGlobalPopState);
  popstateListenerAttached = true;
}

/**
 * Reusable mobile left-edge swipe-back gesture + native-safe `history.pushState`/`popstate` hook.
 * - When `historyKey` is provided, pushes a lightweight history entry on activation so iOS Safari's
 *   native edge-swipe and Android's back button pop back smoothly inside the app instead of leaving.
 * - Standalone PWA / touch edge-swipe (`x <= 32px`, `dx > 75px`, `|dx| > |dy| * 1.5`) triggers
 *   `window.history.back()` when managed by history (zero double-popping) or calls `onSwipeBack` directly.
 */
export function useSwipeBack({
  enabled,
  onSwipeBack,
  historyKey,
  historyUrl,
  unwindWithHistoryBack = true,
  edgePx = 32,
  thresholdPx = 75,
}: UseSwipeBackOptions) {
  const callbackRef = useRef(onSwipeBack);
  callbackRef.current = onSwipeBack;
  const activeHistoryEntryIdRef = useRef<number | null>(null);

  // 1) Lightweight history.pushState + popstate integration for native iOS Safari / Android back
  useEffect(() => {
    if (!enabled || !historyKey || typeof window === 'undefined' || !window.history?.pushState) {
      return;
    }

    ensurePopstateListener();

    const entryId = nextHistoryEntryId++;
    activeHistoryEntryIdRef.current = entryId;

    const entry: HistoryBackEntry = {
      id: entryId,
      screen: historyKey,
      onBack: () => {
        if (activeHistoryEntryIdRef.current === entryId) {
          activeHistoryEntryIdRef.current = null;
        }
        callbackRef.current();
      },
    };

    historyStack.push(entry);
    try {
      const nextState = {
        ...(window.history.state && typeof window.history.state === 'object'
          ? window.history.state
          : {}),
        karsilasScreen: historyKey,
        karsilasHistoryId: entryId,
      };
      if (historyUrl) {
        const currentRelative = `${window.location.pathname}${window.location.search}${window.location.hash}`;
        if (currentRelative === historyUrl) {
          window.history.replaceState(nextState, '', historyUrl);
        } else {
          window.history.pushState(nextState, '', historyUrl);
        }
      } else {
        window.history.pushState(nextState, '');
      }
    } catch {
      // Ignore restricted history APIs in sandboxed iframes
      const idx = historyStack.findIndex((item) => item.id === entryId);
      if (idx !== -1) historyStack.splice(idx, 1);
      activeHistoryEntryIdRef.current = null;
      return;
    }

    return () => {
      const idx = historyStack.findIndex((item) => item.id === entryId);
      if (idx !== -1) {
        historyStack.splice(idx, 1);
        activeHistoryEntryIdRef.current = null;
        // If this entry is still the current browser history state (closed via in-app button),
        // either cleanly strip the state marker via replaceState or unwind with history.back().
        const currentState = window.history.state as
          | ({ karsilasHistoryId?: number; karsilasScreen?: string } & Record<string, unknown>)
          | null;
        if (currentState?.karsilasHistoryId === entryId) {
          if (!unwindWithHistoryBack) {
            try {
              const cleanedState = { ...currentState };
              delete cleanedState.karsilasHistoryId;
              delete cleanedState.karsilasScreen;
              window.history.replaceState(cleanedState, '');
            } catch {
              // ignore restricted history APIs
            }
          } else {
            suppressNextPopCount += 1;
            try {
              window.history.back();
            } catch {
              suppressNextPopCount = Math.max(0, suppressNextPopCount - 1);
            }
          }
        }
      } else if (activeHistoryEntryIdRef.current === entryId) {
        activeHistoryEntryIdRef.current = null;
      }
    };
  }, [enabled, historyKey, historyUrl, unwindWithHistoryBack]);

  // 2) Standalone PWA / Android left-edge horizontal touch swipe gesture
  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;

    let tracking = false;
    let startX = 0;
    let startY = 0;

    const handleTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) {
        tracking = false;
        return;
      }

      const target = event.target as HTMLElement | null;
      if (
        target &&
        target.closest('input, textarea, select, [contenteditable="true"], [data-swipe-ignore="true"]')
      ) {
        tracking = false;
        return;
      }

      const touch = event.touches[0];
      if (touch.clientX <= edgePx) {
        tracking = true;
        startX = touch.clientX;
        startY = touch.clientY;
      } else {
        tracking = false;
      }
    };

    const handleTouchEnd = (event: TouchEvent) => {
      if (!tracking || event.changedTouches.length === 0) return;
      tracking = false;

      const touch = event.changedTouches[0];
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;

      if (dx > thresholdPx && Math.abs(dx) > Math.abs(dy) * 1.5) {
        const entryId = activeHistoryEntryIdRef.current;
        const topEntry = historyStack[historyStack.length - 1];
        if (entryId !== null && topEntry?.id === entryId) {
          // Delegate to history.back() so popstate runs onBack exactly once (no double-pop)
          try {
            window.history.back();
            return;
          } catch {
            // fall through to direct callback
          }
        }
        callbackRef.current();
      }
    };

    const handleTouchCancel = () => {
      tracking = false;
    };

    window.addEventListener('touchstart', handleTouchStart, { passive: true });
    window.addEventListener('touchend', handleTouchEnd, { passive: true });
    window.addEventListener('touchcancel', handleTouchCancel, { passive: true });

    return () => {
      window.removeEventListener('touchstart', handleTouchStart);
      window.removeEventListener('touchend', handleTouchEnd);
      window.removeEventListener('touchcancel', handleTouchCancel);
    };
  }, [enabled, edgePx, thresholdPx]);
}
