window.dataLayer = window.dataLayer || [];
function gtag() {
  window.dataLayer.push(arguments);
}
window.gtag = gtag;
gtag('consent', 'default', {
  analytics_storage: 'denied',
  ad_storage: 'denied',
  ad_user_data: 'denied',
  ad_personalization: 'denied',
  wait_for_update: 500,
});
try {
  if (window.localStorage.getItem('karsilas_cookie_consent') === 'accepted') {
    gtag('consent', 'update', {
      analytics_storage: 'granted',
    });
  }
} catch (_e) {}
gtag('js', new Date());
