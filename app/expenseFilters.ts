export type ExpenseFilterItem = {
  amount: number;
  category: string;
  note: string;
  label?: string;
  date?: string;
};

export type ExpenseRange = { from?: string; to?: string; min?: number; max?: number };

export function otherLabel(expense: ExpenseFilterItem) {
  return expense.label?.trim() || expense.note.trim() || "Unlabelled";
}

export function filterExpenses<T extends ExpenseFilterItem>(
  expenses: T[],
  category: string,
  otherName: string | null,
  search: string,
  range: ExpenseRange = {},
): T[] {
  const query = search.trim().toLocaleLowerCase();
  return expenses.filter((expense) => {
    if (range.from && (expense.date ?? "") < range.from) return false;
    if (range.to && (expense.date ?? "") > range.to) return false;
    if (range.min !== undefined && expense.amount < range.min) return false;
    if (range.max !== undefined && expense.amount > range.max) return false;
    if (category !== "All" && expense.category !== category) return false;
    if (category === "Other" && otherName && otherLabel(expense).toLocaleLowerCase() !== otherName) return false;
    return !query || [expense.note, expense.category, expense.label ?? ""]
      .some((value) => value.toLocaleLowerCase().includes(query));
  });
}

export function summarizeOther(expenses: ExpenseFilterItem[]) {
  const labels = new Map<string, { name: string; count: number; total: number }>();
  for (const expense of expenses) {
    if (expense.category !== "Other") continue;
    const name = otherLabel(expense);
    const key = name.toLocaleLowerCase();
    const current = labels.get(key);
    labels.set(key, {
      name: current?.name ?? name,
      count: (current?.count ?? 0) + 1,
      total: (current?.total ?? 0) + expense.amount,
    });
  }
  return [...labels.entries()].sort((a, b) => b[1].total - a[1].total);
}
