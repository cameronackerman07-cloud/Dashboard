// Finds where each question sits in an exam paper, from the position of the
// paper's text. Pure, so it's testable; components/paper-cutter.ts draws the
// pages and cuts the pictures out. Positions are fractions of the page (0–1).

export type PaperText = { str: string; x: number; y: number; w: number; h: number }; // y is the top
export type PaperPage = { items: PaperText[] };
export type Segment = { page: number; top: number; bottom: number };
export type FoundQuestion = { number: number; kind: "mcq" | "written"; marks: number | null; text: string; segments: Segment[] };

type Line = { page: number; y: number; h: number; x: number; first: string; text: string };

const TOP = 0.045; // page headers
const BOTTOM = 0.935; // page numbers
const PAD = 0.008;

const HEADING = /^Question\s+(\d{1,2})\b(.*)$/i;
const STOP = /^(End of (Question|paper|Section|exam)|Section\s+(I|II|III|IV|V)\b(?!.*continued)|BLANK PAGE|Section (I|II|III) extra writing space)/i;
const IGNORE = /^(Please turn over|Do NOT write in this area|Office Use Only|Question \d+ continues|.{0,6}continues on (the next )?page|©)/i;

export function pageLines(pages: PaperPage[]): Line[] {
  const out: Line[] = [];
  pages.forEach((p, page) => {
    const items = p.items.filter((i) => i.str.trim() && i.y >= TOP && i.y < BOTTOM).sort((a, b) => a.y - b.y || a.x - b.x);
    let row: PaperText[] = [];
    const flush = () => {
      if (!row.length) return;
      row.sort((a, b) => a.x - b.x);
      out.push({
        page,
        y: Math.min(...row.map((i) => i.y)),
        h: Math.max(...row.map((i) => i.h)),
        x: row[0].x,
        first: row[0].str.trim(),
        text: row.map((i) => i.str.trim()).join(" ").replace(/\s+/g, " ").trim(),
      });
      row = [];
    };
    for (const i of items) {
      if (row.length && Math.abs(i.y - row[0].y) > 0.006) flush();
      row.push(i);
    }
    flush();
  });
  return out;
}

export function findQuestions(pages: PaperPage[]): FoundQuestion[] {
  const lines = pageLines(pages);
  const firstWritten = lines.findIndex((l) => {
    const m = HEADING.exec(l.text);
    return m && !/continue/i.test(m[2]);
  });
  type Mark = { line: number; number: number; kind: "mcq" | "written"; marks: number | null };
  const marks: Mark[] = [];

  // Section I: a bare number in the left margin, counting up from 1, with options A to D.
  const mcqEnd = firstWritten < 0 ? lines.length : firstWritten;
  let want = 1;
  for (let i = 0; i < mcqEnd; i++) {
    const l = lines[i];
    const m = /^(\d{1,2})[.)]?$/.exec(l.first) ?? /^(\d{1,2})[.)]?\s{1,}\S/.exec(l.first);
    if (!m || Number(m[1]) !== want || l.x > 0.25) continue;
    if (want > 1 && Math.abs(l.x - lines[marks[0].line].x) > 0.04) continue;
    const after = lines.slice(i, Math.min(mcqEnd, i + 60));
    if (!/(^|\s)\(?A[.)]/.test(after.map((a) => a.text).join(" ")) || !/(^|\s)\(?D[.)]/.test(after.map((a) => a.text).join(" "))) continue;
    marks.push({ line: i, number: want, kind: "mcq", marks: 1 });
    want++;
  }
  if (marks.length < 2 && firstWritten >= 0) marks.length = 0; // one stray number isn't a section

  let last = 0;
  for (let i = Math.max(0, firstWritten); i < lines.length && firstWritten >= 0; i++) {
    const m = HEADING.exec(lines[i].text);
    if (!m || /continue/i.test(m[2]) || Number(m[1]) <= last) continue;
    last = Number(m[1]);
    const n = /\(\s*(\d{1,3})\s*marks?\s*\)/i.exec(m[2]);
    marks.push({ line: i, number: last, kind: "written", marks: n ? Number(n[1]) : null });
  }

  return marks.map((mk, k) => {
    const limit = marks[k + 1]?.line ?? lines.length;
    let end = limit;
    for (let i = mk.line + 1; i < limit; i++) if (STOP.test(lines[i].text)) { end = i; break; }
    const start = lines[mk.line];
    const body = lines.slice(mk.line, end).filter((l) => !IGNORE.test(l.text) && !(l.text !== start.text && HEADING.test(l.text)));
    const stopLine = lines[end];
    const segments: Segment[] = [];
    for (const page of [...new Set(body.map((l) => l.page))]) {
      const onPage = body.filter((l) => l.page === page);
      const top = page === start.page ? start.y - PAD : Math.max(TOP, onPage[0].y - 0.06);
      const bottom = stopLine && stopLine.page === page ? stopLine.y - PAD / 2 : BOTTOM;
      if (bottom - top > 0.01) segments.push({ page, top: Math.max(0, top), bottom });
    }
    return { number: mk.number, kind: mk.kind, marks: mk.marks, text: body.map((l) => l.text).join("\n").slice(0, 3000), segments };
  });
}

// --- Sorting into topics ---------------------------------------------------

const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

// Used when the AI can't be reached: the topic whose keywords turn up most.
export function guessTopic(text: string, topics: { name: string; ideas: string[] }[]): string {
  const hay = ` ${words(text)} `;
  let best = "";
  let top = 0;
  for (const t of topics) {
    let score = hay.includes(` ${words(t.name)} `) ? 3 : 0;
    for (const idea of t.ideas) {
      if (hay.includes(` ${words(idea)} `)) score += 2;
      else for (const w of words(idea).split(" ")) if (w.length > 5 && hay.includes(` ${w}`)) score += 0.5;
    }
    if (score > top) {
      top = score;
      best = t.name;
    }
  }
  return top >= 1 ? best : "";
}

export function yearFromName(name: string): string {
  return /(?<!\d)(19[89]\d|20[0-4]\d)(?!\d)/.exec(name)?.[1] ?? "";
}

// --- Cutting off empty answer lines ----------------------------------------

export type RowInfo = { ink: number; span: number; runs: number }; // per pixel row: dark pixels, left-to-right reach, separate dark pieces (0–1, 0–1, count)

const blank = (r: RowInfo) => r.ink < 0.0015;
// A ruled or dotted writing line: reaches right across, and is one long piece or many tiny equal ones.
const ruled = (r: RowInfo) => r.span > 0.6 && (r.ink > 0.5 || r.runs > 40);

// The [from, to) pixel-row bands worth keeping: trims blank space, and drops
// blocks of two or more writing lines (with only blank rows between them).
export function keepBands(rows: RowInfo[], gap = 14): [number, number][] {
  const n = rows.length;
  const drop = new Uint8Array(n);
  let i = 0;
  while (i < n) {
    if (!blank(rows[i]) && !ruled(rows[i])) {
      i++;
      continue;
    }
    let j = i;
    let lines = 0;
    let thick = 0;
    let tooThick = false;
    while (j < n && (blank(rows[j]) || ruled(rows[j]))) {
      if (ruled(rows[j])) {
        if (thick === 0) lines++;
        thick++;
        if (thick > 7) tooThick = true;
      } else thick = 0;
      j++;
    }
    const edge = i === 0 || j === n;
    if (!tooThick && (lines >= 2 || (edge && lines >= 1) || lines === 0)) {
      const from = i === 0 ? 0 : Math.min(j, i + gap);
      const to = j === n ? n : Math.max(i, j - gap);
      for (let k = from; k < to; k++) drop[k] = lines === 0 && !edge && j - i < gap * 5 ? 0 : 1;
      // Keep the little margin free of stray writing lines.
      if (lines > 0) for (let k = i; k < j; k++) if (ruled(rows[k])) drop[k] = 1;
    }
    i = j;
  }
  const out: [number, number][] = [];
  for (let k = 0; k < n; k++) {
    if (drop[k]) continue;
    const start = k;
    while (k < n && !drop[k]) k++;
    if (rows.slice(start, k).some((r) => !blank(r) && !ruled(r)) || rows.slice(start, k).some((r) => !blank(r))) out.push([start, k]);
  }
  return out;
}
