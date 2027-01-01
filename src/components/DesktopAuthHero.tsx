import { MessageCircle, Radio, ShieldCheck } from 'lucide-react';

interface DesktopAuthHeroProps {
  /** Force dark surface styling on screens that use a fixed dark canvas (Intro / Onboarding). */
  forceDark?: boolean;
}

const HERO_FEATURES = [
  {
    id: 'radar',
    Icon: Radio,
    title: 'Yakın Çevre & Türkiye Radarı',
    description: 'İster bulunduğun çevrede, ister Türkiye genelinde anlık aktif kişileri keşfet.',
    iconWrapAdaptive:
      'bg-cyan-50 border-cyan-200/90 text-cyan-600 dark:bg-[#00E5FF]/12 dark:border-[#00E5FF]/30 dark:text-[#00E5FF]',
    iconWrapDark: 'bg-[#00E5FF]/12 border-[#00E5FF]/30 text-[#00E5FF]',
  },
  {
    id: 'chat',
    Icon: MessageCircle,
    title: 'Anlık Eşleşme & Sohbet',
    description: 'Karşılıklı istekle anında sohbete başla, mini oyunlarla buzları kır.',
    iconWrapAdaptive:
      'bg-fuchsia-50 border-fuchsia-200/90 text-fuchsia-600 dark:bg-[#EC4899]/14 dark:border-[#EC4899]/30 dark:text-[#F472B6]',
    iconWrapDark: 'bg-[#EC4899]/14 border-[#EC4899]/30 text-[#F472B6]',
  },
  {
    id: 'privacy',
    Icon: ShieldCheck,
    title: 'Gizlilik Odaklı Konum Kontrolü',
    description:
      'Görünürlüğünü tek dokunuşla açıp kapat (süre dolunca otomatik kapanır); tam konumun haritada hiçbir zaman paylaşılmaz.',
    iconWrapAdaptive:
      'bg-emerald-50 border-emerald-200/90 text-emerald-600 dark:bg-[#10B981]/14 dark:border-[#10B981]/30 dark:text-[#34D399]',
    iconWrapDark: 'bg-[#10B981]/14 border-[#10B981]/30 text-[#34D399]',
  },
] as const;

export function DesktopAuthHero({ forceDark = false }: DesktopAuthHeroProps) {
  const titleClass = forceDark
    ? 'text-[#F8FAFC]'
    : 'text-slate-950 dark:text-[#F8FAFC]';
  const subtitleClass = forceDark
    ? 'text-[#94A3B8]'
    : 'text-slate-600 dark:text-[#94A3B8]';
  const cardClass = forceDark
    ? 'bg-[#101426] border-white/[0.08] shadow-none'
    : 'bg-white dark:bg-[#101426] border-slate-200/90 dark:border-white/[0.08] shadow-sm dark:shadow-none';
  const cardTitleClass = forceDark
    ? 'text-[#F8FAFC]'
    : 'text-slate-900 dark:text-[#F8FAFC]';
  const cardDescClass = forceDark
    ? 'text-[#94A3B8]'
    : 'text-slate-600 dark:text-[#94A3B8]';

  return (
    <section
      aria-label="Karşılaş tanıtımı"
      data-testid="desktop-auth-hero"
      className="hidden lg:flex lg:col-span-6 lg:flex-col lg:justify-center lg:gap-6 lg:pr-4 lg:select-none"
    >
      {/* Crisp Matte Logo + Brand Wordmark */}
      <div className="flex items-center gap-3.5">
        <img
          src="/assets/aistudio/Designer_7002221c.png"
          alt="Karşılaş"
          width={48}
          height={48}
          loading="eager"
          decoding="async"
          draggable={false}
          className="w-12 h-12 object-contain bg-transparent shadow-none shrink-0 pointer-events-none select-none"
        />
        <span
          className={`font-brand-wordmark text-[28px] font-bold tracking-tight leading-none ${titleClass}`}
        >
          Karşılaş
        </span>
      </div>

      {/* Headline & Subtitle */}
      <div className="space-y-3 max-w-[490px]">
        <h2
          className={`text-[38px] xl:text-[44px] font-extrabold tracking-tight leading-[1.12] ${titleClass}`}
        >
          Yakınında veya Türkiye genelinde anlık karşılaş.
        </h2>
        <p className={`text-[15px] leading-relaxed ${subtitleClass}`}>
          Yakın çevrendeki ya da Türkiye genelindeki gerçek insanlarla anında eşleş, ortak planlar
          yap ve güvenle sohbet et.
        </p>
      </div>

      {/* 3 Clean Feature Cards */}
      <div className="space-y-3 max-w-[470px]">
        {HERO_FEATURES.map(({ id, Icon, title, description, iconWrapAdaptive, iconWrapDark }) => (
          <div
            key={id}
            className={`flex items-start gap-3.5 rounded-2xl border px-4 py-3.5 transition-colors ${cardClass}`}
          >
            <div
              className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 mt-0.5 ${
                forceDark ? iconWrapDark : iconWrapAdaptive
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" strokeWidth={2.2} aria-hidden="true" />
            </div>
            <div className="min-w-0 space-y-0.5">
              <p className={`text-[13.5px] font-bold leading-snug ${cardTitleClass}`}>{title}</p>
              <p className={`text-xs leading-relaxed ${cardDescClass}`}>{description}</p>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
