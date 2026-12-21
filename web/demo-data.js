// Sample listings shown ONLY in preview mode (before web/config.js is connected to Supabase).
// Taken from the BioMatch v0.14 seed data; deadlines are relative to today.
const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const ago = (h) => new Date(Date.now() - h * 3600000).toISOString();

export const DEMO_OPPORTUNITIES = [
  { id: 'demo-101', title: 'DAAD RISE Worldwide Summer Research Internships in Microbiology', provider: 'German Academic Exchange Service (DAAD)',
    location: 'Germany (Multiple Host Labs)', disciplines: ['Microbiology'], opportunity_type: 'Research Internship',
    career_stages: ['Undergraduate', 'Masters'], deadline: day(24), published_at: ago(2), url: 'https://www.daad.de/rise/en/',
    description: 'Funded summer laboratory placement pairing undergraduate and early Masters microbiology students with active research groups across German universities, covering monthly stipend, health insurance, and travel allowance.' },
  { id: 'demo-102', title: 'Wellcome Sanger Institute PhD Studentships in Genomics & Bioinformatics', provider: 'Wellcome Sanger Institute',
    location: 'Hinxton, United Kingdom', disciplines: ['Bioinformatics & Computational Biology'], opportunity_type: 'Full Scholarship',
    career_stages: ['Masters', 'PhD'], deadline: day(18), published_at: ago(5), url: 'https://www.sanger.ac.uk/about/study/phd-programmes/',
    description: 'Four-year fully funded doctoral studentships in pathogen genomics, single-cell computational biology, and human genetics, including full university fees, tax-free stipend, and conference travel allowance.' },
  { id: 'demo-103', title: 'EMBO Practical Course on Molecular Cloning & CRISPR Genome Engineering', provider: 'European Molecular Biology Organization (EMBO)',
    location: 'Heidelberg, Germany', disciplines: ['Molecular Biology & Genetics'], opportunity_type: 'Workshop',
    career_stages: ['Masters', 'PhD', 'Postdoctoral'], deadline: day(5), published_at: ago(26), url: 'https://www.embo.org/events/',
    description: 'Intensive hands-on laboratory workshop covering guide RNA design, multiplex CRISPR editing, and amplicon validation, with dedicated fee waivers and travel grants for participants from Africa.' },
  { id: 'demo-104', title: 'African Society for Laboratory Medicine (ASLM) Travel Grant & Symposium', provider: 'African Society for Laboratory Medicine',
    location: 'Kigali, Rwanda', disciplines: ['Public Health & Epidemiology'], opportunity_type: 'Travel Grant',
    career_stages: ['Masters', 'PhD', 'Early-Career Scientist'], deadline: day(14), published_at: ago(30), url: 'https://aslm.org/',
    description: 'Competitive conference travel grants covering round-trip airfare, accommodation, and registration for African researchers presenting abstracts on antimicrobial resistance surveillance and diagnostic networks.' },
  { id: 'demo-105', title: 'TWAS-DFG Cooperation Visits Programme for Sub-Saharan Biochemists', provider: 'The World Academy of Sciences (TWAS)',
    location: 'Germany (Host University)', disciplines: ['Biochemistry'], opportunity_type: 'Partial Scholarship',
    career_stages: ['PhD', 'Postdoctoral', 'Early-Career Scientist'], deadline: day(31), published_at: ago(50), url: 'https://twas.org/opportunities/fellowships',
    description: 'Three-month funded research visits enabling postdoctoral and early-career biochemists from Sub-Saharan Africa to establish collaborative enzymology and structural biology projects in Germany.' },
  { id: 'demo-106', title: 'H3ABioNet Intensive Training Course in Pathogen Metagenomics', provider: 'Pan African Bioinformatics Network',
    location: 'Cape Town, South Africa & Hybrid', disciplines: ['Microbiology'], opportunity_type: 'Training / Short Course',
    career_stages: ['Undergraduate', 'Masters', 'PhD', 'Early-Career Scientist'], deadline: day(4), published_at: ago(52), url: 'https://www.h3abionet.org/training',
    description: 'Practical bioinformatics and wet-lab workflow course focused on 16S rRNA and shotgun metagenomic profiling of clinical and environmental microbial communities.' },
];
