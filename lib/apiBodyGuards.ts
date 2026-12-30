/**
 * Shared Content-Type and raw byte-length guards for Vercel JSON API routes.
 * Enforces `application/json` and tight payload byte limits BEFORE `JSON.parse`.
 */

export type ApiHeaderMap = Record<string, string | string[] | undefined> | undefined;

export function readHeaderValue(headers: ApiHeaderMap, name: string): string {
  if (!headers) return '';
  const target = name.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === target) {
      const raw = Array.isArray(value) ? value[0] : value;
      return typeof raw === 'string' ? raw.trim() : '';
    }
  }
  return '';
}

export function isRequestBodyEmpty(body: unknown): boolean {
  if (body === undefined || body === null) return true;
  if (typeof body === 'string') return body.trim().length === 0;
  if (Buffer.isBuffer(body)) return body.byteLength === 0;
  return false;
}

export function validateJsonRequestEnvelope(
  req: { headers?: ApiHeaderMap; body?: unknown },
  options: { maxBytes: number; allowEmptyBody?: boolean }
): { ok: true } | { ok: false; status: 413 | 415; error: string } {
  const { maxBytes, allowEmptyBody = false } = options;

  const contentLengthRaw = readHeaderValue(req.headers, 'content-length');
  if (contentLengthRaw) {
    const parsedLen = Number(contentLengthRaw);
    if (Number.isFinite(parsedLen) && parsedLen > maxBytes) {
      return {
        ok: false,
        status: 413,
        error: 'İstek boyutu izin verilen sınırı aşıyor.',
      };
    }
  }

  const bodyEmpty = isRequestBodyEmpty(req.body);
  const contentType = readHeaderValue(req.headers, 'content-type').toLowerCase();

  if (contentType) {
    const mediaType = contentType.split(';', 1)[0]?.trim() ?? '';
    if (mediaType !== 'application/json') {
      return {
        ok: false,
        status: 415,
        error: 'İstek içeriği application/json formatında olmalıdır.',
      };
    }
  } else if (!(allowEmptyBody && bodyEmpty)) {
    return {
      ok: false,
      status: 415,
      error: 'İstek içeriği application/json formatında olmalıdır.',
    };
  }

  // Fast pre-parse byte size check for string/Buffer bodies
  if (typeof req.body === 'string' && Buffer.byteLength(req.body, 'utf8') > maxBytes) {
    return {
      ok: false,
      status: 413,
      error: 'İstek boyutu izin verilen sınırı aşıyor.',
    };
  }
  if (Buffer.isBuffer(req.body) && req.body.byteLength > maxBytes) {
    return {
      ok: false,
      status: 413,
      error: 'İstek boyutu izin verilen sınırı aşıyor.',
    };
  }

  return { ok: true };
}

export function parseBoundedJsonBody(
  body: unknown,
  options: { maxBytes: number; allowEmptyBody?: boolean }
):
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; status: 400 | 413; error: string } {
  const { maxBytes, allowEmptyBody = false } = options;

  if (body === undefined || body === null) {
    return allowEmptyBody
      ? { ok: true, data: {} }
      : { ok: false, status: 400, error: 'Geçersiz istek gövdesi.' };
  }

  if (typeof body === 'string') {
    if (body.trim().length === 0) {
      return allowEmptyBody
        ? { ok: true, data: {} }
        : { ok: false, status: 400, error: 'Geçersiz istek gövdesi.' };
    }
    if (Buffer.byteLength(body, 'utf8') > maxBytes) {
      return { ok: false, status: 413, error: 'İstek boyutu izin verilen sınırı aşıyor.' };
    }
    try {
      const parsed: unknown = JSON.parse(body);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return { ok: true, data: parsed as Record<string, unknown> };
      }
      return { ok: false, status: 400, error: 'Geçersiz JSON istek gövdesi.' };
    } catch {
      return { ok: false, status: 400, error: 'Geçersiz JSON istek gövdesi.' };
    }
  }

  if (Buffer.isBuffer(body)) {
    if (body.byteLength === 0) {
      return allowEmptyBody
        ? { ok: true, data: {} }
        : { ok: false, status: 400, error: 'Geçersiz istek gövdesi.' };
    }
    if (body.byteLength > maxBytes) {
      return { ok: false, status: 413, error: 'İstek boyutu izin verilen sınırı aşıyor.' };
    }
    try {
      const parsed: unknown = JSON.parse(body.toString('utf8'));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return { ok: true, data: parsed as Record<string, unknown> };
      }
      return { ok: false, status: 400, error: 'Geçersiz JSON istek gövdesi.' };
    } catch {
      return { ok: false, status: 400, error: 'Geçersiz JSON istek gövdesi.' };
    }
  }

  if (typeof body === 'object' && !Array.isArray(body)) {
    try {
      const serializedBytes = Buffer.byteLength(JSON.stringify(body), 'utf8');
      if (serializedBytes > maxBytes) {
        return { ok: false, status: 413, error: 'İstek boyutu izin verilen sınırı aşıyor.' };
      }
    } catch {
      return { ok: false, status: 400, error: 'Geçersiz JSON istek gövdesi.' };
    }
    return { ok: true, data: body as Record<string, unknown> };
  }

  return { ok: false, status: 400, error: 'Geçersiz JSON istek gövdesi.' };
}
