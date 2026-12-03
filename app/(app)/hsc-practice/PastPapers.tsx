"use client";

import { useEffect, useMemo, useState } from "react";
import { cutPaper, toSendable } from "@/components/paper-cutter";
import { allQuestions, removeQuestions, saveQuestions, type SavedQuestion } from "@/components/paper-store";
import { topicsFor } from "@/lib/hsc";
import { guessTopic, yearFromName } from "@/lib/hsc-paper";
import { sortPaperQuestions } from "./actions";

// Real questions cut out of papers the student opens here. Pictures stay in
// this browser; only text (to sort) and the question being marked are sent.

export const SOURCES = ["NESA", "THSC Online", "AceHSC", "Other"];
const MAX_FILE = 40 * 1024 * 1024;

export type PickedQuestion = { image: string; text: string; course: string; topic: string };

function Shot({ blob, alt }: { blob: Blob; alt: string }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const u = URL.createObjectURL(blob);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [blob]);
  // eslint-disable-next-line @next/next/no-img-element
  return url ? <img className="paper-shot" src={url} alt={alt} /> : null;
}

const nameOf = (q: SavedQuestion) => (q.wholePage ? `Page ${q.number}` : `Question ${q.number}`);

export function PastPapers({ userId, course, model, onPick }: { userId: string; course: string; model: string; onPick: (q: PickedQuestion) => void }) {
  const [all, setAll] = useState<SavedQuestion[] | null>(null);
  const [source, setSource] = useState(SOURCES[0]);
  const [file, setFile] = useState<File | null>(null);
  const [fileKey, setFileKey] = useState(0);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [topic, setTopic] = useState("*");
  const [from, setFrom] = useState("");
  const [paper, setPaper] = useState("");
  const [kind, setKind] = useState("");
  const [openId, setOpenId] = useState("");
  const [confirmPaper, setConfirmPaper] = useState("");

  const topics = useMemo(() => topicsFor(course).flatMap((g) => g.topics), [course]);

  useEffect(() => {
    let live = true;
    allQuestions(userId)
      .then((list) => live && setAll(list))
      .catch(() => {
        if (!live) return;
        setAll([]);
        setError("This browser won't let the site save papers. Check you're not in a private window.");
      });
    return () => {
      live = false;
    };
  }, [userId]);

  useEffect(() => {
    setTopic("*");
    setPaper("");
    setOpenId("");
    setConfirmPaper("");
  }, [course]);

  const mine = useMemo(() => (all ?? []).filter((q) => q.course === course), [all, course]);
  const papers = useMemo(() => [...new Map(mine.map((q) => [q.paperId, q.paper])).entries()], [mine]);
  const usedTopics = useMemo(() => [...new Set(mine.map((q) => q.topic))].sort((a, b) => Number(!a) - Number(!b) || a.localeCompare(b)), [mine]);
  const shown = useMemo(
    () =>
      mine
        .filter((q) => (topic === "*" || q.topic === topic) && (!from || q.source === from) && (!paper || q.paperId === paper) && (!kind || q.kind === kind))
        .sort((a, b) => b.year.localeCompare(a.year) || a.paper.localeCompare(b.paper) || a.number - b.number || a.kind.localeCompare(b.kind)),
    [mine, topic, from, paper, kind],
  );
  const open = shown.find((q) => q.id === openId);

  async function add() {
    if (!file || progress) return;
    setError("");
    setNote("");
    if (!/\.pdf$/i.test(file.name) && file.type !== "application/pdf") return setError("Choose a PDF file.");
    if (file.size > MAX_FILE) return setError("That PDF is over 40 MB. Try a smaller one.");
    try {
      setProgress("Opening the paper…");
      const cut = await cutPaper(file, (d, t) => setProgress(`Cutting out questions: ${d} of ${t}`));
      if (cut.length === 0) throw new Error("No questions could be found in that PDF.");
      setProgress("Sorting into topics…");
      let sorted: string[] = [];
      let sortedByAi = false;
      try {
        const res = await sortPaperQuestions({ course, model, questions: cut.map((c) => c.text) });
        if (res.ok) {
          sorted = res.topics;
          sortedByAi = true;
        }
      } catch {
        // The keyword guess below still sorts them.
      }
      const paperId = crypto.randomUUID();
      const label = file.name.replace(/\.pdf$/i, "").replace(/[_-]+/g, " ").trim().slice(0, 80) || "Paper";
      const list: SavedQuestion[] = cut.map((c, i) => ({
        id: crypto.randomUUID(),
        paperId,
        paper: label,
        source,
        year: yearFromName(file.name),
        course,
        topic: sorted[i] || guessTopic(c.text, topics),
        number: c.number,
        kind: c.kind,
        marks: c.marks,
        wholePage: c.wholePage,
        text: c.text,
        image: c.image,
        addedAt: Date.now(),
      }));
      try {
        await saveQuestions(userId, list);
      } catch {
        throw new Error("There isn't enough space in this browser to save that paper. Remove an old one and try again.");
      }
      setAll((old) => [...(old ?? []), ...list]);
      setPaper(paperId);
      setTopic("*");
      setFrom("");
      setKind("");
      setFile(null);
      setFileKey((k) => k + 1);
      setNote(
        cut[0].wholePage
          ? `Added ${list.length} pages. This looks like a scan, so it couldn't be split into questions.`
          : `Added ${list.length} questions${sortedByAi ? ", sorted into topics." : ", sorted by keywords because the AI wasn't available."}`,
      );
    } catch (e) {
      const err = e as { name?: string; message?: string };
      setError(
        err.name === "PasswordException"
          ? "That PDF is locked with a password."
          : err.name === "InvalidPDFException"
            ? "That file isn't a working PDF."
            : err.message || "That paper couldn't be read.",
      );
    } finally {
      setProgress("");
    }
  }

  async function retopic(q: SavedQuestion, next: string) {
    const changed = { ...q, topic: next };
    try {
      await saveQuestions(userId, [changed]);
      setAll((old) => (old ?? []).map((x) => (x.id === q.id ? changed : x)));
      if (topic !== "*" && topic !== next) setTopic("*");
    } catch {
      setError("That couldn't be saved.");
    }
  }

  async function remove(ids: string[]) {
    try {
      await removeQuestions(userId, ids);
      setAll((old) => (old ?? []).filter((q) => !ids.includes(q.id)));
      setConfirmPaper("");
      setPaper("");
    } catch {
      setError("That couldn't be removed.");
    }
  }

  async function practise(q: SavedQuestion) {
    setError("");
    try {
      const image = await toSendable(q.image);
      onPick({
        image,
        course: q.course,
        topic: q.topic,
        text: `${nameOf(q)}, ${q.paper} (${q.source})${q.marks ? `, ${q.marks} ${q.marks === 1 ? "mark" : "marks"}` : ""}`,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "That question couldn't be opened.");
    }
  }

  const paperQuestions = mine.filter((q) => q.paperId === paper);
  const topicChoices = [...new Set([...topics.map((t) => t.name), ...usedTopics.filter(Boolean)])];

  return (
    <div className="papers">
      <div className="paper-add">
        <label className="field">
          <span className="field-label">Add a paper (PDF)</span>
          <input key={fileKey} className="input" type="file" accept="application/pdf,.pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </label>
        <label className="field">
          <span className="field-label">Where it&apos;s from</span>
          <select className="input" value={source} onChange={(e) => setSource(e.target.value)}>
            {SOURCES.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </label>
        <button type="button" className="btn btn-dark" onClick={add} disabled={!file || !!progress}>
          {progress ? "Working…" : "Cut into questions"}
        </button>
      </div>
      <span className="card-meta">
        Download a {course} paper from the links at the bottom of this page, then add it here. The pictures stay on this device. Only the words (to sort
        them) and the question you submit go to the AI.
      </span>
      {progress ? <p role="status">{progress}</p> : null}
      {note ? (
        <p className="mark-cards" role="status">
          {note}
        </p>
      ) : null}
      {error ? (
        <p className="ai-error" role="alert">
          {error}
        </p>
      ) : null}

      {mine.length > 0 ? (
        <>
          <div className="track-fields">
            <select className="input" value={topic} onChange={(e) => setTopic(e.target.value)} aria-label="Filter by topic">
              <option value="*">All topics ({mine.length})</option>
              {usedTopics.map((t) => (
                <option key={t} value={t}>
                  {t || "Not sorted"} ({mine.filter((q) => q.topic === t).length})
                </option>
              ))}
            </select>
            <select className="input" value={paper} onChange={(e) => { setPaper(e.target.value); setConfirmPaper(""); }} aria-label="Filter by paper">
              <option value="">All papers</option>
              {papers.map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
            <select className="input" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="Filter by source">
              <option value="">All sources</option>
              {SOURCES.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
            <select className="input" value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Filter by type">
              <option value="">All types</option>
              <option value="mcq">Multiple choice</option>
              <option value="written">Written</option>
            </select>
          </div>
          <div className="note-actions">
            <button type="button" className="btn" disabled={!shown.length} onClick={() => setOpenId(shown[Math.floor(Math.random() * shown.length)].id)}>
              Random question
            </button>
            {paper ? (
              confirmPaper === paper ? (
                <>
                  <button type="button" className="btn btn-danger" onClick={() => remove(paperQuestions.map((q) => q.id))}>
                    Yes, remove {paperQuestions.length}
                  </button>
                  <button type="button" className="btn" onClick={() => setConfirmPaper("")}>
                    Keep it
                  </button>
                </>
              ) : (
                <button type="button" className="btn" onClick={() => setConfirmPaper(paper)}>
                  Remove this paper
                </button>
              )
            ) : null}
          </div>

          {open ? (
            <div className="paper-open">
              <strong>
                {nameOf(open)}
                {open.marks ? ` · ${open.marks} ${open.marks === 1 ? "mark" : "marks"}` : ""}
              </strong>
              <span className="card-meta">
                {open.paper} · {open.source}
              </span>
              <Shot blob={open.image} alt={`${nameOf(open)} from ${open.paper}. ${open.text.slice(0, 400)}`} />
              <div className="note-actions">
                <button type="button" className="btn btn-dark" onClick={() => practise(open)}>
                  Answer this question
                </button>
                <select className="input" value={open.topic} onChange={(e) => retopic(open, e.target.value)} aria-label="Topic of this question">
                  <option value="">Not sorted</option>
                  {topicChoices.map((t) => (
                    <option key={t}>{t}</option>
                  ))}
                </select>
                <button type="button" className="btn" onClick={() => setOpenId("")}>
                  Close
                </button>
              </div>
            </div>
          ) : null}

          <div className="paper-list">
            {shown.slice(0, 200).map((q) => (
              <button key={q.id} type="button" className={`paper-row${q.id === openId ? " is-on" : ""}`} onClick={() => setOpenId(q.id)}>
                <span className="paper-row-title">
                  {nameOf(q)}
                  {q.marks ? ` · ${q.marks} ${q.marks === 1 ? "mark" : "marks"}` : ""}
                </span>
                <span className="card-meta">
                  {q.topic || "Not sorted"} · {q.paper} · {q.source}
                </span>
              </button>
            ))}
            {shown.length === 0 ? <p className="track-empty">No questions match.</p> : null}
            {shown.length > 200 ? <p className="card-meta">Showing the first 200. Filter to see the rest.</p> : null}
          </div>
        </>
      ) : all ? (
        <p className="track-empty">No {course} papers added on this device yet.</p>
      ) : null}
    </div>
  );
}
