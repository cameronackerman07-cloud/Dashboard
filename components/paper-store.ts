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

const STORE = "questions";

function open(userId: string): Promise<IDBDatabase> {
  return new Promise((ok, no) => {
    const req = indexedDB.open(`hsc-papers-${userId}`, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id" });
    req.onsuccess = () => ok(req.result);
    req.onerror = () => no(req.error);
  });
}

async function run<T>(userId: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await open(userId);
  try {
    return await new Promise<T | undefined>((ok, no) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => ok(req ? req.result : undefined);
      tx.onerror = tx.onabort = () => no(tx.error);
    });
  } finally {
    db.close();
  }
}

export const allQuestions = async (userId: string) => ((await run(userId, "readonly", (s) => s.getAll())) ?? []) as SavedQuestion[];

export async function saveQuestions(userId: string, list: SavedQuestion[]) {
  await run(userId, "readwrite", (s) => {
    for (const q of list) s.put(q);
  });
  // Ask the browser not to clear these when it's short of space.
  await navigator.storage?.persist?.().catch(() => false);
}

export const removeQuestions = (userId: string, ids: string[]) =>
  run(userId, "readwrite", (s) => {
    for (const id of ids) s.delete(id);
  });
