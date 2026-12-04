"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { cutPaper, toSendable } from "@/components/paper-cutter";
import { clearCourse, courseQuestions, removeQuestions, saveQuestions, triedPapers, type SavedQuestion } from "@/components/paper-store";
import { topicsFor } from "@/lib/hsc";
import { guessTopic, isAnswersFile, placeInFolder, scanPages, yearFromName } from "@/lib/hsc-paper";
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

export function PastPapers({ userId, course, courses, model, onPick }: { userId: string; course: string; courses: string[]; model: string; onPick: (q: PickedQuestion) => void }) {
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

  const stop = useRef(false);
  const courseNow = useRef(course);
  courseNow.current = course;
  const [confirmClear, setConfirmClear] = useState(false);
  const folderInput = useRef<HTMLInputElement>(null);

  const topics = useMemo(() => topicsFor(course).flatMap((g) => g.topics), [course]);

  useEffect(() => {
    let live = true;
    setAll(null);
    courseQuestions(userId, course)
      .then((list) => live && setAll(list))
      .catch(() => {
        if (!live) return;
        setAll([]);
        setError("This browser won't let the site save papers. Check you're not in a private window.");
      });
    return () => {
      live = false;
    };
  }, [userId, course]);

  useEffect(() => {
    folderInput.current?.setAttribute("webkitdirectory", "");
    return () => {
      stop.current = true;
    };
  }, []);

  useEffect(() => {
    setConfirmClear(false);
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

  // Cuts every paper in the chosen folder. It can be stopped and carried on later.
  async function addFolder(list: FileList | null) {
    if (!list?.length || progress) return;
    setError("");
    setNote("");
    stop.current = false;
    setProgress("Looking through the folder…");
    let lock: { release(): Promise<void> } | undefined;
    let papersAdded = 0;
    let questions = 0;
    let unsplit = 0;
    let broken = 0;
    let full = false;
    try {
      const files = [...list];
      let scans: Record<string, unknown> = {};
      const scanFile = files.find((f) => f.name === "Scan text.json");
      if (scanFile) {
        try {
          scans = JSON.parse(await scanFile.text());
        } catch {
          setError("The scan text file couldn't be read, so scanned papers will be skipped.");
        }
      }
      const tried = await triedPapers(userId);
      const jobs: { file: File; course: string; source: string; key: string }[] = [];
      for (const f of files) {
        if (!/\.pdf$/i.test(f.name) || isAnswersFile(f.name) || f.size > MAX_FILE) continue;
        const place = placeInFolder(f.webkitRelativePath || f.name, courses);
        for (const c of place?.courses ?? []) {
          const key = `${c}/${f.name}`;
          if (!tried.has(key)) jobs.push({ file: f, course: c, source: place!.source, key });
        }
      }
      // The subject on screen first.
      jobs.sort((a, b) => Number(b.course === course) - Number(a.course === course));
      if (jobs.length === 0) {
        setNote("No new papers for your subjects in that folder.");
        return;
      }
      lock = await navigator.wakeLock?.request("screen").catch(() => undefined);
      for (let i = 0; i < jobs.length && !stop.current; i++) {
        const { file: f, course: c, source: src, key } = jobs[i];
        setProgress(`Paper ${i + 1} of ${jobs.length}: ${c}. ${questions} questions added so far.`);
        let cut;
        try {
          cut = await cutPaper(f, () => undefined, { scanned: scanPages(scans[f.name]), splitOnly: true });
        } catch {
          broken++; // not marked as tried, so it gets another go next time
          continue;
        }
        const label = f.name.replace(/\.pdf$/i, "").replace(/[_-]+/g, " ").trim().slice(0, 80) || "Paper";
        const paperId = crypto.randomUUID();
        const names = topicsFor(c).flatMap((g) => g.topics);
        const made: SavedQuestion[] = cut.map((q) => ({
          id: crypto.randomUUID(),
          paperId,
          paper: label,
          source: src,
          year: yearFromName(f.name),
          course: c,
          topic: guessTopic(q.text, names),
          number: q.number,
          kind: q.kind,
          marks: q.marks,
          wholePage: false,
          text: q.text,
          image: q.image,
          addedAt: Date.now(),
        }));
        try {
          await saveQuestions(userId, made, { key, questions: made.length });
        } catch {
          full = true;
          break;
        }
        if (made.length) {
          papersAdded++;
          questions += made.length;
          if (courseNow.current === c) setAll((old) => [...(old ?? []), ...made]);
        } else unsplit++;
      }
      setNote(
        `Added ${questions} questions from ${papersAdded} papers.` +
          (unsplit ? ` ${unsplit} couldn't be split into questions.` : "") +
          (broken ? ` ${broken} couldn't be opened.` : "") +
          (stop.current ? " Stopped. Choose the folder again to carry on." : ""),
      );
      if (full) setError("This browser couldn't save any more papers. Your computer may be short of space.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "That folder couldn't be read.");
    } finally {
      await lock?.release().catch(() => undefined);
      setProgress("");
      if (folderInput.current) folderInput.current.value = "";
    }
  }

  // Sends the words of the unsorted questions (never the pictures) to the AI, in batches.
  async function sortRest() {
    const todo = mine.filter((q) => !q.topic && q.text.trim().length > 10);
    if (!todo.length || progress) return;
    setError("");
    setNote("");
    stop.current = false;
    let done = 0;
    let moved = 0;
    try {
      for (let i = 0; i < todo.length && !stop.current; i += 60) {
        setProgress(`Sorting with AI: ${done} of ${todo.length}`);
        const batch = todo.slice(i, i + 60);
        const res = await sortPaperQuestions({ course, model, questions: batch.map((q) => q.text) });
        if (!res.ok) throw new Error("The AI stopped answering. You may have reached its limit, so try again later.");
        const changed = batch.flatMap((q, k) => (res.topics[k] ? [{ ...q, topic: res.topics[k] }] : []));
        await saveQuestions(userId, changed);
        const byId = new Map(changed.map((q) => [q.id, q]));
        if (courseNow.current === course) setAll((old) => (old ?? []).map((q) => byId.get(q.id) ?? q));
        done += batch.length;
        moved += changed.length;
      }
      setNote(`Sorted ${moved} more questions into topics.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The questions couldn't be sorted.");
    } finally {
      setProgress("");
    }
  }

  async function clearAll() {
    try {
      await clearCourse(userId, course);
      setAll([]);
      setConfirmClear(false);
      setPaper("");
      setOpenId("");
    } catch {
      setError("Those couldn't be removed.");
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
      <label className="field">
        <span className="field-label">Add your whole HSC Papers folder (on a computer)</span>
        <input ref={folderInput} className="input" type="file" multiple disabled={!!progress} onChange={(e) => addFolder(e.target.files)} />
        <span className="card-meta">
          Cuts the questions out of every paper for your subjects. Answers and marking guides are skipped. It can take an hour or more, so keep this page
          open.
        </span>
      </label>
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
      {progress ? (
        <div className="note-actions">
          <p role="status">{progress}</p>
          {/^(Paper|Sorting with) /.test(progress) ? (
            <button type="button" className="btn" onClick={() => (stop.current = true)}>
              Stop
            </button>
          ) : null}
        </div>
      ) : null}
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
            {!progress && mine.some((q) => !q.topic) ? (
              <button type="button" className="btn" onClick={sortRest}>
                Sort the rest with AI ({mine.filter((q) => !q.topic).length})
              </button>
            ) : null}
            {!paper && !progress ? (
              confirmClear ? (
                <>
                  <button type="button" className="btn btn-danger" onClick={clearAll}>
                    Yes, remove all {mine.length}
                  </button>
                  <button type="button" className="btn" onClick={() => setConfirmClear(false)}>
                    Keep them
                  </button>
                </>
              ) : (
                <button type="button" className="btn" onClick={() => setConfirmClear(true)}>
                  Remove all {course}
                </button>
              )
            ) : null}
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
