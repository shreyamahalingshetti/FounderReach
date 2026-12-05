// Tests status label mapping, legal next actions against shared transition rules, and summary counts
import {
  ALLOWED_TRANSITIONS,
  canTransitionStatus,
  OUTREACH_STATUSES,
} from "../src/lib/outreach";
import {
  computeSummaryCounts,
  getNextActions,
  getStatusLabel,
  STATUS_LABELS,
} from "../src/lib/status";

function assert(condition: boolean, message: string) {
  if (!condition) {
    console.error(`ASSERTION FAILED: ${message}`);
    process.exit(1);
  }
}

// 1. Label mapping covers every enum value, and no label equals exactly "Sent"
for (const status of OUTREACH_STATUSES) {
  const label = getStatusLabel(status);
  assert(
    status in STATUS_LABELS && typeof label === "string" && label.trim().length > 0,
    `Missing label for status ${status}`
  );
  assert(label !== "Sent", `Label for ${status} must not equal "Sent"`);
}
assert(getStatusLabel("SENT") === "Test sent", 'Expected SENT -> "Test sent"');

// 2. getNextActions(status) returns exactly the legal moves accepted by PATCH transition logic
for (const status of OUTREACH_STATUSES) {
  const actions = getNextActions(status);
  const expectedTargets = [...ALLOWED_TRANSITIONS[status]];

  assert(
    actions.length === expectedTargets.length,
    `Status ${status}: expected ${expectedTargets.length} actions, got ${actions.length}`
  );

  for (const action of actions) {
    assert(
      canTransitionStatus(status, action.targetStatus),
      `Status ${status}: action "${action.label}" targets illegal status ${action.targetStatus}`
    );
  }

  const actualTargets = actions.map((a) => a.targetStatus);
  for (const expected of expectedTargets) {
    assert(
      actualTargets.includes(expected),
      `Status ${status}: missing action for allowed target ${expected}`
    );
  }
}

// 3. Summary counts computed accurately from a sample list
const sampleItems = [
  { status: "DRAFTED" as const },
  { status: "DRAFTED" as const },
  { status: "SENT" as const },
  { status: "SENT" as const },
  { status: "SENT" as const },
  { status: "REPLIED" as const },
  { status: "FOLLOW_UP" as const },
  { status: "CLOSED" as const },
];

const summary = computeSummaryCounts(sampleItems);
assert(summary.drafted === 2, `Expected drafted=2, got ${summary.drafted}`);
assert(summary.testSent === 3, `Expected testSent=3, got ${summary.testSent}`);
assert(summary.replied === 1, `Expected replied=1, got ${summary.replied}`);
assert(summary.followUp === 1, `Expected followUp=1, got ${summary.followUp}`);
assert(summary.closed === 1, `Expected closed=1, got ${summary.closed}`);

console.log("All tracker status, action, and summary assertions passed.");
