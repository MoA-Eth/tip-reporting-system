import { readFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';
import { readTrueType, type TrueTypeFont } from './truetype.js';

/** A report: a title, a few heading lines, then a table. */
export interface ReportDocument {
  title: string;
  heading: string[];
  columns: string[];
  rows: (string | number)[][];
  /**
   * A column of long free text (the description): a wide, wrapping column in Excel, and in the
   * PDF printed in full under each row rather than in the table.
   */
  detailColumn?: number;
}

/** "A", "B", ... "Z", "AA": a spreadsheet column letter. */
const columnLetter = (index: number): string =>
  (index >= 26 ? columnLetter(Math.floor(index / 26) - 1) : '') +
  String.fromCharCode(65 + (index % 26));

/** Drops characters XML 1.0 does not allow: controls other than tab, line feed and return. */
function withoutControls(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0x20 || code === 0x09 || code === 0x0a || code === 0x0d) out += text[i];
  }
  return out;
}

const xml = (text: string) =>
  withoutControls(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

/** A spreadsheet cell; text that looks like a formula stays text (inline strings never run). */
const cell = (ref: string, value: string | number, style = 0) =>
  typeof value === 'number'
    ? `<c r="${ref}" s="${style}"><v>${value}</v></c>`
    : `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${xml(value)}</t></is></c>`;

/**
 * The report as an Excel workbook (.xlsx): one sheet with the title and heading lines on top, then
 * the table with a bold header row. Written by hand (an .xlsx file is a zip of a few XML files)
 * so no spreadsheet library is needed.
 */
export function toXlsx(doc: ReportDocument): Buffer {
  const line = (r: number, values: (string | number)[], style = 0) =>
    `<row r="${r}">${values.map((v, c) => cell(`${columnLetter(c)}${r}`, v, style)).join('')}</row>`;
  const top = [doc.title, ...doc.heading];
  const headerRow = top.length + 2;
  const rows = [
    ...top.map((text, i) => line(i + 1, [text], i === 0 ? 1 : 0)),
    line(headerRow, doc.columns, 1),
    // Data cells sit at the top of their row; the long text column wraps (styles 2 and 3).
    ...doc.rows.map((values, i) => {
      const r = headerRow + 1 + i;
      const cells = values.map((v, c) =>
        cell(`${columnLetter(c)}${r}`, v, c === doc.detailColumn ? 3 : 2),
      );
      return `<row r="${r}">${cells.join('')}</row>`;
    }),
  ];
  // Wide enough for the longest entry in each column, within reason; the long text column wide.
  const widths = doc.columns.map((name, c) =>
    c === doc.detailColumn
      ? 90
      : Math.min(
          48,
          Math.max(10, name.length, ...doc.rows.map((r) => String(r[c] ?? '').length)) + 2,
        ),
  );
  const cols = widths
    .map((w, c) => `<col min="${c + 1}" max="${c + 1}" width="${w}" customWidth="1"/>`)
    .join('');
  const files: [string, string][] = [
    [
      '[Content_Types].xml',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
        '</Types>',
    ],
    [
      '_rels/.rels',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
        '</Relationships>',
    ],
    [
      'xl/workbook.xml',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
        `<sheets><sheet name="${xml(doc.title.slice(0, 31))}" sheetId="1" r:id="rId1"/></sheets>` +
        '</workbook>',
    ],
    [
      'xl/_rels/workbook.xml.rels',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
        '</Relationships>',
    ],
    [
      'xl/styles.xml',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
        '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
        '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
        '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
        '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
        '<cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
        '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
        '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top"/></xf>' +
        '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>' +
        '</cellXfs>' +
        '</styleSheet>',
    ],
    [
      'xl/worksheets/sheet1.xml',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
        // The header row stays in view while scrolling.
        `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${headerRow}" topLeftCell="A${headerRow + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` +
        `<cols>${cols}</cols>` +
        `<sheetData>${rows.join('')}</sheetData>` +
        '</worksheet>',
    ],
  ];
  return zip(files.map(([name, text]) => [name, Buffer.from(text, 'utf8')]));
}

/** A zip archive with the files stored uncompressed (enough for a small workbook). */
function zip(files: [string, Buffer][]): Buffer {
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  // 1 January 2026, 00:00, in MS-DOS format: a fixed date keeps identical reports identical.
  const dosTime = 0;
  const dosDate = ((2026 - 1980) << 9) | (1 << 5) | 1;
  for (const [name, data] of files) {
    const fileName = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(0x0800, 6); // file names are UTF-8
    header.writeUInt16LE(0, 8); // stored
    header.writeUInt16LE(dosTime, 10);
    header.writeUInt16LE(dosDate, 12);
    header.writeUInt32LE(crc, 14);
    header.writeUInt32LE(data.length, 18);
    header.writeUInt32LE(data.length, 22);
    header.writeUInt16LE(fileName.length, 26);
    header.writeUInt16LE(0, 28);
    local.push(header, fileName, data);

    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt16LE(20, 6);
    entry.writeUInt16LE(0x0800, 8);
    entry.writeUInt16LE(0, 10);
    entry.writeUInt16LE(dosTime, 12);
    entry.writeUInt16LE(dosDate, 14);
    entry.writeUInt32LE(crc, 16);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt32LE(data.length, 24);
    entry.writeUInt16LE(fileName.length, 28);
    entry.writeUInt32LE(offset, 42);
    central.push(entry, fileName);
    offset += header.length + fileName.length + data.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, directory, end]);
}

/** Helvetica advance widths (thousandths of the font size) for the printable ASCII characters. */
const HELVETICA = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556,
  556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667,
  611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667,
  667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500,
  222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

/** The characters Windows-1252 (the built-in fonts' encoding) puts at 0x80 to 0x9F. */
const WIN_ANSI_EXTRA = new Map(
  [...'€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ']
    .map((char, i) => [char.codePointAt(0)!, 0x80 + i] as const)
    .filter(([code, byte]) => code !== byte),
);

/** The byte Helvetica draws a character with, or undefined when it has none. */
function winAnsi(code: number): number | undefined {
  if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff)) return code;
  return WIN_ANSI_EXTRA.get(code);
}

/** Noto Sans Ethiopic, for Amharic and the other Ge'ez-script languages; read once, when needed. */
let ethiopic: TrueTypeFont | undefined;
const ethiopicFont = () =>
  (ethiopic ??= readTrueType(
    readFileSync(new URL('../../assets/fonts/NotoSansEthiopic-Regular.ttf', import.meta.url)),
  ));

type Font = 'F1' | 'F2';

/** A stretch of text in one font: Helvetica (regular or bold) or the Ethiopic font (F3). */
interface Run {
  font: Font | 'F3';
  /** Latin-1 bytes for Helvetica, glyph ids for the Ethiopic font. */
  codes: number[];
  width: number;
}

/**
 * Lays text out for the PDF: Latin characters in Helvetica, Ge'ez in the embedded Ethiopic font,
 * anything neither has as "?". Remembers the Ethiopic glyphs used, for the font's width and
 * character tables.
 */
class PdfText {
  readonly used = new Map<number, number>();

  runs(text: string, font: Font, size: number): Run[] {
    const runs: Run[] = [];
    for (const char of text.normalize('NFC')) {
      const code = char.codePointAt(0)!;
      if (code < 0x20) continue;
      let next: Run;
      const byte = winAnsi(code);
      const glyph = byte === undefined && code >= 0x1200 ? ethiopicFont().glyphFor(code) : 0;
      if (byte !== undefined) {
        const base = byte <= 0x7e ? HELVETICA[byte - 0x20] : 556;
        next = { font, codes: [byte], width: (base * (font === 'F2' ? 1.05 : 1) * size) / 1000 };
      } else if (glyph) {
        this.used.set(glyph, code);
        next = { font: 'F3', codes: [glyph], width: (ethiopicFont().width(glyph) * size) / 1000 };
      } else {
        next = { font, codes: [0x3f], width: (556 * size) / 1000 };
      }
      const last = runs.at(-1);
      if (last?.font === next.font) {
        last.codes.push(...next.codes);
        last.width += next.width;
      } else runs.push(next);
    }
    return runs;
  }

  width(text: string, font: Font, size: number): number {
    return this.runs(text, font, size).reduce((sum, run) => sum + run.width, 0);
  }

  /** Content-stream operators drawing the text with its left end at x, baseline at y. */
  draw(text: string, font: Font, size: number, x: number, y: number): string {
    const parts = this.runs(text, font, size).map((run) => {
      const shown =
        run.font === 'F3'
          ? `<${run.codes.map((g) => g.toString(16).padStart(4, '0')).join('')}>`
          : `(${String.fromCharCode(...run.codes).replace(/[\\()]/g, '\\$&')})`;
      return `/${run.font} ${size} Tf ${shown} Tj`;
    });
    return parts.length ? `BT ${x.toFixed(1)} ${y.toFixed(1)} Td ${parts.join(' ')} ET` : '';
  }

  /** The longest start of the text that fits the width, with "..." when cut. */
  clip(text: string, font: Font, size: number, width: number): string {
    if (this.width(text, font, size) <= width) return text;
    const chars = [...text];
    while (chars.length && this.width(`${chars.join('')}...`, font, size) > width) chars.pop();
    return `${chars.join('')}...`;
  }

  /** The text broken into lines that fit the width: at spaces, and inside words too long. */
  wrap(text: string, font: Font, size: number, width: number): string[] {
    const lines: string[] = [];
    for (const paragraph of text.replace(/\r\n?/g, '\n').split('\n')) {
      let line = '';
      for (const word of paragraph.split(/[ \t]+/).filter(Boolean)) {
        const joined = line ? `${line} ${word}` : word;
        if (this.width(joined, font, size) <= width) {
          line = joined;
          continue;
        }
        if (line) lines.push(line);
        line = '';
        for (const char of word) {
          if (line && this.width(line + char, font, size) > width) {
            lines.push(line);
            line = '';
          }
          line += char;
        }
      }
      if (line) lines.push(line);
    }
    return lines;
  }
}

/**
 * The report as a landscape A4 PDF: the title and heading lines, then the table, over as many
 * pages as it needs, with the header row repeated on each. A long text column (the description)
 * is printed in full under each row. Written by hand with the built-in Helvetica font, plus Noto
 * Sans Ethiopic embedded for Ge'ez text, so no PDF library is needed.
 */
export function toPdf(doc: ReportDocument): Buffer {
  const WIDTH = 842;
  const HEIGHT = 595;
  const LEFT = 36;
  const RIGHT = WIDTH - 36;
  const BOTTOM = 40;
  const ROW = 15;
  const SIZE = 8.5;
  const DETAIL_SIZE = 9;
  const DETAIL_LINE = 12.5;
  const pdf = new PdfText();
  const tableColumns = doc.columns.map((_, c) => c).filter((c) => c !== doc.detailColumn);
  // Column widths in points, shared out by how long each column's entries are.
  const weights = tableColumns.map((c) =>
    Math.min(40, Math.max(doc.columns[c].length, ...doc.rows.map((r) => String(r[c] ?? '').length), 6)),
  );
  const total = weights.reduce((sum, w) => sum + w, 0);
  const xs: number[] = [];
  weights.reduce((x, w) => (xs.push(x), x + ((RIGHT - LEFT) * w) / total), LEFT);
  const room = (i: number) => (i + 1 < xs.length ? xs[i + 1] : RIGHT) - xs[i] - 6;

  const pages: string[][] = [];
  let lines: string[] = [];
  let y = HEIGHT - 44;
  const text = (font: Font, size: number, x: number, at: number, value: string) =>
    lines.push(pdf.draw(value, font, size, x, at));
  const header = () => {
    tableColumns.forEach((c, i) =>
      text('F2', SIZE, xs[i], y, pdf.clip(doc.columns[c], 'F2', SIZE, room(i))),
    );
    lines.push(`0.6 w ${LEFT} ${y - 5} m ${RIGHT} ${y - 5} l S`);
    y -= ROW + 2;
  };
  const newPage = () => {
    pages.push(lines);
    lines = [];
    y = HEIGHT - 44;
    header();
  };

  text('F2', 16, LEFT, y, doc.title);
  y -= 22;
  for (const line of doc.heading) {
    text('F1', 10, LEFT, y, pdf.clip(line, 'F1', 10, RIGHT - LEFT));
    y -= 14;
  }
  y -= 10;
  header();
  doc.rows.forEach((row, r) => {
    const detail =
      doc.detailColumn === undefined
        ? []
        : pdf.wrap(String(row[doc.detailColumn] ?? ''), 'F1', DETAIL_SIZE, RIGHT - LEFT - 12);
    // The row and the start of its description stay together.
    if (y - (detail.length ? DETAIL_LINE : 0) < BOTTOM) newPage();
    tableColumns.forEach((c, i) =>
      text('F1', SIZE, xs[i], y, pdf.clip(String(row[c] ?? ''), 'F1', SIZE, room(i))),
    );
    y -= detail.length ? DETAIL_LINE + 1 : ROW;
    for (const line of detail) {
      if (y < BOTTOM) newPage();
      lines.push('0.2 g');
      text('F1', DETAIL_SIZE, LEFT + 12, y, line);
      lines.push('0 g');
      y -= DETAIL_LINE;
    }
    if (detail.length && r < doc.rows.length - 1) {
      // A light rule between cases.
      lines.push(`0.8 G 0.4 w ${LEFT} ${y + 5} m ${RIGHT} ${y + 5} l S 0 G`);
      y -= 8;
    }
  });
  if (doc.rows.length === 0)
    text('F1', 10, LEFT, y, 'No cases match this period and these filters.');
  pages.push(lines);

  // Objects: 1 catalog, 2 page list, 3 and 4 fonts, 5 to 9 the Ethiopic font (when used: its
  // Type0 font, CID font, descriptor, file and character map), then a page and its content each.
  const font = pdf.used.size > 0 ? ethiopicFont() : undefined;
  const first = font ? 10 : 5;
  const pageIds = pages.map((_, i) => first + i * 2);
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
  ];
  if (font) {
    const glyphs = [...pdf.used.keys()].sort((a, b) => a - b);
    const widths = glyphs.map((g) => `${g} [${Math.round(font.width(g))}]`).join(' ');
    const hex = (n: number) => n.toString(16).padStart(4, '0');
    const utf16 = (code: number) => {
      const char = String.fromCodePoint(code);
      return Array.from({ length: char.length }, (_, i) => hex(char.charCodeAt(i))).join('');
    };
    const mappings: string[] = [];
    for (let i = 0; i < glyphs.length; i += 100) {
      const block = glyphs.slice(i, i + 100);
      mappings.push(
        `${block.length} beginbfchar\n${block.map((g) => `<${hex(g)}> <${utf16(pdf.used.get(g)!)}>`).join('\n')}\nendbfchar`,
      );
    }
    const cmap =
      '/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n' +
      '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n' +
      '/CMapName /Adobe-Identity-UCS def\n/CMapType 2 def\n' +
      '1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n' +
      `${mappings.join('\n')}\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend`;
    const file = deflateSync(font.data);
    objects.push(
      '<< /Type /Font /Subtype /Type0 /BaseFont /NotoSansEthiopic /Encoding /Identity-H ' +
        '/DescendantFonts [6 0 R] /ToUnicode 9 0 R >>',
      '<< /Type /Font /Subtype /CIDFontType2 /BaseFont /NotoSansEthiopic ' +
        '/CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> ' +
        `/FontDescriptor 7 0 R /CIDToGIDMap /Identity /DW 1000 /W [${widths}] >>`,
      '<< /Type /FontDescriptor /FontName /NotoSansEthiopic /Flags 32 ' +
        `/FontBBox [${font.bbox.map(Math.round).join(' ')}] /ItalicAngle 0 ` +
        `/Ascent ${Math.round(font.ascent)} /Descent ${Math.round(font.descent)} ` +
        `/CapHeight ${Math.round(font.capHeight)} /StemV 80 /FontFile2 8 0 R >>`,
      `<< /Length ${file.length} /Length1 ${font.data.length} /Filter /FlateDecode >>\nstream\n` +
        `${file.toString('latin1')}\nendstream`,
      `<< /Length ${Buffer.byteLength(cmap, 'latin1')} >>\nstream\n${cmap}\nendstream`,
    );
  }
  const fonts = `/F1 3 0 R /F2 4 0 R${font ? ' /F3 5 0 R' : ''}`;
  pages.forEach((page, i) => {
    const footer = pdf.draw(`Page ${i + 1} of ${pages.length}`, 'F1', 8, RIGHT - 60, 20);
    const content = [...page, footer].join('\n');
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${WIDTH} ${HEIGHT}] ` +
        `/Resources << /Font << ${fonts} >> >> /Contents ${pageIds[i] + 1} 0 R >>`,
      `<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`,
    );
  });
  let body = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const offsets: number[] = [];
  objects.forEach((object, i) => {
    offsets.push(Buffer.byteLength(body, 'latin1'));
    body += `${i + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(body, 'latin1');
  body +=
    `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` +
    offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('') +
    `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
}
