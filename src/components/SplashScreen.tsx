import { useEffect, useRef, useState } from 'react';

interface SplashScreenProps {
  onFinish: () => void;
}

/**
 * Full-screen native-feeling launch splash screen inspired by X (Twitter) iOS.
 * Uses GPU-accelerated CSS keyframes (`transform` + `opacity`) for 60fps smoothness:
 *  - 0%–45%: Hold centered at scale(1)
 *  - 45%–60%: Subtle anticipation shrink to scale(0.88)
 *  - 60%–100%: Dramatic zoom to scale(3.2) + fade out overlay to reveal app underneath
 * Respects `prefers-reduced-motion` with a quick gentle fade-out and unmounts cleanly.
 */
export function SplashScreen({ onFinish }: SplashScreenProps) {
  const [isFadingOut, setIsFadingOut] = useState(false);
  const finishedRef = useRef(false);

  const complete = () => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    onFinish();
  };

  useEffect(() => {
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const fadeStartMs = prefersReducedMotion ? 50 : 620;
    const hardUnmountMs = prefersReducedMotion ? 420 : 1200;

    const fadeTimer = window.setTimeout(() => {
      setIsFadingOut(true);
    }, fadeStartMs);

    const unmountTimer = window.setTimeout(() => {
      complete();
    }, hardUnmountMs);

    return () => {
      window.clearTimeout(fadeTimer);
      window.clearTimeout(unmountTimer);
    };
  }, []);

  return (
    <div
      role="presentation"
      aria-hidden="true"
      data-testid="launch-splash-screen"
      onAnimationEnd={(e) => {
        if (e.currentTarget === e.target) {
          complete();
        }
      }}
      className={`fixed inset-0 z-[9999] w-screen h-[100dvh] bg-[#F5F7FA] dark:bg-[#070913] flex items-center justify-center overflow-hidden select-none splash-overlay-animate ${
        isFadingOut ? 'pointer-events-none' : ''
      }`}
    >
      <div className="relative flex items-center justify-center splash-logo-animate">
        {/* Subtle Ambient Neon Cyan/Violet Glow matching Karşılaş brand logo */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -inset-10 rounded-full bg-[radial-gradient(circle,rgba(0,229,255,0.28)_0%,rgba(139,92,246,0.22)_46%,transparent_72%)] blur-2xl"
        />

        {/* Centered Karşılaş App Logo (104px, edge-to-edge) */}
        <div className="relative w-[104px] h-[104px] rounded-[26px] shadow-neon-dual overflow-hidden flex items-center justify-center">
          <img
            src="/logo.png"
            alt="Karşılaş"
            data-testid="launch-splash-logo"
            className="w-full h-full object-cover scale-[1.03] block"
          />
        </div>
      </div>
    </div>
  );
}
