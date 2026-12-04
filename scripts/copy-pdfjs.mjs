// Copies pdf.js's image decoders, fonts and character maps into public/ so
// scanned papers can be drawn. Runs before dev and build.
import fs from "node:fs";
for (const d of ["wasm", "cmaps", "standard_fonts"]) {
  fs.cpSync(`node_modules/pdfjs-dist/${d}`, `public/pdfjs/${d}`, { recursive: true, filter: (f) => !/quickjs/i.test(f) });
}
