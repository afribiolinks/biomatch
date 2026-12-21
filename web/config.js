// Public settings for the browser. Both values are SAFE to publish:
// the publishable key can only do what the database's Row Level Security allows.
// NEVER put the service_role / secret key, Brevo key or Gemini key in any file under web/.
export const SUPABASE_URL = 'https://voxpphgqgztfaymgbzze.supabase.co';
export const SUPABASE_ANON_KEY = 'sb_publishable_M6-1tXuXH6uypG0T4SkuYQ_bSaMVEgQ';
export const FUNCTIONS_URL = `${SUPABASE_URL}/functions/v1`;

// Set to true once email sending (Brevo) is set up. While false, the page shows
// "Email alerts open soon" in place of the sign-up and "Already subscribed?" forms.
export const SIGNUPS_OPEN = false;
