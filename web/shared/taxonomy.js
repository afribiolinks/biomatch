// Shared vocabulary for the public site and Team Portal (from BioMatch v0.14).
// Keep in sync with automation/config/sources.json and supabase/functions/_shared/taxonomy.ts
// (npm test in automation/ checks this).
export const DISCIPLINES = [
  'Microbiology',
  'Molecular Biology & Genetics',
  'Bioinformatics & Computational Biology',
  'Biochemistry',
  'Biotechnology',
  'Public Health & Epidemiology',
  'Immunology & Infectious Diseases',
  'Agricultural & Plant Sciences',
  'Environmental & Marine Biology'
];
export const ALL_DISCIPLINES = 'All Life Sciences';
export const SUBSCRIBER_TYPES = ['individual', 'institution'];
export const CAREER_STAGES = ['Undergraduate', 'Masters', 'PhD', 'Postdoctoral', 'Early-Career Scientist'];
export const OPPORTUNITY_TYPES = [
  'Full Scholarship',
  'Partial Scholarship',
  'Research Internship',
  'Training / Short Course',
  'Workshop',
  'Conference',
  'Travel Grant'
];
export const REGIONS = [
  'West Africa',
  'East Africa',
  'Southern Africa',
  'North Africa',
  'Central Africa',
  'Europe',
  'North America',
  'Asia-Pacific',
  'Global / Any Region'
];
export const CONSENT_VERSION = 'CONSENT-ABL-2027-V1';
