export type CategoryDefinition = { name: string; icon: string; color: string };
export type PocketNote = { id: string; text: string; createdAt: string };
export type SalaryBucket = "rent" | "food" | "health" | "travel" | "bills" | "flexible" | "savings";
export type SalaryPlan = { salary: number; shares: Record<SalaryBucket, number> };

export const salaryBuckets: { key: SalaryBucket; label: string }[] = [
  { key: "rent", label: "Rent & housing" },
  { key: "food", label: "Food" },
  { key: "health", label: "Medical" },
  { key: "travel", label: "Travel" },
  { key: "bills", label: "Bills" },
  { key: "flexible", label: "Other spending" },
  { key: "savings", label: "Savings" },
];

// An editable illustration, not a recommendation for every household.
export const starterShares: SalaryPlan["shares"] = {
  rent: 25, food: 10, health: 5, travel: 5, bills: 5, flexible: 30, savings: 20,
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
      const value = plan.shares[key];
      if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 100) return null;
      shares[key] = value;
    }
    if (Math.abs(Object.values(shares).reduce((sum, value) => sum + value, 0) - 100) > .001) return null;
    parsed[month] = { salary: plan.salary, shares };
  }
  return parsed;
}
