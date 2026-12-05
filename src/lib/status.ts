// Shared status display labels, legal next actions, and summary counters for Outreach UI
import type { OutreachStatus } from "@prisma/client";
import { ALLOWED_TRANSITIONS, OUTREACH_STATUSES } from "./outreach";

export const STATUS_LABELS: Record<OutreachStatus, string> = {
  DRAFTED: "Drafted",
  SENT: "Test sent",
  REPLIED: "Replied",
  FOLLOW_UP: "Follow-up",
  CLOSED: "Closed",
};

export function getStatusLabel(status: OutreachStatus | string): string {
  if (status in STATUS_LABELS) {
    return STATUS_LABELS[status as OutreachStatus];
  }
  return status;
}

export interface TrackerAction {
  kind: "link" | "transition";
  targetStatus: OutreachStatus;
  label: string;
}

export function getNextActions(status: OutreachStatus): TrackerAction[] {
  const allowed = ALLOWED_TRANSITIONS[status];
  return allowed.map((targetStatus) => {
    if (targetStatus === "SENT") {
      return {
        kind: "link",
        targetStatus,
        label: status === "FOLLOW_UP" ? "Test send again" : "Edit draft",
      };
    }
    if (targetStatus === "REPLIED") {
      return {
        kind: "transition",
        targetStatus,
        label: "Mark replied",
      };
    }
    if (targetStatus === "FOLLOW_UP") {
      return {
        kind: "transition",
        targetStatus,
        label: "Needs follow-up",
      };
    }
    return {
      kind: "transition",
      targetStatus: "CLOSED",
      label: "Close",
    };
  });
}

export interface SummaryCounts {
  drafted: number;
  testSent: number;
  replied: number;
  followUp: number;
  closed: number;
}

export function computeSummaryCounts(
  items: ReadonlyArray<{ status: OutreachStatus }>
): SummaryCounts {
  const counts: SummaryCounts = {
    drafted: 0,
    testSent: 0,
    replied: 0,
    followUp: 0,
    closed: 0,
  };

  for (const item of items) {
    switch (item.status) {
      case "DRAFTED":
        counts.drafted += 1;
        break;
      case "SENT":
        counts.testSent += 1;
        break;
      case "REPLIED":
        counts.replied += 1;
        break;
      case "FOLLOW_UP":
        counts.followUp += 1;
        break;
      case "CLOSED":
        counts.closed += 1;
        break;
    }
  }

  return counts;
}

export { OUTREACH_STATUSES };
