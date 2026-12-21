// Builds web/assets/icons.svg (only the Lucide icons BioMatch uses) and copies fonts.
import { readFileSync, writeFileSync, copyFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const out = new URL('../web/assets/', import.meta.url);
mkdirSync(new URL('fonts/', out), { recursive: true });

const ICONS = ['check', 'bookmark', 'search', 'x', 'copy', 'external-link', 'chevron-down', 'triangle-alert'];

const dir = require.resolve('lucide-static/package.json').replace(/package\.json$/, 'icons/');
const symbols = ICONS.map((name) => {
  const svg = readFileSync(`${dir}${name}.svg`, 'utf8');
  const inner = svg.replace(/<!--[\s\S]*?-->/g, '').replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '').trim();
  return `<symbol id="${name}" viewBox="0 0 24 24">${inner}</symbol>`;
});
// Brand marks (Simple Icons, CC0). LinkedIn is not in Simple Icons, so a plain "in" mark is drawn here.
const BRANDS = ['youtube', 'instagram', 'x', 'facebook', 'whatsapp'];
const siDir = new URL('node_modules/simple-icons/icons/', import.meta.url).pathname;
for (const name of BRANDS) {
  const path = readFileSync(`${siDir}${name}.svg`, 'utf8').match(/<path d="([^"]+)"/)[1];
  symbols.push(`<symbol id="brand-${name}" viewBox="0 0 24 24"><path d="${path}"/></symbol>`);
}
symbols.push('<symbol id="brand-linkedin" viewBox="0 0 24 24"><path fill-rule="evenodd" d="M4 1h16a3 3 0 0 1 3 3v16a3 3 0 0 1-3 3H4a3 3 0 0 1-3-3V4a3 3 0 0 1 3-3Zm1.6 7.8V19h3.2V8.8H5.6Zm1.6-1.4a1.85 1.85 0 1 0 0-3.7 1.85 1.85 0 0 0 0 3.7ZM10.7 8.8V19h3.2v-5.3c0-1.5.6-2.4 1.8-2.4 1.1 0 1.6.8 1.6 2.3V19h3.2v-6.2c0-2.9-1.5-4.3-3.7-4.3-1.4 0-2.4.7-2.9 1.5V8.8h-3.2Z"/></symbol>');
writeFileSync(new URL('icons.svg', out),
  `<svg xmlns="http://www.w3.org/2000/svg"><!-- Lucide (ISC) and Simple Icons (CC0) -->${symbols.join('')}</svg>\n`);

const fonts = {
  'serif-400.woff2': '@fontsource/source-serif-4/files/source-serif-4-latin-400-normal.woff2',
  'serif-600.woff2': '@fontsource/source-serif-4/files/source-serif-4-latin-600-normal.woff2',
  'sans-400.woff2': '@fontsource/public-sans/files/public-sans-latin-400-normal.woff2',
  'sans-600.woff2': '@fontsource/public-sans/files/public-sans-latin-600-normal.woff2',
};
for (const [to, from] of Object.entries(fonts)) copyFileSync(require.resolve(from), new URL(`fonts/${to}`, out));
console.log(`icons.svg: ${ICONS.length} icons · ${Object.keys(fonts).length} fonts copied`);
