// Maths in text: LaTeX between \( \) or \[ \] (and $ or $$) is found here and
// drawn by components/MathText.tsx. Typed maths such as x^2 or 2^(7n) that a
// model writes anyway is turned into real powers too. Pure, so it's testable.

export const MATHS_RULES = `Write every piece of maths as LaTeX: \\( ... \\) inside a sentence and \\[ ... \\] on its own line.
Use \\frac, \\sqrt, ^{...} and _{...} properly, for example \\( 2^{7n} \\) and \\( \\frac{a+b}{c+d} \\). Never type maths as plain text like 2^7n.
Put ordinary words, units of time and money outside the maths. Don't use $ for maths. Apart from maths, use plain text: no markdown.`;

export type Piece = { type: "text" | "inline" | "block" | "sup" | "sub" | "bold"; value: string };

const DELIMITED = /\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|\$\$([\s\S]+?)\$\$|\$(?!\s)([^$\n]{1,400}?)(?<!\s)\$(?!\d)/g;
// Money ("$5 and $10") must not be read as maths.
const looksLikeMaths = (s: string) => /[\\^_=]/.test(s) || /^[A-Za-z]$/.test(s);

const PLAIN =
  /\*\*([^*\n]+)\*\*|\bsqrt\(([^()]{1,60})\)|(?<=[A-Za-z0-9)\]])\^(?:\(([^()]{1,40})\)|\{([^{}]{1,40})\}|([-−]?[A-Za-z0-9]+))|(?<=(?<![A-Za-z0-9_])[A-Za-z])_(?:\{([^{}]{1,20})\}|([A-Za-z0-9]{1,3})(?![A-Za-z0-9_]))/g;

function plainPieces(text: string): Piece[] {
  const out: Piece[] = [];
  let at = 0;
  for (const m of text.matchAll(PLAIN)) {
    if (m.index > at) out.push({ type: "text", value: text.slice(at, m.index) });
    if (m[1] !== undefined) out.push({ type: "bold", value: m[1] });
    else if (m[2] !== undefined) out.push({ type: "inline", value: `\\sqrt{${m[2]}}` });
    else if (m[6] !== undefined || m[7] !== undefined) out.push({ type: "sub", value: m[6] ?? m[7] });
    else out.push({ type: "sup", value: m[3] ?? m[4] ?? m[5] });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ type: "text", value: text.slice(at) });
  return out;
}

export function splitMaths(text: string): Piece[] {
  const out: Piece[] = [];
  let at = 0;
  for (const m of text.matchAll(DELIMITED)) {
    if (m[4] !== undefined && !looksLikeMaths(m[4])) continue;
    if (m.index > at) out.push(...plainPieces(text.slice(at, m.index)));
    const block = m[1] ?? m[3];
    out.push(block !== undefined ? { type: "block", value: block.trim() } : { type: "inline", value: (m[2] ?? m[4] ?? "").trim() });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push(...plainPieces(text.slice(at)));
  return out;
}

// Models often forget to double the backslashes of LaTeX inside JSON, which
// either breaks the JSON or turns \frac into a form feed. This doubles them.
export function fixJsonBackslashes(json: string): string {
  return json.replace(/\\(?:\\|["/]|u[0-9a-fA-F]{4}|([\s\S]))/g, (whole, next: string | undefined, offset: number) => {
    if (next === undefined) return whole;
    if (next === "n" && !/^(u|e|eq|abla|ot|otin|eg|mid|leq|geq)(?![A-Za-z])/.test(json.slice(offset + 2))) return whole;
    return `\\${whole}`;
  });
}
