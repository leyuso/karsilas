/**
 * Pure-JS binary metadata stripper for JPEG, PNG, and WebP images.
 * Removes EXIF/GPS/XMP/IPTC/comment segments & chunks server-side before
 * storing user-uploaded photos in public Storage buckets, and rejects
 * unsupported, truncated, or structurally invalid images cleanly.
 */

export type StrippableImageMime = 'image/jpeg' | 'image/png' | 'image/webp';

export type StripImageMetadataResult =
  | { ok: true; buffer: Buffer; strippedSegments: number }
  | { ok: false; reason: string };

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_METADATA_CHUNKS = new Set(['eXIf', 'tEXt', 'iTXt', 'zTXt']);

// JPEG APP1 (EXIF/XMP), APP13 (IPTC/Photoshop), COM (comment)
const JPEG_STRIPPED_MARKERS = new Set([0xe1, 0xed, 0xfe]);

function isAsciiChunkType(buf: Buffer, offset: number): boolean {
  for (let i = 0; i < 4; i += 1) {
    const b = buf[offset + i];
    const isUpper = b >= 0x41 && b <= 0x5a;
    const isLower = b >= 0x61 && b <= 0x7a;
    if (!isUpper && !isLower) return false;
  }
  return true;
}

function stripJpegMetadata(buf: Buffer): StripImageMetadataResult {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) {
    return { ok: false, reason: 'invalid_jpeg_soi' };
  }

  const parts: Buffer[] = [buf.subarray(0, 2)];
  let pos = 2;
  let strippedSegments = 0;
  let foundSos = false;
  let foundEoi = false;

  while (pos < buf.length) {
    if (buf[pos] !== 0xff) {
      return { ok: false, reason: 'invalid_jpeg_marker_alignment' };
    }
    // Skip 0xFF fill bytes allowed by ITU-T T.81
    while (pos < buf.length && buf[pos] === 0xff) {
      pos += 1;
    }
    if (pos >= buf.length) {
      return { ok: false, reason: 'truncated_jpeg_marker' };
    }

    const marker = buf[pos];
    pos += 1;

    if (marker === 0xd9) {
      // EOI
      parts.push(Buffer.from([0xff, 0xd9]));
      foundEoi = true;
      break;
    }

    if (marker === 0x00 || marker === 0xd8) {
      return { ok: false, reason: 'invalid_jpeg_marker' };
    }

    // Standalone markers without length field (TEM 0x01, RST0..RST7 0xD0..0xD7)
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      parts.push(Buffer.from([0xff, marker]));
      continue;
    }

    if (pos + 2 > buf.length) {
      return { ok: false, reason: 'truncated_jpeg_segment_length' };
    }

    const segLen = buf.readUInt16BE(pos);
    if (segLen < 2 || pos + segLen > buf.length) {
      return { ok: false, reason: 'invalid_jpeg_segment_length' };
    }

    if (marker === 0xda) {
      // Start of Scan (SOS) followed by entropy-coded data
      foundSos = true;
      parts.push(Buffer.from([0xff, 0xda]), buf.subarray(pos, pos + segLen));
      pos += segLen;

      const scanStart = pos;
      let nextMarkerOffset = -1;

      while (pos < buf.length) {
        if (buf[pos] !== 0xff) {
          pos += 1;
          continue;
        }
        const markerStart = pos;
        while (pos < buf.length && buf[pos] === 0xff) {
          pos += 1;
        }
        if (pos >= buf.length) {
          return { ok: false, reason: 'truncated_jpeg_scan' };
        }
        const nextByte = buf[pos];
        if (nextByte === 0x00 || (nextByte >= 0xd0 && nextByte <= 0xd7)) {
          // Byte stuffing (0xFF 0x00) or Restart marker inside scan
          pos += 1;
          continue;
        }
        nextMarkerOffset = markerStart;
        break;
      }

      if (nextMarkerOffset === -1) {
        return { ok: false, reason: 'unterminated_jpeg_scan' };
      }

      if (nextMarkerOffset > scanStart) {
        parts.push(buf.subarray(scanStart, nextMarkerOffset));
      }
      pos = nextMarkerOffset;
      continue;
    }

    if (JPEG_STRIPPED_MARKERS.has(marker)) {
      strippedSegments += 1;
    } else {
      parts.push(Buffer.from([0xff, marker]), buf.subarray(pos, pos + segLen));
    }

    pos += segLen;
  }

  if (!foundEoi || !foundSos) {
    return { ok: false, reason: 'incomplete_jpeg_stream' };
  }

  return { ok: true, buffer: Buffer.concat(parts), strippedSegments };
}

function stripPngMetadata(buf: Buffer): StripImageMetadataResult {
  if (buf.length < 8 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return { ok: false, reason: 'invalid_png_signature' };
  }

  const parts: Buffer[] = [buf.subarray(0, 8)];
  let pos = 8;
  let strippedSegments = 0;
  let foundIhdr = false;
  let foundIdat = false;
  let foundIend = false;

  while (pos < buf.length) {
    if (pos + 12 > buf.length) {
      return { ok: false, reason: 'truncated_png_chunk_header' };
    }

    const chunkLen = buf.readUInt32BE(pos);
    if (chunkLen > 0x7fffffff || pos + 12 + chunkLen > buf.length) {
      return { ok: false, reason: 'invalid_png_chunk_length' };
    }

    if (!isAsciiChunkType(buf, pos + 4)) {
      return { ok: false, reason: 'invalid_png_chunk_type' };
    }

    const chunkType = buf.toString('ascii', pos + 4, pos + 8);
    const chunkTotalLen = 12 + chunkLen;

    if (chunkType === 'IHDR') {
      if (pos !== 8 || chunkLen !== 13) {
        return { ok: false, reason: 'invalid_png_ihdr' };
      }
      foundIhdr = true;
    } else if (!foundIhdr) {
      return { ok: false, reason: 'missing_png_ihdr_first' };
    }

    if (chunkType === 'IDAT') {
      foundIdat = true;
    }

    if (PNG_METADATA_CHUNKS.has(chunkType)) {
      strippedSegments += 1;
    } else {
      parts.push(buf.subarray(pos, pos + chunkTotalLen));
    }

    pos += chunkTotalLen;

    if (chunkType === 'IEND') {
      if (chunkLen !== 0) {
        return { ok: false, reason: 'invalid_png_iend' };
      }
      foundIend = true;
      break;
    }
  }

  if (!foundIhdr || !foundIdat || !foundIend) {
    return { ok: false, reason: 'incomplete_png_stream' };
  }

  return { ok: true, buffer: Buffer.concat(parts), strippedSegments };
}

function stripWebpMetadata(buf: Buffer): StripImageMetadataResult {
  if (
    buf.length < 12 ||
    buf.toString('ascii', 0, 4) !== 'RIFF' ||
    buf.toString('ascii', 8, 12) !== 'WEBP'
  ) {
    return { ok: false, reason: 'invalid_webp_header' };
  }

  const declaredRiffSize = buf.readUInt32LE(4);
  if (declaredRiffSize < 4 || 8 + declaredRiffSize > buf.length) {
    return { ok: false, reason: 'invalid_webp_riff_size' };
  }

  const end = 8 + declaredRiffSize;
  let pos = 12;
  let strippedSegments = 0;
  let hasImageData = false;
  const keptChunks: Buffer[] = [];

  while (pos < end) {
    if (pos + 8 > end) {
      return { ok: false, reason: 'truncated_webp_chunk_header' };
    }

    const fourCC = buf.toString('ascii', pos, pos + 4);
    const chunkSize = buf.readUInt32LE(pos + 4);
    const pad = chunkSize & 1;
    const chunkDataEnd = pos + 8 + chunkSize;
    if (chunkDataEnd > end) {
      return { ok: false, reason: 'truncated_webp_chunk_payload' };
    }
    const nextPos = chunkDataEnd + pad;
    if (nextPos > buf.length) {
      return { ok: false, reason: 'truncated_webp_chunk_padding' };
    }

    if (fourCC === 'EXIF' || fourCC === 'XMP ' || fourCC === 'XMP\0') {
      strippedSegments += 1;
    } else if (fourCC === 'VP8X') {
      if (chunkSize < 10) {
        return { ok: false, reason: 'invalid_webp_vp8x' };
      }
      const chunkCopy = Buffer.from(buf.subarray(pos, chunkDataEnd));
      // Clear EXIF (bit 3 = 0x08) and XMP (bit 2 = 0x04) feature flags in VP8X header
      chunkCopy[8] = chunkCopy[8] & ~(0x08 | 0x04);
      keptChunks.push(chunkCopy);
      if (pad === 1) keptChunks.push(Buffer.from([0x00]));
    } else {
      if (fourCC === 'VP8 ' || fourCC === 'VP8L' || fourCC === 'ANMF') {
        hasImageData = true;
      }
      keptChunks.push(buf.subarray(pos, chunkDataEnd));
      if (pad === 1) keptChunks.push(Buffer.from([0x00]));
    }

    pos = nextPos;
  }

  if (!hasImageData) {
    return { ok: false, reason: 'missing_webp_image_data' };
  }

  let payloadBytes = 4; // 'WEBP'
  for (const chunk of keptChunks) {
    payloadBytes += chunk.length;
  }

  const header = Buffer.alloc(12);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(payloadBytes, 4);
  header.write('WEBP', 8, 'ascii');

  return {
    ok: true,
    buffer: Buffer.concat([header, ...keptChunks]),
    strippedSegments,
  };
}

export function stripImageMetadata(
  buf: Buffer,
  mimeType: string
): StripImageMetadataResult {
  if (!Buffer.isBuffer(buf) || buf.length === 0) {
    return { ok: false, reason: 'empty_buffer' };
  }

  switch (mimeType) {
    case 'image/jpeg':
      return stripJpegMetadata(buf);
    case 'image/png':
      return stripPngMetadata(buf);
    case 'image/webp':
      return stripWebpMetadata(buf);
    default:
      return { ok: false, reason: 'unsupported_mime_type' };
  }
}
