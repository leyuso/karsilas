import { useRef, useState } from 'react';
import { ArrowRight, Radio, ShieldCheck, Timer } from 'lucide-react';
import {
  INTRO_ONBOARDING_SLIDES,
  getNextIntroSlideIndex,
  getPrevIntroSlideIndex,
  type IntroSlideItem,
} from '../services/introOnboardingService';
import { DesktopAuthHero } from './DesktopAuthHero';

interface IntroOnboardingScreenProps {
  onComplete: () => void;
}

function SlideVisual({ id }: { id: IntroSlideItem['id'] }) {
  if (id === 'proximity') {
    return (
      <div className="relative w-20 h-20 mx-auto flex items-center justify-center">
        <span
          aria-hidden="true"
          className="absolute inset-0 rounded-full border border-[#00E5FF]/25 bg-[#00E5FF]/[0.06] animate-pulse"
        />
        <span
          aria-hidden="true"
          className="absolute inset-2.5 rounded-full border border-[#00E5FF]/35 bg-[#00E5FF]/[0.08]"
        />
        <div className="relative w-12 h-12 rounded-2xl bg-[#00E5FF]/15 border border-[#00E5FF]/45 flex items-center justify-center shadow-[0_0_24px_rgba(0,229,255,0.28)]">
          <Radio className="w-6 h-6 text-[#00E5FF]" strokeWidth={2.2} />
        </div>
      </div>
    );
  }

  if (id === 'ephemeral') {
    return (
      <div className="relative w-20 h-20 mx-auto flex items-center justify-center">
        <span
          aria-hidden="true"
          className="absolute inset-0 rounded-full border border-[#EC4899]/25 bg-[#EC4899]/[0.06] animate-pulse"
        />
        <span
          aria-hidden="true"
          className="absolute inset-2.5 rounded-full border border-[#8B5CF6]/40 bg-[#8B5CF6]/[0.08]"
        />
        <div className="relative w-12 h-12 rounded-2xl bg-gradient-to-br from-[#EC4899]/25 to-[#8B5CF6]/25 border border-[#EC4899]/50 flex items-center justify-center shadow-[0_0_24px_rgba(236,72,153,0.28)]">
          <Timer className="w-6 h-6 text-[#F472B6]" strokeWidth={2.2} />
        </div>
      </div>
    );
  }

  return (
    <div className="relative w-20 h-20 mx-auto flex items-center justify-center">
      <span
        aria-hidden="true"
        className="absolute inset-0 rounded-full border border-[#10B981]/25 bg-[#10B981]/[0.06] animate-pulse"
      />
      <span
        aria-hidden="true"
        className="absolute inset-2.5 rounded-full border border-[#00E5FF]/35 bg-[#00E5FF]/[0.08]"
      />
      <div className="relative w-12 h-12 rounded-2xl bg-gradient-to-br from-[#10B981]/22 to-[#00E5FF]/20 border border-[#10B981]/50 flex items-center justify-center shadow-[0_0_24px_rgba(16,185,129,0.28)]">
        <ShieldCheck className="w-6 h-6 text-[#34D399]" strokeWidth={2.2} />
      </div>
    </div>
  );
}

export function IntroOnboardingScreen({ onComplete }: IntroOnboardingScreenProps) {
  const [activeIndex, setActiveIndex] = useState(0);
  const touchStartXRef = useRef<number | null>(null);

  const isLastSlide = activeIndex === INTRO_ONBOARDING_SLIDES.length - 1;

  const triggerGestureNotificationPrompt = () => {
    try {
      if (
        typeof window !== 'undefined' &&
        typeof Notification !== 'undefined' &&
        Notification.permission === 'default' &&
        typeof Notification.requestPermission === 'function'
      ) {
        void Notification.requestPermission().catch(() => undefined);
      }
    } catch {
      // ignore unsupported notification APIs
    }
  };

  const handleNext = () => {
    const next = getNextIntroSlideIndex(activeIndex, INTRO_ONBOARDING_SLIDES.length);
    if (next === null) {
      triggerGestureNotificationPrompt();
      onComplete();
      return;
    }
    setActiveIndex(next);
  };

  const handleSkip = () => {
    triggerGestureNotificationPrompt();
    onComplete();
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    touchStartXRef.current = e.touches[0]?.clientX ?? null;
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    const startX = touchStartXRef.current;
    touchStartXRef.current = null;
    if (startX === null) return;
    const endX = e.changedTouches[0]?.clientX ?? startX;
    const deltaX = endX - startX;
    if (Math.abs(deltaX) < 42) return;

    if (deltaX < 0) {
      const next = getNextIntroSlideIndex(activeIndex, INTRO_ONBOARDING_SLIDES.length);
      if (next !== null) setActiveIndex(next);
    } else {
      setActiveIndex(getPrevIntroSlideIndex(activeIndex));
    }
  };

  return (
    <div
      data-testid="intro-onboarding"
      className="relative flex-1 w-full max-w-full min-h-0 bg-[#070913] text-[#F8FAFC] overflow-x-hidden overflow-y-auto overscroll-contain"
    >
      {/* Ambient Neon Glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[320px] overflow-hidden"
      >
        <div className="absolute -top-24 left-1/2 -translate-x-1/2 w-[340px] h-[280px] rounded-full opacity-30 blur-3xl bg-[radial-gradient(circle,_rgba(0,229,255,0.48)_0%,_rgba(139,92,246,0.34)_52%,_rgba(236,72,153,0.28)_100%)]" />
      </div>

      <div
        data-testid="intro-safe-container"
        className="relative z-10 w-full max-w-full min-w-0 min-h-full flex flex-col justify-between px-5 pt-[calc(env(safe-area-inset-top)+28px)] pb-[calc(env(safe-area-inset-bottom)+24px)] lg:grid lg:grid-cols-12 lg:min-h-screen lg:w-full lg:items-center lg:max-w-6xl lg:mx-auto lg:px-10 lg:py-8 lg:gap-12"
      >
        <DesktopAuthHero forceDark />

        <div className="flex-1 flex flex-col justify-between lg:col-span-6 lg:flex-none lg:flex lg:justify-center lg:items-center">
        <div className="flex-1 flex flex-col justify-between w-full lg:flex-none lg:w-full lg:max-w-[440px] lg:rounded-3xl lg:bg-[#0E1222] lg:border lg:border-white/10 lg:p-6 lg:shadow-2xl">
        {/* Top Bar with Right-Aligned Skip Button */}
        <header className="flex items-center justify-end shrink-0">
          <button
            type="button"
            data-testid="intro-skip-btn"
            onClick={handleSkip}
            className="min-h-[38px] px-3.5 rounded-full bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-xs font-semibold text-[#CBD5E1] hover:text-white transition-colors cursor-pointer"
          >
            Atla
          </button>
        </header>

        {/* Center Brand Hero + Smooth 3-Slide Carousel */}
        <div className="my-auto py-2 flex flex-col items-center w-full min-w-0 lg:my-4">
          {/* Enlarged Sharp Brand Logo (Mobile / Tablet only; lg: uses left split hero) */}
          <div className="flex flex-col items-center text-center mb-5 lg:hidden">
            <div className="w-[108px] h-[108px] rounded-[27px] shadow-neon-dual overflow-hidden flex items-center justify-center">
              <img
                src="/logo.png"
                alt="Karşılaş"
                data-testid="intro-brand-logo"
                className="w-full h-full object-cover scale-[1.03] block"
              />
            </div>
            <span className="mt-2.5 font-brand-wordmark text-[28px] font-bold tracking-normal leading-tight text-[#F8FAFC]">
              Karşılaş
            </span>
          </div>

          {/* Horizontal Slide Track */}
          <div
            className="w-full overflow-hidden rounded-3xl"
            onTouchStart={handleTouchStart}
            onTouchEnd={handleTouchEnd}
          >
            <div
              data-testid="intro-slides-track"
              data-active-slide={activeIndex}
              className="flex transition-transform duration-300 ease-out will-change-transform"
              style={{ transform: `translateX(-${activeIndex * 100}%)` }}
            >
              {INTRO_ONBOARDING_SLIDES.map((slide, index) => (
                <section
                  key={slide.id}
                  aria-hidden={index !== activeIndex}
                  data-testid={`intro-slide-${index}`}
                  className="w-full shrink-0 px-0.5"
                >
                  <div className="rounded-3xl glass-surface border border-white/[0.1] px-6 py-7 text-center flex flex-col items-center">
                    <SlideVisual id={slide.id} />
                    <h1 className="mt-5 text-[21px] font-extrabold tracking-tight text-[#F8FAFC] leading-snug">
                      {slide.title}
                    </h1>
                    <p className="mt-2.5 text-[13.5px] text-[#CBD5E1] leading-relaxed max-w-[290px]">
                      {slide.description}
                    </p>
                  </div>
                </section>
              ))}
            </div>
          </div>

          {/* Progress Dots */}
          <div
            role="tablist"
            aria-label="Tanıtım adımları"
            className="mt-6 flex items-center justify-center gap-2"
          >
            {INTRO_ONBOARDING_SLIDES.map((slide, index) => {
              const active = index === activeIndex;
              return (
                <button
                  key={slide.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-label={`Adım ${index + 1}: ${slide.title}`}
                  data-testid={`intro-dot-${index}`}
                  onClick={() => setActiveIndex(index)}
                  className={`h-2 rounded-full transition-all duration-300 cursor-pointer ${
                    active
                      ? 'w-7 bg-neon-gradient shadow-neon-cyan'
                      : 'w-2 bg-white/20 hover:bg-white/35'
                  }`}
                />
              );
            })}
          </div>
        </div>

        {/* Bottom Primary Gradient CTA */}
        <div className="pt-3 shrink-0">
          <button
            type="button"
            data-testid="intro-next-btn"
            onClick={handleNext}
            className="w-full min-h-[52px] rounded-2xl bg-neon-gradient hover:brightness-110 active:scale-[0.99] shadow-neon-dual text-white font-bold text-sm flex items-center justify-center gap-2 transition-all cursor-pointer"
          >
            <span>{isLastSlide ? 'Başla' : 'İleri'}</span>
            <ArrowRight className="w-4 h-4" strokeWidth={2.4} />
          </button>
        </div>
        </div>
        </div>
      </div>
    </div>
  );
}
