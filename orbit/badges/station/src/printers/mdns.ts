/**
 * mDNS / DNS-SD browse for IPP printers (`_ipp._tcp.local`, `_ipps._tcp.local`) over node:dgram.
 * Sends a one-shot query to 224.0.0.251:5353 from an ephemeral port (responders answer "legacy" queries by
 * unicast to the source port, so no need to bind 5353, which Avahi/Bonjour usually own) and collects answers.
 */
import { createSocket } from 'node:dgram';
import { networkInterfaces } from 'node:os';
import { buildQuery, decodeDns, type DnsRecord, txtToMap } from './dns.ts';

export const IPP_SERVICE_TYPES = ['_ipp._tcp.local', '_ipps._tcp.local'];

export interface DiscoveredIppPrinter {
  /** Service instance name, e.g. "Pantum BP2310 Series._ipp._tcp.local". */
  instance: string;
  name: string;
  host: string;
  address: string | null;
  port: number;
  secure: boolean;
  /** ipp(s)://address:port/rp */
  uri: string;
  txt: Record<string, string>;
  makeAndModel: string | null;
  /** From TXT `pdl` — tells whether PWG raster / URF is supported. */
  pdl: string[];
  driverless: boolean;
}

export interface MdnsBrowseOptions {
  timeoutMs?: number;
  /** Target address (default 224.0.0.251) — tests point this at a local fake responder. */
  address?: string;
  port?: number;
  serviceTypes?: string[];
  /** Re-send the query this often while waiting (default 1000 ms). */
  resendMs?: number;
}

/** Turn a set of DNS records (from one or more responses) into printers. */
export function printersFromRecords(records: DnsRecord[], serviceTypes = IPP_SERVICE_TYPES): DiscoveredIppPrinter[] {
  const lc = (s: string) => s.toLowerCase();
  const instances = new Set<string>();
  const srv = new Map<string, { port: number; target: string }>();
  const txt = new Map<string, Record<string, string>>();
  const addrs = new Map<string, string[]>();
  for (const r of records) {
    const d = r.data;
    if (d.type === 'PTR' && serviceTypes.some((t) => lc(r.name) === lc(t))) instances.add(d.target);
    else if (d.type === 'SRV') srv.set(lc(r.name), { port: d.port, target: d.target });
    else if (d.type === 'TXT') txt.set(lc(r.name), txtToMap(d.entries));
    else if (d.type === 'A') addrs.set(lc(r.name), [...(addrs.get(lc(r.name)) ?? []), d.address]);
  }
  // SRV records without a PTR (some responders only send the additionals we asked for)
  for (const k of srv.keys()) if (serviceTypes.some((t) => k.endsWith('.' + lc(t)))) instances.add(k);
  const out = new Map<string, DiscoveredIppPrinter>();
  for (const inst of instances) {
    const s = srv.get(lc(inst));
    if (!s) continue;
    const secure = lc(inst).endsWith('._ipps._tcp.local');
    const t = txt.get(lc(inst)) ?? {};
    const address = addrs.get(lc(s.target))?.[0] ?? null;
    const hostForUri = address ?? s.target;
    const rp = (t.rp ?? 'ipp/print').replace(/^\/+/, '');
    const name = inst.replace(/\._ipps?\._tcp\.local\.?$/i, '').replace(/\\032/g, ' ').replace(/\\(.)/g, '$1');
    const pdl = (t.pdl ?? '').split(',').map((x) => x.trim()).filter(Boolean);
    const p: DiscoveredIppPrinter = {
      instance: inst,
      name,
      host: s.target,
      address,
      port: s.port,
      secure,
      uri: `${secure ? 'ipps' : 'ipp'}://${hostForUri}:${s.port}/${rp}`,
      txt: t,
      makeAndModel: t.ty ?? null,
      pdl,
      driverless: pdl.includes('image/pwg-raster') || pdl.includes('image/urf') || 'urf' in t,
    };
    // prefer the plain ipp:// instance over ipps:// for the same printer name (kiosk LANs rarely have certs)
    const prev = out.get(lc(name));
    if (!prev || (prev.secure && !secure)) out.set(lc(name), p);
  }
  return [...out.values()];
}

/** Browse the LAN for IPP printers. Resolves after `timeoutMs` (default 3000) with everything heard. */
export function browseIppPrinters(o: MdnsBrowseOptions = {}): Promise<DiscoveredIppPrinter[]> {
  const timeoutMs = o.timeoutMs ?? 3000;
  const address = o.address ?? '224.0.0.251';
  const port = o.port ?? 5353;
  const types = o.serviceTypes ?? IPP_SERVICE_TYPES;
  const query = buildQuery(types);
  return new Promise((resolve) => {
    const records: DnsRecord[] = [];
    let sock: ReturnType<typeof createSocket>;
    try {
      sock = createSocket({ type: 'udp4', reuseAddr: true });
    } catch {
      resolve([]);
      return;
    }
    let timer: NodeJS.Timeout | undefined;
    let resend: NodeJS.Timeout | undefined;
    const finish = () => {
      clearTimeout(timer);
      clearInterval(resend);
      try {
        sock.close();
      } catch {
        /* closed */
      }
      resolve(printersFromRecords(records, types));
    };
    sock.on('error', () => finish());
    sock.on('message', (msg) => {
      try {
        const m = decodeDns(new Uint8Array(msg));
        if ((m.flags & 0x8000) === 0) return; // a query, not a response
        records.push(...m.answers, ...m.additionals);
      } catch {
        /* ignore malformed packets */
      }
    });
    sock.bind(0, () => {
      const send = () => {
        if (address === '224.0.0.251') {
          // send on every IPv4 interface so multi-homed boxes (Wi-Fi + hotspot) find printers on both
          const ifaces = Object.values(networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal);
          if (ifaces.length === 0) sock.send(query, port, address);
          for (const i of ifaces) {
            try {
              sock.setMulticastInterface(i!.address);
              sock.send(query, port, address);
            } catch {
              /* interface without multicast */
            }
          }
        } else sock.send(query, port, address);
      };
      try {
        if (address === '224.0.0.251') sock.setMulticastTTL(255);
        send();
      } catch {
        finish();
        return;
      }
      resend = setInterval(() => {
        try {
          send();
        } catch {
          /* ignore */
        }
      }, o.resendMs ?? 1000);
      timer = setTimeout(finish, timeoutMs);
    });
  });
}
