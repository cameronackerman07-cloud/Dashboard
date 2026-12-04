// Finds where each question sits in an exam paper, from the position of the
// paper's text. Pure, so it's testable; components/paper-cutter.ts draws the
// pages and cuts the pictures out. Positions are fractions of the page (0–1).

export type PaperText = { str: string; x: number; y: number; w: number; h: number }; // y is the top
export type PaperPage = { items: PaperText[] };
export type Segment = { page: number; top: number; bottom: number };
// One readable page. Two pages scanned side by side become two of these.
export type Part = { page: number; left: number; right: number };
export type FoundQuestion = { number: number; kind: "mcq" | "written"; marks: number | null; text: string; segments: Segment[] };

type Line = { page: number; y: number; h: number; x: number; first: string; text: string };

const TOP = 0.045; // page headers
const BOTTOM = 0.935; // page numbers
const PAD = 0.008;

const NUMBERS = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen".split(" ");
const HEADING_RE = new RegExp(`^Question\\s*(?:No\\.?\\s*)?(\\d{1,2}|${NUMBERS.slice(1).reverse().join("|")})\\b(.*)$`, "i");
// A line that starts a question: its number and the rest of the line.
function heading(text: string): { n: number; rest: string } | null {
  const m = HEADING_RE.exec(text);
  if (!m) return null;
  const n = /^\d/.test(m[1]) ? Number(m[1]) : NUMBERS.indexOf(m[1].toLowerCase());
  const rest = m[2];
  // "Questions 1 – 10 are…" and "Question 3 asks you…" aren't headings.
  if (/^\s*(?:[-–—‐]|to\b|and\b)\s*(?:question\s*)?\d/i.test(rest) || /^\s*(?:is|are|was|asks|uses|requires|should)\b/i.test(rest)) return null;
  return { n, rest };
}
const continued = (rest: string) => /contin/i.test(rest);
const bareHeading = (rest: string) => /^\s*(?:[:.(\[]|[-–—]|$|\d+\s*marks?|marks?|solutions?|start|begin|use)/i.test(rest);
const hasOptions = (text: string) => ["A", "B", "C", "D"].every((o) => new RegExp(`(^|\\s)\\(?${o}(?:[.):]|\\s|$)`).test(text));
const MAX_PAGES_EACH = 8;
const STOP = /^(End of (the )?(Question|paper|Section|exam|test|task|assessment)|Section\s+(I|II|III|IV|V|\d)\b(?!.*continued)|BLANK PAGE|This page (is|has been) (intentionally )?(left )?blank|Section (I|II|III) extra writing space|(suggested |worked |sample )?(solutions|answers)\b.{0,40}$|marking (guidelines?|scheme|criteria)|(table of )?standard integrals$|.{0,40}multiple[ -]choice answer sheet\b.{0,20}$)/i;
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
    const h = heading(l.text);
    return !!h && !continued(h.rest);
  });
  type Mark = { line: number; number: number; kind: "mcq" | "written"; marks: number | null };
  let marks: Mark[] = [];

  // Section I: a bare number (or Q1.) in the left margin, counting up from 1, with options A to D.
  const mcqEnd = firstWritten < 0 ? lines.length : firstWritten;
  let want = 1;
  for (let i = 0; i < mcqEnd; i++) {
    const l = lines[i];
    const m = /^Q?\s?(\d{1,2})\s?[.):]?$/i.exec(l.first) ?? /^Q?\s?(\d{1,2})[.):]?\s+\S/i.exec(l.first) ?? /^Q\s?(\d{1,2})[.):]/i.exec(l.first);
    if (!m || l.x > 0.25) continue;
    const n = Number(m[1]);
    // One number can be missed when a diagram gets in the way.
    if (n !== want && !(want > 2 && n === want + 1)) continue;
    if (want > 1 && Math.abs(l.x - lines[marks[0].line].x) > 0.04) continue;
    if (!hasOptions(lines.slice(i, Math.min(mcqEnd, i + 60)).map((a) => a.text).join(" "))) continue;
    marks.push({ line: i, number: n, kind: "mcq", marks: 1 });
    want = n + 1;
  }
  if (marks.length < 2 && firstWritten >= 0) marks = []; // one stray number isn't a section

  let last = 0;
  let cutoff = lines.length;
  const body = (from: number, to: number) => lines.slice(from, to).map((l) => l.text).join("\n");
  for (let i = Math.max(0, firstWritten); i < lines.length && firstWritten >= 0; i++) {
    const h = heading(lines[i].text);
    if (!h || continued(h.rest)) continue;
    if (h.n < last && bareHeading(h.rest)) {
      cutoff = i; // the numbers start again: the worked solutions
      break;
    }
    if (h.n <= last) continue;
    last = h.n;
    const n = /\(?\s*(\d{1,3})\s*marks?\s*\)?/i.exec(h.rest);
    marks.push({ line: i, number: h.n, kind: "written", marks: n ? Number(n[1]) : null });
  }
  // Some schools head multiple choice with "QUESTION ONE".
  marks.forEach((mk, k) => {
    if (mk.kind === "written" && mk.marks === null && mk.number <= 20 && hasOptions(body(mk.line, marks[k + 1]?.line ?? cutoff)) && body(mk.line, marks[k + 1]?.line ?? cutoff).length < 900) {
      mk.kind = "mcq";
      mk.marks = 1;
    }
  });

  return marks.map((mk, k) => {
    const limit = marks[k + 1]?.line ?? cutoff;
    let end = limit;
    for (let i = mk.line + 1; i < limit; i++) if (STOP.test(lines[i].text)) { end = i; break; }
    const start = lines[mk.line];
    for (let i = mk.line + 1; i < end; i++) if (lines[i].page - start.page >= MAX_PAGES_EACH) { end = i; break; }
    const kept = lines.slice(mk.line, end).filter((l) => !IGNORE.test(l.text) && !(l.text !== start.text && !!heading(l.text)));
    const stopLine = lines[end];
    const segments: Segment[] = [];
    for (const page of [...new Set(kept.map((l) => l.page))]) {
      const onPage = kept.filter((l) => l.page === page);
      if (page !== start.page && onPage.every((l) => l.y < 0.1)) continue;
      const top = page === start.page ? start.y - PAD : Math.max(TOP, onPage[0].y - 0.06);
      const bottom = stopLine && stopLine.page === page ? stopLine.y - PAD / 2 : BOTTOM;
      if (bottom - top > 0.01) segments.push({ page, top: Math.max(0, top), bottom });
    }
    return { number: mk.number, kind: mk.kind, marks: mk.marks, text: kept.map((l) => l.text).join("\n").slice(0, 3000), segments };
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

// Answers, not questions: marking guidelines, feedback, samples.
export function isAnswersFile(name: string): boolean {
  return /(^|[^a-z])(mg|marking|guidelines?|feedback|sample-?answers?|answer-?booklet)([^a-z]|$)/i.test(name.replace(/[_\s]+/g, "-").replace(/\.pdf$/i, ""));
}

// A sheet that is wider than tall holds two pages side by side: split it.
export function splitSheet(page: number, items: PaperText[], aspect: number): { part: Part; page: PaperPage }[] {
  if (aspect < 1.2) return [{ part: { page, left: 0, right: 1 }, page: { items } }];
  return [0, 0.5].map((left) => ({
    part: { page, left, right: left + 0.5 },
    page: { items: items.filter((i) => (i.x >= 0.5) === (left === 0.5)).map((i) => ({ ...i, x: (i.x - left) * 2, w: i.w * 2 })) },
  }));
}

// "Scan text.json" from the reader on the student's Mac: file name → pages of
// [words, x, y, width, height]. 0 means the PDF already has readable text.
export function scanPages(value: unknown): PaperText[][] | null {
  if (!Array.isArray(value)) return null;
  return value.map((p) =>
    (Array.isArray(p) ? p : []).flatMap((i) => {
      if (!Array.isArray(i) || typeof i[0] !== "string" || i.slice(1, 5).some((n) => typeof n !== "number") || i.length < 5) return [];
      return [{ str: i[0], x: i[1], y: i[2], w: i[3], h: i[4] }];
    }),
  );
}

// Which of the student's subjects a paper in ".../Subject/Source/file.pdf" is for.
export function placeInFolder(path: string, courses: string[]): { courses: string[]; source: string } | null {
  const dirs = path.split("/").slice(0, -1);
  for (let i = dirs.length - 1; i >= 0; i--) {
    const d = dirs[i].trim().toLowerCase();
    const hit = courses.filter((c) => c.toLowerCase() === d || (d === "mathematics standard" && /^mathematics standard \d$/i.test(c)));
    if (hit.length) {
      const src = (dirs[i + 1] ?? "").toLowerCase();
      return { courses: hit, source: src === "nesa" ? "NESA" : src === "acehsc" ? "AceHSC" : /thsc/.test(src) ? "THSC Online" : "Other" };
    }
  }
  return null;
}
