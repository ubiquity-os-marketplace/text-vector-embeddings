import { describe, expect, it } from "bun:test";
import { adjustedSimilarity } from "../src/handlers/issue-matching";

const OWNER = "ubiquity-os";
const REPO = "kernel";
const OTHER_REPO = "other-repo";
const OTHER_OWNER = "someone-else";

describe("adjustedSimilarity (issue #55 repo/org/global context)", () => {
  it("keeps full similarity for the same repository", () => {
    expect(adjustedSimilarity(0.8, OWNER, REPO, OWNER, REPO)).toBeCloseTo(0.8);
  });

  it("discounts same-owner different-repository matches by 25%", () => {
    expect(adjustedSimilarity(0.8, OWNER, OTHER_REPO, OWNER, REPO)).toBeCloseTo(0.6);
  });

  it("discounts global matches by 50%", () => {
    expect(adjustedSimilarity(0.8, OTHER_OWNER, OTHER_REPO, OWNER, REPO)).toBeCloseTo(0.4);
  });

  it("matches owner and repository case-insensitively", () => {
    expect(adjustedSimilarity(0.8, "Ubiquity-OS", "KERNEL", OWNER, REPO)).toBeCloseTo(0.8);
    expect(adjustedSimilarity(0.8, "Ubiquity-OS", "Other-Repo", OWNER, REPO)).toBeCloseTo(0.6);
  });

  it("orders same-repo above same-org above global at equal raw similarity", () => {
    const sameRepo = adjustedSimilarity(0.8, OWNER, REPO, OWNER, REPO);
    const sameOrg = adjustedSimilarity(0.8, OWNER, OTHER_REPO, OWNER, REPO);
    const global = adjustedSimilarity(0.8, OTHER_OWNER, OTHER_REPO, OWNER, REPO);
    expect(sameRepo).toBeGreaterThan(sameOrg);
    expect(sameOrg).toBeGreaterThan(global);
  });
});
