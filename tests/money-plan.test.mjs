import test from "node:test";
import assert from "node:assert/strict";
import { closingBalance, monthPlan } from "../app/moneyPlan.ts";
import { bucketForCategory, categoryLimits, parseSalaryPlans, starterShares } from "../app/pocketExtras.ts";

const base = { openingBalance: 0, income: 0, spent: 0, manualTarget: 0, savingsGoal: 0 };

test("the spending limit is available money minus the savings goal", () => {
  const plan = monthPlan({ ...base, openingBalance: 15000, savingsGoal: 4000, manualTarget: 12000 });
  assert.equal(plan.spendingLimit, 11000);
  assert.equal(plan.limitSource, "savings");
});

test("income raises the spending limit without touching the savings goal", () => {
  const plan = monthPlan({ ...base, openingBalance: 15000, income: 1000, savingsGoal: 4000, spent: 6000 });
  assert.equal(plan.totalAvailable, 16000);
  assert.equal(plan.spendingLimit, 12000);
  assert.equal(plan.limitUsedPercent, 50);
  assert.equal(plan.limitLeft, 6000);
  assert.equal(plan.savingsGoalMet, true);
});

test("spending exactly to the limit leaves exactly the savings goal", () => {
  const plan = monthPlan({ ...base, openingBalance: 15000, income: 1000, savingsGoal: 4000, spent: 12000 });
  assert.equal(plan.saved, 4000);
  assert.equal(plan.limitReached, true);
  assert.equal(plan.savingsShortfall, 0);
});

test("spending past the limit reports the savings shortfall", () => {
  const plan = monthPlan({ ...base, openingBalance: 15000, savingsGoal: 4000, spent: 12500 });
  assert.equal(plan.limitLeft, -1500);
  assert.equal(plan.savingsShortfall, 1500);
  assert.equal(plan.savingsGoalMet, false);
});

test("without a savings goal the typed target is used", () => {
  const plan = monthPlan({ ...base, openingBalance: 15000, manualTarget: 12000, spent: 3000 });
  assert.equal(plan.spendingLimit, 12000);
  assert.equal(plan.limitSource, "manual");
  assert.equal(plan.limitUsedPercent, 25);
});

test("no plan means no limit and nothing reached", () => {
  const plan = monthPlan({ ...base, spent: 500 });
  assert.equal(plan.limitSource, "none");
  assert.equal(plan.limitReached, false);
  assert.equal(plan.saved, 0);
});

test("a savings goal larger than the money available leaves nothing to spend", () => {
  const plan = monthPlan({ ...base, openingBalance: 3000, savingsGoal: 4000, spent: 100 });
  assert.equal(plan.spendingLimit, 0);
  assert.equal(plan.limitReached, true);
  assert.equal(plan.limitUsedPercent, 100);
});

test("balance is opening plus income minus spending, and flags overspending", () => {
  const plan = monthPlan({ ...base, openingBalance: 1000, income: 500, spent: 1800 });
  assert.equal(plan.balance, -300);
  assert.equal(plan.overBalance, true);
  assert.equal(plan.saved, 0);
  assert.equal(closingBalance(1000, 500, 1800), 0);
  assert.equal(closingBalance(1000, 500, 600), 900);
});

test("damaged numbers are treated as zero", () => {
  const plan = monthPlan({ openingBalance: Number.NaN, income: -5, spent: 100, manualTarget: Infinity, savingsGoal: -1 });
  assert.equal(plan.totalAvailable, 0);
  assert.equal(plan.limitSource, "none");
});

test("expense categories map onto salary shares", () => {
  assert.equal(bucketForCategory("Food"), "food");
  assert.equal(bucketForCategory(" petrol "), "travel");
  assert.equal(bucketForCategory("Recharge"), "bills");
  assert.equal(bucketForCategory("Rent"), "rent");
  assert.equal(bucketForCategory("Shopping"), "flexible");
  assert.equal(bucketForCategory("Other"), "flexible");
});

test("category limits add up spending per salary share", () => {
  const limits = categoryLimits(
    { salary: 20000, shares: starterShares },
    [{ amount: 1500, category: "Food" }, { amount: 700, category: "Petrol" }, { amount: 400, category: "Travel" }, { amount: 900, category: "Shopping" }],
    ["Food", "Travel", "Petrol", "Shopping", "Other"],
  );
  const byKey = Object.fromEntries(limits.map((item) => [item.key, item]));
  assert.equal(limits.some((item) => item.key === "savings"), false);
  assert.equal(byKey.food.limit, 2000);
  assert.equal(byKey.food.left, 500);
  assert.equal(byKey.travel.spent, 1100);
  assert.equal(byKey.travel.left, -100);
  assert.deepEqual(byKey.flexible.categories, ["Shopping", "Other"]);
});

test("the limit lock survives a backup round trip", () => {
  const plans = parseSalaryPlans({ "2026-12": { salary: 20000, shares: starterShares, lockLimits: false } });
  assert.equal(plans?.["2026-12"].lockLimits, false);
  assert.equal(parseSalaryPlans({ "2026-12": { salary: 20000, shares: starterShares } })?.["2026-12"].lockLimits, undefined);
  assert.equal(parseSalaryPlans({ "2026-12": { salary: 20000, shares: starterShares, lockLimits: "yes" } }), null);
});
