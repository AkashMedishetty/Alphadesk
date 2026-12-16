/** Virtual printer for rehearsals: writes every page as a PNG (exactly what would print) and "prints" instantly. */
import { encodePng } from '@orbit/badge-core';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { MediaProfile } from '../media.ts';
import type { BackendJobState, PrintBackend, PrinterStatusLite, ProbeResult, RenderPlan, SubmitRequest } from './backend.ts';

export interface VirtualBackendOptions {
  outDir: string;
  /** Simulated print time per job (ms). Default 0. */
  printMs?: number;
}

export class VirtualBackend implements PrintBackend {
  readonly kind = 'virtual' as const;
  private jobs = new Map<string, { doneAt: number; files: string[] }>();
  private seq = 0;

  private o: VirtualBackendOptions;

  constructor(o: VirtualBackendOptions) {
    this.o = o;
  }

  async probe(): Promise<ProbeResult> {
    return {
      name: 'Virtual printer',
      makeAndModel: 'Orbit virtual printer (PNG files)',
      formats: ['image/png'],
      resolutions: [150, 300, 600],
      driverOptions: [],
      deviceId: null,
      uri: `file://${this.o.outDir}`,
      status: await this.status(),
    };
  }

  async status(): Promise<PrinterStatusLite> {
    const busy = [...this.jobs.values()].some((j) => j.doneAt > Date.now());
    return {
      state: busy ? 'processing' : 'idle',
      summary: busy ? 'Printing' : 'Ready (virtual)',
      acceptingJobs: true,
      tonerPercent: 100,
      tonerLow: false,
      mediaEmpty: false,
      mediaJam: false,
      doorOpen: false,
      offline: false,
      hasError: false,
      reasons: [],
      makeAndModel: 'Orbit virtual printer',
      marginsMm: { top: 0, right: 0, bottom: 0, left: 0 },
      message: `Pages are saved as PNG in ${this.o.outDir}`,
      checkedAt: new Date().toISOString(),
    };
  }

  async renderPlan(_profile: MediaProfile | null, preferDpi: number): Promise<RenderPlan> {
    return { dpi: preferDpi, marginsMm: 4 };
  }

  async submit(req: SubmitRequest): Promise<{ externalId: string }> {
    mkdirSync(this.o.outDir, { recursive: true });
    const id = String(++this.seq);
    const files: string[] = [];
    req.pages.forEach((p, i) => {
      const f = join(this.o.outDir, `${req.jobId}-p${i + 1}.png`);
      writeFileSync(f, encodePng(p, { dpi: req.dpi, level: 1 }));
      files.push(f);
    });
    this.jobs.set(id, { doneAt: Date.now() + (this.o.printMs ?? 0), files });
    return { externalId: id };
  }

  async jobState(externalId: string): Promise<BackendJobState> {
    const j = this.jobs.get(externalId);
    if (!j) return { state: 'done', reasons: ['job-not-found'] };
    return j.doneAt <= Date.now() ? { state: 'done', reasons: [] } : { state: 'processing', reasons: [] };
  }

  async cancel(externalId: string): Promise<void> {
    this.jobs.delete(externalId);
  }

  filesFor(externalId: string): string[] {
    return this.jobs.get(externalId)?.files ?? [];
  }
}
