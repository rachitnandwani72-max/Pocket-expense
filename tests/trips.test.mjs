import test from "node:test";
import assert from "node:assert/strict";
import { expenseShares, parseTrips, settleUp, splitProblem, tripBalances } from "../app/trips.ts";

const members = ["You", "Aman", "Priya", "Neha"];
const equal = (amount, paidBy) => ({ id: String(Math.random()), title: "x", amount, paidBy, mode: "equal", values: [1, 1, 1, 1], date: "2027-01-12", category: "Food" });

test("equal splits share the leftover paise", () => {
  assert.deepEqual(expenseShares({ amount: 100, mode: "equal", values: [1, 1, 1, 0] }, 4), [33.34, 33.33, 33.33, 0]);
  assert.deepEqual(expenseShares({ amount: 5200, mode: "percent", values: [25, 25, 25, 25] }, 4), [1300, 1300, 1300, 1300]);
  assert.deepEqual(expenseShares({ amount: 900, mode: "shares", values: [2, 1, 0, 0] }, 4), [600, 300, 0, 0]);
  assert.deepEqual(expenseShares({ amount: 500, mode: "exact", values: [100, 400, 0, 0] }, 4), [100, 400, 0, 0]);
});

test("the Goa trip settles in the fewest payments", () => {
  const trip = { members, payments: [], expenses: [equal(6200, 0), equal(5200, 2), equal(3400, 1), equal(3600, 3)] };
  const { net, share } = tripBalances(trip);
  assert.deepEqual(net, [1600, -1200, 600, -1000]);
  assert.equal(share[0], 4600);
  const plan = settleUp(net);
  assert.equal(plan.length, 3);
  assert.equal(plan.reduce((total, item) => total + item.amount, 0), 2200);
  const afterPayments = tripBalances({ ...trip, payments: plan.map((item, index) => ({ id: String(index), ...item, date: "2027-01-16" })) });
  assert.deepEqual(afterPayments.net.map((value) => Math.abs(value)), [0, 0, 0, 0]);
});

test("splits that do not add up are refused", () => {
  assert.match(splitProblem({ amount: 500, mode: "exact", values: [100, 300, 0, 0] }, 4), /still to assign/);
  assert.match(splitProblem({ amount: 500, mode: "percent", values: [50, 40, 0, 0] }, 4), /100/);
  assert.equal(splitProblem({ amount: 500, mode: "equal", values: [1, 0, 0, 0] }, 4), "");
});

test("trip parser rejects broken data", () => {
  const trip = { id: "t", name: "Goa", startDate: "2027-01-12", endDate: "2027-01-15", members, budget: 25000, expenses: [equal(6200, 0)], payments: [], createdAt: "2026-12-16T00:00:00Z" };
  assert.equal(parseTrips([trip])?.length, 1);
  assert.equal(parseTrips([{ ...trip, expenses: [{ ...equal(10, 9) }] }]), null);
  assert.equal(parseTrips([{ ...trip, members: [] }]), null);
});
