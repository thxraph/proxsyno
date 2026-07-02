import { describe, it, expect } from "vitest";
import { parseExifDateString, parseJpegDateTimeOriginal } from "../services/exif.js";

// Build a minimal JPEG carrying an APP1/Exif segment whose only meaningful tag is
// DateTimeOriginal (0x9003) in the Exif SubIFD. Little-endian ("II") TIFF.
//
// TIFF layout (offsets relative to the TIFF header start):
//   0  : "II", magic 42, IFD0 offset = 8
//   8  : IFD0 — 1 entry: ExifIFDPointer (0x8769, LONG) -> 26; next-IFD = 0
//   26 : Exif SubIFD — 1 entry: DateTimeOriginal (0x9003, ASCII[20]) -> 44
//   44 : the 20-byte "YYYY:MM:DD HH:MM:SS\0" string
function buildExifJpeg(dateStr: string): Buffer {
  const tiff = Buffer.alloc(64);
  tiff.write("II", 0, "latin1");
  tiff.writeUInt16LE(0x2a, 2);
  tiff.writeUInt32LE(8, 4); // IFD0 at offset 8

  // IFD0
  tiff.writeUInt16LE(1, 8); // one entry
  tiff.writeUInt16LE(0x8769, 10); // tag: ExifIFDPointer
  tiff.writeUInt16LE(4, 12); // type: LONG
  tiff.writeUInt32LE(1, 14); // count
  tiff.writeUInt32LE(26, 18); // value: Exif SubIFD offset
  tiff.writeUInt32LE(0, 22); // next IFD = none

  // Exif SubIFD at 26 (entry = tag[2] type[2] count[4] value[4])
  tiff.writeUInt16LE(1, 26); // one entry
  tiff.writeUInt16LE(0x9003, 28); // tag: DateTimeOriginal
  tiff.writeUInt16LE(2, 30); // type: ASCII
  tiff.writeUInt32LE(20, 32); // count (19 chars + NUL)
  tiff.writeUInt32LE(44, 36); // value: offset to the string
  tiff.writeUInt32LE(0, 40); // next IFD = none

  // Date string (exactly 20 bytes incl. trailing NUL) at 44
  tiff.write(dateStr, 44, "latin1");
  tiff.writeUInt8(0, 44 + 19);

  const exifHeader = Buffer.from("Exif\0\0", "latin1");
  const app1Payload = Buffer.concat([exifHeader, tiff]);
  const app1Len = app1Payload.length + 2; // length field includes its own 2 bytes

  const app1 = Buffer.alloc(4 + app1Payload.length);
  app1.writeUInt8(0xff, 0);
  app1.writeUInt8(0xe1, 1); // APP1 marker
  app1.writeUInt16BE(app1Len, 2);
  app1Payload.copy(app1, 4);

  const soi = Buffer.from([0xff, 0xd8]);
  return Buffer.concat([soi, app1]);
}

describe("parseExifDateString", () => {
  it("parses an EXIF datetime as local time", () => {
    const t = parseExifDateString("2021:07:15 14:30:00");
    expect(t).toBe(new Date(2021, 6, 15, 14, 30, 0).getTime());
  });

  it("rejects the zeroed 'unset' sentinel", () => {
    expect(parseExifDateString("0000:00:00 00:00:00")).toBeNull();
  });

  it("rejects garbage", () => {
    expect(parseExifDateString("not a date")).toBeNull();
    expect(parseExifDateString("")).toBeNull();
  });
});

describe("parseJpegDateTimeOriginal", () => {
  it("extracts DateTimeOriginal from a crafted JPEG APP1/Exif buffer", () => {
    const jpeg = buildExifJpeg("2019:12:25 08:05:42");
    const t = parseJpegDateTimeOriginal(jpeg);
    expect(t).toBe(new Date(2019, 11, 25, 8, 5, 42).getTime());
  });

  it("returns null for a JPEG with no EXIF segment", () => {
    // SOI + APP0/JFIF-ish filler + EOI, but no APP1.
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xd9]);
    expect(parseJpegDateTimeOriginal(jpeg)).toBeNull();
  });

  it("returns null for non-JPEG / random input", () => {
    expect(parseJpegDateTimeOriginal(Buffer.from("hello world"))).toBeNull();
    expect(parseJpegDateTimeOriginal(Buffer.from([0x89, 0x50, 0x4e, 0x47]))).toBeNull(); // PNG magic
    expect(parseJpegDateTimeOriginal(Buffer.alloc(0))).toBeNull();
  });

  it("does not throw on a truncated Exif segment", () => {
    const full = buildExifJpeg("2020:01:01 00:00:00");
    const truncated = full.subarray(0, 20); // cut mid-TIFF
    expect(parseJpegDateTimeOriginal(truncated)).toBeNull();
  });
});
