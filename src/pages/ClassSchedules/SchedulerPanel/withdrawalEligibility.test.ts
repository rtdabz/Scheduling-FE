import { describe, expect, it } from "vitest";
import { isDepartmentSectionWithdrawable } from "./constants";

describe("department recall eligibility", () => {
  it.each([
    "submitted",
    "approved_by_dean",
    "conditionally_approved",
  ] as const)("allows %s sections", (status) => {
    expect(isDepartmentSectionWithdrawable(status)).toBe(true);
  });

  // Staffing changes never reopen recall eligibility after final approval.
  it.each([
    [0, false],
    [1, false],
    [0, true],
  ] as const)("protects reassignment with %i instructor blocks (handoff done: %s)", (blocks, done) => {
    expect(isDepartmentSectionWithdrawable("reassignment", blocks, done)).toBe(false);
  });

  it.each([
    "draft",
    "completed",
    "revision",
    "approved",
    "faculty_assignment",
    "finalized",
  ] as const)("does not select %s sections for Withdraw All", (status) => {
    expect(isDepartmentSectionWithdrawable(status)).toBe(false);
  });
});
