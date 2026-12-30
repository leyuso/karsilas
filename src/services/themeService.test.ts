import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  THEME_COLOR_HEX,
  THEME_STORAGE_KEY,
  getAppleStatusBarStyleForResolvedTheme,
  getThemeColorForResolvedTheme,
  loadThemePreference,
  parseThemePreference,
  resolveTheme,
  saveThemePreference,
} from './themeService';

describe('themeService — Light, Dark, and System theme persistence & resolution', () => {
  test('defaults to dark when storage is empty or invalid', () => {
    assert.equal(parseThemePreference(null), 'dark');
    assert.equal(parseThemePreference(undefined), 'dark');
    assert.equal(parseThemePreference('neon'), 'dark');
    assert.equal(parseThemePreference('light'), 'light');
    assert.equal(parseThemePreference('dark'), 'dark');
    assert.equal(parseThemePreference('system'), 'system');
  });

  test('resolves explicit preferences and tracks system dark/light preference accurately', () => {
    assert.equal(resolveTheme('dark', false), 'dark');
    assert.equal(resolveTheme('dark', true), 'dark');
    assert.equal(resolveTheme('light', true), 'light');
    assert.equal(resolveTheme('light', false), 'light');
    assert.equal(resolveTheme('system', true), 'dark');
    assert.equal(resolveTheme('system', false), 'light');
  });

  test('persists and restores theme preference via localStorage cleanly', () => {
    const store = new Map<string, string>();
    const mockStorage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, val: string) => {
        store.set(key, val);
      },
    };

    assert.equal(loadThemePreference(mockStorage), 'dark');

    saveThemePreference('light', mockStorage);
    assert.equal(store.get(THEME_STORAGE_KEY), 'light');
    assert.equal(loadThemePreference(mockStorage), 'light');

    saveThemePreference('system', mockStorage);
    assert.equal(loadThemePreference(mockStorage), 'system');
  });

  test('maps resolved theme to exact solid status bar theme-color and adaptive default iOS style', () => {
    assert.equal(getThemeColorForResolvedTheme('dark'), THEME_COLOR_HEX.dark);
    assert.equal(getThemeColorForResolvedTheme('light'), THEME_COLOR_HEX.light);
    assert.equal(THEME_COLOR_HEX.dark, '#0e0f17');
    assert.equal(THEME_COLOR_HEX.light, '#ffffff');
    assert.equal(getAppleStatusBarStyleForResolvedTheme('dark'), 'default');
    assert.equal(getAppleStatusBarStyleForResolvedTheme('light'), 'default');
  });
});
