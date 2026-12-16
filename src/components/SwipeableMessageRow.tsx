import {
  type CSSProperties,
  type ReactNode,
  type TouchEvent,
  useEffect,
  useRef,
  useState,
} from 'react';
import { Reply } from 'lucide-react';
import {
  SWIPE_REPLY_TRIGGER_PX,
  evaluateSwipeReplyMove,
  type SwipeReplyPhase,
} from '../utils/swipeToReplyLogic';

export interface SwipeableMessageRowRenderState {
  isSwiping: boolean;
  bubbleStyle: CSSProperties;
}

export interface SwipeableMessageRowProps {
  /** When false (deleted message, locked chat, or open modal/lightbox), touch swipe is disabled cleanly. */
  enabled: boolean;
  messageId: string;
  onTriggerReply: () => void;
  /** Called once horizontal swipe locks so long-press action menu timers cancel cleanly. */
  onSwipeLock?: () => void;
  children: (state: SwipeableMessageRowRenderState) => ReactNode;
}

/**
 * Lightweight touch wrapper adding native-feeling Swipe-Left-to-Reply on individual chat message bubbles.
 * - Direction-locked so vertical chat scrolling stays 100% smooth on iOS & Android.
 * - Translates ONLY the message bubble via the provided `bubbleStyle` while revealing a circular Reply
 *   badge on the right side behind the bubble.
 */
export function SwipeableMessageRow({
  enabled,
  messageId,
  onTriggerReply,
  onSwipeLock,
  children,
}: SwipeableMessageRowProps) {
  const [translateX, setTranslateX] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [thresholdReached, setThresholdReached] = useState(false);

  const gestureRef = useRef<{
    startX: number;
    startY: number;
    phase: SwipeReplyPhase;
    crossedThreshold: boolean;
    hapticFired: boolean;
  }>({
    startX: 0,
    startY: 0,
    phase: 'idle',
    crossedThreshold: false,
    hapticFired: false,
  });

  // Reset immediately if disabled mid-gesture (e.g., modal opens or message deleted)
  useEffect(() => {
    if (!enabled) {
      gestureRef.current.phase = 'idle';
      gestureRef.current.crossedThreshold = false;
      gestureRef.current.hapticFired = false;
      setIsDragging(false);
      setTranslateX(0);
      setThresholdReached(false);
    }
  }, [enabled]);

  const handleTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    if (!enabled || e.touches.length !== 1) return;
    const touch = e.touches[0];
    gestureRef.current = {
      startX: touch.clientX,
      startY: touch.clientY,
      phase: 'pending',
      crossedThreshold: false,
      hapticFired: false,
    };
  };

  const handleTouchMove = (e: TouchEvent<HTMLDivElement>) => {
    if (!enabled) return;
    const state = gestureRef.current;
    if (state.phase === 'idle' || state.phase === 'aborted' || e.touches.length !== 1) return;

    const touch = e.touches[0];
    const deltaX = touch.clientX - state.startX;
    const deltaY = touch.clientY - state.startY;

    const prevPhase = state.phase;
    const result = evaluateSwipeReplyMove({
      phase: state.phase,
      deltaX,
      deltaY,
    });

    state.phase = result.phase;
    state.crossedThreshold = result.crossedThreshold;

    if (result.phase !== 'locked') {
      return;
    }

    if (prevPhase !== 'locked') {
      setIsDragging(true);
      onSwipeLock?.();
    }

    if (result.crossedThreshold && !state.hapticFired) {
      state.hapticFired = true;
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try {
          navigator.vibrate(15);
        } catch {
          // Ignore unsupported vibration calls
        }
      }
    }

    setTranslateX(result.translateX);
    setThresholdReached(result.crossedThreshold);
  };

  const finishGesture = (isCancel: boolean) => {
    const state = gestureRef.current;
    const shouldTrigger = !isCancel && enabled && state.phase === 'locked' && state.crossedThreshold;

    state.phase = 'idle';
    state.crossedThreshold = false;
    state.hapticFired = false;

    setIsDragging(false);
    setTranslateX(0);
    setThresholdReached(false);

    if (shouldTrigger) {
      onTriggerReply();
    }
  };

  const progress = Math.min(1, Math.abs(translateX) / Math.abs(SWIPE_REPLY_TRIGGER_PX));
  const indicatorVisible = translateX < -2;
  const indicatorScale = thresholdReached ? 1.08 : 0.65 + progress * 0.35;

  const bubbleStyle: CSSProperties = {
    transform: translateX !== 0 ? `translate3d(${translateX}px, 0, 0)` : undefined,
    transition: isDragging ? 'none' : 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
    willChange: isDragging ? 'transform' : undefined,
  };

  return (
    <div
      data-testid={`swipeable-message-row-${messageId}`}
      data-swipe-enabled={enabled ? 'true' : 'false'}
      data-swiping={isDragging ? 'true' : 'false'}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={() => finishGesture(false)}
      onTouchCancel={() => finishGesture(true)}
      className="relative w-full touch-pan-y"
    >
      {/* Circular Reply Indicator revealed on the right behind the bubble */}
      <div
        aria-hidden="true"
        data-testid={`swipe-reply-indicator-${messageId}`}
        data-threshold-reached={thresholdReached ? 'true' : 'false'}
        className="pointer-events-none absolute right-1.5 top-1/2 z-0 flex items-center justify-center"
        style={{
          opacity: indicatorVisible ? Math.min(1, 0.25 + progress * 0.75) : 0,
          transform: `translateY(-50%) scale(${indicatorScale})`,
          transition: isDragging
            ? 'background-color 140ms ease, color 140ms ease, border-color 140ms ease'
            : 'opacity 180ms ease, transform 200ms cubic-bezier(0.22, 1, 0.36, 1)',
        }}
      >
        <div
          className={`w-8 h-8 rounded-full flex items-center justify-center border transition-colors ${
            thresholdReached
              ? 'bg-cyan-500 border-cyan-400 text-white dark:bg-[#00E5FF] dark:border-[#67E8F9] dark:text-[#070913] shadow-[0_0_14px_rgba(0,229,255,0.45)]'
              : 'bg-slate-200/90 border-slate-300 text-slate-600 dark:bg-white/12 dark:border-white/20 dark:text-[#CBD5E1]'
          }`}
        >
          <Reply className="w-4 h-4" strokeWidth={2.3} />
        </div>
      </div>

      <div className="relative z-10">
        {children({
          isSwiping: isDragging,
          bubbleStyle,
        })}
      </div>
    </div>
  );
}
