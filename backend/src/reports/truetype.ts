/**
 * Just enough of a TrueType font to embed it in a PDF: which glyph draws each character, how wide
 * each glyph is, and the metrics the PDF font descriptor needs. Used for the Ge'ez script, which
 * the PDF's built-in fonts cannot draw.
 */
export interface TrueTypeFont {
  /** The font file itself, embedded as is. */
  data: Buffer;
  unitsPerEm: number;
  ascent: number;
  descent: number;
  capHeight: number;
  bbox: [number, number, number, number];
  /** Glyph id for a character, or 0 when the font has none. */
  glyphFor(codePoint: number): number;
  /** Advance width of a glyph, in thousandths of the font size (PDF text space). */
  width(glyph: number): number;
}

export function readTrueType(data: Buffer): TrueTypeFont {
  const tables = new Map<string, { offset: number; length: number }>();
  const count = data.readUInt16BE(4);
  for (let i = 0; i < count; i++) {
    const at = 12 + i * 16;
    tables.set(data.toString('latin1', at, at + 4), {
      offset: data.readUInt32BE(at + 8),
      length: data.readUInt32BE(at + 12),
    });
  }
  const table = (tag: string) => {
    const found = tables.get(tag);
    if (!found) throw new Error(`Font has no ${tag} table`);
    return found.offset;
  };

  const head = table('head');
  const unitsPerEm = data.readUInt16BE(head + 18);
  const bbox: [number, number, number, number] = [
    data.readInt16BE(head + 36),
    data.readInt16BE(head + 38),
    data.readInt16BE(head + 40),
    data.readInt16BE(head + 42),
  ];

  const hhea = table('hhea');
  const ascent = data.readInt16BE(hhea + 4);
  const descent = data.readInt16BE(hhea + 6);
  const metricsCount = data.readUInt16BE(hhea + 34);

  const os2 = tables.get('OS/2');
  const capHeight =
    os2 && data.readUInt16BE(os2.offset) >= 2 ? data.readInt16BE(os2.offset + 88) : ascent;

  const hmtx = table('hmtx');
  const lastAdvance = data.readUInt16BE(hmtx + (metricsCount - 1) * 4);
  const advance = (glyph: number) =>
    glyph < metricsCount ? data.readUInt16BE(hmtx + glyph * 4) : lastAdvance;

  // Character to glyph: format 12 (full Unicode) when present, else format 4 (the BMP).
  const cmap = table('cmap');
  const subtables: { format: number; offset: number }[] = [];
  for (let i = 0; i < data.readUInt16BE(cmap + 2); i++) {
    const at = cmap + 4 + i * 8;
    const platform = data.readUInt16BE(at);
    const encoding = data.readUInt16BE(at + 2);
    const offset = cmap + data.readUInt32BE(at + 4);
    if (platform === 3 || platform === 0)
      subtables.push({ format: data.readUInt16BE(offset), offset, ...{ platform, encoding } });
  }
  const map = new Map<number, number>();
  const full = subtables.find((s) => s.format === 12);
  const bmp = subtables.find((s) => s.format === 4);
  if (full) {
    const groups = data.readUInt32BE(full.offset + 12);
    for (let g = 0; g < groups; g++) {
      const at = full.offset + 16 + g * 12;
      const start = data.readUInt32BE(at);
      const end = data.readUInt32BE(at + 4);
      const glyph = data.readUInt32BE(at + 8);
      for (let c = start; c <= end; c++) map.set(c, glyph + (c - start));
    }
  } else if (bmp) {
    const at = bmp.offset;
    const segments = data.readUInt16BE(at + 6) / 2;
    const ends = at + 14;
    const starts = ends + segments * 2 + 2;
    const deltas = starts + segments * 2;
    const ranges = deltas + segments * 2;
    for (let s = 0; s < segments; s++) {
      const end = data.readUInt16BE(ends + s * 2);
      const start = data.readUInt16BE(starts + s * 2);
      const delta = data.readInt16BE(deltas + s * 2);
      const range = data.readUInt16BE(ranges + s * 2);
      for (let c = start; c <= end && c !== 0xffff; c++) {
        let glyph: number;
        if (range === 0) glyph = (c + delta) & 0xffff;
        else {
          const at2 = ranges + s * 2 + range + (c - start) * 2;
          glyph = data.readUInt16BE(at2);
          if (glyph !== 0) glyph = (glyph + delta) & 0xffff;
        }
        if (glyph !== 0) map.set(c, glyph);
      }
    }
  } else {
    throw new Error('Font has no Unicode character map');
  }

  const scale = 1000 / unitsPerEm;
  return {
    data,
    unitsPerEm,
    ascent: Math.round(ascent * scale),
    descent: Math.round(descent * scale),
    capHeight: Math.round(capHeight * scale),
    bbox: bbox.map((v) => Math.round(v * scale)) as [number, number, number, number],
    glyphFor: (codePoint) => map.get(codePoint) ?? 0,
    width: (glyph) => Math.round(advance(glyph) * scale),
  };
}
