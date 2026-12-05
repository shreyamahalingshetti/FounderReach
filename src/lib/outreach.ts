// Shared Outreach status transition rules, validation, and timestamp update builder
import type { OutreachStatus } from "@prisma/client";

export const OUTREACH_STATUSES: readonly OutreachStatus[] = [
  "DRAFTED",
  "SENT",
  "REPLIED",
  "FOLLOW_UP",
  "CLOSED",
] as const;

export const ALLOWED_TRANSITIONS: Record<
  OutreachStatus,
  readonly OutreachStatus[]
> = {
  DRAFTED: ["SENT", "CLOSED"],
  SENT: ["REPLIED", "FOLLOW_UP", "CLOSED"],
  FOLLOW_UP: ["SENT", "REPLIED", "CLOSED"],
  REPLIED: ["CLOSED"],
  CLOSED: [],
};

export function isOutreachStatus(value: unknown): value is OutreachStatus {
  return (
    typeof value === "string" &&
    OUTREACH_STATUSES.includes(value as OutreachStatus)
  );
}

export function canTransitionStatus(
  from: OutreachStatus,
  to: OutreachStatus
): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

export function buildStatusTransitionData(
  existing: {
    status: OutreachStatus;
    sentAt: Date | null;
    repliedAt: Date | null;
  },
  nextStatus: OutreachStatus
) {
  return {
    status: nextStatus,
    ...(nextStatus === "SENT" && !existing.sentAt
      ? { sentAt: new Date() }
      : {}),
    ...(nextStatus === "REPLIED" && !existing.repliedAt
      ? { repliedAt: new Date() }
      : {}),
  };
}
