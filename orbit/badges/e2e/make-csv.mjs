// Generates a realistic 200-row attendee CSV for rehearsals and the end-to-end run:
// Indian + international names, real-looking companies and titles, categories VIP / SPEAKER / DELEGATE /
// STAFF / MEDIA (exactly 8 MEDIA, for the batch test), a few very long names and one Devanagari name.
// Usage: node make-csv.mjs [out.csv]   (deterministic: same file every run)
import { writeFileSync } from 'node:fs';

const FIRST = [
  'Aarav', 'Vivaan', 'Aditya', 'Ishaan', 'Kabir', 'Arjun', 'Rohan', 'Siddharth', 'Karthik', 'Nikhil', 'Rahul', 'Vikram',
  'Ananya', 'Diya', 'Priya', 'Meera', 'Kavya', 'Saanvi', 'Aditi', 'Neha', 'Pooja', 'Lakshmi', 'Ishita', 'Riya',
  'Mohammed', 'Imran', 'Farhan', 'Zoya', 'Ayesha', 'Harpreet', 'Gurpreet', 'Manpreet', 'Tenzin', 'Joseph', 'Mary',
  'Oliver', 'Emma', 'Liam', 'Sophia', 'Lucas', 'Chloé', 'Mateo', 'Lucía', 'Hiroshi', 'Yuki', 'Wei', 'Mei', 'Jae-won',
  'Olumide', 'Amara', 'Lars', 'Ingrid', 'Søren', 'Zoë', 'José', 'François', 'Björn', 'Nguyễn', 'Fatima', 'Omar',
];
const LAST = [
  'Sharma', 'Verma', 'Iyer', 'Nair', 'Menon', 'Reddy', 'Rao', 'Patel', 'Shah', 'Mehta', 'Gupta', 'Agarwal', 'Banerjee',
  'Chatterjee', 'Mukherjee', 'Das', 'Bose', 'Singh', 'Gill', 'Sandhu', 'Khan', 'Qureshi', 'Siddiqui', "D'Souza",
  'Fernandes', 'Pillai', 'Krishnan', 'Subramanian', 'Joshi', 'Kulkarni', 'Deshpande', 'Bhattacharya',
  'Smith', 'Johnson', 'Brown', 'Müller', 'Dubois', 'García', 'Rossi', 'Tanaka', 'Suzuki', 'Chen', 'Wang', 'Kim',
  'Adeyemi', 'Okafor', 'Andersen', 'Nielsen', "O'Brien", 'van der Berg', 'Kowalski', 'Novák', 'Silva',
];
const COMPANIES = [
  'Tata Consultancy Services', 'Infosys', 'Wipro', 'Reliance Jio', 'Mahindra & Mahindra', 'HDFC Bank', 'Zomato',
  'Swiggy', 'Flipkart', 'Ola Electric', 'Byju’s', 'Freshworks', 'Zoho Corporation', 'Larsen & Toubro', 'Godrej Group',
  'Aditya Birla Group', 'Taj Hotels', 'Saffron Hospitality', 'Monsoon Studio', 'Lotus Events', 'Accenture', 'Deloitte',
  'Google', 'Microsoft', 'Amazon Web Services', 'Siemens', 'Unilever', 'Nestlé', 'Shopify', 'Spotify', 'Airbnb',
  'Société Générale', 'Rakuten', 'Samsung Electronics', 'Novo Nordisk', 'Banco Santander', '',
];
const TITLES = [
  'Founder & CEO', 'Chief Technology Officer', 'VP Marketing', 'Head of Partnerships', 'Product Manager',
  'Senior Software Engineer', 'Event Director', 'Brand Manager', 'Managing Director', 'Associate', 'Consultant',
  'Data Scientist', 'Head of Design', 'Operations Lead', 'Investor', '',
];
const MEDIA_OUTLETS = ['The Hindu', 'Economic Times', 'NDTV', 'YourStory', 'Mint', 'Times of India', 'BBC News', 'Reuters'];

// mulberry32: deterministic pseudo-random numbers
function rng(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function makeAttendees(n = 200) {
  const r = rng(20261216);
  const pick = (a) => a[Math.floor(r() * a.length)];
  const rows = [];
  const used = new Set();
  for (let i = 0; i < n; i++) {
    let first;
    let last;
    do {
      first = pick(FIRST);
      last = pick(LAST);
    } while (used.has(`${first} ${last}`));
    used.add(`${first} ${last}`);
    let category = i < 20 ? 'VIP' : i < 45 ? 'SPEAKER' : i < 57 ? 'STAFF' : i < 65 ? 'MEDIA' : 'DELEGATE';
    let company = pick(COMPANIES);
    let title = pick(TITLES);
    if (category === 'MEDIA') {
      company = MEDIA_OUTLETS[i - 57];
      title = pick(['Senior Correspondent', 'Editor', 'Photojournalist', 'Tech Reporter']);
    }
    if (category === 'STAFF') {
      company = 'Orbit Events';
      title = pick(['Registration Desk', 'Floor Manager', 'Volunteer', 'Production']);
    }
    rows.push({ code: `ORB-${String(1001 + i)}`, first, last, company, title, category });
  }
  // fixed people the end-to-end run looks for
  Object.assign(rows[0], { first: 'Ananya', last: 'Krishnamurthy', company: 'Tata Consultancy Services', title: 'Chief Technology Officer', category: 'VIP' });
  Object.assign(rows[1], { first: 'Oliver', last: 'Bennett', company: 'Spotify', title: 'Head of Partnerships', category: 'VIP' });
  Object.assign(rows[2], { first: 'Meera', last: 'Iyer', company: 'Lotus Events', title: 'Event Director', category: 'VIP' });
  Object.assign(rows[3], { first: 'Hiroshi', last: 'Tanaka', company: 'Rakuten', title: 'Data Scientist', category: 'VIP' });
  // long names
  Object.assign(rows[21], { first: 'Venkataraghavan', last: 'Subramaniam Ramachandran', company: 'Larsen & Toubro Infotech Limited', title: 'Principal Architect, Digital Transformation', category: 'SPEAKER' });
  Object.assign(rows[70], { first: 'Maria Fernanda', last: 'de los Santos Villalobos', company: 'Banco Santander', title: 'Regional Director, Latin America & Asia-Pacific', category: 'DELEGATE' });
  Object.assign(rows[71], { first: 'Wolfeschlegelsteinhausen', last: 'Bergerdorff', company: 'Siemens', title: 'Engineer', category: 'DELEGATE' });
  Object.assign(rows[72], { first: 'Dr. Lakshminarasimhan', last: 'Venkatachalapathy', company: 'Indian Institute of Science', title: 'Professor', category: 'SPEAKER' });
  // Devanagari (no Devanagari font is bundled: it prints without those characters + a warning)
  Object.assign(rows[73], { first: 'अनन्या', last: 'शर्मा', company: 'Doordarshan', title: 'Anchor', category: 'MEDIA' });
  rows[73].category = 'DELEGATE'; // keep exactly 8 MEDIA rows for the batch test
  for (const row of rows) {
    const slug = `${row.first}.${row.last}`.toLowerCase().normalize('NFKD').replace(/[^a-z.]/g, '');
    row.email = slug.length > 2 ? `${slug}@example.com` : `guest${row.code.slice(4)}@example.com`;
    row.phone = `+91 9${String(Math.floor(r() * 1e9)).padStart(9, '0')}`;
  }
  return rows;
}

const q = (s) => (/[",\n]/.test(s) ? `"${String(s).replace(/"/g, '""')}"` : String(s));

export function toCsv(rows) {
  const head = ['Registration ID', 'First Name', 'Last Name', 'Company', 'Designation', 'Category', 'Email', 'Mobile'];
  const lines = [head.join(',')];
  for (const r of rows) lines.push([r.code, r.first, r.last, r.company, r.title, r.category, r.email, r.phone].map(q).join(','));
  return '﻿' + lines.join('\r\n') + '\r\n';
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const out = process.argv[2] ?? 'attendees-200.csv';
  writeFileSync(out, toCsv(makeAttendees(200)));
  console.log(`wrote ${out}`);
}
