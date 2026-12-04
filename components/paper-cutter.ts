import { findQuestions, keepBands, splitSheet, type FoundQuestion, type PaperPage, type PaperText, type Part, type RowInfo, type Segment } from "@/lib/hsc-paper";

// Runs in the browser: draws an exam paper's pages with pdf.js and cuts a
// picture of each question. Nothing is uploaded.

export type CutQuestion = Omit<FoundQuestion, "segments"> & { image: Blob; wholePage: boolean };
const PAGE_WIDTH = 1200;
const MAX_PAGES = 80;
const MAX_HEIGHT = 9000; // iPads refuse very tall canvases

function rowInfo(d: ImageData): RowInfo[] {
  const { data, width, height } = d;
  const rows: RowInfo[] = [];
  for (let y = 0; y < height; y++) {
    let ink = 0;
    let runs = 0;
    let first = -1;
    let last = -1;
    let on = false;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const dark = data[i] + data[i + 1] + data[i + 2] < 600;
      if (dark) {
        ink++;
        if (!on) runs++;
        if (first < 0) first = x;
        last = x;
      }
      on = dark;
    }
    rows.push({ ink: ink / width, span: first < 0 ? 0 : (last - first) / width, runs });
  }
  return rows;
}

const toBlob = (c: HTMLCanvasElement) =>
  new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("Couldn't make the picture."))), "image/webp", 0.85));

function newCanvas(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("This browser couldn't draw the paper.");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, w, h);
  return { c, ctx };
}

// `scanned` is the text of a scanned paper, if it has been read already.
// `splitOnly` gives back nothing when the paper can't be split into questions.
export async function cutPaper(
  file: Blob,
  onProgress: (done: number, total: number) => void,
  { scanned = null, splitOnly = false }: { scanned?: PaperText[][] | null; splitOnly?: boolean } = {},
): Promise<CutQuestion[]> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/legacy/build/pdf.worker.min.mjs", import.meta.url).toString();
  const task = pdfjs.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    wasmUrl: "/pdfjs/wasm/",
    cMapUrl: "/pdfjs/cmaps/",
    standardFontDataUrl: "/pdfjs/standard_fonts/",
  });
  const doc = await task.promise;
  try {
    if (doc.numPages > MAX_PAGES) throw new Error(`That PDF has ${doc.numPages} pages. The limit is ${MAX_PAGES}, so add one paper at a time.`);
    const pages: PaperPage[] = [];
    const parts: Part[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const vp = page.getViewport({ scale: 1 });
      const text = await page.getTextContent();
      const items = text.items.flatMap((t) => {
        if (!("str" in t) || !t.str.trim()) return [];
        const m = pdfjs.Util.transform(vp.transform, t.transform);
        if (Math.abs(m[1]) > Math.abs(m[0])) return []; // sideways margin text
        const h = Math.hypot(m[2], m[3]);
        return [{ str: t.str, x: m[4] / vp.width, y: (m[5] - h) / vp.height, w: t.width / vp.width, h: h / vp.height }];
      });
      for (const s of splitSheet(n - 1, scanned ? (scanned[n - 1] ?? []) : items, vp.width / vp.height)) {
        pages.push(s.page);
        parts.push(s.part);
      }
    }

    let found = findQuestions(pages);
    const wholePage = found.length === 0;
    if (wholePage && splitOnly) return [];
    if (wholePage) {
      // A scan, or an unusual layout: keep each page as one picture.
      found = pages.map((p, i) => ({ number: i + 1, kind: "written" as const, marks: null, text: p.items.map((t) => t.str).join(" ").slice(0, 3000), segments: [{ page: i, top: 0, bottom: 1 }] }));
    }

    let shown: { page: number; c: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null = null;
    const draw = async (index: number) => {
      if (shown?.page === index) return shown;
      const page = await doc.getPage(index + 1);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: PAGE_WIDTH / (base.width * (base.width / base.height < 1.2 ? 1 : 0.5)) });
      const { c, ctx } = newCanvas(Math.round(viewport.width), Math.round(viewport.height));
      await page.render({ canvas: c, canvasContext: ctx, viewport }).promise;
      if (shown) shown.c.width = 0; // frees the memory straight away on iPads
      shown = { page: index, c, ctx };
      return shown;
    };

    const out: CutQuestion[] = [];
    for (let q = 0; q < found.length; q++) {
      const image = await cutOne(found[q].segments, parts, draw, wholePage);
      if (image) out.push({ number: found[q].number, kind: found[q].kind, marks: found[q].marks, text: found[q].text, image, wholePage });
      onProgress(q + 1, found.length);
    }
    return out;
  } finally {
    await task.destroy();
  }
}

async function cutOne(
  segments: Segment[],
  pageParts: Part[],
  draw: (page: number) => Promise<{ c: HTMLCanvasElement; ctx: CanvasRenderingContext2D }>,
  wholePage: boolean,
): Promise<Blob | null> {
  const parts: ImageData[] = [];
  let height = 0;
  let left = Infinity;
  let right = 0;
  for (const s of segments) {
    const part = pageParts[s.page];
    const { c, ctx } = await draw(part.page);
    const full = Math.round(c.width * (part.right - part.left));
    const inset = wholePage ? 0 : Math.round(full * (full < c.width ? 0.015 : 0.045)); // skips the sideways margin notes
    const x0 = Math.round(c.width * part.left) + inset;
    const y = Math.round(s.top * c.height);
    const h = Math.max(1, Math.min(c.height, Math.round(s.bottom * c.height)) - y);
    const w = full - inset * 2;
    const area = ctx.getImageData(x0, y, w, h);
    for (const [from, to] of keepBands(rowInfo(area))) {
      if (height + to - from > MAX_HEIGHT) break;
      const band = ctx.getImageData(x0, y + from, w, to - from);
      parts.push(band);
      height += band.height;
      for (let py = 0; py < band.height; py++) {
        for (let px = 0; px < w; px++) {
          const i = (py * w + px) * 4;
          if (band.data[i] + band.data[i + 1] + band.data[i + 2] < 600) {
            if (px < left) left = px;
            if (px > right) right = px;
          }
        }
      }
    }
  }
  if (!parts.length || right <= left) return null;
  const pad = 20;
  const { c, ctx } = newCanvas(right - left + 1 + pad * 2, height + pad * 2);
  let y = pad;
  for (const p of parts) {
    ctx.putImageData(p, pad - left, y, left, 0, right - left + 1, p.height);
    y += p.height;
  }
  const blob = await toBlob(c);
  c.width = 0;
  return blob;
}

// A smaller JPEG to send for marking, kept under `maxChars`.
export async function toSendable(blob: Blob, maxChars = 800_000): Promise<string> {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    for (const [width, quality] of [[1100, 0.8], [1000, 0.6], [800, 0.5], [600, 0.4]] as const) {
      const scale = Math.min(1, width / img.naturalWidth, 4000 / img.naturalHeight);
      const { c, ctx } = newCanvas(Math.max(1, Math.round(img.naturalWidth * scale)), Math.max(1, Math.round(img.naturalHeight * scale)));
      ctx.drawImage(img, 0, 0, c.width, c.height);
      const out = c.toDataURL("image/jpeg", quality);
      if (out.length <= maxChars) return out;
    }
    throw new Error("That question's picture is too big to send.");
  } finally {
    URL.revokeObjectURL(url);
  }
}
