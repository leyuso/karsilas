export type ThemePreference = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'karsilas_theme_preference_v1';

export const THEME_COLOR_HEX: Record<ResolvedTheme, string> = {
  dark: '#0e0f17',
  light: '#ffffff',
};

export function parseThemePreference(raw: string | null | undefined): ThemePreference {
  if (raw === 'light' || raw === 'dark' || raw === 'system') {
    return raw;
  }
  return 'dark';
}

export function resolveTheme(
  preference: ThemePreference,
  systemPrefersDark: boolean
): ResolvedTheme {
  if (preference === 'light') return 'light';
  if (preference === 'dark') return 'dark';
  return systemPrefersDark ? 'dark' : 'light';
}

export function loadThemePreference(
  storage: Pick<Storage, 'getItem'> | null | undefined =
    typeof window !== 'undefined' ? window.localStorage : null
): ThemePreference {
  try {
    if (!storage) return 'dark';
    return parseThemePreference(storage.getItem(THEME_STORAGE_KEY));
  } catch {
    return 'dark';
  }
}

export function saveThemePreference(
  preference: ThemePreference,
  storage: Pick<Storage, 'setItem'> | null | undefined =
    typeof window !== 'undefined' ? window.localStorage : null
): void {
  try {
    if (!storage) return;
    storage.setItem(THEME_STORAGE_KEY, preference);
  } catch {
    // Ignore storage quota / private browsing errors
  }
}

export function getThemeColorForResolvedTheme(resolved: ResolvedTheme): string {
  return THEME_COLOR_HEX[resolved];
}

export function getAppleStatusBarStyleForResolvedTheme(
  _resolved: ResolvedTheme
): 'default' {
  return 'default';
}

export function detectSystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return true;
  }
  try {
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  } catch {
    return true;
  }
}

export function applyResolvedThemeToDocument(
  resolved: ResolvedTheme,
  doc: Document | null | undefined = typeof document !== 'undefined' ? document : null
): void {
  if (!doc) return;
  const root = doc.documentElement;
  if (resolved === 'dark') {
    root.classList.add('dark');
    root.classList.remove('light');
  } else {
    root.classList.remove('dark');
    root.classList.add('light');
  }
  root.dataset.theme = resolved;
  root.style.colorScheme = resolved;

  const themeColor = getThemeColorForResolvedTheme(resolved);
  root.style.backgroundColor = themeColor;
  if (doc.body) {
    doc.body.style.backgroundColor = themeColor;
  }

  let metaThemeColor = doc.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (!metaThemeColor && doc.head) {
    metaThemeColor = doc.createElement('meta');
    metaThemeColor.name = 'theme-color';
    doc.head.appendChild(metaThemeColor);
  }
  if (metaThemeColor) {
    metaThemeColor.setAttribute('content', themeColor);
  }

  const appleStatusStyle = getAppleStatusBarStyleForResolvedTheme(resolved);
  let metaAppleStatus = doc.querySelector<HTMLMetaElement>(
    'meta[name="apple-mobile-web-app-status-bar-style"]'
  );
  if (!metaAppleStatus && doc.head) {
    metaAppleStatus = doc.createElement('meta');
    metaAppleStatus.name = 'apple-mobile-web-app-status-bar-style';
    doc.head.appendChild(metaAppleStatus);
  }
  if (metaAppleStatus) {
    metaAppleStatus.setAttribute('content', appleStatusStyle);
  }
}
