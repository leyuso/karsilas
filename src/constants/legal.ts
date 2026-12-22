/**
 * Centralized Legal, KVKK & 5651 Imprint Constants (Single Source of Truth)
 */

export const CURRENT_KVKK_VERSION = 'v1.1';
export const KVKK_UPDATED_AT = '22.12.2026';
export const LEGAL_PLATFORM_NAME = 'Karşılaş';
export const LEGAL_CONTROLLER_NAME = 'İbrahim Kılıç';
export const LEGAL_ADDRESS = 'Akdeniz / Mersin';
export const LEGAL_EMAIL = 'karsilasapp@gmail.com';
export const CHAT_RETENTION_DAYS = 30;

export const LEGAL_HUB_BASE_URL = 'https://karsilas.vercel.app';

export const LEGAL_PAGE_PATHS = {
  privacy: '/gizlilik.html',
  terms: '/kosullar.html',
  kvkk: '/kvkk.html',
  childSafety: '/cocuk-guvenligi.html',
} as const;

export const LEGAL_HUB_URLS = {
  base: LEGAL_HUB_BASE_URL,
  kvkk: `${LEGAL_HUB_BASE_URL}/kvkk.html`,
  privacy5651: `${LEGAL_HUB_BASE_URL}/gizlilik.html`,
  terms: `${LEGAL_HUB_BASE_URL}/kosullar.html`,
  imprint: `${LEGAL_HUB_BASE_URL}/kvkk.html`,
  childSafety: `${LEGAL_HUB_BASE_URL}/cocuk-guvenligi.html`,
} as const;

export const KVKK_MODAL_TITLE = 'KVKK Aydınlatma Metni';
export const KVKK_VERSION_BADGE = `Son güncelleme: ${KVKK_UPDATED_AT}`;

export const SIGNUP_CONSENT_ERROR_MESSAGE =
  'Devam etmek için aydınlatma metni ve açık rıza onaylarını işaretlemelisin.';

export const EXPLICIT_CONSENT_LABEL =
  'Konum ve fotoğraf verilerimin işlenmesine açık rıza veriyorum.';

export interface KvkkSection {
  id: string;
  heading: string;
  body: string;
  bullets?: readonly {
    label: string;
    text: string;
  }[];
  hasLegalHubLink?: boolean;
}

export const KVKK_SECTIONS: readonly KvkkSection[] = [
  {
    id: 'controller',
    heading: '1. Veri Sorumlusu:',
    body: `6698 sayılı Kişisel Verilerin Korunması Kanunu ("KVKK") kapsamında veri sorumlusu ${LEGAL_CONTROLLER_NAME} ("${LEGAL_PLATFORM_NAME}") olup, iletişim adresi ${LEGAL_ADDRESS} ve e-posta adresi ${LEGAL_EMAIL}'dur. Platform yalnızca 18 yaş ve üzeri kullanıcılara yöneliktir.`,
  },
  {
    id: 'processed_data',
    heading: '2. İşlenen Kişisel Veriler:',
    body: 'T.C. kimlik numarası, kimlik görseli veya biyometrik veri talep edilmez. Hizmetin sunulması için şu veriler işlenir:',
    bullets: [
      {
        label: 'Kimlik ve Hesap:',
        text: 'E-posta adresi, görünen ad/takma ad, doğum tarihi (18+ yaş doğrulaması ve profil yaşı için), cinsiyet.',
      },
      {
        label: 'Profil İçeriği:',
        text: 'Yüklediğin profil fotoğrafları, meslek/kategori ve durum notu.',
      },
      {
        label: 'Konum Verisi:',
        text: 'Yalnızca görünürlük/yakın çevre özelliğini açtığında yaklaşık ızgara/il bazlı eşleştirme amacıyla işlenen konum bilgisi (haritada tam konum gösterilmez).',
      },
      {
        label: 'Etkileşim ve Güvenlik:',
        text: 'Eşleşme istekleri, sohbet mesajları, engelleme/şikayet kayıtları, bildirim tercihleri (push token) ve sistem güvenliği/bot koruması kapsamındaki teknik erişim kayıtları (IP, cihaz/tarayıcı bilgisi).',
      },
    ],
  },
  {
    id: 'purposes_and_legal_basis',
    heading: '3. İşleme Amaçları ve Hukuki Sebepler:',
    body: 'Verilerin; üyelik oluşturma, yakın çevre/Türkiye geneli eşleştirme ve sohbet hizmetinin yürütülmesi için sözleşmenin kurulması ve ifası (KVKK m.5/2-c); güvenlik, spam/taciz önleme ve moderasyon için meşru menfaat (m.5/2-f); yasal taleplerin karşılanması için hukuki yükümlülük (m.5/2-ç) sebeplerine dayanılarak işlenir. Konum verisi, profil fotoğraflarının diğer kullanıcılara gösterimi ve yurt dışı altyapı aktarımı ilgili durumlarda açık rızana (m.5/1 ve m.9) dayanır.',
  },
  {
    id: 'retention_and_chats',
    heading: '4. Saklama Süreleri ve Sohbetlerin Durumu:',
    body: `Aktif sohbetler süre bitiminde (varsayılan 10 dakika; karşılıklı uzatmada ek süre sonunda) yazışmaya kapanır. Kapanan sohbetlere ait mesajlar, şikayet/güvenlik incelemesine konu olan kayıtlar hariç olmak üzere ${CHAT_RETENTION_DAYS} gün içinde sistemden silinir veya anonimleştirilir. Hesabını Ayarlar ekranından kalıcı olarak sildiğinde profilin ve kişisel verilerin yasal saklama zorunluluğu bulunan teknik/şikayet kayıtları dışında silinir.`,
  },
  {
    id: 'transfer_and_infra',
    heading: '5. Veri Aktarımı ve Altyapı:',
    body: 'Verilerin şifreli bağlantılarla AB (Frankfurt) bölgesinde bulunan bulut veritabanı altyapısında (Supabase) barındırılır; uygulama yayını (Vercel), bot koruması (Cloudflare) ve tercih edersen giriş doğrulaması (Google OAuth) kapsamında yurt dışındaki hizmet sağlayıcılarla yalnızca hizmetin gerektirdiği ölçüde paylaşılır. Yasal zorunluluk hâlinde yetkili kamu kurumlarıyla paylaşılabilir.',
  },
  {
    id: 'kvkk_article_11',
    heading: '6. KVKK Madde 11 Kapsamındaki Hakların:',
    body: `Kişisel verilerinin işlenip işlenmediğini öğrenme, bilgi talep etme, düzeltilmesini/silinmesini isteme, aktarıldığı üçüncü kişileri bilme ve kanuna aykırı işleme nedeniyle zararın giderilmesini talep etme haklarına sahipsin. Hesap dondurma ve kalıcı silme işlemlerini uygulama içi Ayarlar ekranından anında yapabilir, diğer tüm taleplerini ${LEGAL_EMAIL} adresine iletebilirsin. Başvuruların en geç 30 gün içinde yanıtlanır.`,
  },
  {
    id: 'legal_hub',
    heading: '7. Hukuk Merkezi ve Güncel Metinler:',
    body: `Aydınlatma Metni, Kullanım Koşulları, Gizlilik Politikası, Çocuk Güvenliği Standartları ve Künye bilgilerinin güncel metinlerine her zaman ${LEGAL_HUB_URLS.kvkk} adresinden ulaşabilirsin.`,
    hasLegalHubLink: true,
  },
] as const;

export const KUNYE_FIELDS: readonly { label: string; value: string; href?: string }[] = [
  { label: 'Platform Adı', value: LEGAL_PLATFORM_NAME },
  { label: 'İşletmeci / Veri Sorumlusu', value: LEGAL_CONTROLLER_NAME },
  { label: 'Adres', value: LEGAL_ADDRESS },
  {
    label: 'İletişim & Şikayet E-postası',
    value: LEGAL_EMAIL,
    href: `mailto:${LEGAL_EMAIL}`,
  },
  {
    label: 'Yasal Metinler',
    value: 'KVKK Aydınlatma Metni, Kullanım Koşulları, Gizlilik Politikası, Çocuk Güvenliği',
  },
] as const;
