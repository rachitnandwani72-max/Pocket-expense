export type CategoryDefinition = { name: string; icon: string; color: string };
export type PocketNote = { id: string; text: string; createdAt: string };
export type SalaryBucket = "rent" | "food" | "health" | "travel" | "bills" | "flexible" | "invest" | "savings";
export type SalaryPlan = {
  salary: number;
  shares: Record<SalaryBucket, number>;
  /** Ask before recording an expense that takes a category group over its share. On unless set to false. */
  lockLimits?: boolean;
};
export type SpendingBucket = Exclude<SalaryBucket, "savings">;

export const salaryBuckets: { key: SalaryBucket; label: string }[] = [
  { key: "rent", label: "Rent & housing" },
  { key: "food", label: "Food" },
  { key: "health", label: "Medical" },
  { key: "travel", label: "Travel" },
  { key: "bills", label: "Bills" },
  { key: "flexible", label: "Other spending" },
  { key: "invest", label: "Investments" },
  { key: "savings", label: "Savings" },
];

// An editable illustration, not a recommendation for every household.
export const starterShares: SalaryPlan["shares"] = {
  rent: 25, food: 10, health: 5, travel: 5, bills: 5, flexible: 20, invest: 15, savings: 15,
};

export function salaryAllocation(plan: SalaryPlan) {
  const wholeSalary = Math.round(plan.salary);
  const portions = salaryBuckets.map(({ key }, index) => {
    const raw = wholeSalary * plan.shares[key] / 100;
    return { key, index, amount: Math.floor(raw), fraction: raw % 1 };
  });
  const remainder = wholeSalary - portions.reduce((sum, item) => sum + item.amount, 0);
  [...portions]
    .sort((a, b) => b.fraction - a.fraction || a.index - b.index)
    .slice(0, remainder)
    .forEach((item) => { item.amount += 1; });
  return Object.fromEntries(portions.map((item) => [item.key, item.amount])) as Record<SalaryBucket, number>;
}

// Which expense categories count against each salary share. Anything unlisted is "Other spending".
const bucketCategoryNames: Record<Exclude<SpendingBucket, "flexible">, string[]> = {
  rent: ["rent", "housing", "rent & housing", "home"],
  food: ["food", "groceries"],
  health: ["health", "medical"],
  travel: ["travel", "petrol", "fuel"],
  bills: ["bills", "recharge"],
  invest: ["invest", "investment", "investments", "sip", "mutual fund", "mutual funds", "fd", "stocks"],
};

/**
 * A common rule of thumb for how much of take-home pay to invest, rising with income.
 * General budgeting guidance, not financial advice.
 */
export const investBands = [
  { upTo: 25_000, percent: 10 },
  { upTo: 60_000, percent: 15 },
  { upTo: 150_000, percent: 20 },
  { upTo: Infinity, percent: 25 },
] as const;

export function suggestedInvestPercent(salary: number) {
  if (!Number.isFinite(salary) || salary <= 0) return 0;
  return investBands.find((band) => salary <= band.upTo)!.percent;
}

/** Moves the invest share to the suggestion, taking the difference from (or giving it to) Other spending, then Savings. */
export function withInvestShare(shares: SalaryPlan["shares"], percent: number): SalaryPlan["shares"] {
  const next = { ...shares };
  let change = percent - next.invest;
  next.invest = percent;
  for (const key of ["flexible", "savings", "rent", "food", "travel", "bills", "health"] as const) {
    if (change === 0) break;
    const take = change > 0 ? Math.min(change, next[key]) : change;
    next[key] -= take;
    change -= take;
  }
  return next;
}

export function bucketForCategory(category: string): SpendingBucket {
  const name = category.trim().toLocaleLowerCase();
  for (const [bucket, names] of Object.entries(bucketCategoryNames)) {
    if (names.includes(name)) return bucket as SpendingBucket;
  }
  return "flexible";
}

export type BucketLimit = {
  key: SpendingBucket;
  label: string;
  limit: number;
  spent: number;
  left: number;
  categories: string[];
};

/** Each salary share as a spending limit, with what the month's expenses have used so far. */
export function categoryLimits(plan: SalaryPlan, expenses: { amount: number; category: string }[], categoryNames: string[]): BucketLimit[] {
  const allocation = salaryAllocation(plan);
  return salaryBuckets
    .filter((bucket): bucket is { key: SpendingBucket; label: string } => bucket.key !== "savings")
    .map(({ key, label }) => {
      const spent = expenses
        .filter((expense) => bucketForCategory(expense.category) === key)
        .reduce((sum, expense) => sum + expense.amount, 0);
      return {
        key, label, limit: allocation[key], spent, left: allocation[key] - spent,
        categories: categoryNames.filter((name) => bucketForCategory(name) === key),
      };
    });
}

export function parseCustomCategories(value: unknown): CategoryDefinition[] | null {
  if (!Array.isArray(value) || value.length > 40) return null;
  const names = new Set<string>();
  const parsed: CategoryDefinition[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") return null;
    const entry = item as Partial<CategoryDefinition>;
    if (typeof entry.name !== "string" || !entry.name.trim() || entry.name.length > 24 ||
        typeof entry.icon !== "string" || !entry.icon || entry.icon.length > 8 ||
        typeof entry.color !== "string" || !/^#[0-9a-f]{6}$/i.test(entry.color)) return null;
    const name = entry.name.trim();
    if (names.has(name.toLocaleLowerCase())) return null;
    names.add(name.toLocaleLowerCase());
    parsed.push({ name, icon: entry.icon, color: entry.color });
  }
  return parsed;
}

export function parseHiddenCategories(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > 48 || value.some((name) => typeof name !== "string" || !name.trim() || name.length > 40)) return null;
  return [...new Set(value)];
}

export function parsePocketNotes(value: unknown): PocketNote[] | null {
  if (!Array.isArray(value) || value.length > 200) return null;
  const parsed: PocketNote[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") return null;
    const note = item as Partial<PocketNote>;
    if (typeof note.id !== "string" || !note.id || typeof note.text !== "string" ||
        !note.text.trim() || note.text.length > 1000 || typeof note.createdAt !== "string" ||
        Number.isNaN(Date.parse(note.createdAt))) return null;
    parsed.push({ id: note.id, text: note.text.trim(), createdAt: note.createdAt });
  }
  return parsed;
}

export function parseSalaryPlans(value: unknown): Record<string, SalaryPlan> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const entries = Object.entries(value);
  if (entries.length > 120) return null;
  const parsed: Record<string, SalaryPlan> = {};
  for (const [month, rawPlan] of entries) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || !rawPlan || typeof rawPlan !== "object") return null;
    const plan = rawPlan as Partial<SalaryPlan>;
    if (typeof plan.salary !== "number" || !Number.isFinite(plan.salary) || plan.salary <= 0 || plan.salary > 1_000_000_000 ||
        !plan.shares || typeof plan.shares !== "object") return null;
    const shares = {} as SalaryPlan["shares"];
    for (const { key } of salaryBuckets) {
      // Plans saved before the invest share existed have none.
      const value = key === "invest" && plan.shares[key] === undefined ? 0 : plan.shares[key];
      if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 100) return null;
      shares[key] = value;
    }
    if (Math.abs(Object.values(shares).reduce((sum, value) => sum + value, 0) - 100) > .001) return null;
    if (plan.lockLimits !== undefined && typeof plan.lockLimits !== "boolean") return null;
    parsed[month] = { salary: plan.salary, shares, ...(plan.lockLimits === false ? { lockLimits: false } : {}) };
  }
  return parsed;
}

export const currencies = [
  { code: "INR", label: "Indian rupee (₹)" },
  { code: "USD", label: "US dollar ($)" },
  { code: "EUR", label: "Euro (€)" },
  { code: "GBP", label: "British pound (£)" },
  { code: "AED", label: "UAE dirham (AED)" },
  { code: "SGD", label: "Singapore dollar (S$)" },
  { code: "AUD", label: "Australian dollar (A$)" },
  { code: "CAD", label: "Canadian dollar (CA$)" },
] as const;

export function parseCurrency(value: unknown) {
  return typeof value === "string" && currencies.some((item) => item.code === value) ? value : "INR";
}

export function moneyFormatter(currency: string) {
  return new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en", { style: "currency", currency, maximumFractionDigits: 0 });
}

/** Renames a category everywhere it is stored, so past entries keep their history. */
export function renameCategoryIn<T extends { category?: string }>(items: T[], from: string, to: string): T[] {
  return items.map((item) => (item.category === from ? { ...item, category: to } : item));
}
