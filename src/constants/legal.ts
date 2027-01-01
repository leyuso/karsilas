/**
 * Centralized Legal, KVKK & 5651 Imprint Constants (Single Source of Truth)
 */

export const CURRENT_KVKK_VERSION = 'v1.1';
export const KVKK_UPDATED_AT = '23.12.2026';
export const LEGAL_PLATFORM_NAME = 'Karşılaş';
export const LEGAL_CONTROLLER_NAME = 'İbrahim Kılıç';
export const LEGAL_ADDRESS = 'Mersin, Türkiye';
export const LEGAL_EMAIL = 'karsilasapp@gmail.com';
export const CHAT_RETENTION_DAYS = 30;

export const LEGAL_HUB_BASE_URL = 'https://karsilas.app';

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
    body: `6698 sayılı Kişisel Verilerin Korunması Kanunu ("KVKK") kapsamında veri sorumlusu ${LEGAL_CONTROLLER_NAME} (${LEGAL_PLATFORM_NAME}) olup, konum ${LEGAL_ADDRESS} ve iletişim e-posta adresi ${LEGAL_EMAIL}'dur. Karşılaş yalnızca 18 yaş ve üzeri kullanıcılara yöneliktir; kayıt aşamasında doğum tarihi beyanı alınır ve sunucu tarafında 18 yaş kontrolü uygulanır, kimlik veya yüz doğrulaması yapılmaz.`,
  },
  {
    id: 'processed_data',
    heading: '2. İşlenen Kişisel Veriler ve KVKK m.6:',
    body: 'T.C. kimlik numarası, kimlik görseli, biyometrik şablon veya kart/IBAN bilgisi talep edilmez. KVKK m.6 kapsamındaki özel nitelikli verilerin doğrudan toplanması amaçlanmaz; ancak kullanıcının kendi yüklediği profil fotoğrafı, durum notu veya tercihler dolaylı olarak bu alanlara temas edebilir ve tamamen kullanıcının kontrolündedir. Hizmet kapsamında şu veriler işlenir:',
    bullets: [
      {
        label: 'Kimlik ve Hesap:',
        text: 'E-posta adresi ve parola (yalnızca giriş ve hesap güvenliği için), ad/soyad, doğum tarihi beyanı (sunucu tarafı 18 yaş kontrolü ve yaş gösterimi için) ve seçilen cinsiyet.',
      },
      {
        label: 'Profil İçeriği:',
        text: 'İsteğe bağlı yüklenen en fazla 3 profil fotoğrafı tamamen kullanıcının kontrolündedir ve kullanıcı sildiğinde sunucu depolamasından kalıcı olarak silinir; buna ek olarak isteğe bağlı durum notu/meslek ile konum izni verildiğinde otomatik belirlenen şehir/ilçe (ve yakın kapsamda kamusal mekan/mahalle etiketi) işlenir.',
      },
      {
        label: 'Yaklaşık Konum Verisi:',
        text: 'Yalnızca görünürlük modunu açtığında yaklaşık 111 metre düzeyine yuvarlanarak işlenen konum bilgisi (haritada tam konum gösterilmez).',
      },
      {
        label: 'Etkileşim ve Güvenlik:',
        text: 'Eşleşme istekleri, sohbet mesajları, engelleme/şikayet kayıtları, isteğe bağlı push bildirim anahtarı, hız sınırı/bot koruma (Turnstile) kayıtları ve kişisel verilerden arındırılmış Sentry teknik hata kayıtları.',
      },
    ],
  },
  {
    id: 'purposes_and_legal_basis',
    heading: '3. İşleme Amaçları ve Hukuki Sebepler:',
    body: 'Verilerin; üyelik, keşif ve süreli sohbet hizmetinin yürütülmesi için sözleşmenin ifası (KVKK m.5/2-c); güvenlik, otomatik sohbet filtresi, spam/bot koruması ve teknik kararlılık için meşru menfaat (m.5/2-f); şikayet ve uyuşmazlık süreçlerinde hakkın tesisi/korunması (m.5/2-e); 18 yaş kontrolü ve resmi talepler için hukuki yükümlülük (m.5/2-ç) sebeplerine dayanılarak işlenir. Açık rıza (m.5/1) yalnızca konum görünürlüğünü açma, tarayıcı push bildirimleri ve isteğe bağlı profil tercihleri için kullanılır.',
  },
  {
    id: 'retention_and_chats',
    heading: '4. Saklama Süreleri, Sohbetler ve Yedekler:',
    body: `Aktif sohbetler iki taraf odaya katıldığında başlayan 10 dakikalık süre sonunda (karşılıklı tek seferlik +10 dakika uzatma kullanıldıysa toplam 20 dakika sonunda) yazışmaya kapanır. Kapanan sohbet kayıtları, şikayete konu yasal delil kayıtları hariç en geç ${CHAT_RETENTION_DAYS} gün içinde silinir veya anonimleştirilir. Hesabını sildiğinde profil verilerin aktif veritabanından hemen kaldırılır; otomatik altyapı yedeklerinden (Supabase günlük yedekleri) ise en geç 7 ila 30 gün içinde kalıcı olarak temizlenir.`,
  },
  {
    id: 'transfer_and_infra',
    heading: '5. Yurt Dışı Veri Aktarımı (KVKK m.9 — 2024 Değişikliği) ve Altyapı:',
    body: 'Uygulamanın teknik altyapısında kullanılan bulut hizmet sağlayıcıları (Supabase AB/Frankfurt, Vercel, Cloudflare, isteğe bağlı Google OAuth, kişisel verilerden arındırılmış hata izleme için Sentry, açık onaylı anonim trafik ölçümü için Google Tag Manager / Google Analytics ve ~111 m yuvarlanmış koordinatla şehir/ilçe/mekan etiketi çözümleme için OpenStreetMap Nominatim) yurt dışında konumlandığından bu kapsamda yurt dışına veri aktarımı gerçekleşmektedir (AB/Frankfurt sunucuları da KVKK kapsamında yurt dışı aktarım sayılır). Olağan hizmet akışındaki yurt dışı aktarımlar, 6698 sayılı KVKK’nın 2024 değişikliği sonrası yürürlükte olan 9. maddesi çerçevesinde uygun güvenceler, veri işleme sözleşmeleri / standart sözleşme süreçleri ve teknik-idari güvenlik tedbirleri doğrultusunda yürütülür; açık rıza yalnızca kanunen arızi (istisnai) hâller için değerlendirilir.',
  },
  {
    id: 'kvkk_article_11',
    heading: '6. KVKK Madde 11 Kapsamındaki Hakların:',
    body: `Kişisel verilerinin işlenip işlenmediğini öğrenme, bilgi talep etme, düzeltilmesini veya silinmesini isteme, aktarıldığı üçüncü kişileri bilme ve kanuna aykırı işleme nedeniyle zararın giderilmesini talep etme haklarına sahipsin. Hesap dondurma ve silme işlemlerini uygulama içi Ayarlar ekranından yapabilir, diğer tüm taleplerini ${LEGAL_EMAIL} adresine iletebilirsin. Başvuruların en geç 30 gün içinde ücretsiz sonuçlandırılır.`,
  },
  {
    id: 'legal_hub',
    heading: '7. Hukuk Merkezi ve Güncel Metinler:',
    body: `Aydınlatma Metni, Kullanım Koşulları, Gizlilik Politikası, Çocuk Güvenliği Standartları ve Künye bilgilerinin güncel metinlerine her zaman ${LEGAL_HUB_URLS.kvkk} adresinden ulaşabilirsin.`,
    hasLegalHubLink: true,
  },
] as const;

export const KUNYE_FIELDS: readonly { label: string; value: string; href?: string }[] = [
  { label: 'Veri Sorumlusu / Geliştirici', value: `${LEGAL_CONTROLLER_NAME} (${LEGAL_PLATFORM_NAME})` },
  { label: 'Konum', value: LEGAL_ADDRESS },
  { label: 'Alan Adı', value: LEGAL_HUB_BASE_URL, href: LEGAL_HUB_BASE_URL },
  {
    label: 'İletişim & Başvuru E-postası',
    value: LEGAL_EMAIL,
    href: `mailto:${LEGAL_EMAIL}`,
  },
  {
    label: 'Hizmet Niteliği',
    value: '5651 sayılı Kanun kapsamında Yer Sağlayıcı / Sosyal Etkileşim Platformu',
  },
] as const;
