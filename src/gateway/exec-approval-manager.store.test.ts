import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ExecApprovalManager, type ExecApprovalRecord } from "./exec-approval-manager.js";
import { createFileExecApprovalStore } from "./exec-approval-store.js";

// Persistence is what makes a pending approval survive a gateway restart, so
// these tests exercise the real file store across separate manager instances
// (a fresh instance models the restarted gateway). setTimeout is stubbed so the
// long expiry timers registered here never linger past the test.
describe("ExecApprovalManager durable store", () => {
  let dir: string;
  let file: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "approval-store-"));
    file = path.join(dir, "exec-approvals-pending.json");
    vi.spyOn(globalThis, "setTimeout").mockImplementation(
      (() =>
        ({ unref: () => undefined }) as unknown as ReturnType<
          typeof setTimeout
        >) as unknown as typeof setTimeout,
    );
    vi.spyOn(globalThis, "clearTimeout").mockImplementation(
      (() => undefined) as typeof clearTimeout,
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("rehydrates a pending approval into a fresh manager (restart survival)", () => {
    const store = createFileExecApprovalStore(file);
    const first = new ExecApprovalManager({ store });
    const record = first.create({ command: "rm -rf /tmp/x" }, 180_000, "approval-survives");
    void first.register(record, 180_000);

    // Persisted on disk and visible to a brand-new manager backed by the same file.
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toHaveLength(1);
    const restarted = new ExecApprovalManager({ store: createFileExecApprovalStore(file) });
    expect(restarted.listPendingRecords().map((r) => r.id)).toContain("approval-survives");
    expect(restarted.getSnapshot("approval-survives")?.request).toEqual({
      command: "rm -rf /tmp/x",
    });
  });

  it("drops a resolved approval from the durable set", () => {
    const store = createFileExecApprovalStore(file);
    const manager = new ExecApprovalManager({ store });
    void manager.register(
      manager.create({ command: "echo ok" }, 180_000, "approval-resolve"),
      180_000,
    );

    expect(manager.resolve("approval-resolve", "allow-once")).toBe(true);

    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toHaveLength(0);
    const restarted = new ExecApprovalManager({ store: createFileExecApprovalStore(file) });
    expect(restarted.listPendingRecords()).toHaveLength(0);
  });

  it("does not rehydrate expired records", () => {
    const expired: ExecApprovalRecord = {
      id: "approval-expired",
      request: { command: "echo stale" },
      createdAtMs: Date.now() - 600_000,
      expiresAtMs: Date.now() - 1_000,
    };
    fs.writeFileSync(file, JSON.stringify([expired]), "utf8");

    const manager = new ExecApprovalManager({ store: createFileExecApprovalStore(file) });
    expect(manager.listPendingRecords()).toHaveLength(0);
  });

  it("drops malformed persisted records without throwing", () => {
    fs.writeFileSync(file, JSON.stringify([{ request: { command: "no id" } }, 42, null]), "utf8");

    const manager = new ExecApprovalManager({ store: createFileExecApprovalStore(file) });
    expect(manager.listPendingRecords()).toHaveLength(0);
  });

  it("stays in-memory only (no store) for backward compatibility", () => {
    const manager = new ExecApprovalManager();
    void manager.register(manager.create({ command: "echo ok" }, 180_000, "approval-mem"), 180_000);
    expect(manager.listPendingRecords().map((r) => r.id)).toContain("approval-mem");
    expect(fs.existsSync(file)).toBe(false);
  });
});
