import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { stripImageMetadata } from './stripImageMetadata';

function buildMinimalJpeg(extraSegments: Buffer[] = []): Buffer {
  const soi = Buffer.from([0xff, 0xd8]);
  const app0Payload = Buffer.from([
    0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x01, 0x00, 0x48, 0x00, 0x48, 0x00, 0x00,
  ]);
  const app0 = Buffer.concat([
    Buffer.from([0xff, 0xe0, 0x00, app0Payload.length + 2]),
    app0Payload,
  ]);
  const sosAndEoi = Buffer.from([
    0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x11, 0x22, 0xff, 0xd9,
  ]);
  return Buffer.concat([soi, app0, ...extraSegments, sosAndEoi]);
}

function makeJpegSegment(markerSecondByte: number, payloadText: string): Buffer {
  const payload = Buffer.from(payloadText, 'utf8');
  const len = payload.length + 2;
  return Buffer.concat([
    Buffer.from([0xff, markerSecondByte, (len >> 8) & 0xff, len & 0xff]),
    payload,
  ]);
}

function makePngChunk(type: string, data: Buffer): Buffer {
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4); // structural CRC placeholder
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function buildMinimalPng(extraChunks: Buffer[] = []): Buffer {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = makePngChunk('IHDR', Buffer.alloc(13, 1));
  const idat = makePngChunk('IDAT', Buffer.from([0x78, 0x9c, 0x03, 0x00, 0x00, 0x00, 0x00, 0x01]));
  const iend = makePngChunk('IEND', Buffer.alloc(0));
  return Buffer.concat([sig, ihdr, ...extraChunks, idat, iend]);
}

function makeWebpChunk(fourcc: string, data: Buffer): Buffer {
  const header = Buffer.alloc(8);
  header.write(fourcc, 0, 4, 'ascii');
  header.writeUInt32LE(data.length, 4);
  const pad = data.length % 2 === 1 ? Buffer.from([0x00]) : Buffer.alloc(0);
  return Buffer.concat([header, data, pad]);
}

function buildWebp(chunks: Buffer[]): Buffer {
  const body = Buffer.concat(chunks);
  const header = Buffer.alloc(12);
  header.write('RIFF', 0, 4, 'ascii');
  header.writeUInt32LE(4 + body.length, 4);
  header.write('WEBP', 8, 4, 'ascii');
  return Buffer.concat([header, body]);
}

describe('stripImageMetadata — pure-JS EXIF/GPS/XMP/IPTC stripping', () => {
  it('strips JPEG APP1 (EXIF/XMP), APP13 (IPTC), and COM segments while keeping valid image data', () => {
    const jpegWithMeta = buildMinimalJpeg([
      makeJpegSegment(0xe1, 'Exif\0\0GPS_LAT_41.0082_LNG_28.9784'),
      makeJpegSegment(0xed, 'Photoshop 3.0 IPTC secret'),
      makeJpegSegment(0xfe, 'Camera comment secret'),
    ]);

    const res = stripImageMetadata(jpegWithMeta, 'image/jpeg');
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.strippedSegments, 3);
      assert.equal(res.buffer.includes(Buffer.from('GPS_LAT')), false);
      assert.equal(res.buffer.includes(Buffer.from('IPTC secret')), false);
      assert.equal(res.buffer.includes(Buffer.from('Camera comment')), false);
      assert.equal(res.buffer[0], 0xff);
      assert.equal(res.buffer[1], 0xd8);
      assert.equal(res.buffer[res.buffer.length - 2], 0xff);
      assert.equal(res.buffer[res.buffer.length - 1], 0xd9);
    }
  });

  it('rejects truncated or malformed JPEG buffers', () => {
    const truncated = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
    const res = stripImageMetadata(truncated, 'image/jpeg');
    assert.equal(res.ok, false);
  });

  it('strips PNG eXIf, tEXt, iTXt, and zTXt chunks while preserving IHDR/IDAT/IEND', () => {
    const pngWithMeta = buildMinimalPng([
      makePngChunk('eXIf', Buffer.from('GPS=41.0,28.9')),
      makePngChunk('tEXt', Buffer.from('Author\0SecretName')),
      makePngChunk('iTXt', Buffer.from('XML:com.adobe.xmp\0secret')),
      makePngChunk('zTXt', Buffer.from('Comment\0compressed')),
    ]);

    const res = stripImageMetadata(pngWithMeta, 'image/png');
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.strippedSegments, 4);
      assert.equal(res.buffer.includes(Buffer.from('GPS=41.0')), false);
      assert.equal(res.buffer.includes(Buffer.from('SecretName')), false);
      assert.equal(res.buffer.includes(Buffer.from('IHDR')), true);
      assert.equal(res.buffer.includes(Buffer.from('IDAT')), true);
      assert.equal(res.buffer.includes(Buffer.from('IEND')), true);
    }
  });

  it('strips WebP EXIF and XMP chunks, clears VP8X flags, and updates RIFF length', () => {
    // VP8X flags byte: bit 2 (XMP=0x04) + bit 3 (EXIF=0x08) + bit 4 (Alpha=0x10)
    const vp8xData = Buffer.alloc(10, 0);
    vp8xData[0] = 0x10 | 0x08 | 0x04;
    const webpWithMeta = buildWebp([
      makeWebpChunk('VP8X', vp8xData),
      makeWebpChunk('VP8 ', Buffer.from([0x9d, 0x01, 0x2a, 0x01, 0x00, 0x01, 0x00, 0x00])),
      makeWebpChunk('EXIF', Buffer.from('GPS_EXIF_DATA')),
      makeWebpChunk('XMP ', Buffer.from('<x:xmpmeta>secret</x:xmpmeta>')),
    ]);

    const res = stripImageMetadata(webpWithMeta, 'image/webp');
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.strippedSegments, 2);
      assert.equal(res.buffer.includes(Buffer.from('GPS_EXIF_DATA')), false);
      assert.equal(res.buffer.includes(Buffer.from('xmpmeta')), false);
      // RIFF size field matches output buffer length - 8
      assert.equal(res.buffer.readUInt32LE(4), res.buffer.length - 8);
      // VP8X flags cleared EXIF (0x08) and XMP (0x04) while preserving Alpha (0x10)
      assert.equal(res.buffer[20], 0x10);
    }
  });

  it('rejects unsupported MIME types cleanly', () => {
    const res = stripImageMetadata(Buffer.from('GIF89a'), 'image/gif');
    assert.equal(res.ok, false);
  });
});
