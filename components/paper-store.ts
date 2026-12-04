// Past-paper questions, kept only in this browser (IndexedDB), one store per
// account. They never go to the server, except the one being marked.

export type SavedQuestion = {
  id: string;
  paperId: string;
  paper: string;
  source: string;
  year: string;
  course: string;
  topic: string;
  number: number;
  kind: "mcq" | "written";
  marks: number | null;
  wholePage: boolean;
  text: string;
  image: Blob;
  addedAt: number;
};

// Papers already tried, so adding the folder again carries on where it stopped.
export type TriedPaper = { key: string; questions: number };

const STORE = "questions";
const PAPERS = "papers";

function open(userId: string): Promise<IDBDatabase> {
  return new Promise((ok, no) => {
    const req = indexedDB.open(`hsc-papers-${userId}`, 2);
    req.onupgradeneeded = () => {
      const db = req.result;
      const store = db.objectStoreNames.contains(STORE) ? req.transaction!.objectStore(STORE) : db.createObjectStore(STORE, { keyPath: "id" });
      if (!store.indexNames.contains("course")) store.createIndex("course", "course");
      if (!db.objectStoreNames.contains(PAPERS)) db.createObjectStore(PAPERS, { keyPath: "key" });
    };
    req.onblocked = () => no(new Error("Close the other Dashboard tabs, then try again."));
    req.onsuccess = () => ok(req.result);
    req.onerror = () => no(req.error);
  });
}

async function run<T>(userId: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore, papers: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await open(userId);
  try {
    return await new Promise<T | undefined>((ok, no) => {
      const tx = db.transaction([STORE, PAPERS], mode);
      const req = fn(tx.objectStore(STORE), tx.objectStore(PAPERS));
      tx.oncomplete = () => ok(req ? req.result : undefined);
      tx.onerror = tx.onabort = () => no(tx.error);
    });
  } finally {
    db.close();
  }
}

export const courseQuestions = async (userId: string, course: string) =>
  ((await run(userId, "readonly", (s) => s.index("course").getAll(course))) ?? []) as SavedQuestion[];

export const triedPapers = async (userId: string) => new Set(((await run(userId, "readonly", (_, p) => p.getAllKeys())) ?? []) as string[]);

export async function saveQuestions(userId: string, list: SavedQuestion[], tried?: TriedPaper) {
  await run(userId, "readwrite", (s, p) => {
    for (const q of list) s.put(q);
    if (tried) p.put(tried);
  });
  // Ask the browser not to clear these when it's short of space.
  await navigator.storage?.persist?.().catch(() => false);
}

export const removeQuestions = (userId: string, ids: string[]) =>
  run(userId, "readwrite", (s) => {
    for (const id of ids) s.delete(id);
  });

// Forgetting a paper lets it be added from the folder again.
export const clearCourse = (userId: string, course: string) =>
  run(userId, "readwrite", (s, p) => {
    const a = s.index("course").openKeyCursor(IDBKeyRange.only(course));
    a.onsuccess = () => {
      if (!a.result) return;
      s.delete(a.result.primaryKey);
      a.result.continue();
    };
    p.delete(IDBKeyRange.bound(`${course}/`, `${course}/\uffff`));
  });
