import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isValidSupabaseClientEnv } from '../lib/supabase';
import { readSupabaseEnv } from './supabaseClient';

describe('supabaseClient — Strict env-only configuration (no hardcoded keys)', () => {
  it('returns unconfigured when VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY are missing', () => {
    const emptyCfg = readSupabaseEnv({});
    assert.equal(emptyCfg.isConfigured, false);
    assert.equal(emptyCfg.url, null);
    assert.equal(emptyCfg.anonKey, null);

    const urlOnly = readSupabaseEnv({ VITE_SUPABASE_URL: 'https://demo.supabase.co' });
    assert.equal(urlOnly.isConfigured, false);

    const invalidUrl = readSupabaseEnv({
      VITE_SUPABASE_URL: 'not-a-url',
      VITE_SUPABASE_ANON_KEY: 'public-anon-key-value',
    });
    assert.equal(invalidUrl.isConfigured, false);
    assert.equal(isValidSupabaseClientEnv('', 'key'), false);
  });

  it('initializes cleanly when valid VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY are provided', () => {
    const cfg = readSupabaseEnv({
      VITE_SUPABASE_URL: '  https://example-project.supabase.co  ',
      VITE_SUPABASE_ANON_KEY: '  example-anon-key-1234567890  ',
    });
    assert.equal(cfg.isConfigured, true);
    assert.equal(cfg.url, 'https://example-project.supabase.co');
    assert.equal(cfg.anonKey, 'example-anon-key-1234567890');
  });
});
