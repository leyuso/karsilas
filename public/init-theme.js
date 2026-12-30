(function () {
  try {
    var pref = localStorage.getItem('karsilas_theme_preference_v1');
    var sysDark =
      window.matchMedia &&
      window.matchMedia('(prefers-color-scheme: dark)').matches;
    var resolved =
      pref === 'light'
        ? 'light'
        : pref === 'system'
          ? sysDark
            ? 'dark'
            : 'light'
          : 'dark';
    var root = document.documentElement;
    if (resolved === 'dark') {
      root.classList.add('dark');
      root.classList.remove('light');
    } else {
      root.classList.remove('dark');
      root.classList.add('light');
    }
    root.dataset.theme = resolved;
    root.style.colorScheme = resolved;
    var surfaceColor = resolved === 'dark' ? '#0e0f17' : '#ffffff';
    root.style.backgroundColor = surfaceColor;
    if (document.body) {
      document.body.style.backgroundColor = surfaceColor;
    } else {
      document.addEventListener(
        'DOMContentLoaded',
        function () {
          if (document.body) {
            document.body.style.backgroundColor =
              document.documentElement.dataset.theme === 'dark' ? '#0e0f17' : '#ffffff';
          }
        },
        { once: true }
      );
    }
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', surfaceColor);
    }
    var appleStatusMeta = document.querySelector(
      'meta[name="apple-mobile-web-app-status-bar-style"]'
    );
    if (appleStatusMeta) {
      appleStatusMeta.setAttribute('content', 'default');
    }
  } catch (_e) {}
})();
