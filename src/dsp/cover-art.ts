export interface CoverArtData {
  mime: string;
  data: Uint8Array;
}

function readUint32BE(b: Uint8Array, o: number): number {
  return ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
}

function readUint32LE(b: Uint8Array, o: number): number {
  return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
}

function readUint24BE(b: Uint8Array, o: number): number {
  return ((b[o] << 16) | (b[o + 1] << 8) | b[o + 2]) >>> 0;
}

function readSyncsafe32(b: Uint8Array, o: number): number {
  return (
    ((b[o] & 0x7f) << 21) |
    ((b[o + 1] & 0x7f) << 14) |
    ((b[o + 2] & 0x7f) << 7) |
    (b[o + 3] & 0x7f)
  ) >>> 0;
}

function asciiAt(b: Uint8Array, o: number, len: number): string {
  let s = '';
  const end = Math.min(b.length, o + len);
  for (let i = o; i < end; i++) s += String.fromCharCode(b[i]);
  return s;
}

function normalizeMime(raw: string): string {
  const m = raw.trim().toLowerCase();
  if (!m || m === 'jpg' || m === 'image/jpg') return 'image/jpeg';
  if (m === 'png') return 'image/png';
  if (m === 'webp') return 'image/webp';
  return m.startsWith('image/') ? m : `image/${m}`;
}

function findNullTerminatedEnd(b: Uint8Array, start: number, end: number, isUtf16: boolean): number {
  if (!isUtf16) {
    for (let i = start; i < end; i++) {
      if (b[i] === 0) return i + 1;
    }
    return end;
  }
  for (let i = start; i + 1 < end; i += 2) {
    if (b[i] === 0 && b[i + 1] === 0) return i + 2;
  }
  return end;
}

function parseFlacPictureBlock(block: Uint8Array): CoverArtData | null {
  if (block.length < 32) return null;
  let o = 0;
  // pictureType (4 bytes)
  o += 4;
  const mimeLen = readUint32BE(block, o);
  o += 4;
  if (o + mimeLen + 4 > block.length) return null;
  const mime = normalizeMime(asciiAt(block, o, mimeLen));
  o += mimeLen;
  const descLen = readUint32BE(block, o);
  o += 4 + descLen + 16; // skip description + width/height/depth/colors (16 bytes)
  if (o + 4 > block.length) return null;
  const dataLen = readUint32BE(block, o);
  o += 4;
  if (dataLen === 0 || o + dataLen > block.length) return null;
  return { mime, data: block.slice(o, o + dataLen) };
}

function parseId3v2(b: Uint8Array, offset = 0): CoverArtData | null {
  if (offset + 10 > b.length || asciiAt(b, offset, 3) !== 'ID3') return null;
  const verMajor = b[offset + 3];
  const flags = b[offset + 5];
  const tagSize = readSyncsafe32(b, offset + 6);
  const tagEnd = Math.min(b.length, offset + 10 + tagSize);
  let pos = offset + 10;

  if (verMajor < 2 || verMajor > 4) return null;

  // Skip extended header if present
  if ((flags & 0x40) !== 0 && verMajor >= 3 && pos + 4 <= tagEnd) {
    const extSize = verMajor === 4 ? readSyncsafe32(b, pos) : readUint32BE(b, pos);
    pos += verMajor === 4 ? extSize : extSize + 4;
  }

  let fallback: CoverArtData | null = null;

  if (verMajor === 2) {
    // ID3v2.2: 6-byte frame header (3-char ID + 3-byte size)
    while (pos + 6 <= tagEnd) {
      const id = asciiAt(b, pos, 3);
      if (id === '\0\0\0') break;
      const fSize = readUint24BE(b, pos + 3);
      pos += 6;
      if (fSize <= 0 || pos + fSize > tagEnd) break;
      if (id === 'PIC' && fSize > 6) {
        const enc = b[pos];
        const fmt = asciiAt(b, pos + 1, 3);
        const picType = b[pos + 4];
        const isUtf16 = enc === 1 || enc === 2;
        const imgStart = findNullTerminatedEnd(b, pos + 5, pos + fSize, isUtf16);
        if (imgStart < pos + fSize) {
          const cover: CoverArtData = {
            mime: normalizeMime(fmt),
            data: b.slice(imgStart, pos + fSize),
          };
          if (picType === 0x03) return cover;
          if (!fallback) fallback = cover;
        }
      }
      pos += fSize;
    }
    return fallback;
  }

  // ID3v2.3 / ID3v2.4: 10-byte frame header
  while (pos + 10 <= tagEnd) {
    const id = asciiAt(b, pos, 4);
    if (id === '\0\0\0\0') break;
    let fSize = verMajor === 4 ? readSyncsafe32(b, pos + 4) : readUint32BE(b, pos + 4);
    // Some v2.4 writers mistakenly store non-syncsafe frame sizes
    if (verMajor === 4 && (pos + 10 + fSize > tagEnd || (fSize > 127 && b[pos + 4] === 0 && (b[pos + 7] & 0x80) !== 0))) {
      const alt = readUint32BE(b, pos + 4);
      if (pos + 10 + alt <= tagEnd) fSize = alt;
    }
    const fFlags2 = b[pos + 9];
    pos += 10;
    if (fSize <= 0 || pos + fSize > tagEnd) break;

    if (id === 'APIC' && fSize > 4) {
      let dataOffset = pos;
      // Handle data-length indicator bit in v2.4 (bit 0)
      if (verMajor === 4 && (fFlags2 & 0x01) !== 0) {
        dataOffset += 4;
      }
      if (dataOffset < pos + fSize) {
        const enc = b[dataOffset];
        const mimeStart = dataOffset + 1;
        const mimeEnd = findNullTerminatedEnd(b, mimeStart, pos + fSize, false);
        const mime = normalizeMime(asciiAt(b, mimeStart, Math.max(0, mimeEnd - mimeStart - 1)));
        if (mimeEnd < pos + fSize) {
          const picType = b[mimeEnd];
          const isUtf16 = enc === 1 || enc === 2;
          const imgStart = findNullTerminatedEnd(b, mimeEnd + 1, pos + fSize, isUtf16);
          if (imgStart < pos + fSize) {
            const cover: CoverArtData = {
              mime,
              data: b.slice(imgStart, pos + fSize),
            };
            if (picType === 0x03) return cover;
            if (!fallback) fallback = cover;
          }
        }
      }
    }
    pos += fSize;
  }

  return fallback;
}

function parseFlac(b: Uint8Array): CoverArtData | null {
  if (b.length < 8 || asciiAt(b, 0, 4) !== 'fLaC') return null;
  let pos = 4;
  let fallback: CoverArtData | null = null;
  while (pos + 4 <= b.length) {
    const header = b[pos];
    const isLast = (header & 0x80) !== 0;
    const blockType = header & 0x7f;
    const len = readUint24BE(b, pos + 1);
    pos += 4;
    if (pos + len > b.length) break;
    if (blockType === 6) {
      const picType = len >= 4 ? readUint32BE(b, pos) : 0;
      const parsed = parseFlacPictureBlock(b.subarray(pos, pos + len));
      if (parsed) {
        if (picType === 3) return parsed;
        if (!fallback) fallback = parsed;
      }
    }
    pos += len;
    if (isLast) break;
  }
  return fallback;
}

function decodeBase64ToBytes(b64: string): Uint8Array | null {
  try {
    const clean = b64.replace(/\s+/g, '');
    if (typeof atob === 'function') {
      const bin = atob(clean);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
    // Node fallback (for unit tests)
    if (typeof Buffer !== 'undefined') {
      return new Uint8Array(Buffer.from(clean, 'base64'));
    }
    return null;
  } catch {
    return null;
  }
}

function parseOgg(b: Uint8Array): CoverArtData | null {
  if (b.length < 32 || asciiAt(b, 0, 4) !== 'OggS') return null;
  const searchLimit = Math.min(b.length, 512 * 1024);
  const needle = 'METADATA_BLOCK_PICTURE=';
  const nLen = needle.length;
  for (let i = 0; i + nLen < searchLimit; i++) {
    if (b[i] !== 0x4d /* 'M' */) continue;
    let match = true;
    for (let j = 1; j < nLen; j++) {
      if (b[i + j] !== needle.charCodeAt(j)) {
        match = false;
        break;
      }
    }
    if (!match) continue;
    const valStart = i + nLen;
    // Vorbis comment length sits 4 bytes before `METADATA_BLOCK_PICTURE=`
    let valEnd = Math.min(b.length, valStart + 4 * 1024 * 1024);
    if (i >= 4) {
      const commentLen = readUint32LE(b, i - 4);
      if (commentLen > nLen && i + commentLen <= b.length) {
        valEnd = i + commentLen;
      }
    }
    const b64 = asciiAt(b, valStart, valEnd - valStart).replace(/[^A-Za-z0-9+/=]/g, '');
    const decoded = decodeBase64ToBytes(b64);
    if (decoded) {
      const parsed = parseFlacPictureBlock(decoded);
      if (parsed) return parsed;
    }
  }
  return null;
}

function parseWav(b: Uint8Array): CoverArtData | null {
  if (b.length < 16 || asciiAt(b, 0, 4) !== 'RIFF' || asciiAt(b, 8, 4) !== 'WAVE') return null;
  let pos = 12;
  while (pos + 8 <= b.length) {
    const chunkId = asciiAt(b, pos, 4);
    const chunkSize = readUint32LE(b, pos + 4);
    pos += 8;
    if (pos + chunkSize > b.length) break;
    if (chunkId === 'ID3 ' || chunkId === 'id3 ') {
      const found = parseId3v2(b, pos);
      if (found) return found;
    }
    pos += chunkSize + (chunkSize & 1);
  }
  return null;
}

export function extractCoverArt(bytes: Uint8Array): CoverArtData | null {
  if (bytes.length < 16) return null;
  if (asciiAt(bytes, 0, 3) === 'ID3') return parseId3v2(bytes, 0);
  if (asciiAt(bytes, 0, 4) === 'fLaC') return parseFlac(bytes);
  if (asciiAt(bytes, 0, 4) === 'OggS') return parseOgg(bytes);
  if (asciiAt(bytes, 0, 4) === 'RIFF') return parseWav(bytes);
  return null;
}
