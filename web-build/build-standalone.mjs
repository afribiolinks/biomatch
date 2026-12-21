// Builds ONE self-contained HTML file (styles, scripts, icons, logo and fonts inlined) that
// opens straight from disk or can be uploaded on its own. Output: dist/biomatch.html
// Run after `npm run build` so web/assets is current.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';

const web = (p) => new URL(`../web/${p}`, import.meta.url);
const read = (p) => readFileSync(web(p), 'utf8');

// ---- CSS with fonts embedded ----
let css = read('assets/biomatch.css').replace(/url\(['"]?fonts\/([^'")]+)['"]?\)/g, (_, f) =>
  `url(data:font/woff2;base64,${readFileSync(web(`assets/fonts/${f}`)).toString('base64')})`);

// ---- JS: concatenate the modules into one scope ----
const strip = (src) => src
  .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '')
  .replace(/^export\s+(?=(const|function|async function|let|class)\b)/gm, '');
const api = strip(read('biomatch-api.js'));
const apiNames = [...api.matchAll(/^(?:const|async function|function)\s+([A-Za-z]+)/gm)].map((m) => m[1]).filter((n) => n !== 'headers' && n !== 'fn');
let app = strip(read('app.js'))
  .replace('const { SUPABASE_URL } = SITE;', 'const SITE = { SUPABASE_URL, SIGNUPS_OPEN };')
  .replace("const ICONS = 'assets/icons.svg';", "const ICONS = '';")
  .replace("(await import('./demo-data.js')).DEMO_OPPORTUNITIES", 'DEMO_OPPORTUNITIES');
const js = [
  '// BioMatch standalone build. To go live, edit SUPABASE_URL and SUPABASE_ANON_KEY below.',
  strip(read('config.js')),
  strip(read('shared/taxonomy.js')),
  strip(read('demo-data.js')),
  `const API = (() => {\n${api}\nreturn { ${apiNames.join(', ')} };\n})();`,
  app,
].join('\n').replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--'); // never end the inline script early

// ---- icons + logo inline ----
const sprite = read('assets/icons.svg').replace('<svg ', '<svg aria-hidden="true" style="display:none" ');
const dataUri = (f, type) => `data:${type};base64,${readFileSync(web(`assets/${f}`)).toString('base64')}`;

const sha = (s) => `'sha256-${createHash('sha256').update(s).digest('base64')}'`;
let html = read('index.html')
  .replace(/<link rel="preload"[^>]*>\n?/g, '')
  .replace(/<link rel="stylesheet" href="assets\/biomatch.css" \/>/, () => `<style>${css}</style>`)
  .replace(/<script type="module" src="app.js"><\/script>/, () => `<script type="module">${js}</script>`)
  .replace(/href="assets\/icons\.svg#/g, 'href="#')
  .replace(/assets\/(afribiolink-[a-z]+\.webp)/g, (_, f) => dataUri(f, 'image/webp'))
  .replace('assets/favicon.png', dataUri('favicon.png', 'image/png'))
  .replace(/<body([^>]*)>/, (m) => `${m}\n${sprite}`)
  .replace('href="team/"', 'href="https://afribiolinks.com/biomatch/team/"');

// Hash the inline <script>/<style> exactly as they appear in the final file.
const scriptBody = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];
const styleBody = html.match(/<style>([\s\S]*?)<\/style>/)[1];
html = html.replace(/<meta http-equiv="Content-Security-Policy" content="[^"]*">/, () =>
  `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${sha(scriptBody)}; style-src ${sha(styleBody)} 'unsafe-hashes' ${sha('display:none')}; img-src data:; font-src data:; connect-src https://*.supabase.co; base-uri 'none'; form-action 'none'">`);

mkdirSync(new URL('dist/', import.meta.url), { recursive: true });
writeFileSync(new URL('dist/biomatch.html', import.meta.url), html);
console.log(`dist/biomatch.html: ${(html.length / 1024).toFixed(0)} KB`);
