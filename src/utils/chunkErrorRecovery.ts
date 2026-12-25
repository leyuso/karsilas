/**
 * One-shot recovery guard for Vite / browser dynamic-import chunk mismatches after a new deploy.
 * Prevents infinite reload loops via a short-lived `sessionStorage` timestamp gate.
 */

export const CHUNK_RELOAD_GUARD_KEY = 'karsilas_chunk_reload_once_v1';
export const CHUNK_RELOAD_COOLDOWN_MS = 60_000;

interface MinimalStorage {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}

const CHUNK_ERROR_PATTERNS = [
  /failed to fetch dynamically imported module/i,
  /importing a module script failed/i,
  /error loading dynamically imported module/i,
  /chunkloaderror/i,
  /loading chunk [\w-]+ failed/i,
  /loading css chunk [\w-]+ failed/i,
  /unable to preload css/i,
];

export function isDynamicImportChunkError(error: unknown): boolean {
  if (!error) return false;
  if (typeof error === 'string') {
    return CHUNK_ERROR_PATTERNS.some((re) => re.test(error));
  }
  if (typeof error === 'object') {
    const rec = error as { name?: unknown; message?: unknown };
    const text = [rec.name, rec.message]
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      .join(' ');
    if (text) {
      return CHUNK_ERROR_PATTERNS.some((re) => re.test(text));
    }
  }
  return false;
}

export function triggerOneShotChunkReload(
  storage: MinimalStorage | null | undefined,
  reloadFn: () => void,
  nowMs: number = Date.now()
): boolean {
  try {
    if (storage) {
      const prevRaw = storage.getItem(CHUNK_RELOAD_GUARD_KEY);
      if (prevRaw) {
        const prevTs = Number(prevRaw);
        if (Number.isFinite(prevTs) && nowMs - prevTs >= 0 && nowMs - prevTs < CHUNK_RELOAD_COOLDOWN_MS) {
          return false;
        }
      }
      storage.setItem(CHUNK_RELOAD_GUARD_KEY, String(nowMs));
    }
  } catch {
    // If sessionStorage is blocked (e.g. strict privacy mode), avoid blind infinite reloads
    return false;
  }

  reloadFn();
  return true;
}

let recoveryInstalled = false;

export function installChunkMismatchRecovery(): void {
  if (recoveryInstalled || typeof window === 'undefined') return;
  recoveryInstalled = true;

  const attemptReload = () =>
    triggerOneShotChunkReload(
      (() => {
        try {
          return window.sessionStorage;
        } catch {
          return null;
        }
      })(),
      () => window.location.reload()
    );

  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    attemptReload();
  });

  window.addEventListener('unhandledrejection', (event) => {
    if (isDynamicImportChunkError(event.reason)) {
      if (attemptReload()) {
        event.preventDefault();
      }
    }
  });

  window.addEventListener('error', (event) => {
    if (isDynamicImportChunkError(event.error ?? event.message)) {
      attemptReload();
    }
  });
}
