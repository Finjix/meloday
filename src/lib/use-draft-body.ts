"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";
import { apiFetch, ApiClientError } from "./client";
import { draftText, type SavedDraft, type SessionSnapshot } from "./types";

type Edit = { base: string; baseRevision?: number; body: string };
type State = { edit: Edit | null; error: string; conflict: string | null };

function readEdit(key: string): Edit | null {
  try {
    const edit = JSON.parse(sessionStorage.getItem(key) ?? "null");
    return typeof edit?.base === "string" && typeof edit.body === "string" ? edit : null;
  } catch { return null; }
}

const editors = new Map<string, DraftEditor>();

// Keep a pending save with its draft when navigation unmounts the writing page.
class DraftEditor {
  state: State;
  private listeners = new Set<() => void>();
  private writing?: Promise<void>;
  private timer?: ReturnType<typeof setTimeout>;
  saved: SavedDraft | null = null;

  constructor(private key: string, private endpoint: string) {
    this.state = { edit: readEdit(key), error: "", conflict: null };
  }

  getState = () => this.state;
  subscribe = (listener: () => void) => {
    editors.set(this.key, this);
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); this.release(); };
  };
  private release() {
    if (!this.listeners.size && !this.writing && !this.timer && editors.get(this.key) === this) editors.delete(this.key);
  }
  private update(edit: Edit | null, error = "", conflict: string | null = null) {
    try {
      if (edit) sessionStorage.setItem(this.key, JSON.stringify(edit));
      else sessionStorage.removeItem(this.key);
    } catch { if (edit && !error) error = "浏览器无法暂存正文，离开前请保存。"; }
    this.state = { edit, error, conflict };
    for (const listener of this.listeners) listener();
  }
  change(base: string, body: string, baseRevision?: number) {
    this.update({ base, body, baseRevision });
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { void this.save().catch(() => {}); }, 650);
  }
  save = async (): Promise<void> => {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.writing) return this.writing;
    if (!this.state.edit) { this.release(); return; }
    this.writing = this.commit();
    try { await this.writing; }
    finally { this.writing = undefined; this.release(); }
  };
  private async commit() {
    while (this.state.edit) {
      const sent = this.state.edit;
      try {
        this.saved = await apiFetch<SavedDraft>(this.endpoint, { method: "PATCH", body: JSON.stringify(sent) });
        const body = this.state.edit.body;
        const savedBody = draftText(this.saved.draft);
        const suffix = savedBody.startsWith(sent.body) ? savedBody.slice(sent.body.length) : "";
        this.update(body === sent.body ? null : { base: savedBody, baseRevision: this.saved.draft.bodyRevision, body: body + suffix });
      } catch (error) {
        let conflict: string | null = null;
        if (error instanceof ApiClientError && error.code === "DRAFT_CONFLICT") {
          const latest = await apiFetch<SessionSnapshot | null>(this.endpoint).catch(() => null);
          if (latest) conflict = draftText(latest.draft);
        }
        this.update(this.state.edit, error instanceof Error ? error.message : "正文暂未保存，请重试。", conflict);
        throw error;
      }
    }
  }
}

const empty: State = { edit: null, error: "", conflict: null };
const noEditor = { getState: () => empty, subscribe: () => () => {} };

export function useDraftBody(userId: string, session: SessionSnapshot | null, onSaved: (session: SavedDraft) => void) {
  const id = session?.id;
  const editor = useMemo(() => {
    if (!id) return null;
    const key = `meloday:body:${userId}:${id}`;
    return editors.get(key) ?? new DraftEditor(key, `/api/sessions/${id}`);
  }, [id, userId]);
  const store = editor ?? noEditor;
  const state = useSyncExternalStore(store.subscribe, store.getState, noEditor.getState);
  useEffect(() => {
    if (!editor) return;
    let applied: SavedDraft | null = null;
    const sync = () => {
      if (editor.saved && editor.saved !== applied) {
        applied = editor.saved;
        onSaved(applied);
      }
    };
    sync();
    if (editor.state.edit && !editor.state.error) void editor.save().catch(() => {});
    return editor.subscribe(sync);
  }, [editor, onSaved]);

  const serverBody = session ? draftText(session.draft) : "";
  return { ...state, body: state.edit?.body ?? serverBody, save: () => editor?.save(),
    change: (body: string) => editor?.change(state.edit?.base ?? serverBody, body, state.edit?.baseRevision ?? session?.draft.bodyRevision),
    resolve: (body: string) => { if (state.conflict !== null) editor?.change(state.conflict, body); },
  };
}
