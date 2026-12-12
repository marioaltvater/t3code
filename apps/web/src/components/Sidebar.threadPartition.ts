import type { EnvironmentServerConfig } from "@t3tools/client-runtime/connection";
import type { EnvironmentId } from "@t3tools/contracts";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  isThreadWorking as isSidebarThreadWorking,
  createInboxReturnTracker,
} from "@t3tools/client-runtime/state/thread-inbox";
import { partitionThreadList } from "@t3tools/client-runtime/state/thread-list";
import {
  applySidebarThreadDrop,
  belongsInSidebarWorkingShelf,
  filterSidebarV2VisibleThreads,
  orderItemsByPreferredIds,
  type SidebarSection,
} from "./Sidebar.logic";

// Shared with controller navigation so returns keep their order across Settings.
export const inboxReturns = createInboxReturnTracker();

export type SidebarOptimisticDrop = {
  readonly key: string;
  readonly pinnedSectionId?: string | null;
  readonly sourceSection: SidebarSection;
  readonly section: "pinned" | "active" | "settled";
  readonly occurredAt: string;
  readonly clearsSnooze: boolean;
  readonly order: readonly string[] | null;
  readonly keysAtDrop: ReadonlyMap<string, string | null>;
  readonly assignedKeys: ReadonlyMap<string, string>;
};

export interface SidebarThreadPartitionInput {
  readonly threads: readonly EnvironmentThreadShell[];
  readonly scopedProjectKeys: ReadonlySet<string> | null;
  readonly serverConfigs: ReadonlyMap<EnvironmentId, EnvironmentServerConfig>;
  readonly connectedEnvironmentIds?: readonly EnvironmentId[];
  readonly optimisticDrop: SidebarOptimisticDrop | null;
  readonly workingShelfEnabled: boolean;
  readonly disconnectedEnvironmentIds?: ReadonlySet<EnvironmentId>;
  // Snooze wakes and the queued-turn grace depend on the clock, so the minute
  // tick and the precise snooze-wake tick are inputs: a new key repartitions.
  readonly clockKey?: string;
  readonly now?: string;
  readonly delegatedUnderParent?: ReadonlySet<string>;
  readonly sortActiveBySend?: boolean;
}

export function partitionSidebarThreads(input: SidebarThreadPartitionInput) {
  const { threads, scopedProjectKeys, serverConfigs, optimisticDrop, workingShelfEnabled } = input;
  const preciseNow = input.now ?? new Date().toISOString();
  const visible = filterSidebarV2VisibleThreads(threads, null, input.delegatedUnderParent);
  const inboxObservation = inboxReturns.observe(workingShelfEnabled ? threads : null);
  const disconnectedEnvironmentIds = input.disconnectedEnvironmentIds ?? new Set<EnvironmentId>();
  const connectedEnvironmentIds =
    input.connectedEnvironmentIds && new Set(input.connectedEnvironmentIds);
  const supports = (
    environmentId: EnvironmentId,
    capability: "threadSettlement" | "threadSnooze",
  ) => serverConfigs.get(environmentId)?.environment.capabilities[capability] === true;
  // Personal sections order individual pins. A server group must not promote unpinned siblings.
  const partition = partitionThreadList({
    threads: threads.some((thread) => thread.group)
      ? threads.map((thread) => (thread.group ? { ...thread, group: null } : thread))
      : threads,
    now: preciseNow,
    scopedProjectKeys,
    delegatedUnderParent: input.delegatedUnderParent,
    settlementEnvironmentIds: { has: (id) => supports(id, "threadSettlement") },
    snoozeEnvironmentIds: { has: (id) => supports(id, "threadSnooze") },
    workingShelfEnabled,
    sortActiveBySend: input.sortActiveBySend,
    isWorking: (thread) =>
      !disconnectedEnvironmentIds.has(thread.environmentId) && inboxObservation.isWorking(thread),
    inboxReturnAt: inboxObservation.returnedAt,
    overrideThread:
      optimisticDrop === null
        ? undefined
        : (thread, threadKey) => {
            if (optimisticDrop.key !== threadKey) return null;
            const projected = applySidebarThreadDrop(
              thread,
              optimisticDrop.section,
              optimisticDrop.occurredAt,
              optimisticDrop.assignedKeys.get(threadKey),
            );
            const section =
              optimisticDrop.section === "active" &&
              belongsInSidebarWorkingShelf(projected, {
                enabled: workingShelfEnabled,
                disconnectedEnvironmentIds,
                isWorking: isSidebarThreadWorking,
              })
                ? "working"
                : optimisticDrop.section;
            return {
              section,
              thread: optimisticDrop.clearsSnooze
                ? projected
                : { ...projected, snoozedAt: thread.snoozedAt, snoozedUntil: thread.snoozedUntil },
            };
          },
  });

  const draggable = new Set<string>();
  const activeReorderable = new Set<string>();
  // Named pin destinations can include unlisted projects, so check every writable key.
  for (const thread of visible) {
    if (connectedEnvironmentIds && !connectedEnvironmentIds.has(thread.environmentId)) continue;
    const capabilities = serverConfigs.get(thread.environmentId)?.environment.capabilities;
    const threadKey = scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
    if (capabilities?.threadActiveReorder === true) activeReorderable.add(threadKey);
    if (capabilities?.threadPinning === true && capabilities.threadPinReorder === true) {
      draggable.add(threadKey);
    }
  }
  return {
    ...partition,
    pinnedThreads:
      optimisticDrop?.section !== "pinned" || optimisticDrop.order === null
        ? partition.pinnedThreads
        : orderItemsByPreferredIds({
            items: partition.pinnedThreads,
            preferredIds: optimisticDrop.order,
            getId: (thread) => scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
          }),
    draggableThreadKeys: draggable,
    activeReorderableThreadKeys: activeReorderable,
    activeThreads:
      optimisticDrop?.section !== "active" || optimisticDrop.order === null
        ? partition.activeThreads
        : orderItemsByPreferredIds({
            items: partition.activeThreads,
            preferredIds: optimisticDrop.order,
            getId: (thread) => scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
          }),
    snoozeNow: preciseNow,
    inboxReturnAt: inboxObservation.returnedAt,
  };
}
