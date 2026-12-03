import katex from "katex";
import "katex/dist/katex.min.css";
import { Fragment } from "react";
import { splitMaths } from "@/lib/maths";

// Text with properly set maths. KaTeX escapes what it's given (trust is off),
// so its HTML is safe to insert. Bad LaTeX shows as its source, never a crash.
function html(tex: string, block: boolean): string | null {
  try {
    return katex.renderToString(tex, { displayMode: block, throwOnError: true, trust: false, strict: "ignore", maxSize: 20, maxExpand: 300 });
  } catch {
    return null;
  }
}

export function MathText({ text, className }: { text: string; className?: string }) {
  return (
    <span className={`math-text${className ? ` ${className}` : ""}`}>
      {splitMaths(text).map((p, i) => {
        if (p.type === "text") return <Fragment key={i}>{p.value}</Fragment>;
        if (p.type === "bold") return <strong key={i}>{p.value}</strong>;
        if (p.type === "sup") return <sup key={i}>{p.value}</sup>;
        if (p.type === "sub") return <sub key={i}>{p.value}</sub>;
        const out = html(p.value, p.type === "block");
        if (out === null) return <Fragment key={i}>{p.value}</Fragment>;
        return <span key={i} className={p.type === "block" ? "math-block" : undefined} dangerouslySetInnerHTML={{ __html: out }} />;
      })}
    </span>
  );
}
