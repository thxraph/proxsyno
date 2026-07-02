/**
 * Minimal, dependency-free JPEG EXIF reader — just enough to pull the capture
 * time (`DateTimeOriginal`, tag 0x9003) out of a photo so the gallery can build a
 * date timeline. We deliberately avoid a heavy EXIF library: the only field we
 * need lives at a well-defined place in the APP1/Exif TIFF structure, and reading
 * it by hand is ~100 lines and fully testable.
 *
 * Only JPEG is understood. HEIC/other containers return null and callers fall
 * back to the file mtime. Any malformed input is swallowed and returns null.
 */

// EXIF datetime strings are "YYYY:MM:DD HH:MM:SS" with no timezone, so we
// interpret them in the server's local time (matching how a desktop photo app
// would show the moment the shutter fired).
export function parseExifDateString(s: string): number | null {
  const m = /^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})/.exec(s);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const h = Number(m[4]);
  const mi = Number(m[5]);
  const se = Number(m[6]);
  if (y === 0 || mo === 0 || d === 0) return null; // "0000:00:00 …" = unset
  const t = new Date(y, mo - 1, d, h, mi, se).getTime();
  return Number.isNaN(t) ? null : t;
}

/**
 * Parse `DateTimeOriginal` from a JPEG buffer (the file's leading bytes are
 * enough — the EXIF IFD sits right after SOI). Returns epoch ms, or null when the
 * buffer isn't a JPEG, carries no EXIF, or the tag is missing/unparseable.
 */
export function parseJpegDateTimeOriginal(buf: Buffer): number | null {
  try {
    return parse(buf);
  } catch {
    return null; // any out-of-bounds / malformed read → treat as "no date"
  }
}

function parse(buf: Buffer): number | null {
  // SOI
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;

  // Walk marker segments looking for APP1 (0xFFE1) carrying an "Exif\0\0" header.
  let off = 2;
  while (off + 4 <= buf.length) {
    if (buf[off] !== 0xff) return null; // not aligned on a marker — give up
    const marker = buf[off + 1];
    // SOS (start of scan) / EOI — image data begins, no more metadata segments.
    if (marker === 0xda || marker === 0xd9) return null;
    const segLen = buf.readUInt16BE(off + 2);
    if (segLen < 2) return null;
    const payload = off + 4;
    if (
      marker === 0xe1 &&
      payload + 6 <= buf.length &&
      buf.toString("latin1", payload, payload + 6) === "Exif\0\0"
    ) {
      return parseTiff(buf, payload + 6);
    }
    off += 2 + segLen; // 2 marker bytes + segment (length field includes itself)
  }
  return null;
}

function parseTiff(buf: Buffer, tiff: number): number | null {
  if (tiff + 8 > buf.length) return null;
  const bo = buf.toString("latin1", tiff, tiff + 2);
  const le = bo === "II" ? true : bo === "MM" ? false : null;
  if (le === null) return null;

  const u16 = (o: number): number => (le ? buf.readUInt16LE(o) : buf.readUInt16BE(o));
  const u32 = (o: number): number => (le ? buf.readUInt32LE(o) : buf.readUInt32BE(o));

  if (u16(tiff + 2) !== 0x2a) return null; // TIFF magic (42)
  const ifd0 = tiff + u32(tiff + 4);

  // IFD0 → find the Exif SubIFD pointer (0x8769), then read DateTimeOriginal
  // (0x9003) from it. Fall back to IFD0's DateTime (0x0132) when absent.
  const exifPtr = readIntTag(buf, u16, u32, ifd0, 0x8769);
  if (exifPtr !== null) {
    const dto = readAsciiTag(buf, u16, u32, tiff, tiff + exifPtr, 0x9003);
    if (dto) {
      const t = parseExifDateString(dto);
      if (t !== null) return t;
    }
  }
  const dt = readAsciiTag(buf, u16, u32, tiff, ifd0, 0x0132);
  return dt ? parseExifDateString(dt) : null;
}

// Iterate one IFD's 12-byte entries and invoke `onEntry` for the matching tag.
function eachEntry(
  buf: Buffer,
  u16: (o: number) => number,
  ifd: number,
  tag: number,
  onEntry: (entryOff: number, type: number) => void,
): void {
  if (ifd + 2 > buf.length) return;
  const count = u16(ifd);
  for (let i = 0; i < count; i++) {
    const e = ifd + 2 + i * 12;
    if (e + 12 > buf.length) return;
    if (u16(e) !== tag) continue;
    onEntry(e, u16(e + 2));
    return;
  }
}

// Read a SHORT/LONG-typed tag's scalar value (used for the Exif IFD pointer).
function readIntTag(
  buf: Buffer,
  u16: (o: number) => number,
  u32: (o: number) => number,
  ifd: number,
  tag: number,
): number | null {
  let out: number | null = null;
  eachEntry(buf, u16, ifd, tag, (e, type) => {
    if (type === 4) out = u32(e + 8); // LONG
    else if (type === 3) out = u16(e + 8); // SHORT
  });
  return out;
}

function readAsciiTag(
  buf: Buffer,
  u16: (o: number) => number,
  u32: (o: number) => number,
  tiff: number,
  ifd: number,
  tag: number,
): string | null {
  let out: string | null = null;
  eachEntry(buf, u16, ifd, tag, (e, type) => {
    if (type !== 2) return; // ASCII
    const count = u32(e + 4);
    if (count === 0) return;
    // ≤4 bytes are stored inline in the value field; otherwise it's an offset.
    const valOff = count <= 4 ? e + 8 : tiff + u32(e + 8);
    if (valOff + count > buf.length) return;
    // Strings are NUL-terminated; trim the trailing NUL(s).
    out = buf.toString("latin1", valOff, valOff + count).replace(/\0.*$/, "");
  });
  return out;
}
