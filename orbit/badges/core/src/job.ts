/**
 * Glue: rendered pages → raster document → IPP Print-Job. Isomorphic.
 */
import type { GrayBitmap } from './bitmap.ts';
import { type IppClient, type PrintJobResult } from './ipp-client.ts';
import { encodePwgRaster } from './pwg.ts';
import { type RasterFormat, mediaColAttr } from './printer.ts';
import type { BadgeTemplate } from './templates.ts';
import { encodeUrf } from './urf.ts';

export interface EncodeDocumentOptions {
  format: RasterFormat;
  dpi: number;
  /** PWG media name for the PWG PageSizeName field. */
  media?: string;
  pageSizeMm?: { width: number; height: number };
  mediaType?: string;
  /** 3 draft, 4 normal, 5 high. */
  quality?: 3 | 4 | 5;
}

/** Encode pages in the printer's raster format. Every page must already be rendered at `dpi`. */
export function encodeDocument(pages: GrayBitmap[], o: EncodeDocumentOptions): Uint8Array {
  if (o.format === 'image/pwg-raster') {
    return encodePwgRaster(pages, {
      dpi: o.dpi,
      pageSizeName: o.media,
      pageSizeMm: o.pageSizeMm,
      mediaType: o.mediaType,
      printContentOptimize: 'text-and-graphics',
      printQuality: o.quality ?? 0,
    });
  }
  return encodeUrf(pages, { dpi: o.dpi, quality: o.quality ?? 0 });
}

export interface PrintPagesOptions {
  format: RasterFormat;
  dpi: number;
  template: Pick<BadgeTemplate, 'page'>;
  copies?: number;
  jobName?: string;
  quality?: 3 | 4 | 5;
  /** Send media-col (size + type) instead of the media keyword. Default true. */
  useMediaCol?: boolean;
  /** Send the media-type hint (cardstock…). Some printers reject unknown types; default false. */
  sendMediaType?: boolean;
  requestingUserName?: string;
}

/** Encode and submit pages as one Print-Job. */
export async function printPages(client: IppClient, pages: GrayBitmap[], o: PrintPagesOptions): Promise<PrintJobResult> {
  const doc = encodeDocument(pages, {
    format: o.format,
    dpi: o.dpi,
    media: o.template.page.media,
    pageSizeMm: { width: o.template.page.width, height: o.template.page.height },
    quality: o.quality,
  });
  const useCol = o.useMediaCol ?? true;
  return client.printJob({
    document: doc,
    format: o.format,
    jobName: o.jobName ?? 'Badge',
    copies: o.copies,
    media: useCol ? undefined : o.template.page.media,
    mediaCol: useCol
      ? mediaColAttr(o.template.page, { mediaType: o.sendMediaType ? o.template.page.mediaType : undefined })
      : undefined,
    printQuality: o.quality,
    printColorMode: 'monochrome',
    requestingUserName: o.requestingUserName,
  });
}
