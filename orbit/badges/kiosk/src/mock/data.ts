/** Deterministic demo data for the mock station (training + screenshots). */
import type { Attendee, DriverOption, MediaProfile, Printer } from '../lib/types.ts';

export function prng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FIRST = [
  'Aarav', 'Ananya', 'Priya', 'Rohan', 'Isha', 'Vikram', 'Meera', 'Arjun', 'Kavya', 'Rahul', 'Neha', 'Siddharth', 'Tara', 'Kabir', 'Diya',
  'Aditya', 'Zara', 'Nikhil', 'Sana', 'Varun', 'Riya', 'Karan', 'Pooja', 'Dev', 'Aisha', 'Yash', 'Nisha', 'Manav', 'Leela', 'Ishaan',
  'Emma', 'Liam', 'Olivia', 'Noah', 'Sophia', 'Lucas', 'Mia', 'Ethan', 'Amelia', 'James', 'Charlotte', 'Benjamin', 'Hannah', 'Daniel',
  'Grace', 'Samuel', 'Chloe', 'David', 'Laura', 'Michael', 'Sarah', 'Thomas', 'Anna', 'Omar', 'Fatima', 'Yusuf', 'Layla', 'Hiroshi',
  'Yuki', 'Wei', 'Mei', 'Carlos', 'Sofia', 'Mateo', 'Valentina', 'Lars', 'Ingrid', 'Pierre', 'Camille', 'Giulia', 'Marco', 'Anita',
  'Christopher', 'Alexandra', 'Maximilian', 'Gwendolyn',
];
const LAST = [
  'Sharma', 'Patel', 'Iyer', 'Reddy', 'Nair', 'Gupta', 'Mehta', 'Kapoor', 'Rao', 'Desai', 'Menon', 'Bose', 'Chatterjee', 'Kulkarni',
  'Malhotra', 'Singh', 'Joshi', 'Pillai', 'Banerjee', 'Shah', 'Fernandes', 'D’Souza', 'Khan', 'Verma', 'Agarwal', 'Smith', 'Johnson',
  'Williams', 'Brown', 'Garcia', 'Martinez', 'Müller', 'Schmidt', 'Rossi', 'Dubois', 'Nakamura', 'Tanaka', 'Chen', 'Wang', 'Kim',
  'Al-Farsi', 'Haddad', 'Okafor', 'Mensah', 'Andersson', 'Novak', 'O’Brien', 'MacLeod', 'van der Berg', 'Papadopoulos', 'Venkataraman',
];
const COMPANIES = [
  'Northwind Labs', 'Tata Consultancy Services', 'Infosys', 'Zomato', 'Razorpay', 'Freshworks', 'Acme Corp', 'Globex Media', 'Initech',
  'Umbrella Health', 'Stark Industries', 'Wayne Enterprises', 'Pied Piper', 'Hooli', 'Blue Lotus Events', 'Saffron Hospitality',
  'Mahindra Group', 'Reliance Retail', 'Byju’s', 'Swiggy', 'CRED', 'Nykaa', 'Ola Electric', 'HDFC Bank', 'ICICI Securities',
  'Accenture', 'Deloitte India', 'KPMG', 'Google', 'Microsoft', 'Amazon Web Services', 'Atlassian', 'Shopify', 'Stripe', 'Canva',
  'International Federation of Exhibition and Event Organisers',
];
const TITLES = [
  'Head of Partnerships', 'Product Manager', 'Chief Executive Officer', 'Founder', 'Marketing Director', 'Senior Engineer',
  'Event Producer', 'Brand Strategist', 'Investor', 'Data Scientist', 'Operations Lead', 'VP Sales', 'Designer', 'Journalist',
  'Community Manager', 'CTO', 'Head of Growth', 'Consultant', 'Chief Financial Officer', 'Account Executive',
];
const CATS: Array<[string, number]> = [
  ['Delegate', 62],
  ['Speaker', 8],
  ['VIP', 6],
  ['Exhibitor', 12],
  ['Media', 5],
  ['Staff', 7],
];

function pickW(r: () => number, items: Array<[string, number]>): string {
  const total = items.reduce((s, [, w]) => s + w, 0);
  let x = r() * total;
  for (const [v, w] of items) {
    x -= w;
    if (x <= 0) return v;
  }
  return items[0]![0];
}

export function makeAttendees(n = 1200, seed = 2017): Attendee[] {
  const r = prng(seed);
  const pick = <T,>(a: readonly T[]) => a[Math.floor(r() * a.length)]!;
  const out: Attendee[] = [];
  const base = Date.parse('2026-12-16T08:30:00Z');
  for (let i = 0; i < n; i++) {
    const first = pick(FIRST);
    const last = pick(LAST);
    const company = r() < 0.92 ? pick(COMPANIES) : undefined;
    const checked = r() < 0.34;
    const printed = checked ? (r() < 0.95 ? 1 : 2) : r() < 0.1 ? 1 : 0;
    const t = new Date(base + Math.floor(r() * 4 * 3600 * 1000)).toISOString();
    const a: Attendee = {
      id: String(i + 1),
      code: `ORB-${String(10000 + i * 7).padStart(5, '0')}`,
      first,
      last,
      company,
      title: r() < 0.85 ? pick(TITLES) : undefined,
      category: pickW(r, CATS),
      email: `${first}.${last}`.toLowerCase().replace(/[^a-z.]/g, '') + '@example.com',
      phone: `+91 9${Math.floor(r() * 1e9).toString().padStart(9, '0')}`,
      checkedInAt: checked ? t : null,
      printedCount: printed,
      lastPrintedAt: printed ? t : null,
      source: 'import',
    };
    out.push(a);
  }
  // A few showcase attendees with known codes for demos/screenshots.
  out.unshift(
    { id: 's1', code: 'ORB-00001', first: 'Ananya', last: 'Krishnamurthy', company: 'Blue Lotus Events', title: 'Head of Partnerships', category: 'Speaker', email: 'ananya@example.com', printedCount: 0, checkedInAt: null, source: 'import' },
    { id: 's2', code: 'ORB-00002', first: 'Maximilian', last: 'van der Berg', company: 'Northwind Labs', title: 'Chief Executive Officer', category: 'VIP', email: 'max@example.com', printedCount: 1, checkedInAt: '2026-12-16T09:12:00Z', lastPrintedAt: '2026-12-16T09:12:30Z', source: 'import' },
    { id: 's3', code: 'ORB-00003', first: 'Anita', last: 'Rao', company: 'Saffron Hospitality', title: 'Event Producer', category: 'Delegate', email: 'anita@example.com', printedCount: 0, checkedInAt: null, source: 'import' },
  );
  return out;
}

export const BP2310_OPTIONS: DriverOption[] = [
  { key: 'PageSize', label: 'Media Size', choices: ['A4', 'A5', 'A6', 'B5', 'Letter', 'Legal', 'Custom.WIDTHxHEIGHT'], default: 'A4' },
  { key: 'MediaType', label: 'Paper Type', choices: ['Plain', 'Thick', 'Thin', 'Transparency', 'Label', 'Envelope', 'Card'], default: 'Plain' },
  { key: 'InputSlot', label: 'Paper Source', choices: ['Auto', 'Tray1', 'Manual'], default: 'Auto' },
  { key: 'Resolution', label: 'Resolution', choices: ['600dpi', '1200dpi'], default: '600dpi' },
  { key: 'TonerDarkness', label: 'Toner Darkness', choices: ['1', '2', '3', '4', '5'], default: '3' },
  { key: 'TonerSave', label: 'Toner Save', choices: ['Off', 'On'], default: 'Off' },
];

export function makePrinters(): Printer[] {
  return [
    {
      id: 'p1',
      name: 'Pantum BP2310 (USB)',
      backend: 'cups',
      queue: 'Pantum_BP2310',
      uri: 'usb://Pantum/BP2310%20Series?serial=CN8D12345',
      deviceId: 'MFG:Pantum;CMD:GDI,PJL;MDL:BP2310 Series;CLS:PRINTER;DES:Pantum BP2310 Series;',
      isDefault: true,
      state: 'idle',
      summary: 'Ready',
      tonerPercent: 64,
      tonerLow: false,
      acceptingJobs: true,
      makeAndModel: 'Pantum BP2310 Series',
      formats: ['application/pdf'],
      resolutions: [600, 1200],
      marginsMm: 4.2,
    },
    {
      id: 'p2',
      name: 'Virtual printer (PNG)',
      backend: 'virtual',
      uri: 'virtual://badges',
      isDefault: false,
      state: 'idle',
      summary: 'Writes PNGs to the station',
      tonerPercent: null,
      acceptingJobs: true,
      makeAndModel: 'Orbit virtual printer',
      formats: ['image/png'],
    },
  ];
}

export function makeProfiles(): MediaProfile[] {
  const base = { driverOptions: {}, offsetXmm: 0, offsetYmm: 0, scalePct: 100, printableMarginMm: 4.2, bleedSafeMm: 3, copies: 1, collate: true } as const;
  return [
    { ...base, id: 'mp1', name: 'Non-tear synthetic · A4 4-up', printerId: 'p1', pageSize: 'A4', mediaType: 'Label', inputSlot: 'Manual', darkness: '4', resolution: '600dpi', orientation: 'portrait', offsetXmm: 0.6, offsetYmm: -0.8, notes: 'Laser-safe polyester 200 µm. Feed one sheet at a time through the manual slot.', driverOptions: { TonerSave: 'Off' } },
    { ...base, id: 'mp2', name: 'A6 card 200gsm', printerId: 'p1', pageSize: 'A6', mediaType: 'Card', inputSlot: 'Manual', darkness: '3', resolution: '600dpi', orientation: 'portrait' },
    { ...base, id: 'mp3', name: 'Plain A4 fold', printerId: 'p1', pageSize: 'A4', mediaType: 'Plain', inputSlot: 'Tray1', darkness: '3', resolution: '600dpi', orientation: 'portrait' },
  ];
}

export const SAMPLE_CSV = `Registration ID,First Name,Last Name,Company,Job Title,Ticket Type,Email,Mobile
REG-9001,Rhea,Kapoor,Blue Lotus Events,Creative Director,VIP,rhea@example.com,+91 98200 11111
REG-9002,Jonas,Lindqvist,Northwind Labs,Engineer,Delegate,jonas@example.com,+46 70 123 45 67
REG-9003,Farah,Siddiqui,Globex Media,Journalist,Media,farah@example.com,+91 99300 22222
REG-9004,Arjun,Menon,,Student,Delegate,arjun@example.com,
REG-9005,Céline,Dubois,Saffron Hospitality,"Head of Sales, EMEA",Exhibitor,celine@example.com,+33 6 12 34 56 78
REG-9002,Jonas,Lindqvist,Northwind Labs,Engineer,Delegate,jonas@example.com,+46 70 123 45 67
`;
