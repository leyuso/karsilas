import { useEffect, useRef } from 'react';
import { swipeBackCoordinator } from '../utils/swipeBackStack';

interface UseSwipeBackOptions {
  /**
   * Whether this view/modal is currently open and owns an entry on the LIFO back stack.
   */
  enabled: boolean;
  /**
   * Optional separate gate for the left-edge horizontal touch-swipe gesture (defaults to `enabled`).
   * Keep `enabled: true` and set `touchEnabled: false` when a child modal sits above this view so
   * the parent's history entry remains intact on the LIFO stack instead of prematurely popping.
   */
  touchEnabled?: boolean;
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

let popstateListenerAttached = false;

function handleGlobalPopState() {
  swipeBackCoordinator.handlePopState();
}

function ensurePopstateListener() {
  if (popstateListenerAttached || typeof window === 'undefined') return;
  window.addEventListener('popstate', handleGlobalPopState);
  popstateListenerAttached = true;
}

/**
 * Registers the single app-level fallback `popstate` handler through the unified coordinator.
 * It runs ONLY when a `popstate` was neither suppressed by a programmatic close nor consumed
 * by an active view/modal on the LIFO back stack — guaranteeing zero duplicate `popstate` listeners.
 */
export function registerFallbackPopStateHandler(handler: () => void): () => void {
  ensurePopstateListener();
  swipeBackCoordinator.setFallbackHandler(handler);
  return () => {
    swipeBackCoordinator.setFallbackHandler(null);
  };
}

/**
 * Reusable mobile left-edge swipe-back gesture + native-safe `history.pushState`/`popstate` hook.
 * - When `historyKey` is provided, pushes a lightweight history entry on activation so iOS Safari's
 *   native edge-swipe and Android's back button pop back smoothly inside the app instead of leaving.
 * - Standalone PWA / touch edge-swipe (`x <= 32px`, `dx > 75px`, `|dx| > |dy| * 1.5`) delegates to
 *   `window.history.back()` when a pushed history entry owns the top of the stack (zero double-pop)
 *   or calls `onSwipeBack` directly on flat deep-link entries.
 */
export function useSwipeBack({
  enabled,
  touchEnabled,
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
  const pushedHistoryEntryRef = useRef<boolean>(false);

  const isTouchGestureEnabled = enabled && (touchEnabled ?? true);

  // 1) Lightweight history.pushState + single coordinated popstate integration
  useEffect(() => {
    if (!enabled || !historyKey || typeof window === 'undefined' || !window.history?.pushState) {
      return;
    }

    ensurePopstateListener();

    let entryId = -1;
    entryId = swipeBackCoordinator.pushEntry(historyKey, () => {
      if (activeHistoryEntryIdRef.current === entryId) {
        activeHistoryEntryIdRef.current = null;
        pushedHistoryEntryRef.current = false;
      }
      callbackRef.current();
    });
    activeHistoryEntryIdRef.current = entryId;
    pushedHistoryEntryRef.current = false;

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
          pushedHistoryEntryRef.current = false;
        } else {
          window.history.pushState(nextState, '', historyUrl);
          pushedHistoryEntryRef.current = true;
        }
      } else {
        window.history.pushState(nextState, '');
        pushedHistoryEntryRef.current = true;
      }
    } catch {
      // Ignore restricted history APIs in sandboxed iframes
      swipeBackCoordinator.removeEntry(entryId);
      activeHistoryEntryIdRef.current = null;
      pushedHistoryEntryRef.current = false;
      return;
    }

    return () => {
      const wasStillStacked = swipeBackCoordinator.removeEntry(entryId);
      const hadPushedEntry = pushedHistoryEntryRef.current;
      if (activeHistoryEntryIdRef.current === entryId) {
        activeHistoryEntryIdRef.current = null;
        pushedHistoryEntryRef.current = false;
      }

      if (wasStillStacked) {
        // Closed programmatically via in-app `< Geri` / close button while still on top of browser history.
        const currentState = window.history.state as
          | ({ karsilasHistoryId?: number; karsilasScreen?: string } & Record<string, unknown>)
          | null;
        if (currentState?.karsilasHistoryId === entryId) {
          if (!unwindWithHistoryBack || !hadPushedEntry) {
            try {
              const cleanedState = { ...currentState };
              delete cleanedState.karsilasHistoryId;
              delete cleanedState.karsilasScreen;
              window.history.replaceState(cleanedState, '');
            } catch {
              // ignore restricted history APIs
            }
          } else {
            swipeBackCoordinator.suppressNextPop();
            try {
              window.history.back();
            } catch {
              swipeBackCoordinator.rollbackSuppressedPop();
            }
          }
        }
      }
    };
  }, [enabled, historyKey, historyUrl, unwindWithHistoryBack]);

  // 2) Standalone PWA / Android left-edge horizontal touch swipe gesture
  useEffect(() => {
    if (!isTouchGestureEnabled || typeof window === 'undefined') return;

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
        if (
          entryId !== null &&
          pushedHistoryEntryRef.current &&
          unwindWithHistoryBack &&
          swipeBackCoordinator.isTopEntry(entryId)
        ) {
          // Delegate to history.back() so the single popstate listener runs onBack once (no double-pop)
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
  }, [isTouchGestureEnabled, unwindWithHistoryBack, edgePx, thresholdPx]);
}
