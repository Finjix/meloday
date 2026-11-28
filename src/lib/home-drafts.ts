export type WritingDraft = { text: string; clientMessageId?: string };

function draftKey(userId: string, sessionId: string | null) {
  return `meloday:draft:${userId}:${sessionId ?? "quick"}`;
}

export function selectedSession(userId: string): string | null {
  try { return sessionStorage.getItem(`meloday:selected:${userId}`); }
  catch { return null; }
}

export function rememberSession(userId: string, sessionId: string | null): void {
  try {
    const key = `meloday:selected:${userId}`;
    if (sessionId) sessionStorage.setItem(key, sessionId);
    else sessionStorage.removeItem(key);
  } catch { /* The active session can also be looked up on the server. */ }
}

export function clearLegacyHomeCache() {
  try {
    sessionStorage.removeItem("meloday:home-state");
    sessionStorage.removeItem("meloday:home-input");
    sessionStorage.removeItem("meloday:home-return");
  } catch { /* Storage can be disabled in a private browsing session. */ }
}

export function readWritingDraft(userId: string, sessionId: string | null): WritingDraft {
  try {
    const saved = JSON.parse(localStorage.getItem(draftKey(userId, sessionId)) ?? "null") as WritingDraft | null;
    if (typeof saved?.text === "string") return saved;
    // Older clients stored no account ID. Only adopt text for a session the server has returned to this user.
    if (sessionId) {
      const legacy = JSON.parse(sessionStorage.getItem("meloday:home-state") ?? "null");
      const text = sessionStorage.getItem("meloday:home-input");
      if (legacy?.session?.id === sessionId && text) {
        writeWritingDraft(userId, sessionId, { text });
        clearLegacyHomeCache();
        return { text };
      }
    }
  } catch { /* Ignore an unreadable or obsolete draft. */ }
  return { text: "" };
}

export function writeWritingDraft(userId: string, sessionId: string | null, draft: WritingDraft): boolean {
  try {
    const key = draftKey(userId, sessionId);
    if (draft.text) localStorage.setItem(key, JSON.stringify(draft));
    else localStorage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

const PHOTO_STORE = "photos";
let opening: Promise<IDBDatabase> | undefined;

function openPhotoDatabase(): Promise<IDBDatabase> {
  if (!opening) {
    opening = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("meloday-drafts", 1);
      request.onupgradeneeded = () => request.result.createObjectStore(PHOTO_STORE);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => { db.close(); opening = undefined; };
        resolve(db);
      };
    }).catch((error) => { opening = undefined; throw error; });
  }
  return opening;
}

export async function readDraftPhoto(userId: string, sessionId: string | null): Promise<File | null> {
  const db = await openPhotoDatabase();
  return new Promise((resolve, reject) => {
    const request = db.transaction(PHOTO_STORE).objectStore(PHOTO_STORE).get(draftKey(userId, sessionId));
    request.onsuccess = () => resolve(request.result ?? null);
    request.onerror = () => reject(request.error);
  });
}

export async function writeDraftPhoto(userId: string, sessionId: string | null, file: File | null, moveFromQuick = false): Promise<void> {
  const db = await openPhotoDatabase();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(PHOTO_STORE, "readwrite");
    const photos = transaction.objectStore(PHOTO_STORE);
    const key = draftKey(userId, sessionId);
    if (file) photos.put(file, key);
    else photos.delete(key);
    if (moveFromQuick && sessionId) photos.delete(draftKey(userId, null));
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
    transaction.onerror = () => reject(transaction.error);
  });
}
