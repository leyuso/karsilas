import { useCallback, useEffect, useState } from 'react';
import {
  applyResolvedThemeToDocument,
  detectSystemPrefersDark,
  loadThemePreference,
  resolveTheme,
  saveThemePreference,
  type ResolvedTheme,
  type ThemePreference,
} from '../services/themeService';

export function useTheme(): {
  themePreference: ThemePreference;
  resolvedTheme: ResolvedTheme;
  setThemePreference: (next: ThemePreference) => void;
} {
  const [themePreference, setThemePreferenceState] = useState<ThemePreference>(() =>
    loadThemePreference()
  );
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(() =>
    detectSystemPrefersDark()
  );

  const resolvedTheme = resolveTheme(themePreference, systemPrefersDark);

  // Sync DOM root classes & <meta name="theme-color"> whenever resolved theme changes
  useEffect(() => {
    applyResolvedThemeToDocument(resolvedTheme);
  }, [resolvedTheme]);

  // Real-time OS theme listener when 'system' mode is active
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }

    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    setSystemPrefersDark(mediaQuery.matches);

    const handleChange = (event: MediaQueryListEvent) => {
      setSystemPrefersDark(event.matches);
    };

    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', handleChange);
      return () => mediaQuery.removeEventListener('change', handleChange);
    }

    // Legacy iOS Safari fallback
    mediaQuery.addListener(handleChange);
    return () => mediaQuery.removeListener(handleChange);
  }, []);

  const setThemePreference = useCallback((next: ThemePreference) => {
    setThemePreferenceState(next);
    saveThemePreference(next);
  }, []);

  return {
    themePreference,
    resolvedTheme,
    setThemePreference,
  };
}
