// The open canvas: what it holds, undo, the edit lock and saving. It knows nothing about React or the screen.
import { useStore as useZustand } from 'zustand';
import { createStore, type StoreApi } from 'zustand/vanilla';
import type { Colours, LanguageSettings, NewCanvas, Words } from '@darsh/engine';
import { api, ApiError, sendLast, type CanvasDetail, type Lock, type Saved } from '../api';
import { wordChanges } from './words';

/** Everything that an edit can change. Undo and saving treat it as one. */
export interface Doc {
  name: string;
  scene: NewCanvas;
  projectColors: Colours;
  /** null: the two languages of projects from before languages could be chosen. */
  projectLanguages: LanguageSettings | null;
  projectWords: Words;
}
interface Step {
  label: string;
  doc: Doc;
}
export type Status = 'saved' | 'unsaved' | 'saving' | 'offline' | 'refused';
export type Mode =
  | { kind: 'opening' }
  | { kind: 'edit' }
  /** An approver, who can only look. */
  | { kind: 'view' }
  | { kind: 'held'; by: string; mine: boolean }
  | { kind: 'paused' }
  /** The server has a newer version than the one these changes started from. */
  | { kind: 'conflict'; message: string };
export interface State {
  canvas: CanvasDetail;
  doc: Doc;
  past: Step[];
  future: Step[];
  selection: string[];
  mode: Mode;
  status: Status;
  message: string;
}

const SAVE_AFTER = 800;
const RETRY_AFTER = 5000;
const RENEW_LOCK = 40_000;
const IDLE = 15 * 60_000;
const MOST_STEPS = 200;
const MERGE = 1200;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const docOf = (c: CanvasDetail): Doc => ({
  name: c.name,
  scene: c.scene as unknown as NewCanvas,
  projectColors: c.project.colors,
  projectLanguages: c.project.languages,
  projectWords: c.project.words,
});

/** Only what differs, so that two people can each change something. null means "back to the style". */
const changes = (now: Record<string, string>, before: Record<string, string>) =>
  Object.fromEntries(
    [...new Set([...Object.keys(now), ...Object.keys(before)])]
      .filter((k) => now[k] !== before[k])
      .map((k) => [k, now[k] ?? null]),
  );

/** The last window on this canvas may still be giving its lock back. */
let closing: Promise<unknown> = Promise.resolve();

export class CanvasStore {
  readonly zustand: StoreApi<State>;
  private saved: Doc;
  private version: number;
  private token = '';
  private separate = false;
  private draftKey: string;
  private mayEdit: boolean;
  private saveTimer?: ReturnType<typeof setTimeout>;
  private lockTimer?: ReturnType<typeof setInterval>;
  private running?: Promise<void>;
  private lastEdit = Date.now();
  private merge = { key: '', at: 0 };
  private closed = false;

  constructor(canvas: CanvasDetail, user: { id: number; can_edit: boolean }) {
    this.saved = docOf(canvas);
    this.version = canvas.version ?? 1;
    this.mayEdit = user.can_edit;
    this.draftKey = `darsh-draft-${user.id}-${canvas.uid}`;
    this.zustand = createStore<State>(() => ({
      canvas,
      doc: this.saved,
      past: [],
      future: [],
      selection: [],
      mode: { kind: user.can_edit ? 'opening' : 'view' },
      status: 'saved',
      message: '',
    }));
  }

  get state(): State {
    return this.zustand.getState();
  }
  private set(changes: Partial<State>) {
    this.zustand.setState(changes);
  }

  // Opening and closing

  async open(takeOver = false): Promise<void> {
    if (!this.mayEdit) return;
    await closing;
    if (this.closed) return;
    window.addEventListener('online', this.retry);
    window.addEventListener('pagehide', this.leave);
    try {
      const lock = await api<Lock>(`canvases/${this.state.canvas.uid}/lock`, 'POST', {
        take_over: takeOver,
        token: this.token,
      });
      if (this.closed) return void (lock.token && sendLast(this.unlockPath, { token: lock.token }));
      if (!lock.token) return this.set({ mode: { kind: 'held', by: lock.held_by ?? '', mine: lock.mine } });
      this.token = lock.token;
      if (lock.version !== this.version) await this.reload();
    } catch (e) {
      return this.set({ mode: { kind: 'paused' }, message: (e as Error).message });
    }
    this.lastEdit = Date.now();
    clearInterval(this.lockTimer);
    this.lockTimer = setInterval(() => void this.renew(), RENEW_LOCK);
    this.set({ mode: { kind: 'edit' }, message: '' });
    this.restoreDraft();
  }

  private get unlockPath() {
    return `canvases/${this.state.canvas.uid}/unlock`;
  }

  /** Loads what the server has. Undo starts again, because its steps belong to the older version. */
  private async reload() {
    const canvas = await api<CanvasDetail>(`canvases/${this.state.canvas.uid}`);
    this.saved = docOf(canvas);
    this.version = canvas.version ?? 1;
    this.set({ canvas, doc: this.saved, past: [], future: [], selection: [], status: 'saved' });
  }

  private async renew() {
    if (this.state.mode.kind !== 'edit') return;
    if (Date.now() - this.lastEdit > IDLE && this.state.status === 'saved') return this.pause();
    try {
      const lock = await api<Lock>(`canvases/${this.state.canvas.uid}/lock`, 'POST', { token: this.token });
      if (this.state.mode.kind !== 'edit') return;
      if (!lock.token) return this.lost(`${lock.held_by} has started editing this canvas.`);
      this.token = lock.token;
    } catch {
      // The next save or renewal tries again.
    }
  }

  private async pause() {
    clearInterval(this.lockTimer);
    this.set({ mode: { kind: 'paused' } });
    await api(this.unlockPath, 'POST', { token: this.token }).catch(() => {});
  }

  /** Saves what is left, then lets others edit. */
  close(): void {
    this.closed = true;
    clearTimeout(this.saveTimer);
    clearInterval(this.lockTimer);
    window.removeEventListener('online', this.retry);
    window.removeEventListener('pagehide', this.leave);
    closing = (async () => {
      if (this.state.mode.kind === 'edit') await this.save();
      if (this.token) await api(this.unlockPath, 'POST', { token: this.token }).catch(() => {});
    })();
  }
  /** The window is closing, so there is no time to wait for an answer. */
  private leave = () => {
    if (this.token && this.state.status === 'saved') sendLast(this.unlockPath, { token: this.token });
  };
  get unsaved() {
    return this.state.mode.kind === 'edit' && !same(this.state.doc, this.saved);
  }

  // Editing

  get canEdit() {
    return this.state.mode.kind === 'edit';
  }

  /** Every edit is a named step. Steps with the same key, such as typing in one field, are undone together. */
  change(label: string, edit: (doc: Doc) => void, key = ''): void {
    if (!this.canEdit) return;
    const doc = structuredClone(this.state.doc);
    edit(doc);
    if (same(doc, this.state.doc)) return;
    const now = Date.now();
    const merged = !!key && key === this.merge.key && now - this.merge.at < MERGE && this.state.past.length > 0;
    this.merge = { key, at: now };
    const past = merged ? this.state.past : [...this.state.past, { label, doc: this.state.doc }].slice(-MOST_STEPS);
    this.edited({ doc, past, future: [] });
  }
  undo = () => this.travel('past', 'future');
  redo = () => this.travel('future', 'past');
  private travel(from: 'past' | 'future', to: 'past' | 'future') {
    const last = this.state[from].at(-1);
    if (!last || !this.canEdit) return;
    this.merge.key = '';
    this.edited({
      doc: last.doc,
      [from]: this.state[from].slice(0, -1),
      [to]: [...this.state[to], { label: last.label, doc: this.state.doc }],
    });
  }
  private edited(changes: Partial<State>) {
    this.lastEdit = Date.now();
    this.set({ ...changes, status: 'unsaved' });
    this.keepDraft();
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => void this.save(), SAVE_AFTER);
  }
  select = (selection: string[]) => this.set({ selection });

  /** Brings back an earlier version as a new step. What was there stays in the version list. */
  restore(label: string, name: string, scene: NewCanvas) {
    this.separate = true;
    this.change(label, (doc) => Object.assign(doc, { name, scene }));
    this.select([]);
  }

  // Saving

  private retry = () => void this.save();

  async save(): Promise<void> {
    clearTimeout(this.saveTimer);
    // Wait for a save that is already on its way, then send whatever came after it.
    while (this.running) await this.running;
    if (!this.canEdit || same(this.state.doc, this.saved)) return;
    this.running = this.send().finally(() => (this.running = undefined));
    await this.running;
  }

  private async send() {
    const { doc, canvas } = this.state;
    this.set({ status: 'saving' });
    try {
      const { projectColors, projectLanguages, projectWords } = doc;
      const colors = changes(projectColors, this.saved.projectColors);
      const words = wordChanges(projectWords, this.saved.projectWords);
      const languages = same(projectLanguages, this.saved.projectLanguages) ? null : projectLanguages;
      if (Object.keys(colors).length || Object.keys(words).length || languages) {
        await api(`projects/${canvas.project.uid}`, 'PATCH', { colors, words, ...(languages && { languages }) });
        this.saved = { ...this.saved, projectColors, projectLanguages, projectWords };
      }
      if (doc.name !== this.saved.name || !same(doc.scene, this.saved.scene)) {
        const done = await api<Saved>(`canvases/${canvas.uid}`, 'PUT', {
          token: this.token,
          version: this.version,
          name: doc.name,
          scene: doc.scene,
          separate: this.separate,
        });
        this.version = done.version;
        this.separate = false;
        this.saved = doc;
      }
    } catch (e) {
      const problem = e as ApiError;
      if (problem.status === 409) return this.lost(problem.message);
      if (problem.status && problem.status < 500) {
        const reason = Object.values(problem.fields)[0] ?? problem.message;
        return this.set({ status: 'refused', message: reason });
      }
      this.set({ status: 'offline' });
      if (!this.closed) this.saveTimer = setTimeout(this.retry, RETRY_AFTER);
      return;
    }
    if (same(this.state.doc, doc)) {
      this.dropDraft();
      this.set({ status: 'saved', message: '' });
    } else {
      this.set({ status: 'unsaved' });
      if (!this.closed) this.saveTimer = setTimeout(() => void this.save(), SAVE_AFTER);
    }
  }

  /** Nothing is overwritten: the person chooses between the newer version and a copy of their own. */
  private lost(message: string) {
    clearInterval(this.lockTimer);
    if (same(this.state.doc, this.saved)) this.set({ mode: { kind: 'held', by: '', mine: false }, message });
    else this.set({ mode: { kind: 'conflict', message } });
  }
  async openNewer() {
    this.dropDraft();
    await this.reload();
    await this.open();
  }
  async keepAsCopy(): Promise<string> {
    const { doc, canvas } = this.state;
    const name = `${doc.name}, copy`.slice(0, 120);
    const made = await api<{ uid: string }>(`projects/${canvas.project.uid}/canvases`, 'POST', {
      name,
      scene: doc.scene,
    });
    this.dropDraft();
    return made.uid;
  }

  // Unsaved work is kept in the browser until the server has it.

  private keepDraft() {
    try {
      localStorage.setItem(this.draftKey, JSON.stringify({ version: this.version, doc: this.state.doc }));
    } catch {
      // Storage is full or switched off. Saving to the server still works.
    }
  }
  private dropDraft() {
    try {
      localStorage.removeItem(this.draftKey);
    } catch {
      // As above.
    }
  }
  private restoreDraft() {
    let draft: { version: number; doc: Doc } | null = null;
    try {
      draft = JSON.parse(localStorage.getItem(this.draftKey) ?? 'null');
    } catch {
      return;
    }
    if (!draft) return;
    if (same(draft.doc.scene, this.saved.scene) && draft.doc.name === this.saved.name) return this.dropDraft();
    // Project colours may have moved on since, so only the canvas comes back.
    const { name, scene } = draft.doc;
    if (draft.version === this.version) {
      this.change('Bring back unsaved work', (doc) => Object.assign(doc, { name, scene }));
      this.set({ message: 'Changes that had not been saved last time are back.' });
    } else {
      this.set({
        doc: { ...this.state.doc, name, scene },
        mode: { kind: 'conflict', message: 'This canvas has changed since your last work on it was saved.' },
      });
    }
  }
}

export const useStore = (store: CanvasStore): State => useZustand(store.zustand);
