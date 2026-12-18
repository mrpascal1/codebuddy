/** Saving files from the page: a temporary link with `download`, which works from file:// in every browser. */
export function downloadBlob(name: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** A name part with only safe characters (as the JSON save does). */
export function safePart(s: string): string {
  return s.replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'project';
}

/** `<project>-<stem>.<ext>`, e.g. `nowinandroid-code-packages.svg`. */
export function exportName(project: string, stem: string, ext: string): string {
  return `${safePart(project)}-${stem}.${ext}`;
}

/**
 * Largest canvas we ask for. Browsers differ (Chrome and Safari allow 16,384 px a side and about 268 million pixels,
 * Firefox has been measured near 125 million), and low-memory devices allow less, so we stay under all of them
 * and step down again if the browser still refuses.
 */
export const CANVAS_MAX_SIDE = 16_384;
export const CANVAS_MAX_AREA = 120_000_000;

export interface PngResult {
  blob: Blob;
  /** Scale actually used (smaller than asked for when the image would be too large). */
  scale: number;
  width: number;
  height: number;
}

/** The largest scale ≤ `wanted` that keeps a w×h drawing inside the canvas limits. */
export function fitScale(w: number, h: number, wanted: number): number {
  return Math.min(wanted, CANVAS_MAX_SIDE / w, CANVAS_MAX_SIDE / h, Math.sqrt(CANVAS_MAX_AREA / (w * h)));
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('The browser could not draw the SVG image.'));
    img.src = src;
  });
}

class TaintedError extends Error {}

function canvasBlob(cv: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve, reject) => {
    try {
      cv.toBlob((b) => resolve(b), 'image/png');
    } catch (e) {
      // A browser that treats the SVG image as cross-origin refuses to save the canvas.
      reject(e instanceof DOMException && e.name === 'SecurityError' ? new TaintedError(e.message) : e);
    }
  });
}

async function render(src: string, w: number, h: number, wanted: number): Promise<PngResult> {
  const img = await loadImage(src);
  let scale = fitScale(w, h, wanted);
  for (let attempt = 0; attempt < 4; attempt++, scale /= 2) {
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.floor(w * scale));
    cv.height = Math.max(1, Math.floor(h * scale));
    const ctx = cv.getContext('2d');
    if (!ctx) continue;
    ctx.drawImage(img, 0, 0, cv.width, cv.height);
    const blob = await canvasBlob(cv);
    if (blob && blob.size > 0) return { blob, scale, width: cv.width, height: cv.height };
  }
  throw new Error('The image is too large for this browser. Try a smaller size, or export SVG instead.');
}

/** Draws an SVG document (of size w×h) into a PNG at `wanted`× scale, stepping down if the browser refuses. */
export async function svgToPng(svg: string, w: number, h: number, wanted: number): Promise<PngResult> {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    return await render(url, w, h, wanted);
  } catch (e) {
    if (!(e instanceof TaintedError)) throw e;
    // Fall back to a data URL, which every browser treats as same-origin.
    return render(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`, w, h, wanted);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Size of an SVG document from its root `width`/`height` attributes. */
export function svgSize(svg: string): { w: number; h: number } {
  const m = svg.match(/<svg[^>]*\swidth="(\d+(?:\.\d+)?)"[^>]*\sheight="(\d+(?:\.\d+)?)"/);
  return { w: m ? Number(m[1]) : 800, h: m ? Number(m[2]) : 600 };
}
