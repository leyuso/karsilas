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

(function () {
  var GTM_ID = 'GTM-WFTFW3VG';
  var GTM_SRC = 'https://www.googletagmanager.com/gtm.js?id=' + GTM_ID;

  function loadGtmContainerOnce() {
    if (window.__karsilasGtmLoaded) return false;
    if (typeof document === 'undefined') return false;
    var existing = document.querySelector(
      'script[data-karsilas-gtm="' + GTM_ID + '"], script[src*="gtm.js?id=' + GTM_ID + '"]'
    );
    if (existing) {
      window.__karsilasGtmLoaded = true;
      return false;
    }
    window.__karsilasGtmLoaded = true;
    window.dataLayer.push({ 'gtm.start': new Date().getTime(), event: 'gtm.js' });
    gtag('js', new Date());
    var script = document.createElement('script');
    script.async = true;
    script.src = GTM_SRC;
    script.setAttribute('data-karsilas-gtm', GTM_ID);
    var target = document.head || document.documentElement;
    if (target) {
      target.appendChild(script);
      return true;
    }
    window.__karsilasGtmLoaded = false;
    return false;
  }

  window.__karsilasLoadGtmOnce = loadGtmContainerOnce;

  try {
    if (window.localStorage.getItem('karsilas_cookie_consent') === 'accepted') {
      gtag('consent', 'update', {
        analytics_storage: 'granted',
      });
      loadGtmContainerOnce();
    }
  } catch (_e) {}
})();
