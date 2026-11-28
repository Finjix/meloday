import { AsyncLocalStorage } from "node:async_hooks";

export type SqlValue = string | number | ArrayBuffer | null;
export interface DurableStorage {
  sql: {
    exec(query: string, ...bindings: SqlValue[]): Iterable<Record<string, SqlValue>>;
  };
  transactionSync<T>(callback: () => T): T;
  transaction<T>(callback: () => Promise<T>): Promise<T>;
  setAlarm(time: Date | number): Promise<void>;
  getAlarm(): Promise<number | null>;
}

// A server adapter can bundle separate copies of Next routes and its Worker entry.
const contextKey = Symbol.for("meloday.durable-storage");
const globals = globalThis as typeof globalThis & { [contextKey]?: AsyncLocalStorage<DurableStorage> };
const context = globals[contextKey] ??= new AsyncLocalStorage<DurableStorage>();

export function runWithDurableStorage<T>(storage: DurableStorage, callback: () => T): T {
  return context.run(storage, callback);
}

export function getDurableStorage(): DurableStorage | undefined {
  return context.getStore();
}
