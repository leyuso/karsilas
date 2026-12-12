import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { SUPABASE_KEY, SUPABASE_URL } from '../lib/supabase';
import { readSupabaseEnv } from './supabaseClient';

describe('supabaseClient — Direct fallback & env configuration', () => {
  it('uses direct publishable Supabase URL and anon key fallbacks', () => {
    assert.equal(SUPABASE_URL, 'https://fcdexgbbrqczhtwgrnat.supabase.co');
    assert.ok(SUPABASE_KEY.startsWith('sb_publishable_'));
    const cfg = readSupabaseEnv({});
    assert.equal(cfg.isConfigured, true);
    assert.equal(cfg.url, SUPABASE_URL);
  });
});
