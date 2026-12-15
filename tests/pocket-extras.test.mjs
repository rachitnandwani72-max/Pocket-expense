import test from "node:test";
import assert from "node:assert/strict";
import { parseCustomCategories, parseHiddenCategories, parsePocketNotes, parseSalaryPlans, salaryAllocation, starterShares } from "../app/pocketExtras.ts";

test("salary allocation gives whole rupees that add up exactly", () => {
  const allocation = salaryAllocation({ salary: 17275, shares: starterShares });
  assert.equal(Object.values(allocation).reduce((sum, amount) => sum + amount, 0), 17275);
  assert.equal(allocation.savings, 3455);
});

test("personal data parsers reject malformed backups", () => {
  assert.equal(parseCustomCategories([{ name: "Food", icon: "🍜", color: "#123456" }])?.length, 1);
  assert.equal(parseCustomCategories([{ name: "Food", icon: "🍜", color: "#123456" }, { name: "food", icon: "🍜", color: "#123456" }]), null);
  assert.equal(parseHiddenCategories(["Food", "Food"])?.length, 1);
  assert.equal(parsePocketNotes([{ id: "1", text: "Pay rent", createdAt: "2026-10-14T00:00:00.000Z" }])?.[0].text, "Pay rent");
  assert.equal(parseSalaryPlans({ "2026-10": { salary: 20000, shares: starterShares } })?.["2026-10"].salary, 20000);
  assert.equal(parseSalaryPlans({ "2026-10": { salary: 20000, shares: { ...starterShares, savings: 25 } } }), null);
});
