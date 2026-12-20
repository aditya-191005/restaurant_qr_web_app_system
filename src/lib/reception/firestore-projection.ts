import {
  MiseRepositories,
  type TenantScope,
} from "../firestore/repositories.ts";
import { projectReceptionStateFromSnapshot } from "./client-projection.ts";
import type { ReceptionState } from "./types.ts";

export async function loadFirestoreReceptionState(
  repos: MiseRepositories,
  scope: TenantScope,
  now: number = Date.now(),
): Promise<ReceptionState> {
  const snapshot = await repos.getReceptionSnapshot(scope, now);
  return projectReceptionStateFromSnapshot(snapshot, now);
}
