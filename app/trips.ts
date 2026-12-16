// Trips and bill splitting, kept entirely on the phone. Member 0 is always the phone's owner ("You").

export type SplitMode = "equal" | "exact" | "percent" | "shares";

export type TripExpense = {
  id: string;
  title: string;
  amount: number;
  /** Index into the trip's members. */
  paidBy: number;
  mode: SplitMode;
  /**
   * One value per member. equal: 1 to include, 0 to leave out. exact: the amount.
   * percent: the percentage. shares: the number of shares.
   */
  values: number[];
  date: string;
  category: string;
};

export type TripPayment = { id: string; from: number; to: number; amount: number; date: string };

export type Trip = {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  members: string[];
  budget: number;
  expenses: TripExpense[];
  payments: TripPayment[];
  createdAt: string;
};

const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const cents = (value: number) => Math.round(value * 100);

/** Splits a whole number of paise by weights, handing out the leftover paise one at a time. */
function splitByWeights(totalPaise: number, weights: number[]) {
  const sum = weights.reduce((total, weight) => total + Math.max(weight, 0), 0);
  if (sum <= 0) return weights.map(() => 0);
  const raw = weights.map((weight) => (totalPaise * Math.max(weight, 0)) / sum);
  const parts = raw.map(Math.floor);
  let left = totalPaise - parts.reduce((total, part) => total + part, 0);
  raw
    .map((value, index) => ({ index, fraction: value - Math.floor(value) }))
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index)
    .forEach(({ index }) => { if (left > 0) { parts[index] += 1; left -= 1; } });
  return parts;
}

/** What each member owes for one expense, in rupees. */
export function expenseShares(expense: Pick<TripExpense, "amount" | "mode" | "values">, memberCount: number) {
  const values = Array.from({ length: memberCount }, (_, index) => Number(expense.values[index]) || 0);
  const total = cents(expense.amount);
  let paise: number[];
  if (expense.mode === "exact") paise = values.map(cents);
  else if (expense.mode === "equal") paise = splitByWeights(total, values.map((value) => (value > 0 ? 1 : 0)));
  else paise = splitByWeights(total, values);
  return paise.map((value) => value / 100);
}

/** Why a split cannot be saved, or "" when it adds up. */
export function splitProblem(expense: Pick<TripExpense, "amount" | "mode" | "values">, memberCount: number) {
  const values = Array.from({ length: memberCount }, (_, index) => Number(expense.values[index]) || 0);
  if (!(expense.amount > 0)) return "Enter the amount.";
  if (values.some((value) => value < 0)) return "Amounts cannot be negative.";
  if (expense.mode === "equal" && !values.some((value) => value > 0)) return "Pick at least one person.";
  if (expense.mode === "exact") {
    const difference = cents(expense.amount) - values.reduce((total, value) => total + cents(value), 0);
    if (difference !== 0) return difference > 0 ? `${(difference / 100).toFixed(2)} still to assign.` : `${(-difference / 100).toFixed(2)} too much assigned.`;
  }
  if (expense.mode === "percent" && Math.abs(values.reduce((total, value) => total + value, 0) - 100) > 0.001) return "Percentages must add up to 100.";
  if (expense.mode === "shares" && !values.some((value) => value > 0)) return "Give at least one person a share.";
  return "";
}

/** Each member's position: positive means others owe them, negative means they owe. */
export function tripBalances(trip: Pick<Trip, "members" | "expenses" | "payments">) {
  const net = trip.members.map(() => 0);
  const paid = trip.members.map(() => 0);
  const share = trip.members.map(() => 0);
  for (const expense of trip.expenses) {
    const shares = expenseShares(expense, trip.members.length);
    if (expense.paidBy >= 0 && expense.paidBy < net.length) {
      paid[expense.paidBy] += cents(expense.amount);
      net[expense.paidBy] += cents(expense.amount);
    }
    shares.forEach((value, index) => { share[index] += cents(value); net[index] -= cents(value); });
  }
  for (const payment of trip.payments) {
    if (payment.from < net.length && payment.to < net.length) {
      net[payment.from] += cents(payment.amount);
      net[payment.to] -= cents(payment.amount);
    }
  }
  return { net: net.map((value) => value / 100), paid: paid.map((value) => value / 100), share: share.map((value) => value / 100) };
}

export type Settlement = { from: number; to: number; amount: number };

/** The fewest payments that settle everyone: the biggest debtor pays the biggest creditor, repeatedly. */
export function settleUp(net: number[]): Settlement[] {
  const debtors = net.map((value, index) => ({ index, paise: -cents(value) })).filter((item) => item.paise > 0);
  const creditors = net.map((value, index) => ({ index, paise: cents(value) })).filter((item) => item.paise > 0);
  const result: Settlement[] = [];
  while (debtors.length && creditors.length) {
    debtors.sort((a, b) => b.paise - a.paise || a.index - b.index);
    creditors.sort((a, b) => b.paise - a.paise || a.index - b.index);
    const debtor = debtors[0];
    const creditor = creditors[0];
    const amount = Math.min(debtor.paise, creditor.paise);
    result.push({ from: debtor.index, to: creditor.index, amount: amount / 100 });
    debtor.paise -= amount;
    creditor.paise -= amount;
    if (debtor.paise === 0) debtors.shift();
    if (creditor.paise === 0) creditors.shift();
  }
  return result;
}

export function tripTotal(trip: Pick<Trip, "expenses">) {
  return trip.expenses.reduce((total, expense) => total + expense.amount, 0);
}

/** The personal expense that carries your share of a trip expense into your monthly spending. */
export const linkedExpenseId = (tripId: string, expenseId: string) => `trip:${tripId}:${expenseId}`;

export function tripSummaryText(trip: Trip, format: (value: number) => string) {
  const { net, paid } = tripBalances(trip);
  const lines = [`${trip.name}: ${format(tripTotal(trip))} in total`];
  trip.members.forEach((name, index) => lines.push(`${name} paid ${format(paid[index])}, ${net[index] >= 0 ? "gets back" : "owes"} ${format(Math.abs(net[index]))}`));
  const settlements = settleUp(net);
  if (settlements.length) {
    lines.push("", "To settle up:");
    settlements.forEach((item) => lines.push(`${trip.members[item.from]} pays ${trip.members[item.to]} ${format(item.amount)}`));
  } else {
    lines.push("", "Everyone is settled.");
  }
  lines.push("", "Shared from Expense Studio");
  return lines.join("\n");
}

function parseTripExpense(value: unknown, memberCount: number): TripExpense | null {
  if (!value || typeof value !== "object") return null;
  const item = value as Partial<TripExpense>;
  if (typeof item.id !== "string" || !item.id || typeof item.title !== "string" || item.title.length > 60 ||
      typeof item.amount !== "number" || !Number.isFinite(item.amount) || item.amount <= 0 ||
      typeof item.paidBy !== "number" || !Number.isInteger(item.paidBy) || item.paidBy < 0 || item.paidBy >= memberCount ||
      !["equal", "exact", "percent", "shares"].includes(item.mode ?? "") ||
      !Array.isArray(item.values) || item.values.length !== memberCount ||
      item.values.some((entry) => typeof entry !== "number" || !Number.isFinite(entry) || entry < 0) ||
      typeof item.date !== "string" || !datePattern.test(item.date) ||
      typeof item.category !== "string" || !item.category.trim() || item.category.length > 40) return null;
  return { id: item.id, title: item.title, amount: item.amount, paidBy: item.paidBy, mode: item.mode as SplitMode, values: [...item.values], date: item.date, category: item.category };
}

export function parseTrips(value: unknown): Trip[] | null {
  if (!Array.isArray(value) || value.length > 200) return null;
  const parsed: Trip[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== "object") return null;
    const trip = raw as Partial<Trip>;
    if (typeof trip.id !== "string" || !trip.id || typeof trip.name !== "string" || !trip.name.trim() || trip.name.length > 40 ||
        typeof trip.startDate !== "string" || !datePattern.test(trip.startDate) ||
        typeof trip.endDate !== "string" || !datePattern.test(trip.endDate) ||
        !Array.isArray(trip.members) || trip.members.length < 1 || trip.members.length > 20 ||
        trip.members.some((name) => typeof name !== "string" || !name.trim() || name.length > 24) ||
        typeof trip.budget !== "number" || !Number.isFinite(trip.budget) || trip.budget < 0 ||
        !Array.isArray(trip.expenses) || !Array.isArray(trip.payments) || typeof trip.createdAt !== "string") return null;
    const memberCount = trip.members.length;
    const expenses = trip.expenses.map((item) => parseTripExpense(item, memberCount));
    if (expenses.some((item) => !item)) return null;
    const payments: TripPayment[] = [];
    for (const item of trip.payments as Partial<TripPayment>[]) {
      if (!item || typeof item.id !== "string" || typeof item.amount !== "number" || !(item.amount > 0) ||
          typeof item.from !== "number" || typeof item.to !== "number" || item.from === item.to ||
          item.from < 0 || item.to < 0 || item.from >= memberCount || item.to >= memberCount ||
          typeof item.date !== "string" || !datePattern.test(item.date)) return null;
      payments.push({ id: item.id, from: item.from, to: item.to, amount: item.amount, date: item.date });
    }
    parsed.push({ id: trip.id, name: trip.name.trim(), startDate: trip.startDate, endDate: trip.endDate, members: trip.members.map((name) => name.trim()), budget: trip.budget, expenses: expenses as TripExpense[], payments, createdAt: trip.createdAt });
  }
  return parsed;
}
