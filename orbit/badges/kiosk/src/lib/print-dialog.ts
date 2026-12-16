/**
 * Print path 2 — "system print dialog" (stock Android, no station): the badge page is rendered by
 * core in the worker as a grayscale PNG at 300 dpi, placed in a hidden iframe whose @page size is
 * the template media with zero margins, and window.print() hands it to the Android print service
 * (Pantum app / Mopria). In the dialog staff must pick the paper size and "Actual size / 100 %".
 */

export interface DialogPage {
  widthMm: number;
  heightMm: number;
}

const fmt = (n: number) => (Math.round(n * 100) / 100).toString();

/** The HTML document printed in the iframe. Pure (tested). */
export function buildPrintHtml(imageUrls: string[], page: DialogPage, title = 'Badge'): string {
  const w = fmt(page.widthMm);
  const h = fmt(page.heightMm);
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
  const imgs = imageUrls
    .map((u, i) => `<img src="${esc(u)}" alt=""${i < imageUrls.length - 1 ? ' class="br"' : ''}>`)
    .join('');
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
@page { size: ${w}mm ${h}mm; margin: 0; }
html, body { margin: 0; padding: 0; background: #fff; }
img { display: block; width: ${w}mm; height: ${h}mm; image-rendering: auto; }
img.br { break-after: page; page-break-after: always; }
@media screen { img { width: 100%; height: auto; } }
</style></head><body>${imgs}</body></html>`;
}

/**
 * Print PNG page(s) through the system dialog. Resolves once the dialog has been shown (Android
 * returns immediately; desktop Chrome after the dialog closes).
 */
export async function printViaDialog(pngs: Uint8Array[], page: DialogPage, title?: string): Promise<void> {
  const urls = pngs.map((p) => URL.createObjectURL(new Blob([p as Uint8Array<ArrayBuffer>], { type: 'image/png' })));
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.cssText = 'position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none;';
  document.body.appendChild(iframe);
  try {
    const doc = iframe.contentDocument!;
    doc.open();
    doc.write(buildPrintHtml(urls, page, title));
    doc.close();
    await Promise.all(
      Array.from(doc.images).map((img) =>
        img.complete ? Promise.resolve() : new Promise<void>((r) => ((img.onload = () => r()), (img.onerror = () => r()))),
      ),
    );
    iframe.contentWindow!.focus();
    iframe.contentWindow!.print();
  } finally {
    // Give the print service time to snapshot the document before cleaning up.
    setTimeout(() => {
      iframe.remove();
      urls.forEach((u) => URL.revokeObjectURL(u));
    }, 60000);
  }
}
