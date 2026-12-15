export type MonthPlanInput = {
  openingBalance: number;
  income: number;
  spent: number;
  manualTarget: number;
  savingsGoal: number;
};

export type MonthPlan = {
  totalAvailable: number;
  balance: number;
  saved: number;
  overBalance: boolean;
  /** The most that can be spent this month. 0 when no limit applies. */
  spendingLimit: number;
  /** "savings": available money minus the savings goal. "manual": the typed target. */
  limitSource: "savings" | "manual" | "none";
  limitLeft: number;
  limitUsedPercent: number;
  limitReached: boolean;
  savingsGoalMet: boolean;
  savingsShortfall: number;
};

const amount = (value: number) => (Number.isFinite(value) && value > 0 ? value : 0);

/**
 * One formula for every screen: closing balance = opening balance + income − spending.
 * When a savings goal is set, the spending limit is whatever is left after the goal,
 * so it grows the moment income is recorded and never eats into the goal.
 */
export function monthPlan(input: MonthPlanInput): MonthPlan {
  const openingBalance = amount(input.openingBalance);
  const income = amount(input.income);
  const spent = amount(input.spent);
  const manualTarget = amount(input.manualTarget);
  const savingsGoal = amount(input.savingsGoal);

  const totalAvailable = openingBalance + income;
  const balance = totalAvailable - spent;
  const saved = totalAvailable > 0 ? Math.max(balance, 0) : 0;

  const fromSavings = savingsGoal > 0 && totalAvailable > 0;
  const spendingLimit = fromSavings ? Math.max(totalAvailable - savingsGoal, 0) : manualTarget;
  const limitSource = fromSavings ? "savings" : manualTarget > 0 ? "manual" : "none";
  const hasLimit = limitSource !== "none";
  const limitUsedPercent = !hasLimit ? 0 : spendingLimit > 0 ? (spent / spendingLimit) * 100 : spent > 0 ? 100 : 0;

  return {
    totalAvailable,
    balance,
    saved,
    overBalance: totalAvailable > 0 && spent > totalAvailable,
    spendingLimit,
    limitSource,
    limitLeft: spendingLimit - spent,
    limitUsedPercent,
    limitReached: hasLimit && spent >= spendingLimit && (spent > 0 || spendingLimit === 0),
    savingsGoalMet: savingsGoal > 0 && saved >= savingsGoal,
    savingsShortfall: savingsGoal > 0 ? Math.max(savingsGoal - saved, 0) : 0,
  };
}

/** What is left at the end of a month, offered as the next month's starting balance. */
export function closingBalance(openingBalance: number, income: number, spent: number) {
  return Math.max(amount(openingBalance) + amount(income) - amount(spent), 0);
}
