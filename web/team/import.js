// Turns the filled-in BioMatch template into rows for the import_drafts() database function.
// The database re-checks every row; these checks just show problems before importing.
import { readXlsx, toIsoDate } from './xlsx.js';
import { DISCIPLINES, ALL_DISCIPLINES, CAREER_STAGES, OPPORTUNITY_TYPES } from '../shared/taxonomy.js';

const norm = (s) => String(s ?? '').replace(/\*/g, '').trim().toLowerCase();
const text = (v) => (v === null || v === undefined ? '' : String(v).trim());

// header in the template -> field (see web-build/build_template.py)
const HEADERS = {
  'title': 'title', 'institution': 'provider', 'official url': 'url', 'opportunity type': 'opportunity_type',
  'deadline': 'deadline', 'discipline 1': 'd1', 'discipline 2': 'd2', 'discipline 3': 'd3',
  'location': 'location', 'funding': 'funding_note', 'eligibility': 'eligibility', 'description': 'description',
  'submitted by': 'submitted_by', 'notes for reviewer': 'reviewer_note',
  ...Object.fromEntries(CAREER_STAGES.map((s) => [s.toLowerCase(), `stage:${s}`])),
};
export const REQUIRED = ['title', 'provider', 'url', 'opportunity_type', 'deadline', 'd1'];
const LABEL = { title: 'Title', provider: 'Institution', url: 'Official URL', opportunity_type: 'Opportunity type', deadline: 'Deadline', d1: 'Discipline 1' };

const findIn = (list, v) => list.find((x) => x.toLowerCase() === text(v).toLowerCase());

export async function parseTemplate(arrayBuffer, { today = new Date().toISOString().slice(0, 10) } = {}) {
  const { rows, sheetName, date1904 } = await readXlsx(arrayBuffer);
  const header = rows[0] || [];
  const map = {};
  header.forEach((h, i) => { const f = HEADERS[norm(h)]; if (f) map[f] = i; });
  const missing = REQUIRED.filter((f) => map[f] === undefined).map((f) => LABEL[f]);
  if (missing.length) {
    throw new Error(`This doesn't look like the BioMatch template: the "${sheetName}" sheet is missing the column(s) ${missing.join(', ')}. Download the template from this page and copy the rows into it.`);
  }

  const seen = new Map();
  const out = [];
  rows.slice(1).forEach((r, idx) => {
    const rowNum = idx + 2; // spreadsheet row number
    const get = (f) => (map[f] === undefined ? '' : r[map[f]]);
    if (Object.values(map).every((i) => text(r[i]) === '')) return; // blank row

    const errors = [];
    const title = text(get('title'));
    const provider = text(get('provider'));
    const url = text(get('url'));
    const type = findIn(OPPORTUNITY_TYPES, get('opportunity_type'));
    const deadline = toIsoDate(get('deadline'), { date1904 });
    const disciplines = [...new Set(['d1', 'd2', 'd3'].map((f) => text(get(f))).filter(Boolean)
      .map((d) => findIn([ALL_DISCIPLINES, ...DISCIPLINES], d) || `?${d}`))];
    const stages = CAREER_STAGES.filter((s) => /^(yes|y|x|true|1)$/i.test(text(get(`stage:${s}`))));

    if (title.length < 3) errors.push('Title is missing');
    if (!provider) errors.push('Institution is missing');
    if (!/^https?:\/\/[^\s/$.?#].[^\s]*$/i.test(url)) errors.push(url ? 'Official URL must start with https://' : 'Official URL is missing');
    if (!type) errors.push(text(get('opportunity_type')) ? `"${text(get('opportunity_type'))}" is not an opportunity type` : 'Opportunity type is missing');
    if (!text(get('deadline'))) errors.push('Deadline is missing');
    else if (!deadline) errors.push('Deadline is not a date');
    else if (deadline < today) errors.push(`Deadline ${deadline} has passed`);
    if (!text(get('d1'))) errors.push('Discipline 1 is missing');
    disciplines.filter((d) => d.startsWith('?')).forEach((d) => errors.push(`"${d.slice(1)}" is not a discipline`));

    const key = url.toLowerCase().replace(/^https?:\/\/(www\.)?/, '').replace(/[?#].*$/, '').replace(/\/+$/, '');
    if (url && seen.has(key)) errors.push(`Same link as row ${seen.get(key)}`);
    else if (url) seen.set(key, rowNum);

    out.push({
      row: rowNum, errors,
      data: {
        row: rowNum, title, provider, url, opportunity_type: type || text(get('opportunity_type')), deadline,
        disciplines: disciplines.filter((d) => !d.startsWith('?')), career_stages: stages,
        location: text(get('location')), funding_note: text(get('funding_note')), eligibility: text(get('eligibility')),
        description: text(get('description')), submitted_by: text(get('submitted_by')), reviewer_note: text(get('reviewer_note')),
      },
    });
  });
  return { sheetName, rows: out };
}
