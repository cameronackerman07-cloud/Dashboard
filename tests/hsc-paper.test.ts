import assert from "node:assert/strict";
import { test } from "node:test";
import { findQuestions, guessTopic, isAnswersFile, keepBands, placeInFolder, scanPages, splitSheet, yearFromName, type PaperPage, type RowInfo } from "@/lib/hsc-paper";
import { fixJsonBackslashes, splitMaths } from "@/lib/maths";

const page = (...rows: [number, number, string][]): PaperPage => ({ items: rows.map(([x, y, str]) => ({ str, x, y, w: 0.3, h: 0.015 })) });
const opts = (y: number): [number, number, string][] => [[0.15, y, "A. one"], [0.15, y + 0.03, "B. two"], [0.15, y + 0.06, "C. three"], [0.15, y + 0.09, "D. four"]];

test("finds multiple choice and written questions, across pages", () => {
  const found = findQuestions([
    page([0.1, 0.1, "2024"], [0.1, 0.2, "Total marks: 100"], [0.1, 0.3, "Attempt Questions 1–10"]),
    page([0.1, 0.06, "Section I"], [0.1, 0.1, "1"], [0.15, 0.1, "What is the gradient?"], ...opts(0.15), [0.1, 0.4, "2"], [0.15, 0.4, "Which graph?"], ...opts(0.45), [0.5, 0.95, "2"]),
    page([0.1, 0.06, "Section II"], [0.1, 0.1, "Question 11 (4 marks)"], [0.1, 0.15, "Solve it."], [0.1, 0.5, "Question 12 (3 marks)"], [0.1, 0.55, "(a) Start"], [0.1, 0.9, "Question 12 continues on page 4"]),
    page([0.1, 0.06, "Question 12 (continued)"], [0.1, 0.1, "(b) Finish"], [0.1, 0.4, "End of Question 12"], [0.1, 0.5, "Question 13 (1 mark)"], [0.1, 0.55, "Name it."], [0.1, 0.7, "End of paper"]),
  ]);
  assert.deepEqual(found.map((q) => [q.number, q.kind, q.marks]), [[1, "mcq", 1], [2, "mcq", 1], [11, "written", 4], [12, "written", 3], [13, "written", 1]]);
  const q12 = found[3];
  assert.deepEqual(q12.segments.map((s) => s.page), [2, 3]);
  assert.ok(/Start[\s\S]*Finish/.test(q12.text) && !/End of|continue/i.test(q12.text));
  assert.ok(q12.segments[1].bottom < 0.4);
  assert.ok(found[0].segments[0].bottom < 0.4 && found[1].text.includes("Which graph"));
});

test("a paper with no readable text finds nothing (so pages are kept whole)", () => {
  assert.deepEqual(findQuestions([{ items: [] }, page([0.1, 0.2, "Just notes"])]), []);
});

test("blank answer lines are cut out but content and grids stay", () => {
  const B: RowInfo = { ink: 0, span: 0, runs: 0 };
  const T: RowInfo = { ink: 0.1, span: 0.5, runs: 30 };
  const L: RowInfo = { ink: 0.9, span: 0.9, runs: 1 };
  const G: RowInfo = { ink: 0.01, span: 0.8, runs: 9 };
  const many = (r: RowInfo, n: number) => Array<RowInfo>(n).fill(r);
  const rows = [...many(T, 20), ...many(B, 30), L, ...many(B, 30), L, ...many(B, 30), L, ...many(B, 30), ...many(T, 20), ...many(B, 100)];
  const kept = keepBands(rows).reduce((n, [a, b]) => n + b - a, 0);
  assert.ok(kept >= 40 && kept < 110, String(kept));
  const grid = [L, ...many(G, 20), L, ...many(G, 20), L];
  assert.ok(keepBands(grid).reduce((n, [a, b]) => n + b - a, 0) >= 41);
});

test("topics and years", () => {
  const topics = [{ name: "Vectors", ideas: ["dot product"] }, { name: "Financial mathematics", ideas: ["compound interest"] }];
  assert.equal(guessTopic("Find the dot product of a and b", topics), "Vectors");
  assert.equal(guessTopic("zzz", topics), "");
  assert.equal(yearFromName("2024-hsc-maths-adv.pdf"), "2024");
  assert.equal(yearFromName("trial.pdf"), "");
});

test("maths is found, money is left alone, typed powers become real ones", () => {
  assert.deepEqual(splitMaths("Find \\(2^{7n}\\) now").map((p) => p.type), ["text", "inline", "text"]);
  assert.deepEqual(splitMaths("\\[\\frac{1}{2}\\]"), [{ type: "block", value: "\\frac{1}{2}" }]);
  assert.deepEqual(splitMaths("It costs $5 and $10 each").map((p) => p.type), ["text"]);
  assert.equal(splitMaths("so $x^2+1$ is").find((p) => p.type === "inline")?.value, "x^2+1");
  assert.deepEqual(splitMaths("(2^7n)"), [{ type: "text", value: "(2" }, { type: "sup", value: "7n" }, { type: "text", value: ")" }]);
  assert.equal(splitMaths("2^(7n)+1").find((p) => p.type === "sup")?.value, "7n");
  assert.equal(splitMaths("v_0 and snake_case_name").filter((p) => p.type === "sub").length, 1);
});

test("LaTeX inside JSON survives with or without doubled backslashes", () => {
  const read = (s: string) => JSON.parse(fixJsonBackslashes(s)).q;
  assert.equal(read('{"q":"\\(\\frac{1}{2}\\theta\\)"}'), "\\(\\frac{1}{2}\\theta\\)");
  assert.equal(read('{"q":"\\\\(\\\\frac{1}{2}\\\\)"}'), "\\(\\frac{1}{2}\\)");
  assert.equal(read('{"q":"a\\nThe \\"b\\" \\neq c"}'), 'a\nThe "b" \\neq c');
});

test("stops at the worked solutions and reads school-style headings", () => {
  const found = findQuestions([
    page([0.1, 0.1, "QUESTION ONE"], [0.1, 0.15, "Which is right?"], ...opts(0.2), [0.1, 0.5, "QUESTION TWO (15 marks) Start a new page"], [0.1, 0.55, "Solve it."]),
    page([0.1, 0.1, "Question 1:"], [0.1, 0.15, "The answer is 4"]),
  ]);
  assert.deepEqual(found.map((q) => [q.number, q.kind, q.marks]), [[1, "mcq", 1], [2, "written", 15]]);
  assert.ok(!found[1].text.includes("answer is 4"));
});

test("folders, answer files, scans and side-by-side sheets", () => {
  assert.deepEqual(placeInFolder("HSC Papers/Physics/NESA/a.pdf", ["Physics"]), { courses: ["Physics"], source: "NESA" });
  assert.equal(placeInFolder("HSC Papers/Biology/NESA/a.pdf", ["Physics"]), null);
  assert.deepEqual(placeInFolder("x/Mathematics Standard/AceHSC/a.pdf", ["Mathematics Standard 2"])?.courses, ["Mathematics Standard 2"]);
  assert.ok(isAnswersFile("2023-hsc-maths-adv-mg.pdf") && isAnswersFile("2021 marking feedback.pdf"));
  assert.ok(!isAnswersFile("2009-sydney-girls-trial-with-solutions-2.pdf"));
  assert.equal(scanPages(0), null);
  assert.equal(scanPages([[["Question 1", 0.1, 0.1, 0.2, 0.02], ["bad"]]])![0].length, 1);
  const two = splitSheet(3, [{ str: "L", x: 0.1, y: 0, w: 0.1, h: 0.01 }, { str: "R", x: 0.6, y: 0, w: 0.1, h: 0.01 }], 1.4);
  assert.deepEqual(two.map((t) => [t.part.page, t.page.items[0].str, Math.round(t.page.items[0].x * 10)]), [[3, "L", 2], [3, "R", 2]]);
});
