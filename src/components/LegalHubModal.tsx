import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Building2,
  Check,
  ChevronDown,
  Clock,
  Copy,
  ExternalLink,
  FileText,
  Scale,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  CHAT_RETENTION_DAYS,
  KUNYE_FIELDS,
  KVKK_MODAL_TITLE,
  KVKK_SECTIONS,
  KVKK_VERSION_BADGE,
  LEGAL_EMAIL,
  LEGAL_HUB_URLS,
  LEGAL_PAGE_PATHS,
} from '../constants/legal';
import { copyTextToClipboard } from '../utils/inAppBrowser';
import { hasScrolledToBottom, type PublicLegalTab } from '../utils/legalConsent';

interface LegalHubModalProps {
  open: boolean;
  initialTab?: PublicLegalTab;
  /**
   * When true, renders the dedicated KVKK Aydınlatma Metni view with
   * a mandatory scroll-to-bottom check before enabling "Okudum, Anladım".
   */
  requireScrollConfirm?: boolean;
  onClose: () => void;
  onConfirmRead?: () => void;
}

const PUBLIC_TABS: readonly { id: PublicLegalTab; label: string }[] = [
  { id: 'kvkk', label: 'KVKK' },
  { id: 'terms', label: 'Koşullar' },
  { id: 'privacy', label: 'Gizlilik' },
  { id: 'imprint', label: 'Künye' },
];

export function LegalHubModal({
  open,
  initialTab = 'kvkk',
  requireScrollConfirm = false,
  onClose,
  onConfirmRead,
}: LegalHubModalProps) {
  const [activeTab, setActiveTab] = useState<PublicLegalTab>(initialTab);
  const [hasReachedBottom, setHasReachedBottom] = useState(false);
  const [copiedLegalLink, setCopiedLegalLink] = useState(false);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const checkScrollPosition = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    if (
      hasScrolledToBottom({
        scrollTop: el.scrollTop,
        clientHeight: el.clientHeight,
        scrollHeight: el.scrollHeight,
      })
    ) {
      setHasReachedBottom(true);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setActiveTab(requireScrollConfirm ? 'kvkk' : initialTab);
    setHasReachedBottom(false);
    setCopiedLegalLink(false);

    const frame = window.requestAnimationFrame(() => {
      if (scrollContainerRef.current) {
        scrollContainerRef.current.scrollTop = 0;
      }
      checkScrollPosition();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open, initialTab, requireScrollConfirm, checkScrollPosition]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  if (!open) return null;

  const effectiveTab: PublicLegalTab = requireScrollConfirm ? 'kvkk' : activeTab;

  const modalHeading =
    effectiveTab === 'kvkk'
      ? KVKK_MODAL_TITLE
      : effectiveTab === 'terms'
        ? 'Kullanım Koşulları'
        : effectiveTab === 'privacy'
          ? 'Gizlilik Politikası'
          : 'Künye & İletişim';

  const handleCopyKvkkUrl = async () => {
    await copyTextToClipboard(LEGAL_HUB_URLS.kvkk);
    setCopiedLegalLink(true);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedLegalLink(false);
      copyTimerRef.current = null;
    }, 2000);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="legal-hub-modal-title"
      data-testid={requireScrollConfirm ? 'signup-kvkk-modal' : 'public-legal-modal'}
      onClick={onClose}
      className="fixed inset-0 z-[110] bg-slate-950/60 dark:bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[430px] max-h-[86dvh] rounded-t-3xl sm:rounded-3xl bg-white dark:bg-[#0D101D] border-t sm:border border-slate-200/90 dark:border-white/12 shadow-[0_24px_64px_rgba(0,0,0,0.55)] flex flex-col overflow-hidden animate-toast-enter pb-[env(safe-area-inset-bottom)]"
      >
        {/* Mobile drag handle */}
        <div className="sm:hidden flex justify-center pt-2.5 pb-0.5 shrink-0">
          <span className="w-10 h-1 rounded-full bg-slate-300 dark:bg-white/20" aria-hidden="true" />
        </div>

        {/* Header */}
        <div className="px-4 py-3 border-b border-slate-200/80 dark:border-white/[0.08] flex items-center justify-between gap-2.5 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-emerald-50 dark:bg-[#10B981]/14 border border-emerald-200 dark:border-[#10B981]/30 flex items-center justify-center shrink-0">
              {effectiveTab === 'imprint' ? (
                <Building2 className="w-4 h-4 text-cyan-600 dark:text-[#00E5FF]" strokeWidth={2.1} />
              ) : effectiveTab === 'terms' ? (
                <Scale className="w-4 h-4 text-cyan-600 dark:text-[#00E5FF]" strokeWidth={2.1} />
              ) : effectiveTab === 'privacy' ? (
                <FileText className="w-4 h-4 text-emerald-600 dark:text-[#10B981]" strokeWidth={2.1} />
              ) : (
                <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-[#10B981]" strokeWidth={2.1} />
              )}
            </div>
            <div className="min-w-0">
              <h2
                id="legal-hub-modal-title"
                className="text-sm font-bold text-slate-900 dark:text-[#F8FAFC] truncate"
              >
                {modalHeading}
              </h2>
              <p
                data-testid="kvkk-version-badge"
                className="text-[11px] font-medium text-slate-500 dark:text-[#94A3B8] truncate"
              >
                {KVKK_VERSION_BADGE}
              </p>
            </div>
          </div>
          <button
            type="button"
            data-testid="signup-kvkk-close-btn"
            onClick={onClose}
            aria-label="Kapat"
            className="w-9 h-9 rounded-full bg-slate-100 hover:bg-slate-200 dark:bg-white/[0.06] dark:hover:bg-white/12 text-slate-500 hover:text-slate-900 dark:text-[#94A3B8] dark:hover:text-white flex items-center justify-center transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" strokeWidth={2.2} />
          </button>
        </div>

        {/* Public 4-tab bar when browsing freely (non-gating mode) */}
        {!requireScrollConfirm && (
          <div className="px-4 pt-3 pb-1 shrink-0">
            <div
              role="tablist"
              aria-label="Hukuk merkezi sekmeleri"
              className="grid grid-cols-4 gap-1 p-1 rounded-2xl bg-slate-100 dark:bg-[#070913] border border-slate-200/80 dark:border-white/10"
            >
              {PUBLIC_TABS.map((t) => {
                const selected = effectiveTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    data-testid={`public-legal-tab-${t.id}`}
                    onClick={() => {
                      setActiveTab(t.id);
                      if (scrollContainerRef.current) {
                        scrollContainerRef.current.scrollTop = 0;
                      }
                    }}
                    className={`min-h-[34px] px-1.5 rounded-xl text-[11px] font-bold transition-all cursor-pointer ${
                      selected
                        ? 'bg-neon-gradient text-white'
                        : 'text-slate-600 dark:text-[#94A3B8] hover:text-slate-900 dark:hover:text-[#F8FAFC]'
                    }`}
                  >
                    {t.label}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Scrollable Content */}
        <div
          ref={scrollContainerRef}
          onScroll={checkScrollPosition}
          data-testid="signup-kvkk-scroll-body"
          className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 py-3.5 space-y-3 text-xs text-slate-600 dark:text-[#CBD5E1] leading-relaxed"
        >
          {effectiveTab === 'kvkk' && (
            <div data-testid="kvkk-v1-1-content" className="space-y-3">
              {KVKK_SECTIONS.map((section) => (
                <div
                  key={section.id}
                  className="rounded-2xl bg-slate-50 dark:bg-[#101426] border border-slate-200/80 dark:border-white/[0.08] p-3.5 space-y-2"
                >
                  <h3 className="text-xs font-bold text-slate-900 dark:text-[#F8FAFC]">
                    {section.heading}
                  </h3>
                  {section.hasLegalHubLink ? (
                    <>
                      <p>
                        Aydınlatma Metni, Kullanım Koşulları, Gizlilik Politikası, Çocuk Güvenliği
                        Standartları ve Künye bilgilerinin güncel metinlerine her zaman{' '}
                        <a
                          href={LEGAL_PAGE_PATHS.kvkk}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-semibold text-cyan-700 dark:text-[#00E5FF] underline underline-offset-2 hover:text-cyan-800 dark:hover:text-[#7CF0FF] break-all"
                        >
                          {LEGAL_HUB_URLS.kvkk}
                        </a>{' '}
                        adresinden ulaşabilirsin.
                      </p>
                      <div className="rounded-xl bg-white dark:bg-[#070913] border border-slate-200/80 dark:border-white/10 px-3 py-2 flex items-center justify-between gap-2">
                        <a
                          href={LEGAL_PAGE_PATHS.kvkk}
                          target="_blank"
                          rel="noopener noreferrer"
                          data-testid="signup-kvkk-legal-link"
                          className="text-[11px] font-semibold text-cyan-700 dark:text-[#00E5FF] hover:underline truncate inline-flex items-center gap-1 min-w-0"
                        >
                          <span className="truncate">{LEGAL_HUB_URLS.kvkk}</span>
                          <ExternalLink className="w-3 h-3 shrink-0" strokeWidth={2.2} aria-hidden="true" />
                        </a>
                        <button
                          type="button"
                          data-testid="signup-kvkk-copy-legal-btn"
                          onClick={() => void handleCopyKvkkUrl()}
                          className="min-h-[30px] px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200/80 dark:bg-white/[0.07] dark:hover:bg-white/12 text-[11px] font-semibold text-slate-700 dark:text-[#F8FAFC] inline-flex items-center gap-1 transition-colors cursor-pointer shrink-0"
                        >
                          {copiedLegalLink ? (
                            <>
                              <Check className="w-3 h-3 text-emerald-500" strokeWidth={2.4} />
                              <span>Kopyalandı</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" strokeWidth={2.1} />
                              <span>Kopyala</span>
                            </>
                          )}
                        </button>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5 pt-1">
                        <a
                          href={LEGAL_PAGE_PATHS.privacy}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[34px] px-2.5 rounded-xl bg-white dark:bg-[#070913] border border-slate-200/80 dark:border-white/10 text-[11px] font-semibold text-slate-700 dark:text-[#E2E8F0] hover:text-cyan-700 dark:hover:text-[#00E5FF] inline-flex items-center justify-between gap-1.5 transition-colors"
                        >
                          <span className="truncate">Gizlilik Politikası</span>
                          <ExternalLink className="w-3 h-3 shrink-0 opacity-70" strokeWidth={2.2} aria-hidden="true" />
                        </a>
                        <a
                          href={LEGAL_PAGE_PATHS.terms}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[34px] px-2.5 rounded-xl bg-white dark:bg-[#070913] border border-slate-200/80 dark:border-white/10 text-[11px] font-semibold text-slate-700 dark:text-[#E2E8F0] hover:text-cyan-700 dark:hover:text-[#00E5FF] inline-flex items-center justify-between gap-1.5 transition-colors"
                        >
                          <span className="truncate">Kullanım Koşulları</span>
                          <ExternalLink className="w-3 h-3 shrink-0 opacity-70" strokeWidth={2.2} aria-hidden="true" />
                        </a>
                        <a
                          href={LEGAL_PAGE_PATHS.kvkk}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[34px] px-2.5 rounded-xl bg-white dark:bg-[#070913] border border-slate-200/80 dark:border-white/10 text-[11px] font-semibold text-slate-700 dark:text-[#E2E8F0] hover:text-cyan-700 dark:hover:text-[#00E5FF] inline-flex items-center justify-between gap-1.5 transition-colors"
                        >
                          <span className="truncate">KVKK &amp; Künye</span>
                          <ExternalLink className="w-3 h-3 shrink-0 opacity-70" strokeWidth={2.2} aria-hidden="true" />
                        </a>
                        <a
                          href={LEGAL_PAGE_PATHS.childSafety}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[34px] px-2.5 rounded-xl bg-white dark:bg-[#070913] border border-slate-200/80 dark:border-white/10 text-[11px] font-semibold text-slate-700 dark:text-[#E2E8F0] hover:text-cyan-700 dark:hover:text-[#00E5FF] inline-flex items-center justify-between gap-1.5 transition-colors"
                        >
                          <span className="truncate">Çocuk Güvenliği</span>
                          <ExternalLink className="w-3 h-3 shrink-0 opacity-70" strokeWidth={2.2} aria-hidden="true" />
                        </a>
                      </div>
                    </>
                  ) : (
                    <p>{section.body}</p>
                  )}

                  {section.bullets && section.bullets.length > 0 && (
                    <ul className="space-y-1.5 pt-0.5">
                      {section.bullets.map((bullet) => (
                        <li key={bullet.label} className="flex items-start gap-1.5">
                          <span className="text-cyan-600 dark:text-[#00E5FF] font-bold shrink-0" aria-hidden="true">
                            •
                          </span>
                          <span>
                            <strong className="text-slate-900 dark:text-[#F8FAFC]">
                              {bullet.label}
                            </strong>{' '}
                            {bullet.text}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
            </div>
          )}

          {effectiveTab === 'terms' && (
            <div data-testid="public-legal-terms-content" className="space-y-3">
              <div className="rounded-2xl bg-slate-50 dark:bg-[#101426] border border-slate-200/80 dark:border-white/[0.08] p-3.5 space-y-1.5">
                <h3 className="text-xs font-bold text-slate-900 dark:text-[#F8FAFC]">
                  1. Üyelik ve 18+ Yaş Sınırı
                </h3>
                <p>
                  Karşılaş yalnızca 18 yaş ve üzeri kullanıcılara yöneliktir. Kayıt aşamasında doğum
                  tarihi beyanı alınır ve sunucu tarafında 18 yaş kontrolü uygulanır; kimlik veya yüz
                  doğrulaması yapılmaz. 18 yaş altı olduğu tespit edilen veya şüphelenilen hesaplar
                  incelenerek kapatılır.
                </p>
              </div>
              <div className="rounded-2xl bg-slate-50 dark:bg-[#101426] border border-slate-200/80 dark:border-white/[0.08] p-3.5 space-y-1.5">
                <h3 className="text-xs font-bold text-slate-900 dark:text-[#F8FAFC]">
                  2. Önleyici Güvenlik ve Topluluk Kuralları
                </h3>
                <p>
                  Taciz, tehdit, nefret söylemi, spam, ticari reklam, dolandırıcılık ve rıza dışı
                  içerik paylaşımına izin verilmez. Sohbet içinde T.C. kimlik, IBAN, kart numarası ve
                  harici link paylaşımı otomatik olarak engellenir; dış platform yönlendirmesi ve
                  dolandırıcılık ipuçlarında çift taraflı uyarı gösterilir. Şikayetler Karşılaş
                  yönetimi tarafından öncelik sırasına göre genellikle 24 saat içinde incelenir.
                </p>
              </div>
              <div className="rounded-2xl bg-slate-50 dark:bg-[#101426] border border-slate-200/80 dark:border-white/[0.08] p-3.5 space-y-1.5">
                <h3 className="text-xs font-bold text-slate-900 dark:text-[#F8FAFC]">
                  3. Süreli Sohbet (10 dk + 10 dk) ve Hesap Yönetimi
                </h3>
                <p>
                  Eşleşme sonrası iki taraf sohbet odasına katıldığında 10 dakikalık geri sayım
                  başlar; karşılıklı onay ile tek seferlik +10 dakika uzatılabilir (toplam en fazla
                  20 dakika). Hesabını Ayarlar ekranından dilediğin zaman dondurabilir veya kalıcı
                  olarak silebilirsin.
                </p>
              </div>
              <div className="rounded-2xl bg-slate-50 dark:bg-[#101426] border border-slate-200/80 dark:border-white/[0.08] p-3.5 space-y-1.5">
                <h3 className="text-xs font-bold text-slate-900 dark:text-[#F8FAFC]">
                  4. İletişim ve Güncellemeler
                </h3>
                <p>
                  Hizmet sağlayıcı İbrahim Kılıç (Karşılaş — Mersin, Türkiye) olup, soru ve
                  bildirimlerin için{' '}
                  <a
                    href={`mailto:${LEGAL_EMAIL}`}
                    className="font-semibold text-cyan-700 dark:text-[#00E5FF] hover:underline"
                  >
                    {LEGAL_EMAIL}
                  </a>{' '}
                  adresinden ulaşabilirsin.
                </p>
              </div>
              <a
                href={LEGAL_PAGE_PATHS.terms}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full min-h-[40px] px-3.5 rounded-xl bg-slate-100 hover:bg-slate-200/80 dark:bg-white/[0.06] dark:hover:bg-white/12 text-[11.5px] font-semibold text-slate-800 dark:text-[#F8FAFC] flex items-center justify-between gap-2 transition-colors"
              >
                <span>Kullanım Koşulları Tam Metnini Aç</span>
                <ExternalLink className="w-3.5 h-3.5 text-cyan-600 dark:text-[#00E5FF] shrink-0" strokeWidth={2.2} aria-hidden="true" />
              </a>
            </div>
          )}

          {effectiveTab === 'privacy' && (
            <div data-testid="public-legal-privacy-content" className="space-y-3">
              <div className="rounded-2xl bg-slate-50 dark:bg-[#101426] border border-slate-200/80 dark:border-white/[0.08] p-3.5 flex items-start gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-pink-50 dark:bg-[#EC4899]/14 border border-pink-200 dark:border-[#EC4899]/30 flex items-center justify-center shrink-0">
                  <Clock className="w-4 h-4 text-pink-600 dark:text-[#EC4899]" strokeWidth={2} />
                </div>
                <div className="min-w-0 space-y-1">
                  <h3 className="text-xs font-bold text-slate-900 dark:text-[#F8FAFC]">
                    Sohbet Kapanışı, {CHAT_RETENTION_DAYS} Günlük Saklama ve Yedekler
                  </h3>
                  <p>
                    Aktif sohbetler 10 dakika sonunda (karşılıklı tek seferlik +10 dakika uzatmada
                    toplam 20 dakika sonunda) yazışmaya kapanır. Kapanan sohbet kayıtları, şikayete
                    konu yasal delil kayıtları hariç en geç{' '}
                    <strong className="text-slate-900 dark:text-[#F8FAFC]">
                      {CHAT_RETENTION_DAYS} gün
                    </strong>{' '}
                    içinde silinir veya anonimleştirilir. Hesap silindiğinde verilerin aktif
                    veritabanından hemen kaldırılır; Supabase otomatik günlük yedeklerinden en geç
                    7–30 gün içinde kalıcı olarak temizlenir.
                  </p>
                </div>
              </div>
              <div className="rounded-2xl bg-slate-50 dark:bg-[#101426] border border-slate-200/80 dark:border-white/[0.08] p-3.5 flex items-start gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-emerald-50 dark:bg-[#10B981]/14 border border-emerald-200 dark:border-[#10B981]/30 flex items-center justify-center shrink-0">
                  <ShieldAlert className="w-4 h-4 text-emerald-600 dark:text-[#10B981]" strokeWidth={2} />
                </div>
                <div className="min-w-0 space-y-1">
                  <h3 className="text-xs font-bold text-slate-900 dark:text-[#F8FAFC]">
                    Yaklaşık Konum &amp; Altyapı Şeffaflığı
                  </h3>
                  <p>
                    Konum verin yalnızca görünürlük açıkken yaklaşık 111 metreye yuvarlanarak
                    işlenir; haritada tam konumun gösterilmez. Hizmet; Supabase (AB/Frankfurt),
                    Vercel, Cloudflare, isteğe bağlı Google OAuth, kişisel verilerden arındırılmış
                    hata izleme için Sentry, açık onaylı anonim trafik ölçümü için Google Tag
                    Manager / Google Analytics ve yaklaşık ~111 m koordinatla şehir/ilçe/mekan
                    etiketi çözümleme için OpenStreetMap Nominatim altyapıları üzerinde KVKK m.9
                    güvenceleriyle çalışır. Verilerin üçüncü kişilere satılmaz.
                  </p>
                </div>
              </div>
              <div className="space-y-2">
                <a
                  href={LEGAL_PAGE_PATHS.privacy}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full min-h-[40px] px-3.5 rounded-xl bg-cyan-50 hover:bg-cyan-100 border border-cyan-200 text-cyan-700 dark:bg-[#00E5FF]/10 dark:hover:bg-[#00E5FF]/18 dark:border-[#00E5FF]/30 text-[11.5px] font-semibold dark:text-[#00E5FF] flex items-center justify-between gap-2 transition-colors"
                >
                  <span>Gizlilik Politikası ve Hesap Silme Tam Metni</span>
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" strokeWidth={2.2} aria-hidden="true" />
                </a>
                <a
                  href={LEGAL_PAGE_PATHS.childSafety}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full min-h-[40px] px-3.5 rounded-xl bg-slate-100 hover:bg-slate-200/80 border border-slate-200 text-slate-800 dark:bg-white/[0.06] dark:hover:bg-white/12 dark:border-white/10 text-[11.5px] font-semibold dark:text-[#F8FAFC] flex items-center justify-between gap-2 transition-colors"
                >
                  <span>Çocuk Güvenliği Standartları (CSAE / CSAM)</span>
                  <ExternalLink className="w-3.5 h-3.5 text-cyan-600 dark:text-[#00E5FF] shrink-0" strokeWidth={2.2} aria-hidden="true" />
                </a>
              </div>
            </div>
          )}

          {effectiveTab === 'imprint' && (
            <div data-testid="public-legal-imprint-content" className="space-y-3">
              <div className="rounded-2xl bg-slate-50 dark:bg-[#101426] border border-slate-200/80 dark:border-white/[0.08] p-3.5 space-y-2">
                <div className="flex items-center gap-2 text-slate-900 dark:text-[#F8FAFC] font-bold text-xs mb-1">
                  <Building2 className="w-4 h-4 text-cyan-600 dark:text-[#00E5FF]" />
                  <span>Künye &amp; İletişim (5651 Bilgilendirmesi)</span>
                </div>
                {KUNYE_FIELDS.map((item) => (
                  <div
                    key={item.label}
                    className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-0.5 py-1.5 border-b border-slate-200/75 dark:border-white/[0.06] last:border-b-0"
                  >
                    <span className="text-slate-500 dark:text-[#94A3B8] shrink-0">
                      {item.label}
                    </span>
                    {item.href ? (
                      <a
                        href={item.href}
                        className="font-semibold text-cyan-700 dark:text-[#00E5FF] hover:underline sm:text-right break-all"
                      >
                        {item.value}
                      </a>
                    ) : (
                      <span className="font-semibold text-slate-900 dark:text-[#F8FAFC] sm:text-right">
                        {item.value}
                      </span>
                    )}
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-2">
                <a
                  href={LEGAL_PAGE_PATHS.privacy}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[38px] px-3 rounded-xl bg-slate-100 hover:bg-slate-200/80 dark:bg-white/[0.06] dark:hover:bg-white/12 text-[11px] font-semibold text-slate-800 dark:text-[#F8FAFC] inline-flex items-center justify-between gap-1.5 transition-colors"
                >
                  <span className="truncate">Gizlilik Politikası</span>
                  <ExternalLink className="w-3 h-3 text-cyan-600 dark:text-[#00E5FF] shrink-0" strokeWidth={2.2} aria-hidden="true" />
                </a>
                <a
                  href={LEGAL_PAGE_PATHS.terms}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[38px] px-3 rounded-xl bg-slate-100 hover:bg-slate-200/80 dark:bg-white/[0.06] dark:hover:bg-white/12 text-[11px] font-semibold text-slate-800 dark:text-[#F8FAFC] inline-flex items-center justify-between gap-1.5 transition-colors"
                >
                  <span className="truncate">Kullanım Koşulları</span>
                  <ExternalLink className="w-3 h-3 text-cyan-600 dark:text-[#00E5FF] shrink-0" strokeWidth={2.2} aria-hidden="true" />
                </a>
                <a
                  href={LEGAL_PAGE_PATHS.kvkk}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[38px] px-3 rounded-xl bg-slate-100 hover:bg-slate-200/80 dark:bg-white/[0.06] dark:hover:bg-white/12 text-[11px] font-semibold text-slate-800 dark:text-[#F8FAFC] inline-flex items-center justify-between gap-1.5 transition-colors"
                >
                  <span className="truncate">KVKK &amp; Künye</span>
                  <ExternalLink className="w-3 h-3 text-cyan-600 dark:text-[#00E5FF] shrink-0" strokeWidth={2.2} aria-hidden="true" />
                </a>
                <a
                  href={LEGAL_PAGE_PATHS.childSafety}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[38px] px-3 rounded-xl bg-slate-100 hover:bg-slate-200/80 dark:bg-white/[0.06] dark:hover:bg-white/12 text-[11px] font-semibold text-slate-800 dark:text-[#F8FAFC] inline-flex items-center justify-between gap-1.5 transition-colors"
                >
                  <span className="truncate">Çocuk Güvenliği</span>
                  <ExternalLink className="w-3 h-3 text-cyan-600 dark:text-[#00E5FF] shrink-0" strokeWidth={2.2} aria-hidden="true" />
                </a>
              </div>
            </div>
          )}
        </div>

        {/* Sticky Footer Actions */}
        {requireScrollConfirm ? (
          <div className="px-4 py-3 border-t border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-[#0D101D] space-y-2 shrink-0">
            {!hasReachedBottom && (
              <p
                data-testid="signup-kvkk-scroll-hint"
                className="flex items-center justify-center gap-1 text-[11px] font-medium text-slate-500 dark:text-[#94A3B8]"
              >
                <ChevronDown className="w-3.5 h-3.5 text-cyan-600 dark:text-[#00E5FF]" aria-hidden="true" />
                <span>Onaylamak için metnin sonuna kadar kaydır.</span>
              </p>
            )}
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[46px] px-4 rounded-2xl bg-slate-100 hover:bg-slate-200/80 dark:bg-white/[0.07] dark:hover:bg-white/12 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors cursor-pointer shrink-0"
              >
                Kapat
              </button>
              <button
                type="button"
                disabled={!hasReachedBottom}
                data-testid="signup-kvkk-accept-btn"
                onClick={() => {
                  onConfirmRead?.();
                  onClose();
                }}
                className="flex-1 min-h-[46px] px-4 rounded-2xl border-0 bg-neon-gradient bg-no-repeat bg-origin-border bg-clip-border overflow-hidden hover:brightness-110 active:scale-[0.99] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
              >
                <Check className="w-4 h-4 shrink-0" strokeWidth={2.5} aria-hidden="true" />
                <span>Okudum, Anladım</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="px-4 py-3 border-t border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-[#0D101D] flex items-center justify-end shrink-0">
            <button
              type="button"
              onClick={onClose}
              className="w-full min-h-[44px] px-4 rounded-2xl bg-slate-100 hover:bg-slate-200/80 dark:bg-white/[0.07] dark:hover:bg-white/12 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
            >
              Kapat
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
