// Minimal, dependency-free .xlsx reader for the BioMatch template.
// An .xlsx file is a zip of XML files; modern browsers (and Node 18+) can inflate zip
// entries with DecompressionStream('deflate-raw'), so no third-party library is needed.
//
// readXlsx(arrayBuffer, { preferSheet }) -> { sheetName, rows }   rows: array of arrays of
// cell values (strings, numbers or booleans; '' for empty), row 0 = first spreadsheet row.

const td = new TextDecoder();

async function inflateRaw(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function unzip(buf) {
  const u8 = new Uint8Array(buf);
  const dv = new DataView(buf);
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('This is not an Excel (.xlsx) file.');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const entries = new Map();
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('The Excel file is damaged.');
    const method = dv.getUint16(p + 10, true);
    const size = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const name = td.decode(u8.subarray(p + 46, p + 46 + nameLen));
    entries.set(name, { method, size, local });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return async (name) => {
    const e = entries.get(name);
    if (!e) return null;
    const lNameLen = dv.getUint16(e.local + 26, true);
    const lExtraLen = dv.getUint16(e.local + 28, true);
    const start = e.local + 30 + lNameLen + lExtraLen;
    const data = u8.subarray(start, start + e.size);
    if (e.method === 0) return td.decode(data);
    if (e.method === 8) return td.decode(await inflateRaw(data));
    throw new Error('Unsupported compression in the Excel file.');
  };
}

// Tiny XML helpers (the files are machine-written and regular, so regexes are enough)
const decode = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
  .replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d))
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&amp;/g, '&');
const attr = (tag, name) => (tag.match(new RegExp(`\\b${name}="([^"]*)"`)) || [])[1];
const texts = (xml) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t(?:\s[^>]*)?\/>/g)].map((m) => decode(m[1] || '')).join('');
const colIndex = (ref) => {
  const letters = ref.replace(/\d+/g, '');
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
};

export async function readXlsx(buf, { preferSheet = 'Opportunities' } = {}) {
  const get = await unzip(buf);
  const workbook = await get('xl/workbook.xml');
  if (!workbook) throw new Error('This is not an Excel (.xlsx) file.');
  const rels = (await get('xl/_rels/workbook.xml.rels')) || '';
  const date1904 = /date1904="(1|true)"/.test(workbook);

  const sheets = [...workbook.matchAll(/<sheet\b[^>]*>/g)].map((m) => ({
    name: decode(attr(m[0], 'name') || ''), rid: attr(m[0], 'r:id'),
  }));
  const sheet = sheets.find((s) => s.name.toLowerCase() === preferSheet.toLowerCase()) || sheets[0];
  if (!sheet) throw new Error('The Excel file has no sheets.');
  const relTag = [...rels.matchAll(/<Relationship\b[^>]*>/g)].map((m) => m[0]).find((t) => attr(t, 'Id') === sheet.rid);
  let target = relTag ? attr(relTag, 'Target') : 'worksheets/sheet1.xml';
  target = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;

  const sharedXml = (await get('xl/sharedStrings.xml')) || '';
  const shared = [...sharedXml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => texts(m[1]));

  const xml = await get(target);
  if (!xml) throw new Error(`Could not read the "${sheet.name}" sheet.`);
  const rows = [];
  for (const rm of xml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
    const r = Number(attr(rm[1], 'r')) - 1;
    const row = [];
    for (const cm of rm[2].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = attr(cm[1], 'r');
      const type = attr(cm[1], 't');
      const inner = cm[2] || '';
      const v = (inner.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
      let val = '';
      if (type === 's') val = shared[Number(v)] ?? '';
      else if (type === 'inlineStr') val = texts(inner);
      else if (type === 'str') val = decode(v ?? '');
      else if (type === 'b') val = v === '1';
      else if (v !== undefined) val = Number(v);
      row[colIndex(ref)] = val;
    }
    rows[r] = Array.from(row, (x) => (x === undefined ? '' : x));
  }
  return { sheetName: sheet.name, rows: Array.from(rows, (x) => x || []), date1904 };
}

// Excel stores dates as day numbers. Returns YYYY-MM-DD, or '' if it cannot be read.
export function toIsoDate(value, { date1904 = false } = {}) {
  if (value === '' || value === null || value === undefined) return '';
  if (typeof value === 'number' && Number.isFinite(value)) {
    const days = Math.floor(value) + (date1904 ? 1462 : 0);
    const ms = Date.UTC(1899, 11, 30) + days * 86400000;
    return new Date(ms).toISOString().slice(0, 10);
  }
  const s = String(value).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return valid(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);           // 31/03/2027 (day first, as in Africa/UK)
  if (m) return valid(+m[3], +m[2], +m[1]);
  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  m = s.match(/^(\d{1,2})\s+([a-z]{3})[a-z]*\.?,?\s+(\d{4})$/i);   // 31 March 2027
  if (m && MONTHS.includes(m[2].toLowerCase())) return valid(+m[3], MONTHS.indexOf(m[2].toLowerCase()) + 1, +m[1]);
  m = s.match(/^([a-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})$/i);   // March 31, 2027
  if (m && MONTHS.includes(m[1].toLowerCase())) return valid(+m[3], MONTHS.indexOf(m[1].toLowerCase()) + 1, +m[2]);
  return '';
}
function valid(y, mo, d) {
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d
    ? dt.toISOString().slice(0, 10) : '';
}
