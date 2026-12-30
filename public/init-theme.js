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
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', resolved === 'dark' ? '#0b0d17' : '#ffffff');
    }
    var appleStatusMeta = document.querySelector(
      'meta[name="apple-mobile-web-app-status-bar-style"]'
    );
    if (appleStatusMeta) {
      appleStatusMeta.setAttribute('content', resolved === 'dark' ? 'black' : 'default');
    }
  } catch (_e) {}
})();
