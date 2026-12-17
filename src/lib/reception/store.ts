import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { purgeExpiredTemporaryGroups } from "./domain.ts";
import { createEmptyReceptionState } from "./empty-state.ts";
import type { ReceptionState } from "./types.ts";

const DATA_DIR = path.join(process.cwd(), ".data");
const DB_PATH = path.join(DATA_DIR, "reception-db.json");

let writeQueue: Promise<unknown> = Promise.resolve();

type StateListener = (state: ReceptionState) => void;
const stateListeners = new Set<StateListener>();

export function subscribeReceptionState(listener: StateListener): () => void {
  stateListeners.add(listener);
  return () => {
    stateListeners.delete(listener);
  };
}

function notifyStateListeners(state: ReceptionState): void {
  stateListeners.forEach((listener) => {
    try {
      listener(state);
    } catch {
      // Ignore listener errors
    }
  });
}

async function ensureDbFile(): Promise<ReceptionState> {
  try {
    const raw = await readFile(DB_PATH, "utf8");
    const parsed = JSON.parse(raw) as Partial<ReceptionState>;
    const empty = createEmptyReceptionState();
    const hydrated: ReceptionState = {
      ...empty,
      ...parsed,
      floors:
        parsed.floors && parsed.floors.length > 0
          ? parsed.floors
          : empty.floors,
      tables: parsed.tables ?? [],
      combinedGroups: parsed.combinedGroups ?? [],
      orders: parsed.orders ?? [],
      reservations: parsed.reservations ?? [],
      notifications: parsed.notifications ?? [],
      menuCategories: parsed.menuCategories ?? [],
      menuItems: parsed.menuItems ?? [],
      staffMembers: parsed.staffMembers ?? [],
    };
    const { state: cleaned, expiredLabels } =
      purgeExpiredTemporaryGroups(hydrated);
    if (expiredLabels.length > 0) {
      await writeFile(DB_PATH, JSON.stringify(cleaned, null, 2), "utf8");
      notifyStateListeners(cleaned);
    }
    return cleaned;
  } catch {
    await mkdir(DATA_DIR, { recursive: true });
    const initial = createEmptyReceptionState();
    await writeFile(DB_PATH, JSON.stringify(initial, null, 2), "utf8");
    return initial;
  }
}

export async function getReceptionState(): Promise<ReceptionState> {
  return ensureDbFile();
}

export async function mutateReceptionState<T>(
  mutator: (current: ReceptionState) => {
    nextState: ReceptionState;
    result: T;
  },
): Promise<T> {
  const run = async (): Promise<T> => {
    const current = await ensureDbFile();
    const { nextState, result } = mutator(current);
    const { state: cleaned } = purgeExpiredTemporaryGroups(nextState);
    if (cleaned !== current) {
      await mkdir(DATA_DIR, { recursive: true });
      await writeFile(DB_PATH, JSON.stringify(cleaned, null, 2), "utf8");
      notifyStateListeners(cleaned);
    }
    return result;
  };

  const nextTask = writeQueue.then(run, run);
  writeQueue = nextTask.then(
    () => undefined,
    () => undefined,
  );
  return nextTask;
}

export async function resetReceptionState(): Promise<ReceptionState> {
  const empty = createEmptyReceptionState();
  await mkdir(DATA_DIR, { recursive: true });
  await writeFile(DB_PATH, JSON.stringify(empty, null, 2), "utf8");
  notifyStateListeners(empty);
  return empty;
}
