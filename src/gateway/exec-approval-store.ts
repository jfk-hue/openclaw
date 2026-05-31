import { tryReadJsonSync, writeJsonSync } from "../infra/json-files.js";
import type { ExecApprovalRecord } from "./exec-approval-manager.js";

/**
 * Durable backing store for an {@link ExecApprovalManager}'s pending approval
 * records. The manager owns the in-memory decision promises; this store only
 * persists the *records* so a gateway restart can rehydrate the pending set
 * instead of silently dropping approvals for irreversible/external tool calls.
 *
 * Invariant: the store holds only UNRESOLVED records. The manager rewrites the
 * whole set after every pending-set mutation, so the file always mirrors the
 * records still awaiting a decision.
 */
export type ExecApprovalRecordStore<TPayload> = {
  /** Load persisted pending records; best-effort (returns [] on read error). */
  loadAll(): ExecApprovalRecord<TPayload>[];
  /** Replace the persisted set with the given pending records. */
  save(records: ExecApprovalRecord<TPayload>[]): void;
};

/**
 * File-backed {@link ExecApprovalRecordStore}. Reads are best-effort: a missing
 * or corrupt file yields no pending records, so the worst case after a crash is
 * the pre-fix behavior — a lost approval expires to a deny, never a silent
 * allow. Writes propagate to the caller so registration can fail closed when
 * durability cannot be guaranteed.
 */
export function createFileExecApprovalStore<TPayload>(
  filePath: string,
): ExecApprovalRecordStore<TPayload> {
  return {
    loadAll() {
      const parsed = tryReadJsonSync<ExecApprovalRecord<TPayload>[]>(filePath);
      return Array.isArray(parsed) ? parsed : [];
    },
    save(records) {
      writeJsonSync(filePath, records);
    },
  };
}
