// Reads settings from environment variables (GitHub Actions secrets/vars).
const env = (name, fallback) => {
  const v = process.env[name];
  return v === undefined || v === '' ? fallback : v;
};

export const config = {
  supabaseUrl: env('SUPABASE_URL'),
  supabaseServiceKey: env('SUPABASE_SERVICE_ROLE_KEY'),

  geminiApiKey: env('GEMINI_API_KEY'),
  // Model is configurable because Google renames/retires models regularly.
  geminiModel: env('GEMINI_MODEL', 'gemini-3.5-flash-lite'),
  maxQueries: Number(env('DISCOVERY_MAX_QUERIES', '20')),   // search mode only
  // 'pages' (default, free): read each source's official pages. 'search': Google Search grounding (needs billing).
  discoveryMode: env('DISCOVERY_MODE', 'pages'),
  maxPages: Number(env('DISCOVERY_MAX_PAGES', '30')),
  maxDetailPages: Number(env('DISCOVERY_MAX_DETAIL_PAGES', '15')),
  geminiDelayMs: Number(env('GEMINI_DELAY_MS', '6500')),

  brevoApiKey: env('BREVO_API_KEY'),
  senderEmail: env('SENDER_EMAIL', 'contact@afribiolinks.com'),
  senderName: env('SENDER_NAME', 'BioMatch · Afribiolink Scientific'),
  // Leave headroom under Brevo's 300/day free allowance for verification codes.
  dailyEmailBudget: Number(env('DAILY_EMAIL_BUDGET', '270')),
  maxItemsPerDigest: Number(env('MAX_ITEMS_PER_DIGEST', '12')),
  teamAlertEmails: env('TEAM_ALERT_EMAILS', 'admin@afribiolinks.com')
    .split(',').map((s) => s.trim()).filter(Boolean),

  siteUrl: env('SITE_URL', 'https://afribiolinks.github.io/biomatch/'),
  teamPortalUrl: env('TEAM_PORTAL_URL', 'https://afribiolinks.github.io/biomatch/team/'),
  functionsUrl: env('FUNCTIONS_URL', process.env.SUPABASE_URL ? `${process.env.SUPABASE_URL}/functions/v1` : undefined), // e.g. https://<ref>.supabase.co/functions/v1
  tokenSecret: env('BIOMATCH_TOKEN_SECRET'),

  dryRun: env('DRY_RUN', '0') === '1',
};

export function requireSettings(...names) {
  const missing = names.filter((n) => !config[n]);
  if (missing.length) {
    throw new Error(`Missing required settings: ${missing.join(', ')}`);
  }
}

// Scheduled jobs call this first. Until the keys are added in GitHub, the job ends
// successfully with a note on the run page instead of failing (and emailing) every week.
export function skipUnlessConfigured(job, ...names) {
  const missing = names.filter((n) => !config[n]);
  if (!missing.length) return;
  const ENV = { supabaseUrl: 'SUPABASE_URL', supabaseServiceKey: 'SUPABASE_SERVICE_ROLE_KEY', geminiApiKey: 'GEMINI_API_KEY',
    brevoApiKey: 'BREVO_API_KEY', tokenSecret: 'BIOMATCH_TOKEN_SECRET', functionsUrl: 'FUNCTIONS_URL' };
  const msg = `${job} skipped: add ${missing.map((n) => ENV[n] || n).join(', ')} in GitHub -> Settings -> Secrets and variables -> Actions (see docs/SETUP.md).`;
  console.log(`::notice title=Not configured yet::${msg}`);
  process.exit(0);
}
