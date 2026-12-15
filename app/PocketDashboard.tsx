"use client";

import { ChangeEvent, FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { Capacitor, registerPlugin } from "@capacitor/core";
import { filterExpenses, otherLabel, summarizeOther } from "./expenseFilters";
import { buildCsv } from "./csvExport";
import { Frequency, RecurringSchedule, nextOccurrence, occurrencesThrough, recurringEntryId, validDate } from "./recurrence";
import { CategoryDefinition, PocketNote, SalaryPlan, parseCustomCategories, parseHiddenCategories, parsePocketNotes, parseSalaryPlans, salaryAllocation, salaryBuckets, starterShares } from "./pocketExtras";

type Category = string;

type LedgerFilter = Category | "All";

type Expense = {
  id: string;
  amount: number;
  category: Category;
  note: string;
  label?: string;
  date: string;
};

type Income = {
  id: string;
  amount: number;
  source: string;
  date: string;
};

type EntryType = "expense" | "income";

type Theme = "light" | "dark";
type AppView = "home" | "transactions" | "reports" | "account" | "categories" | "notes" | "salary";

type PocketBackupPlugin = {
  saveBackup(options: { fileName: string; data: string; mimeType?: string }): Promise<{ saved: boolean }>;
  openBackup(): Promise<{ data: string | null }>;
};
type PocketDataPlugin = {
  readSnapshot(): Promise<{ data: string | null }>;
  writeSnapshot(options: { data: string }): Promise<{ saved: boolean }>;
};

const NativeBackup = registerPlugin<PocketBackupPlugin>("PocketBackup");
const NativeData = registerPlugin<PocketDataPlugin>("PocketData");

type PocketBackup = {
  app: "Pocket" | "Rupelle" | "Expense Studio";
  version: 1 | 2 | 3 | 4 | 5 | 6;
  exportedAt: string;
  data: {
    expenses: Expense[];
    incomes?: Income[];
    recurring?: RecurringSchedule[];
    targets: Record<string, number>;
    openingBalances?: Record<string, number>;
    savingsTargets?: Record<string, number>;
    ownerName: string;
    targetAlertsEnabled: boolean;
    theme: Theme;
    customCategories?: CategoryDefinition[];
    hiddenCategories?: string[];
    notes?: PocketNote[];
    salaryPlans?: Record<string, SalaryPlan>;
  };
};

const categories: CategoryDefinition[] = [
  { name: "Food", icon: "🍜", color: "#d88768" },
  { name: "Travel", icon: "🚃", color: "#6999bb" },
  { name: "Shopping", icon: "🛍️", color: "#a285bc" },
  { name: "Bills", icon: "🧾", color: "#c49c61" },
  { name: "Health", icon: "🩺", color: "#74a98e" },
  { name: "Recharge", icon: "📱", color: "#6999bb" },
  { name: "Petrol", icon: "⛽", color: "#ca786e" },
  { name: "Other", icon: "✨", color: "#92989f" },
];
const expenseStorageKey = "pocket-expenses-v3";
const expenseMigrationKey = "pocket-expenses-v3-migrated";
const incomeStorageKey = "pocket-incomes-v1";
const targetStorageKey = "pocket-budgets-v3";
const openingBalanceStorageKey = "pocket-opening-balances-v1";
const savingsTargetStorageKey = "pocket-savings-targets-v1";
const monthlyPlanMigrationKey = "pocket-monthly-plan-v1-migrated";
const targetAlertsStorageKey = "pocket-target-alerts";
const ownerNameStorageKey = "pocket-owner-name";
const ownerNameBrandMigrationKey = "pocket-owner-name-brand-v1";
const lastBackupStorageKey = "pocket-last-backup";
const snapshotStorageKey = "pocket-snapshot-v5";
const defaultOwnerName = "Expense Studio";
const legacyDefaultOwnerNames = new Set(["rachit", "ratchet"]);

const money = new Intl.NumberFormat("en-IN", {
  style: "currency",
  currency: "INR",
  maximumFractionDigits: 0,
});

const localDateKey = (date = new Date()) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

const today = () => localDateKey();

const monthKey = (date = new Date()) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;

function shiftMonth(value: string, delta: number) {
  const [year, month] = value.split("-").map(Number);
  return monthKey(new Date(year, month - 1 + delta, 1));
}

function monthLabel(value: string) {
  const [year, month] = value.split("-").map(Number);
  return new Intl.DateTimeFormat("en-IN", {
    month: "long",
    year: "numeric",
  }).format(new Date(year, month - 1, 1));
}

function expenseDateLabel(value: string) {
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(`${value}T12:00:00`));
}

function groupDateLabel(value: string) {
  return new Intl.DateTimeFormat("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "long",
  }).format(new Date(`${value}T12:00:00`));
}

function parseExpense(value: unknown): Expense | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Partial<Omit<Expense, "category">> & { category?: unknown };
  const category = candidate.category === "Drinks & Smoking" ? "Other" : candidate.category;
  if (
    typeof candidate.id !== "string" ||
    typeof candidate.amount !== "number" ||
    !Number.isFinite(candidate.amount) ||
    candidate.amount <= 0 ||
    typeof category !== "string" ||
    !category.trim() || category.length > 40 ||
    typeof candidate.note !== "string" ||
    typeof candidate.date !== "string" ||
    !validDate(candidate.date)
  ) return null;

  return {
    id: candidate.id,
    amount: candidate.amount,
    category: category.trim(),
    note: candidate.note,
    label: typeof candidate.label === "string" ? candidate.label.trim().slice(0, 40) : undefined,
    date: candidate.date,
  };
}

function parseIncome(value: unknown): Income | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Partial<Income>;
  if (
    typeof candidate.id !== "string" ||
    typeof candidate.amount !== "number" ||
    !Number.isFinite(candidate.amount) ||
    candidate.amount <= 0 ||
    typeof candidate.source !== "string" ||
    typeof candidate.date !== "string" ||
    !validDate(candidate.date)
  ) return null;

  return {
    id: candidate.id,
    amount: candidate.amount,
    source: candidate.source,
    date: candidate.date,
  };
}

function parseRecurring(value: unknown): RecurringSchedule | null {
  if (!value || typeof value !== "object") return null;
  const item = value as Partial<RecurringSchedule>;
  if (
    typeof item.id !== "string" || !item.id ||
    (item.type !== "expense" && item.type !== "income") ||
    !["daily", "weekly", "monthly", "yearly"].includes(item.frequency ?? "") ||
    typeof item.startDate !== "string" || !validDate(item.startDate) ||
    (item.activeFrom !== undefined && (typeof item.activeFrom !== "string" || !validDate(item.activeFrom))) ||
    typeof item.paused !== "boolean" || !Array.isArray(item.skipDates) ||
    item.skipDates.some((date) => typeof date !== "string" || !validDate(date)) ||
    typeof item.amount !== "number" || !Number.isFinite(item.amount) || item.amount <= 0 ||
    (item.type === "expense" && (typeof item.category !== "string" || !item.category.trim() || item.category.length > 40))
  ) return null;
  return {
    id: item.id, type: item.type, frequency: item.frequency as Frequency,
    startDate: item.startDate, activeFrom: item.activeFrom, paused: item.paused,
    skipDates: item.skipDates, amount: item.amount,
    category: item.category, note: item.note ?? "", label: item.label,
    source: item.source ?? "",
  };
}

function loadSavedIncomes() {
  try {
    const stored = localStorage.getItem(incomeStorageKey);
    if (!stored) return [];
    const parsed = JSON.parse(stored);
    if (!Array.isArray(parsed)) return [];
    return parsed.map(parseIncome).filter((income): income is Income => Boolean(income));
  } catch {
    return [];
  }
}

function loadSavedExpenses() {
  const keys = new Set<string>();
  if (localStorage.getItem(expenseMigrationKey) !== "true") {
    keys.add("pocket-expenses");
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key && /^pocket-.+-expenses$/.test(key)) keys.add(key);
    }
  }
  keys.add(expenseStorageKey);

  const byId = new Map<string, Expense>();
  for (const key of keys) {
    try {
      const stored = localStorage.getItem(key);
      if (!stored) continue;
      const parsed = JSON.parse(stored);
      if (!Array.isArray(parsed)) continue;
      parsed.forEach((value) => {
        const expense = parseExpense(value);
        if (expense) byId.set(expense.id, expense);
      });
    } catch {
      // Keep the valid ledger even when one older entry is damaged.
    }
  }

  const migrated = Array.from(byId.values());
  localStorage.setItem(expenseStorageKey, JSON.stringify(migrated));
  localStorage.setItem(expenseMigrationKey, "true");
  return migrated;
}

function loadSavedTargets() {
  const keys = new Set<string>(["pocket-budgets", targetStorageKey]);
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index);
    if (key && /^pocket-.+-budgets$/.test(key)) keys.add(key);
  }

  const migrated: Record<string, number> = {};
  for (const key of keys) {
    try {
      const stored = localStorage.getItem(key);
      if (!stored) continue;
      const parsed = JSON.parse(stored) as Record<string, unknown>;
      for (const [month, value] of Object.entries(parsed)) {
        if (/^\d{4}-\d{2}$/.test(month) && typeof value === "number" && value > 0) {
          migrated[month] = value;
        }
      }
    } catch {
      // Keep the valid targets even when one older value is damaged.
    }
  }

  localStorage.setItem(targetStorageKey, JSON.stringify(migrated));
  return migrated;
}

function loadSavedOpeningBalances() {
  const migrated: Record<string, number> = {};
  try {
    const stored = localStorage.getItem(openingBalanceStorageKey);
    if (!stored) return migrated;
    const parsed = JSON.parse(stored) as Record<string, unknown>;
    for (const [month, value] of Object.entries(parsed)) {
      if (/^\d{4}-\d{2}$/.test(month) && typeof value === "number" && Number.isFinite(value) && value > 0) {
        migrated[month] = value;
      }
    }
  } catch {
    // Keep the app usable if one saved opening balance is damaged.
  }
  return migrated;
}

function loadSavedSavingsTargets() {
  const saved: Record<string, number> = {};
  try {
    const stored = localStorage.getItem(savingsTargetStorageKey);
    if (!stored) return saved;
    const parsed = JSON.parse(stored) as Record<string, unknown>;
    for (const [month, value] of Object.entries(parsed)) {
      if (/^\d{4}-\d{2}$/.test(month) && typeof value === "number" && Number.isFinite(value) && value > 0) {
        saved[month] = value;
      }
    }
  } catch {
    // Keep the app usable if one saved savings goal is damaged.
  }
  return saved;
}

function parseMonthlyAmounts(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const parsed: Record<string, number> = {};
  for (const [month, amount] of Object.entries(value)) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || typeof amount !== "number" || !Number.isFinite(amount) || amount <= 0) {
      return null;
    }
    parsed[month] = amount;
  }
  return parsed;
}

function parseBackup(value: unknown): PocketBackup["data"] | null {
  if (!value || typeof value !== "object") return null;
  const backup = value as Partial<PocketBackup>;
  if (
    (backup.app !== "Pocket" && backup.app !== "Rupelle" && backup.app !== "Expense Studio") ||
    (backup.version !== 1 && backup.version !== 2 && backup.version !== 3 && backup.version !== 4 && backup.version !== 5 && backup.version !== 6) ||
    !backup.data ||
    typeof backup.data !== "object"
  ) {
    return null;
  }

  const data = backup.data as Partial<PocketBackup["data"]>;
  if (!Array.isArray(data.expenses)) return null;
  const expenses = data.expenses.map(parseExpense);
  if (expenses.some((expense) => !expense)) return null;
  const incomeValues = data.incomes ?? [];
  if (!Array.isArray(incomeValues)) return null;
  const incomes = incomeValues.map(parseIncome);
  if (incomes.some((income) => !income)) return null;
  const recurringValues = data.recurring ?? [];
  if (!Array.isArray(recurringValues)) return null;
  const recurring = recurringValues.map(parseRecurring);
  if (recurring.some((item) => !item)) return null;
  const savedTargets = parseMonthlyAmounts(data.targets);
  if (!savedTargets) return null;
  const hasOpeningBalances = data.openingBalances !== undefined;
  const savedOpeningBalances = hasOpeningBalances ? parseMonthlyAmounts(data.openingBalances) : savedTargets;
  if (!savedOpeningBalances) return null;
  const targets = hasOpeningBalances ? savedTargets : {};
  const savedSavingsTargets = data.savingsTargets === undefined ? {} : parseMonthlyAmounts(data.savingsTargets);
  if (!savedSavingsTargets) return null;

  const savedOwnerName = typeof data.ownerName === "string" ? data.ownerName.trim().slice(0, 24) : "";
  if (!savedOwnerName || typeof data.targetAlertsEnabled !== "boolean") return null;
  const ownerName = savedOwnerName.toLowerCase() === "pocket" || (backup.version === 1 && legacyDefaultOwnerNames.has(savedOwnerName.toLowerCase()))
    ? defaultOwnerName
    : savedOwnerName;
  if (data.theme !== "light" && data.theme !== "dark") return null;
  const customCategories = parseCustomCategories(data.customCategories ?? []);
  const hiddenCategories = parseHiddenCategories(data.hiddenCategories ?? []);
  const notes = parsePocketNotes(data.notes ?? []);
  const salaryPlans = parseSalaryPlans(data.salaryPlans ?? {});
  if (!customCategories || !hiddenCategories || !notes || !salaryPlans) return null;

  return {
    expenses: expenses as Expense[],
    incomes: incomes as Income[],
    recurring: recurring as RecurringSchedule[],
    targets,
    openingBalances: savedOpeningBalances,
    savingsTargets: savedSavingsTargets,
    ownerName,
    targetAlertsEnabled: data.targetAlertsEnabled,
    theme: data.theme,
    customCategories,
    hiddenCategories,
    notes,
    salaryPlans,
  };
}

function backupDateRange(data: PocketBackup["data"]) {
  const dates = [...data.expenses.map((item) => item.date), ...(data.incomes ?? []).map((item) => item.date)].sort();
  if (!dates.length) return "No dated entries";
  return dates[0] === dates.at(-1) ? dates[0] : `${dates[0]} to ${dates.at(-1)}`;
}

function WeeklyTrendChart({ values, theme }: { values: number[]; theme: Theme }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const draw = () => {
      const width = Math.max(canvas.clientWidth, 280);
      const height = 230;
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      const context = canvas.getContext("2d");
      if (!context) return;
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.clearRect(0, 0, width, height);

      const chart = { top: 29, right: 14, bottom: 33, left: 14 };
      const plotWidth = width - chart.left - chart.right;
      const plotHeight = height - chart.top - chart.bottom;
      const maximum = Math.max(...values, 1);
      const points = values.map((value, index) => ({
        x: chart.left + (plotWidth / Math.max(values.length - 1, 1)) * index,
        y: chart.top + plotHeight - (value / maximum) * plotHeight,
      }));

      context.strokeStyle = theme === "dark" ? "rgba(255,255,255,.08)" : "rgba(23,27,47,.09)";
      context.lineWidth = 1;
      context.setLineDash([3, 5]);
      for (let line = 0; line <= 4; line += 1) {
        const y = chart.top + (plotHeight / 4) * line;
        context.beginPath();
        context.moveTo(chart.left, y);
        context.lineTo(width - chart.right, y);
        context.stroke();
      }
      points.forEach((point) => {
        context.beginPath();
        context.moveTo(point.x, chart.top);
        context.lineTo(point.x, height - chart.bottom);
        context.stroke();
      });
      context.setLineDash([]);

      const tracePath = () => {
        context.beginPath();
        context.moveTo(points[0].x, points[0].y);
        for (let index = 1; index < points.length; index += 1) {
          const previous = points[index - 1];
          const point = points[index];
          const middle = (previous.x + point.x) / 2;
          context.bezierCurveTo(middle, previous.y, middle, point.y, point.x, point.y);
        }
      };

      tracePath();
      context.lineTo(points.at(-1)!.x, height - chart.bottom);
      context.lineTo(points[0].x, height - chart.bottom);
      context.closePath();
      const area = context.createLinearGradient(0, chart.top, 0, height - chart.bottom);
      area.addColorStop(0, "rgba(98,217,255,.42)");
      area.addColorStop(.45, "rgba(124,140,255,.2)");
      area.addColorStop(1, "rgba(86,105,216,0)");
      context.fillStyle = area;
      context.fill();

      tracePath();
      const line = context.createLinearGradient(chart.left, 0, width - chart.right, 0);
      line.addColorStop(0, "#5669d8");
      line.addColorStop(.52, "#7c8cff");
      line.addColorStop(1, "#62d9ff");
      context.strokeStyle = line;
      context.lineWidth = 3;
      context.lineCap = "round";
      context.lineJoin = "round";
      context.shadowColor = "rgba(124,140,255,.32)";
      context.shadowBlur = 10;
      context.stroke();
      context.shadowBlur = 0;

      const textColor = theme === "dark" ? "#9fa7c2" : "#68708d";
      context.fillStyle = textColor;
      context.font = "700 9px system-ui, sans-serif";
      context.textAlign = "center";
      points.forEach((point, index) => {
        context.beginPath();
        context.fillStyle = index === points.length - 1 ? "#62d9ff" : "#7c8cff";
        context.arc(point.x, point.y, 4, 0, Math.PI * 2);
        context.fill();
        context.fillStyle = textColor;
        context.fillText(`W${index + 1}`, point.x, height - 10);
        if (values[index] > 0) {
          context.fillText(money.format(values[index]), point.x, Math.max(point.y - 11, 11));
        }
      });
    };

    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [theme, values]);

  return (
    <canvas
      className="weekly-line-chart"
      ref={canvasRef}
      role="img"
      aria-label={`Weekly spending: ${values.map((value, index) => `week ${index + 1} ${money.format(value)}`).join(", ")}`}
    />
  );
}

export default function PocketDashboard() {
  useEffect(() => {
    document.documentElement.classList.toggle("pocket-native", Capacitor.isNativePlatform());
  }, []);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [incomes, setIncomes] = useState<Income[]>([]);
  const [recurring, setRecurring] = useState<RecurringSchedule[]>([]);
  const [targets, setTargets] = useState<Record<string, number>>({});
  const [openingBalances, setOpeningBalances] = useState<Record<string, number>>({});
  const [savingsTargets, setSavingsTargets] = useState<Record<string, number>>({});
  const [customCategories, setCustomCategories] = useState<CategoryDefinition[]>([]);
  const [hiddenCategories, setHiddenCategories] = useState<string[]>([]);
  const [notes, setNotes] = useState<PocketNote[]>([]);
  const [salaryPlans, setSalaryPlans] = useState<Record<string, SalaryPlan>>({});
  const [noteDraft, setNoteDraft] = useState("");
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [categoryNameDraft, setCategoryNameDraft] = useState("");
  const [categoryEmojiDraft, setCategoryEmojiDraft] = useState("🏷️");
  const [categoryColorDraft, setCategoryColorDraft] = useState("#6999bb");
  const [categoryMessage, setCategoryMessage] = useState("");
  const [salaryDraft, setSalaryDraft] = useState("");
  const [sharesDraft, setSharesDraft] = useState<SalaryPlan["shares"]>(starterShares);
  const [salaryMessage, setSalaryMessage] = useState("");
  const [splitAmount, setSplitAmount] = useState("");
  const [splitPeople, setSplitPeople] = useState("2");
  const [selectedMonth, setSelectedMonth] = useState(monthKey());
  const [amount, setAmount] = useState("");
  const [entryType, setEntryType] = useState<EntryType>("expense");
  const [source, setSource] = useState("");
  const [category, setCategory] = useState<Category>("Food");
  const [note, setNote] = useState("");
  const [otherLabelDraft, setOtherLabelDraft] = useState("");
  const [date, setDate] = useState(today());
  const [editingTarget, setEditingTarget] = useState(false);
  const [targetDraft, setTargetDraft] = useState("");
  const [balanceDraft, setBalanceDraft] = useState("");
  const [savingsTargetDraft, setSavingsTargetDraft] = useState("");
  const [planError, setPlanError] = useState("");
  const [targetAlertsEnabled, setTargetAlertsEnabled] = useState(false);
  const [targetAlertDraft, setTargetAlertDraft] = useState(false);
  const [ownerName, setOwnerName] = useState(defaultOwnerName);
  const [nameDraft, setNameDraft] = useState("");
  const [editingName, setEditingName] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [theme, setTheme] = useState<Theme | null>(null);
  const [ledgerFilter, setLedgerFilter] = useState<LedgerFilter>("All");
  const [otherFilter, setOtherFilter] = useState<string | null>(null);
  const [ledgerSearch, setLedgerSearch] = useState("");
  const [activeView, setActiveView] = useState<AppView>("home");
  const [menuOpen, setMenuOpen] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [entryMenu, setEntryMenu] = useState<{ type: "expense"; entry: Expense } | { type: "income"; entry: Income } | null>(null);
  const [addingExpense, setAddingExpense] = useState(false);
  const [editingEntry, setEditingEntry] = useState<{ type: EntryType; id: string } | null>(null);
  const [entryAdded, setEntryAdded] = useState<EntryType | null>(null);
  const [repeatFrequency, setRepeatFrequency] = useState<Frequency | "none">("none");
  const [repeatPickerOpen, setRepeatPickerOpen] = useState(false);
  const [categoryPickerOpen, setCategoryPickerOpen] = useState(false);
  const [deletedEntry, setDeletedEntry] = useState<{ type: EntryType; entry: Expense | Income } | null>(null);
  const [storageError, setStorageError] = useState("");
  const [databaseReady, setDatabaseReady] = useState(true);
  const [clockDate, setClockDate] = useState(today());
  const [backupOpen, setBackupOpen] = useState(false);
  const [backupMessage, setBackupMessage] = useState("");
  const [backupError, setBackupError] = useState(false);
  const [restorePreview, setRestorePreview] = useState<PocketBackup["data"] | null>(null);
  const [lastBackupAt, setLastBackupAt] = useState("");
  const backupFileRef = useRef<HTMLInputElement>(null);
  const pendingSnapshotWrite = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    function closeTopLayer(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (entryMenu) setEntryMenu(null);
      else if (filtersOpen) setFiltersOpen(false);
      else if (categoryPickerOpen) setCategoryPickerOpen(false);
      else if (repeatPickerOpen) setRepeatPickerOpen(false);
      else if (addingExpense) setAddingExpense(false);
      else if (menuOpen) setMenuOpen(false);
    }
    window.addEventListener("keydown", closeTopLayer);
    return () => window.removeEventListener("keydown", closeTopLayer);
  }, [entryMenu, filtersOpen, categoryPickerOpen, repeatPickerOpen, addingExpense, menuOpen]);

  useEffect(() => {
    const hydrate = async () => {
    try {
      // Client-only local storage is intentionally hydrated after the first render.
      setExpenses(loadSavedExpenses());
      setIncomes(loadSavedIncomes());
      const savedTargets = loadSavedTargets();
      const savedOpeningBalances = loadSavedOpeningBalances();
      const savedSavingsTargets = loadSavedSavingsTargets();
      setSavingsTargets(savedSavingsTargets);
      if (localStorage.getItem(monthlyPlanMigrationKey) === "true") {
        setTargets(savedTargets);
        setOpeningBalances(savedOpeningBalances);
      } else {
        const migratedOpeningBalances = { ...savedTargets, ...savedOpeningBalances };
        setTargets({});
        setOpeningBalances(migratedOpeningBalances);
        localStorage.setItem(targetStorageKey, JSON.stringify({}));
        localStorage.setItem(openingBalanceStorageKey, JSON.stringify(migratedOpeningBalances));
        localStorage.setItem(monthlyPlanMigrationKey, "true");
      }
      setTargetAlertsEnabled(localStorage.getItem(targetAlertsStorageKey) === "true");
      const savedOwnerName = localStorage.getItem(ownerNameStorageKey)?.trim().slice(0, 24);
      const normalizedSavedOwnerName = savedOwnerName?.toLowerCase() ?? "";
      const shouldMigrateLegacyDefault = normalizedSavedOwnerName === "pocket" || normalizedSavedOwnerName === "rupelle" ||
        (localStorage.getItem(ownerNameBrandMigrationKey) !== "true" && legacyDefaultOwnerNames.has(normalizedSavedOwnerName));
      const nextOwnerName = savedOwnerName && !shouldMigrateLegacyDefault
        ? savedOwnerName
        : defaultOwnerName;
      setOwnerName(nextOwnerName);
      setNameDraft(nextOwnerName === defaultOwnerName ? "" : nextOwnerName);
      localStorage.setItem(ownerNameStorageKey, nextOwnerName);
      localStorage.setItem(ownerNameBrandMigrationKey, "true");
      const savedTheme = localStorage.getItem("pocket-theme") as Theme | null;
      setTheme(savedTheme ?? "light");
      setLastBackupAt(localStorage.getItem(lastBackupStorageKey) ?? "");
      const mirrorText = localStorage.getItem(snapshotStorageKey);
      let chosenText: string | null = null;
      let mirrorDate = "";
      try {
        if (mirrorText && parseBackup(JSON.parse(mirrorText))) {
          chosenText = mirrorText;
          mirrorDate = (JSON.parse(mirrorText) as PocketBackup).exportedAt;
        }
      } catch { /* An invalid recovery copy must not hide a valid database. */ }
      if (Capacitor.isNativePlatform()) {
        try {
          const result = await NativeData.readSnapshot();
          const databaseText = result.data;
          if (databaseText) {
            const database = JSON.parse(databaseText) as PocketBackup;
            if (parseBackup(database) && (!chosenText || (database.exportedAt ?? "") > mirrorDate)) chosenText = databaseText;
          }
        } catch {
          setDatabaseReady(false);
          setStorageError("Local database is unavailable. Expense Studio is using its recovery copy; please save a backup.");
        }
      }
      if (chosenText) {
        const saved = parseBackup(JSON.parse(chosenText));
        if (saved) {
          setExpenses(saved.expenses);
          setIncomes(saved.incomes ?? []);
          setRecurring(saved.recurring ?? []);
          setTargets(saved.targets);
          setOpeningBalances(saved.openingBalances ?? {});
          setSavingsTargets(saved.savingsTargets ?? {});
          setOwnerName(saved.ownerName.toLowerCase() === "rupelle" ? defaultOwnerName : saved.ownerName);
          setTargetAlertsEnabled(saved.targetAlertsEnabled);
          setTheme(saved.theme);
          setCustomCategories(saved.customCategories ?? []);
          setHiddenCategories(saved.hiddenCategories ?? []);
          setNotes(saved.notes ?? []);
          setSalaryPlans(saved.salaryPlans ?? {});
        }
      }
    } catch {
      setTheme("light");
    }
    setHydrated(true);
    };
    void hydrate();
  }, []);

  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" }).catch(() => undefined);
    }
  }, []);

  useEffect(() => {
    if (!theme) return;
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "light" ? "#fff8f1" : "#211d20");
    localStorage.setItem("pocket-theme", theme);
  }, [theme]);

  useEffect(() => {
    if (hydrated) localStorage.setItem(expenseStorageKey, JSON.stringify(expenses));
  }, [expenses, hydrated]);

  useEffect(() => {
    if (hydrated) localStorage.setItem(incomeStorageKey, JSON.stringify(incomes));
  }, [hydrated, incomes]);

  useEffect(() => {
    if (hydrated) localStorage.setItem(targetStorageKey, JSON.stringify(targets));
  }, [hydrated, targets]);

  useEffect(() => {
    if (hydrated) localStorage.setItem(openingBalanceStorageKey, JSON.stringify(openingBalances));
  }, [hydrated, openingBalances]);

  useEffect(() => {
    if (hydrated) localStorage.setItem(savingsTargetStorageKey, JSON.stringify(savingsTargets));
  }, [hydrated, savingsTargets]);

  useEffect(() => {
    if (hydrated) localStorage.setItem(targetAlertsStorageKey, String(targetAlertsEnabled));
  }, [hydrated, targetAlertsEnabled]);

  useEffect(() => {
    if (hydrated) localStorage.setItem(ownerNameStorageKey, ownerName);
  }, [hydrated, ownerName]);

  useEffect(() => {
    if (!hydrated || !theme) return;
    const snapshot: PocketBackup = {
      app: "Expense Studio", version: 6, exportedAt: new Date().toISOString(),
      data: { expenses, incomes, recurring, targets, openingBalances, savingsTargets, ownerName, targetAlertsEnabled, theme, customCategories, hiddenCategories, notes, salaryPlans },
    };
    const data = JSON.stringify(snapshot);
    try {
      localStorage.setItem(snapshotStorageKey, data);
    } catch {
      // The native database remains the primary store on Android.
    }
    if (Capacitor.isNativePlatform() && databaseReady) {
      pendingSnapshotWrite.current = pendingSnapshotWrite.current
        .catch(() => undefined)
        .then(() => NativeData.writeSnapshot({ data }))
        .then(() => setStorageError(""))
        .catch(() => setStorageError("Could not save to Expense Studio's local database. Export a backup before closing the app."));
    }
  }, [customCategories, databaseReady, expenses, hiddenCategories, hydrated, incomes, notes, openingBalances, ownerName, recurring, salaryPlans, savingsTargets, targetAlertsEnabled, targets, theme]);

  useEffect(() => {
    const refresh = () => setClockDate(today());
    document.addEventListener("visibilitychange", refresh);
    const timer = window.setInterval(refresh, 60_000);
    return () => { document.removeEventListener("visibilitychange", refresh); window.clearInterval(timer); };
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    const existingExpenseIds = new Set(expenses.map((entry) => entry.id));
    const existingIncomeIds = new Set(incomes.map((entry) => entry.id));
    const newExpenses: Expense[] = [];
    const newIncomes: Income[] = [];
    for (const schedule of recurring) {
      for (const date of occurrencesThrough(schedule, clockDate)) {
        const id = recurringEntryId(schedule.id, date);
        if (schedule.type === "expense" && !existingExpenseIds.has(id)) {
          newExpenses.push({ id, date, amount: schedule.amount, category: schedule.category as Category, note: schedule.note ?? "", label: schedule.label });
          existingExpenseIds.add(id);
        } else if (schedule.type === "income" && !existingIncomeIds.has(id)) {
          newIncomes.push({ id, date, amount: schedule.amount, source: schedule.source ?? "" });
          existingIncomeIds.add(id);
        }
      }
    }
    if (newExpenses.length || newIncomes.length) queueMicrotask(() => {
      if (newExpenses.length) setExpenses((current) => [...current, ...newExpenses.filter((entry) => !current.some((old) => old.id === entry.id))]);
      if (newIncomes.length) setIncomes((current) => [...current, ...newIncomes.filter((entry) => !current.some((old) => old.id === entry.id))]);
    });
  }, [clockDate, expenses, hydrated, incomes, recurring]);

  useEffect(() => {
    // Changing month always starts the ledger on its complete, unfiltered view.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLedgerFilter("All");
    setOtherFilter(null);
    setLedgerSearch("");
  }, [selectedMonth]);

  const monthExpenses = useMemo(
    () =>
      expenses
        .filter((expense) => expense.date.startsWith(selectedMonth))
        .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id)),
    [expenses, selectedMonth],
  );

  const monthIncomes = useMemo(
    () =>
      incomes
        .filter((income) => income.date.startsWith(selectedMonth))
        .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id)),
    [incomes, selectedMonth],
  );

  const spent = monthExpenses.reduce((total, expense) => total + expense.amount, 0);
  const incomeReceived = monthIncomes.reduce((total, income) => total + income.amount, 0);
  const openingBalance = openingBalances[selectedMonth] ?? 0;
  const hasOpeningBalance = openingBalance > 0;
  const totalAvailable = openingBalance + incomeReceived;
  const hasAvailableBalance = totalAvailable > 0;
  const saved = hasAvailableBalance ? Math.max(totalAvailable - spent, 0) : 0;
  const balanceDifference = hasAvailableBalance ? totalAvailable - spent : 0;
  const balanceExceeded = hasAvailableBalance && spent > totalAvailable;
  const target = targets[selectedMonth] ?? 0;
  const hasTarget = target > 0;
  const targetDifference = target - spent;
  const rawTargetProgress = hasTarget ? (spent / target) * 100 : 0;
  const targetProgress = Math.min(rawTargetProgress, 100);
  const targetReached = hasTarget && spent >= target;
  const savingsTarget = savingsTargets[selectedMonth] ?? 0;
  const hasSavingsTarget = savingsTarget > 0;
  const savingsGoalDifference = hasSavingsTarget ? saved - savingsTarget : 0;
  const savingsGoalProtected = hasSavingsTarget && saved >= savingsTarget;
  const safeToSpend = hasAvailableBalance && hasSavingsTarget
    ? Math.max(totalAvailable - savingsTarget - spent, 0)
    : 0;
  const savingsProgress = hasSavingsTarget ? Math.min((saved / savingsTarget) * 100, 100) : 0;
  const isCompletedMonth = selectedMonth < monthKey();
  const completedSavingsGoal = hasAvailableBalance && hasSavingsTarget && saved >= savingsTarget;

  useEffect(() => {
    if (
      !hydrated ||
      !targetAlertsEnabled ||
      !targetReached ||
      selectedMonth !== monthKey() ||
      !("Notification" in window) ||
      Notification.permission !== "granted"
    ) return;

    const notifiedKey = `pocket-target-notified-${selectedMonth}-${target}`;
    if (localStorage.getItem(notifiedKey) === "true") return;
    localStorage.setItem(notifiedKey, "true");

    const notificationOptions = {
      body: `${money.format(spent)} spent against your ${money.format(target)} monthly target.`,
      icon: "/app-icon-192.png",
      badge: "/favicon-32.png",
      tag: notifiedKey,
    };

    navigator.serviceWorker.ready
      .then((registration) => registration.showNotification("Monthly expense target reached", notificationOptions))
      .catch(() => new Notification("Monthly expense target reached", notificationOptions));
  }, [hydrated, selectedMonth, spent, target, targetAlertsEnabled, targetReached]);

  const knownCategories = [...categories, ...customCategories];
  const knownCategoryNames = new Set(knownCategories.map((item) => item.name));
  const historicalCategories = [...new Set(expenses.map((item) => item.category))]
    .filter((name) => !knownCategoryNames.has(name))
    .map((name) => ({ name, icon: "🏷️", color: "#92989f" }));
  const categoryCatalog = [...knownCategories, ...historicalCategories];
  const availableCategories = categoryCatalog.filter((item) => !hiddenCategories.includes(item.name));
  const categoryTotals = categoryCatalog
    .map((item) => {
      const matching = monthExpenses.filter((expense) => expense.category === item.name);
      return {
        ...item,
        count: matching.length,
        total: matching.reduce((sum, expense) => sum + expense.amount, 0),
      };
    })
    .sort((a, b) => b.total - a.total);

  const previousMonthSpent = expenses
    .filter((expense) => expense.date.startsWith(shiftMonth(selectedMonth, -1)))
    .reduce((total, expense) => total + expense.amount, 0);

  const monthChange = previousMonthSpent > 0
    ? ((spent - previousMonthSpent) / previousMonthSpent) * 100
    : null;

  const weeklyTotals = Array.from({ length: 5 }, (_, week) =>
    monthExpenses
      .filter((expense) => Math.floor((Number(expense.date.slice(-2)) - 1) / 7) === week)
      .reduce((total, expense) => total + expense.amount, 0),
  );
  const daysInSelectedMonth = new Date(
    Number(selectedMonth.slice(0, 4)),
    Number(selectedMonth.slice(5, 7)),
    0,
  ).getDate();
  const recentMonthTotals = [1, 2, 3]
    .map((offset) => expenses
      .filter((expense) => expense.date.startsWith(shiftMonth(selectedMonth, -offset)))
      .reduce((total, expense) => total + expense.amount, 0))
    .filter((total) => total > 0);
  const recentMonthlyAverage = recentMonthTotals.length
    ? recentMonthTotals.reduce((total, value) => total + value, 0) / recentMonthTotals.length
    : 0;
  const elapsedDays = selectedMonth === monthKey()
    ? Math.min(new Date().getDate(), daysInSelectedMonth)
    : daysInSelectedMonth;
  const projectedCurrentSpend = spent > 0 && elapsedDays >= 3
    ? (spent / elapsedDays) * daysInSelectedMonth
    : 0;

  function recommendSavings(balanceValue: number, spendingTargetValue: number) {
    if (!Number.isFinite(balanceValue) || balanceValue <= 0) {
      return { amount: 0, reason: "Set your starting balance to get a recommendation." };
    }

    const validSpendingTarget = Number.isFinite(spendingTargetValue) && spendingTargetValue > 0 && spendingTargetValue <= balanceValue;
    const balancedStartingPoint = balanceValue * 0.2;
    const planBasedAmount = validSpendingTarget
      ? Math.max(balanceValue - spendingTargetValue, 0)
      : balancedStartingPoint;
    const spendingSignals = [recentMonthlyAverage, projectedCurrentSpend].filter((value) => value > 0);
    const expectedSpend = spendingSignals.length ? Math.max(...spendingSignals, spent) : 0;
    const activityBasedAmount = expectedSpend > 0 ? Math.max(balanceValue - expectedSpend, 0) : planBasedAmount;
    const conservativeAmount = Math.min(planBasedAmount, activityBasedAmount, balanceValue);
    const amount = Math.floor(conservativeAmount / 100) * 100;

    if (amount <= 0) {
      return { amount: 0, reason: "Your current spending pace does not leave a safe saving amount yet." };
    }
    if (validSpendingTarget && spendingSignals.length) {
      return { amount, reason: "Based on your spending target and recent spending pace." };
    }
    if (validSpendingTarget) {
      return { amount, reason: "Based on the amount left after your spending target." };
    }
    if (spendingSignals.length) {
      return { amount, reason: "A 20% starting point adjusted for your recent spending pace." };
    }
    return { amount, reason: "A balanced 20% starting point for this month." };
  }

  const savingsRecommendation = recommendSavings(totalAvailable, target);
  const draftSavingsRecommendation = recommendSavings(Number(balanceDraft), Number(targetDraft));
  const topCategory = categoryTotals[0]?.total > 0 ? categoryTotals[0] : null;
  const biggestExpense = monthExpenses.reduce<Expense | null>(
    (biggest, expense) => !biggest || expense.amount > biggest.amount ? expense : biggest,
    null,
  );

  const ledgerExpenses = useMemo(
    () => filterExpenses(monthExpenses, ledgerFilter, otherFilter, ledgerSearch),
    [ledgerFilter, ledgerSearch, monthExpenses, otherFilter],
  );

  const ledgerTotal = ledgerExpenses.reduce((total, expense) => total + expense.amount, 0);
  const otherBreakdown = useMemo(() => summarizeOther(monthExpenses), [monthExpenses]);
  const existingOtherLabels = useMemo(
    () => [...new Set(expenses.filter((expense) => expense.category === "Other").map(otherLabel))].sort(),
    [expenses],
  );

  const expenseGroups = useMemo(() => {
    const groups: { date: string; total: number; expenses: Expense[] }[] = [];
    for (const expense of ledgerExpenses) {
      const current = groups.at(-1);
      if (!current || current.date !== expense.date) {
        groups.push({ date: expense.date, total: expense.amount, expenses: [expense] });
      } else {
        current.expenses.push(expense);
        current.total += expense.amount;
      }
    }
    return groups;
  }, [ledgerExpenses]);

  function addEntry(event: FormEvent) {
    event.preventDefault();
    const parsedAmount = Number(amount);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) return;

    const entryDate = date || today();
    if (!editingEntry && repeatFrequency !== "none") {
      const schedule: RecurringSchedule = {
        id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
        type: entryType, frequency: repeatFrequency, startDate: entryDate, paused: false,
        skipDates: [], amount: parsedAmount,
        category: entryType === "expense" ? category : undefined,
        note: entryType === "expense" ? note.trim() : undefined,
        label: entryType === "expense" && category === "Other" ? otherLabelDraft.trim().slice(0, 40) : undefined,
        source: entryType === "income" ? source.trim() : undefined,
      };
      setRecurring((current) => [...current, schedule]);
    } else if (entryType === "income") {
      const entry: Income = {
        id: editingEntry?.type === "income" ? editingEntry.id : `${Date.now()}-${Math.random().toString(16).slice(2)}`,
        amount: parsedAmount,
        source: source.trim(),
        date: entryDate,
      };
      setIncomes((current) => editingEntry?.type === "income"
        ? current.map((item) => item.id === editingEntry.id ? entry : item)
        : [...current, entry]);
    } else {
      const entry: Expense = {
        id: editingEntry?.type === "expense" ? editingEntry.id : `${Date.now()}-${Math.random().toString(16).slice(2)}`,
        amount: parsedAmount,
        category,
        note: note.trim(),
        label: category === "Other" ? otherLabelDraft.trim().slice(0, 40) : undefined,
        date: entryDate,
      };
      setExpenses((current) => editingEntry?.type === "expense"
        ? current.map((item) => item.id === editingEntry.id ? entry : item)
        : [...current, entry]);
    }
    setSelectedMonth(entryDate.slice(0, 7));
    setAmount("");
    setNote("");
    setOtherLabelDraft("");
    setSource("");
    setEditingEntry(null);
    setRepeatFrequency("none");
    setDeletedEntry(null);
    setAddingExpense(false);
    setEntryAdded(editingEntry ? null : entryType);
    window.setTimeout(() => setEntryAdded(null), 2400);
  }

  async function saveTarget(event: FormEvent) {
    event.preventDefault();
    const parsedBalance = Number(balanceDraft);
    const parsedTarget = Number(targetDraft);
    const parsedSavingsTarget = Number(savingsTargetDraft || 0);
    if (
      !Number.isFinite(parsedBalance) ||
      parsedBalance <= 0 ||
      !Number.isFinite(parsedTarget) ||
      parsedTarget <= 0
    ) {
      setPlanError("Enter both your starting balance and spending target.");
      return;
    }
    if (!Number.isFinite(parsedSavingsTarget) || parsedSavingsTarget < 0) {
      setPlanError("Your savings goal cannot be negative.");
      return;
    }
    setOpeningBalances((current) => ({ ...current, [selectedMonth]: parsedBalance }));
    setTargets((current) => ({ ...current, [selectedMonth]: parsedTarget }));
    setSavingsTargets((current) => {
      const next = { ...current };
      if (parsedSavingsTarget > 0) next[selectedMonth] = parsedSavingsTarget;
      else delete next[selectedMonth];
      return next;
    });

    let alertsAllowed = targetAlertDraft;
    if (alertsAllowed) {
      if (!("Notification" in window)) {
        alertsAllowed = false;
      } else {
        const permission = Notification.permission === "granted"
          ? "granted"
          : await Notification.requestPermission();
        alertsAllowed = permission === "granted";
      }
    }
    setTargetAlertsEnabled(alertsAllowed);
    setEditingTarget(false);
  }

  function openTarget() {
    setBalanceDraft(hasOpeningBalance ? String(openingBalance) : "");
    setTargetDraft(hasTarget ? String(target) : "");
    setSavingsTargetDraft(hasSavingsTarget ? String(savingsTarget) : "");
    setTargetAlertDraft(targetAlertsEnabled);
    setPlanError("");
    setEditingTarget(true);
  }

  function openRecommendedSavingsGoal() {
    if (!hasOpeningBalance || savingsRecommendation.amount <= 0) {
      openTarget();
      return;
    }
    setBalanceDraft(String(openingBalance));
    setTargetDraft(hasTarget ? String(target) : String(Math.max(openingBalance - savingsRecommendation.amount, 1)));
    setSavingsTargetDraft(String(savingsRecommendation.amount));
    setTargetAlertDraft(targetAlertsEnabled);
    setPlanError("");
    setEditingTarget(true);
  }

  function useDraftSavingsRecommendation() {
    if (draftSavingsRecommendation.amount <= 0) return;
    setSavingsTargetDraft(String(draftSavingsRecommendation.amount));
    if (!Number(targetDraft) && Number(balanceDraft) > draftSavingsRecommendation.amount) {
      setTargetDraft(String(Number(balanceDraft) - draftSavingsRecommendation.amount));
    }
    setPlanError("");
  }

  function openNameEditor() {
    setNameDraft(ownerName === defaultOwnerName ? "" : ownerName);
    setEditingName(true);
  }

  function saveName(event: FormEvent) {
    event.preventDefault();
    const nextName = nameDraft.trim().slice(0, 24) || defaultOwnerName;
    setOwnerName(nextName);
    setNameDraft(nextName);
    setEditingName(false);
  }

  function openBackup() {
    setBackupMessage("");
    setBackupError(false);
    setRestorePreview(null);
    setBackupOpen(true);
  }

  async function exportBackup() {
    if (!hydrated) return;
    const exportedAt = new Date().toISOString();
    const fileName = `expense-studio-backup-${today()}.json`;
    const backup: PocketBackup = {
      app: "Expense Studio",
      version: 6,
      exportedAt,
      data: {
        expenses,
        incomes,
        recurring,
        targets,
        openingBalances,
        savingsTargets,
        ownerName,
        targetAlertsEnabled,
        theme: activeTheme,
        customCategories,
        hiddenCategories,
        notes,
        salaryPlans,
      },
    };
    const backupJson = JSON.stringify(backup, null, 2);

    if (Capacitor.isNativePlatform()) {
      try {
        const result = await NativeBackup.saveBackup({ fileName, data: backupJson });
        if (!result.saved) {
          setBackupError(true);
          setBackupMessage("Backup was not saved. Choose a location and tap Save to create the file.");
          return;
        }
      } catch {
        setBackupError(true);
        setBackupMessage("Expense Studio could not save the backup. Please choose a different folder and try again.");
        return;
      }
    } else {
      const blob = new Blob([backupJson], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    }

    localStorage.setItem(lastBackupStorageKey, exportedAt);
    setLastBackupAt(exportedAt);
    setBackupError(false);
    const entryCount = expenses.length + incomes.length;
    setBackupMessage(`Backup saved as ${fileName} with ${entryCount} ${entryCount === 1 ? "entry" : "entries"}.`);
  }

  async function exportCsv() {
    const data = buildCsv(expenses, incomes);
    const fileName = `expense-studio-transactions-${today()}.csv`;
    try {
      if (Capacitor.isNativePlatform()) {
        const result = await NativeBackup.saveBackup({ fileName, data, mimeType: "text/csv" });
        if (!result.saved) return;
      } else {
        const url = URL.createObjectURL(new Blob([data], { type: "text/csv;charset=utf-8" }));
        const link = document.createElement("a");
        link.href = url;
        link.download = fileName;
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      setBackupError(false);
      setBackupMessage(`CSV saved as ${fileName}. JSON backup is still needed to restore Expense Studio.`);
    } catch {
      setBackupError(true);
      setBackupMessage("Expense Studio could not save the CSV file. Choose another folder and try again.");
    }
  }

  function previewBackup(text: string) {
    try {
      const parsed = parseBackup(JSON.parse(text));
      if (!parsed) throw new Error("Invalid backup");
      setRestorePreview(parsed);
      setBackupError(false);
      setBackupMessage("Review the backup below before replacing your current data.");
    } catch {
      setRestorePreview(null);
      setBackupError(true);
      setBackupMessage("That file is not a valid Expense Studio, Rupelle, or Pocket backup. No data was changed.");
    }
  }

  async function chooseRestoreFile() {
    if (!Capacitor.isNativePlatform()) {
      backupFileRef.current?.click();
      return;
    }
    try {
      const result = await NativeBackup.openBackup();
      if (result.data) previewBackup(result.data);
    } catch {
      setBackupError(true);
      setBackupMessage("Expense Studio could not open that file. Choose a JSON backup and try again.");
    }
  }

  async function restoreBackup(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    if (file.size > 5 * 1024 * 1024) {
      setBackupError(true);
      setBackupMessage("This backup is too large. Choose a backup smaller than 5 MB.");
      return;
    }

    previewBackup(await file.text());
  }

  async function confirmRestore() {
    if (!restorePreview) return;
    const parsed = restorePreview;
    const snapshot: PocketBackup = { app: "Expense Studio", version: 6, exportedAt: new Date().toISOString(), data: parsed };
    try {
      await pendingSnapshotWrite.current.catch(() => undefined);
      if (Capacitor.isNativePlatform()) await NativeData.writeSnapshot({ data: JSON.stringify(snapshot) });
      localStorage.setItem(snapshotStorageKey, JSON.stringify(snapshot));
      setExpenses(parsed.expenses);
      setIncomes(parsed.incomes ?? []);
      setRecurring(parsed.recurring ?? []);
      setTargets(parsed.targets);
      setOpeningBalances(parsed.openingBalances ?? {});
      setSavingsTargets(parsed.savingsTargets ?? {});
      setOwnerName(parsed.ownerName.toLowerCase() === "rupelle" ? defaultOwnerName : parsed.ownerName);
      setNameDraft(parsed.ownerName.toLowerCase() === "rupelle" ? defaultOwnerName : parsed.ownerName);
      setTargetAlertsEnabled(parsed.targetAlertsEnabled);
      setTheme(parsed.theme);
      setCustomCategories(parsed.customCategories ?? []);
      setHiddenCategories(parsed.hiddenCategories ?? []);
      setNotes(parsed.notes ?? []);
      setSalaryPlans(parsed.salaryPlans ?? {});
      setSelectedMonth(monthKey());
      setLedgerFilter("All");
      setRestorePreview(null);
      setBackupError(false);
      const entryCount = parsed.expenses.length + (parsed.incomes?.length ?? 0);
      setBackupMessage(`Restore complete. ${entryCount} ${entryCount === 1 ? "entry is" : "entries are"} ready.`);
    } catch {
      setBackupError(true);
      setBackupMessage("Restore could not be saved. Your existing entries were not changed.");
    }
  }

  function removeExpense(id: string) {
    const expense = expenses.find((item) => item.id === id);
    if (!expense || !window.confirm(`Delete ${expense.note || expense.category} for ${money.format(expense.amount)}?`)) return;
    setExpenses((current) => current.filter((expense) => expense.id !== id));
    if (id.startsWith("recurring:")) {
      const [, scheduleId, date] = id.split(":");
      setRecurring((current) => current.map((item) => item.id === scheduleId
        ? { ...item, skipDates: [...new Set([...item.skipDates, date])] } : item));
    }
    setDeletedEntry({ type: "expense", entry: expense });
  }

  function removeIncome(id: string) {
    const income = incomes.find((item) => item.id === id);
    if (!income || !window.confirm(`Delete ${income.source || "income"} for ${money.format(income.amount)}?`)) return;
    setIncomes((current) => current.filter((item) => item.id !== id));
    if (id.startsWith("recurring:")) {
      const [, scheduleId, date] = id.split(":");
      setRecurring((current) => current.map((item) => item.id === scheduleId
        ? { ...item, skipDates: [...new Set([...item.skipDates, date])] } : item));
    }
    setDeletedEntry({ type: "income", entry: income });
  }

  function undoDelete() {
    if (!deletedEntry) return;
    if (deletedEntry.type === "expense") {
      const entry = deletedEntry.entry as Expense;
      setExpenses((current) => current.some((item) => item.id === entry.id) ? current : [...current, entry]);
    } else {
      const entry = deletedEntry.entry as Income;
      setIncomes((current) => current.some((item) => item.id === entry.id) ? current : [...current, entry]);
    }
    if (deletedEntry.entry.id.startsWith("recurring:")) {
      const [, scheduleId, date] = deletedEntry.entry.id.split(":");
      setRecurring((current) => current.map((item) => item.id === scheduleId
        ? { ...item, skipDates: item.skipDates.filter((skipped) => skipped !== date) } : item));
    }
    setDeletedEntry(null);
  }

  function toggleRecurring(id: string) {
    setRecurring((current) => current.map((item) => item.id === id
      ? { ...item, paused: !item.paused, activeFrom: item.paused ? today() : item.activeFrom }
      : item));
  }

  function skipNextRecurring(id: string) {
    setRecurring((current) => current.map((item) => {
      if (item.id !== id) return item;
      const next = nextOccurrence(item, today());
      return next ? { ...item, skipDates: [...new Set([...item.skipDates, next])] } : item;
    }));
  }

  function stopRecurring(id: string) {
    if (!window.confirm("Stop this repeating entry? Entries already recorded will stay in your ledger.")) return;
    setRecurring((current) => current.filter((item) => item.id !== id));
  }

  useEffect(() => {
    if (!deletedEntry) return;
    const timer = window.setTimeout(() => setDeletedEntry(null), 10000);
    return () => window.clearTimeout(timer);
  }, [deletedEntry]);

  function selectCategory(filter: LedgerFilter) {
    setLedgerFilter(filter);
    setOtherFilter(null);
    setActiveView("transactions");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function changeLedgerFilter(filter: LedgerFilter) {
    setLedgerFilter(filter);
    setOtherFilter(null);
  }

  function changeView(view: AppView) {
    if (view === "salary") {
      const plan = salaryPlans[selectedMonth];
      setSalaryDraft(plan ? String(plan.salary) : "");
      setSharesDraft(plan?.shares ?? starterShares);
      setSalaryMessage("");
    }
    setActiveView(view);
    setMenuOpen(false);
    setFiltersOpen(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function changeMonth(direction: number) {
    const next = shiftMonth(selectedMonth, direction);
    setSelectedMonth(next);
    if (activeView === "salary") {
      const plan = salaryPlans[next];
      setSalaryDraft(plan ? String(plan.salary) : "");
      setSharesDraft(plan?.shares ?? starterShares);
      setSalaryMessage("");
    }
  }

  function saveNote(event: FormEvent) {
    event.preventDefault();
    const text = noteDraft.trim();
    if (!text) return;
    if (!editingNoteId && notes.length >= 200) return;
    if (editingNoteId) {
      setNotes((current) => current.map((item) => item.id === editingNoteId ? { ...item, text } : item));
    } else {
      setNotes((current) => [{ id: `${Date.now()}-${Math.random().toString(16).slice(2)}`, text, createdAt: new Date().toISOString() }, ...current]);
    }
    setNoteDraft("");
    setEditingNoteId(null);
  }

  function saveCategory(event: FormEvent) {
    event.preventDefault();
    const name = categoryNameDraft.trim().replace(/\s+/g, " ");
    if (name.length < 2 || name.length > 24) { setCategoryMessage("Use a name between 2 and 24 characters."); return; }
    if (categoryCatalog.some((item) => item.name.toLocaleLowerCase() === name.toLocaleLowerCase())) { setCategoryMessage("That category already exists."); return; }
    if (customCategories.length >= 40) { setCategoryMessage("The category limit has been reached."); return; }
    setCustomCategories((current) => [...current, { name, icon: categoryEmojiDraft, color: categoryColorDraft }]);
    setCategoryNameDraft("");
    setCategoryMessage(`${name} is ready for new expenses.`);
  }

  function toggleCategoryVisibility(name: string) {
    if (hiddenCategories.includes(name)) {
      setHiddenCategories((current) => current.filter((item) => item !== name));
      setCategoryMessage(`${name} is available again.`);
      return;
    }
    if (availableCategories.length <= 1) { setCategoryMessage("Keep at least one category available."); return; }
    setHiddenCategories((current) => [...current, name]);
    setCategoryMessage(`${name} is hidden from new expenses. Past entries are unchanged.`);
  }

  function removeCustomCategory(name: string) {
    if (expenses.some((item) => item.category === name) || recurring.some((item) => item.type === "expense" && item.category === name)) {
      setCategoryMessage(`${name} is used by a transaction or repeating entry. Hide it to keep that history intact.`);
      return;
    }
    setCustomCategories((current) => current.filter((item) => item.name !== name));
    setHiddenCategories((current) => current.filter((item) => item !== name));
    setCategoryMessage(`${name} was removed.`);
  }

  function saveSalaryPlan(event: FormEvent) {
    event.preventDefault();
    const salary = Number(salaryDraft);
    const total = Object.values(sharesDraft).reduce((sum, value) => sum + value, 0);
    if (!Number.isFinite(salary) || salary <= 0 || salary > 1_000_000_000) { setSalaryMessage("Enter a valid monthly take-home salary."); return; }
    if (Object.values(sharesDraft).some((value) => !Number.isFinite(value) || value < 0 || value > 100) || Math.abs(total - 100) > .001) {
      setSalaryMessage("Your percentages must add up to 100% before saving.");
      return;
    }
    setSalaryPlans((current) => ({ ...current, [selectedMonth]: { salary, shares: { ...sharesDraft } } }));
    setSalaryMessage(`Saved for ${monthLabel(selectedMonth)}. This plan does not change your actual balance or transactions.`);
  }

  function openAddExpense() {
    setEditingEntry(null);
    setRepeatFrequency("none");
    setRepeatPickerOpen(false);
    setCategoryPickerOpen(false);
    setEntryType("expense");
    setAmount("");
    setNote("");
    setOtherLabelDraft("");
    setSource("");
    setCategory(availableCategories[0]?.name ?? "Food");
    setDate(selectedMonth === monthKey() ? today() : `${selectedMonth}-01`);
    setAddingExpense(true);
  }

  function openEditExpense(expense: Expense) {
    setEntryMenu(null);
    setEditingEntry({ type: "expense", id: expense.id });
    setRepeatFrequency("none");
    setRepeatPickerOpen(false);
    setCategoryPickerOpen(false);
    setEntryType("expense");
    setAmount(String(expense.amount));
    setCategory(expense.category);
    setNote(expense.note);
    setOtherLabelDraft(expense.label ?? "");
    setDate(expense.date);
    setAddingExpense(true);
  }

  function openEditIncome(income: Income) {
    setEntryMenu(null);
    setEditingEntry({ type: "income", id: income.id });
    setRepeatFrequency("none");
    setRepeatPickerOpen(false);
    setCategoryPickerOpen(false);
    setEntryType("income");
    setAmount(String(income.amount));
    setSource(income.source);
    setDate(income.date);
    setAddingExpense(true);
  }

  function openDuplicateExpense(expense: Expense) {
    openEditExpense(expense);
    setEditingEntry(null);
    setDate(selectedMonth === monthKey() ? today() : `${selectedMonth}-01`);
  }

  function openDuplicateIncome(income: Income) {
    openEditIncome(income);
    setEditingEntry(null);
    setDate(selectedMonth === monthKey() ? today() : `${selectedMonth}-01`);
  }

  const activeTheme = theme ?? "light";
  const ownerHeading = ownerName.toLowerCase() === defaultOwnerName.toLowerCase()
    ? defaultOwnerName
    : `${ownerName}'s`;
  const activeTitle = activeView === "home"
    ? ownerName === defaultOwnerName ? "Your money" : `${ownerName}'s money`
    : activeView === "transactions"
      ? "Transactions"
      : activeView === "reports"
        ? "Reports"
        : activeView === "categories" ? "Category spend"
          : activeView === "notes" ? "Notes"
          : activeView === "salary" ? "Salary planner"
            : "Account";

  return (
    <main className="app-shell">
      <header className="topbar">
        <button className="menu-trigger" type="button" onClick={() => setMenuOpen(true)} aria-label="Open menu" aria-expanded={menuOpen} aria-controls="pocket-menu">
          <span aria-hidden="true">☰</span>
        </button>
        <div className="brand-lockup">
          <span className="brand-mark" aria-hidden="true" />
          <div>
            <p className="eyebrow">Expense Studio</p>
            <h1>{activeTitle}</h1>
          </div>
        </div>
      </header>

      {menuOpen && <div className="drawer-backdrop" onMouseDown={() => setMenuOpen(false)} role="presentation">
        <nav id="pocket-menu" className="app-drawer" role="dialog" aria-modal="true" aria-label="Expense Studio menu" onMouseDown={(event) => event.stopPropagation()}>
          <div className="drawer-heading"><span className="drawer-monogram" aria-hidden="true" /><div><strong>Expense Studio</strong><small>Track spending. Plan savings.</small></div><button type="button" onClick={() => setMenuOpen(false)} aria-label="Close menu">×</button></div>
          <div className="drawer-links">
            <button type="button" onClick={() => changeView("home")}>Home <span>›</span></button>
            <button type="button" onClick={() => changeView("transactions")}>Transactions <span>›</span></button>
            <button type="button" onClick={() => changeView("reports")}>Reports <span>›</span></button>
            <button type="button" onClick={() => changeView("categories")}>Category spend <span>›</span></button>
            <button type="button" onClick={() => changeView("notes")}>Notes <span>›</span></button>
          </div>
          <p>Plan &amp; manage</p>
          <div className="drawer-links">
            <button type="button" onClick={() => changeView("salary")}>Salary planner <span>›</span></button>
            <button type="button" onClick={() => { setMenuOpen(false); openBackup(); }}>Backup &amp; restore <span>›</span></button>
          </div>
          <div className="drawer-bottom"><button type="button" onClick={() => changeView("account")}>Account &amp; settings <span>›</span></button><small>Expense Studio · stored on this device</small></div>
        </nav>
      </div>}

      {activeView !== "account" && <section className="month-nav" aria-label="Choose month">
        <button type="button" onClick={() => changeMonth(-1)} aria-label="Previous month">‹</button>
        <strong>{monthLabel(selectedMonth)}</strong>
        <button type="button" onClick={() => changeMonth(1)} aria-label="Next month">›</button>
      </section>}

      {activeView === "home" && (
        <div className="home-view">
          <div className="home-primary">
          <section className={targetReached ? "target-card home-plan-card target-card-reached" : "target-card home-plan-card"} aria-labelledby="target-card-title">
            <div className="target-topline">
              <div>
                <p className="eyebrow target-eyebrow">Monthly overview</p>
                <span id="target-card-title">Available this month</span>
              </div>
              <button className="target-edit" type="button" onClick={openTarget}>{hasOpeningBalance ? "Edit plan" : "Set plan"}</button>
            </div>
            <div className="target-balance-layout">
              <div>
                <strong className="spent-total">{hasAvailableBalance ? money.format(totalAvailable) : "Not set"}</strong>
                <span className="target-balance-subtitle">{incomeReceived > 0 ? `${money.format(openingBalance)} start + ${money.format(incomeReceived)} income` : hasTarget ? `Spending target ${money.format(target)}` : "Set a spending target"}</span>
              </div>
              <div
                className="target-progress-ring"
                style={{ background: `conic-gradient(${targetReached ? "#ffd6ce" : "var(--lime)"} ${targetProgress}%, rgba(255,255,255,.16) 0)` }}
                role="progressbar"
                aria-label="Monthly target used"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(targetProgress)}
              >
                <span>{hasTarget ? `${Math.round(rawTargetProgress)}%` : "—"}</span>
              </div>
            </div>
          </section>
          <div className="target-inline-metrics" aria-label="Monthly plan figures">
            <span><small>Total spent</small><strong>{money.format(spent)}</strong></span>
            <span><small>{balanceExceeded ? "Over balance" : "Balance"}</small><strong>{hasAvailableBalance ? money.format(Math.abs(balanceDifference)) : "Not set"}</strong></span>
            <span><small>{targetDifference < 0 ? "Over target" : "Target left"}</small><strong>{hasTarget ? money.format(Math.abs(targetDifference)) : "Not set"}</strong></span>
          </div>

          {targetReached && (
            <aside className="target-alert" role="status">
              <span className="target-alert-icon" aria-hidden="true">!</span>
              <div>
                <strong>Monthly target reached</strong>
                <p>{targetDifference < 0 ? `You are ${money.format(Math.abs(targetDifference))} over your target.` : "You have reached your monthly expense target."}</p>
              </div>
              <button type="button" onClick={openTarget}>Adjust</button>
            </aside>
          )}

            <section className={hasSavingsTarget && !savingsGoalProtected ? "savings-goal-card savings-goal-card-warning" : "savings-goal-card"} aria-labelledby="savings-goal-title">
              <div className="savings-goal-heading">
                <span className="savings-goal-icon" aria-hidden="true">S</span>
                <div>
                  <p className="eyebrow">{hasSavingsTarget ? "Savings goal" : "Suggested starting point"}</p>
                  <strong id="savings-goal-title">{hasSavingsTarget ? money.format(savingsTarget) : savingsRecommendation.amount > 0 ? money.format(savingsRecommendation.amount) : "No safe amount yet"}</strong>
                </div>
                {hasSavingsTarget && <button type="button" onClick={openTarget}>Edit</button>}
              </div>
              {hasSavingsTarget ? (
                <>
                  <div className="savings-goal-stats">
                    <span><small>Saved now</small><strong>{money.format(saved)}</strong></span>
                    <span><small>{savingsGoalProtected ? "Safe to spend" : "Goal shortfall"}</small><strong>{money.format(savingsGoalProtected ? safeToSpend : Math.abs(savingsGoalDifference))}</strong></span>
                  </div>
                  <div className="savings-goal-track" role="progressbar" aria-label="Current savings compared with savings goal" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(savingsProgress)}>
                    <span style={{ width: `${savingsProgress}%` }} />
                  </div>
                  <p>{savingsGoalProtected ? "Your goal is protected at your current spending level." : "Reduce spending to bring this savings goal back on track."}</p>
                </>
              ) : (
                <>
                  <p>{savingsRecommendation.reason}</p>
                  <div className="savings-recommendation-actions">
                    {savingsRecommendation.amount > 0 && <button type="button" onClick={openRecommendedSavingsGoal}>Use recommendation</button>}
                    <button type="button" onClick={openTarget}>Set another goal</button>
                  </div>
                </>
              )}
            </section>

            <section className="quick-add-card" aria-labelledby="quick-add-title">
              <span className="quick-add-icon" aria-hidden="true">+</span>
              <div>
                <strong id="quick-add-title">Record money in or out</strong>
                <small>Add an expense or income in seconds</small>
              </div>
              <button type="button" onClick={openAddExpense}>Add entry</button>
            </section>
          </div>

        </div>
      )}

      {activeView === "notes" && (
        <section className="panel pocket-notes pocket-notes-page" aria-labelledby="pocket-notes-title">
          <div className="section-heading"><div><p className="eyebrow">Keep in mind</p><h2 id="pocket-notes-title">My notes</h2></div><span>{notes.length} {notes.length === 1 ? "note" : "notes"}</span></div>
          <form onSubmit={saveNote} className="pocket-note-form"><textarea value={noteDraft} onChange={(event) => setNoteDraft(event.target.value)} placeholder="Write a money reminder…" aria-label="Money note" maxLength={500} required /><button type="submit">{editingNoteId ? "Update note" : "Add note"}</button></form>
          {notes.length > 0 && <div className="pocket-note-list">{notes.map((item) => <article key={item.id}><p>{item.text}</p><div><button type="button" onClick={() => { setNoteDraft(item.text); setEditingNoteId(item.id); }}>Edit</button><button type="button" onClick={() => { setNotes((current) => current.filter((candidate) => candidate.id !== item.id)); if (editingNoteId === item.id) { setEditingNoteId(null); setNoteDraft(""); } }}>Remove</button></div></article>)}</div>}
        </section>
      )}

      {activeView === "categories" && (
          <section className="panel category-spend category-page" aria-labelledby="category-spend-title">
            <div className="section-heading">
              <div>
                <p className="eyebrow">Tap to explore</p>
                <h2 id="category-spend-title">Category spend</h2>
              </div>
              <span>{monthExpenses.length} {monthExpenses.length === 1 ? "entry" : "entries"}</span>
            </div>

            <div className="category-overview-grid">
              {categoryTotals.map((item) => (
                <button className="category-tile" key={item.name} type="button" onClick={() => selectCategory(item.name)} aria-label={`View ${item.name} transactions`}>
                  <span className="category-tile-top">
                    <span className="category-icon" style={{ background: `${item.color}22`, color: item.color }} aria-hidden="true">{item.icon}</span>
                    <span className="row-chevron" aria-hidden="true">›</span>
                  </span>
                  <strong>{item.name}</strong>
                  <span className="category-tile-value">{money.format(item.total)}</span>
                  <span className="category-tile-meta">{item.count} {item.count === 1 ? "entry" : "entries"} · {spent > 0 ? Math.round((item.total / spent) * 100) : 0}%</span>
                  <span className="category-progress"><span style={{ width: `${spent > 0 ? (item.total / spent) * 100 : 0}%`, background: item.color }} /></span>
                </button>
              ))}
            </div>
          </section>

      )}

      {activeView === "transactions" && (
        <section className="panel transactions-view" id="monthly-expenses" aria-labelledby="all-expenses-title">
          <article className="transactions-overview-card" aria-label={`${monthLabel(selectedMonth)} spending overview`}>
            <div>
              <p className="eyebrow target-eyebrow">{monthLabel(selectedMonth)} outflow</p>
              <strong>{money.format(spent)}</strong>
              <span>{hasTarget ? (spent > target ? `${money.format(spent - target)} over your spending target` : `${money.format(target - spent)} remains in your spending target`) : "No spending target set"}</span>
            </div>
            <div className="transactions-overview-side">
              <div
                className="transactions-target-ring"
                style={{ background: `conic-gradient(var(--lime) ${targetProgress}%, rgba(255,255,255,.16) 0)` }}
                role="progressbar"
                aria-label="Monthly spending target used"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(targetProgress)}
              >
                <span><strong>{hasTarget ? `${Math.round(rawTargetProgress)}%` : "—"}</strong><small>{hasTarget ? "used" : "no target"}</small></span>
              </div>
              <span className="transactions-entry-count">{monthExpenses.length + monthIncomes.length} {monthExpenses.length + monthIncomes.length === 1 ? "entry" : "entries"}</span>
            </div>
          </article>

          {monthIncomes.length > 0 && (
            <section className="income-ledger" aria-labelledby="income-ledger-title">
              <div className="section-heading income-heading">
                <div><p className="eyebrow">Money received</p><h2 id="income-ledger-title">Income</h2></div>
                <strong>+{money.format(incomeReceived)}</strong>
              </div>
              <div className="income-list">
                {monthIncomes.map((income) => (
                  <article className="expense-row income-row" key={income.id}>
                    <button className="transaction-main" type="button" onClick={() => openEditIncome(income)} aria-label={`Edit ${income.source || "income"}, ${money.format(income.amount)}`}>
                      <span className="expense-icon income-icon" aria-hidden="true">↗</span>
                      <span className="expense-copy"><strong>{income.source || "Income"}</strong><span>{expenseDateLabel(income.date)} · Income</span></span>
                      <strong className="income-amount">+{money.format(income.amount)}</strong>
                    </button>
                    <button className="transaction-more" type="button" onClick={() => setEntryMenu({ type: "income", entry: income })} aria-label={`More options for ${income.source || "income"}`}>⋯</button>
                  </article>
                ))}
              </div>
            </section>
          )}
          <div className="ledger-control-card"><div className="section-heading expense-heading">
            <div>
              <p className="eyebrow">Monthly history</p>
              <h2 id="all-expenses-title">{ledgerFilter === "All" ? "Expenses" : `${ledgerFilter} expenses`}</h2>
            </div>
            <div className="ledger-totals">
              <span>{ledgerExpenses.length} {ledgerExpenses.length === 1 ? "entry" : "entries"}</span>
              <strong>{money.format(ledgerTotal)}</strong>
            </div>
          </div>

          <div className="ledger-tools">
            <label className="ledger-search">
              <span className="visually-hidden">Search transactions</span>
              <input type="search" value={ledgerSearch} onChange={(event) => setLedgerSearch(event.target.value)} placeholder="Search expenses" />
            </label>
            <button type="button" className={ledgerFilter === "All" ? "ledger-filter-trigger" : "ledger-filter-trigger is-filtered"} onClick={() => setFiltersOpen(true)} aria-haspopup="dialog">
              <span aria-hidden="true">☷</span> {ledgerFilter === "All" ? "Filter" : ledgerFilter}
            </button>
          </div>
          {ledgerFilter === "Other" && otherBreakdown.length > 0 && (
            <section className="other-breakdown" aria-label="Other spending by name">
              <div className="other-breakdown-heading">
                <strong>What makes up Other</strong>
                <span>Tap a name to see its transactions</span>
              </div>
              <div className="other-label-filters">
                <button type="button" className={!otherFilter ? "active" : ""} onClick={() => setOtherFilter(null)}>All Other</button>
                {otherBreakdown.map(([key, item]) => (
                  <button key={key} type="button" className={otherFilter === key ? "active" : ""} onClick={() => setOtherFilter(key)} aria-pressed={otherFilter === key}>
                    <span>{item.name}</span><strong>{money.format(item.total)}</strong><small>{item.count} {item.count === 1 ? "entry" : "entries"}</small>
                  </button>
                ))}
              </div>
            </section>
          )}</div>

          {expenseGroups.length ? (
            <div className="expense-groups">
              {expenseGroups.map((group) => (
                <div className="expense-group" key={group.date}>
                  <div className="expense-date-heading">
                    <strong>{groupDateLabel(group.date)}</strong>
                    <span>{money.format(group.total)}</span>
                  </div>
                  <div className="expense-list">
                    {group.expenses.map((expense) => {
                      const item = categoryCatalog.find((candidate) => candidate.name === expense.category) ?? { icon: "🏷️", color: "#92989f" };
                      return (
                        <article className="expense-row" key={expense.id}>
                          <button className="transaction-main" type="button" onClick={() => openEditExpense(expense)} aria-label={`Edit ${expense.note || expense.category} expense, ${money.format(expense.amount)}`}>
                            <span className="expense-icon" style={{ background: `${item.color}22` }} aria-hidden="true">{item.icon}</span>
                            <span className="expense-copy"><strong>{expense.note || expense.category}</strong><span>{expenseDateLabel(expense.date)} · {expense.category}{expense.category === "Other" && expense.label ? ` · ${expense.label}` : ""}</span></span>
                            <strong className="expense-amount">−{money.format(expense.amount)}</strong>
                          </button>
                          <button className="transaction-more" type="button" onClick={() => setEntryMenu({ type: "expense", entry: expense })} aria-label={`More options for ${expense.note || expense.category} expense`}>⋯</button>
                        </article>
                      );
                    })}
                  </div>
                </div>
              ))}
              {ledgerExpenses.length > 8 && <button className="back-to-top" type="button" onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}>Back to top</button>}
            </div>
          ) : (
            <div className="empty-state"><span aria-hidden="true">◎</span><strong>No expenses here</strong><p>Try another name or category.</p></div>
          )}
        </section>
      )}

      {activeView === "reports" && (
        <section className="reports-view" aria-labelledby="reports-title">
          <article className="report-summary">
            <div>
              <p className="eyebrow report-eyebrow">Monthly analysis</p>
              <h2 id="reports-title">{ownerHeading} reports</h2>
            </div>
            <strong>{money.format(spent)}</strong>
            <div className="report-plan-metrics">
              <span><small>Starting balance</small><strong>{hasOpeningBalance ? money.format(openingBalance) : "Not set"}</strong></span>
              <span><small>Income received</small><strong>{money.format(incomeReceived)}</strong></span>
              <span><small>{balanceExceeded ? "Over balance" : "Balance now"}</small><strong>{hasAvailableBalance ? money.format(Math.abs(balanceDifference)) : "Not set"}</strong></span>
              <span><small>Savings goal</small><strong>{hasSavingsTarget ? money.format(savingsTarget) : "Not set"}</strong></span>
            </div>
            <p className={monthChange !== null && monthChange > 0 ? "report-delta report-delta-up" : "report-delta"}>
              {monthChange === null
                ? "No spending recorded for the previous month"
                : monthChange === 0
                  ? "Same spending as last month"
                  : `${Math.abs(Math.round(monthChange))}% ${monthChange > 0 ? "higher" : "lower"} than last month`}
            </p>
          </article>

          {isCompletedMonth && (
            <article className={`panel month-end-summary ${completedSavingsGoal ? "month-end-summary-success" : "month-end-summary-missed"}`} aria-labelledby="month-end-summary-title">
              <div className="month-end-summary-heading">
                <div>
                  <p className="eyebrow">Completed month</p>
                  <h2 id="month-end-summary-title">{monthLabel(selectedMonth)} summary</h2>
                </div>
                <span>{hasSavingsTarget ? (completedSavingsGoal ? "Goal achieved" : "Goal not achieved") : "No savings goal"}</span>
              </div>
              <div className="month-end-summary-grid">
                <span><small>Starting balance</small><strong>{hasOpeningBalance ? money.format(openingBalance) : "Not set"}</strong></span>
                <span><small>Income received</small><strong>{money.format(incomeReceived)}</strong></span>
                <span><small>Total spent</small><strong>{money.format(spent)}</strong></span>
                <span><small>Total saved</small><strong>{hasAvailableBalance ? money.format(saved) : "Not set"}</strong></span>
                <span><small>Savings target</small><strong>{hasSavingsTarget ? money.format(savingsTarget) : "Not set"}</strong></span>
              </div>
              <p>
                {hasSavingsTarget && hasAvailableBalance
                  ? completedSavingsGoal
                    ? `You saved ${money.format(saved - savingsTarget)} more than your goal.`
                    : `You finished ${money.format(savingsTarget - saved)} below your savings goal.`
                  : "Set a starting balance and savings goal to measure achievement for future months."}
              </p>
            </article>
          )}

          <article className="panel chart-card" aria-labelledby="savings-chart-title">
            <div className="section-heading">
              <div><p className="eyebrow">Monthly balance</p><h2 id="savings-chart-title">Spent &amp; saved</h2></div>
              <span>{monthLabel(selectedMonth)}</span>
            </div>
            {hasAvailableBalance ? (
              <div className="balance-circle-section">
                <div className="balance-circle-layout" role="img" aria-label={`${money.format(spent)} spent and ${money.format(saved)} currently saved this month`}>
                  <div
                    className="balance-circle"
                    style={{ background: `conic-gradient(var(--accent) 0 ${Math.min((spent / totalAvailable) * 100, 100)}%, var(--lime) 0 100%)` }}
                  >
                    <span><strong>{money.format(saved)}</strong><small>saved</small></span>
                  </div>
                  <div className="balance-circle-legend">
                    <div><span className="balance-circle-dot balance-circle-dot-spent" /><span><small>Spent</small><strong>{money.format(spent)}</strong></span></div>
                    <div><span className="balance-circle-dot balance-circle-dot-saved" /><span><small>Saved now</small><strong>{money.format(saved)}</strong></span></div>
                    <p>{balanceExceeded ? `${money.format(Math.abs(balanceDifference))} over your available money` : `${Math.round((saved / totalAvailable) * 100)}% of this month's available money remains`}</p>
                  </div>
                </div>
                {hasSavingsTarget && (
                  <div className={savingsGoalProtected ? "savings-report-status" : "savings-report-status savings-report-status-warning"}>
                    <span><small>Savings goal</small><strong>{money.format(savingsTarget)}</strong></span>
                    <span><small>{savingsGoalProtected ? "Safe to spend" : "Goal shortfall"}</small><strong>{money.format(savingsGoalProtected ? safeToSpend : Math.abs(savingsGoalDifference))}</strong></span>
                  </div>
                )}
              </div>
            ) : (
              <button className="report-empty-action" type="button" onClick={openTarget}>Set a starting balance to see monthly savings</button>
            )}
          </article>

          <article className="panel chart-card" aria-labelledby="category-chart-title">
            <div className="section-heading">
              <div><p className="eyebrow">Expense mix</p><h2 id="category-chart-title">By category</h2></div>
              <span>{monthExpenses.length} entries</span>
            </div>
            {topCategory ? (
              <div className="category-column-section">
                <div
                  className="category-column-chart"
                  style={{ gridTemplateColumns: `repeat(${categoryTotals.filter((item) => item.total > 0).length}, minmax(34px, 1fr))` }}
                  role="group"
                  aria-label="Expense share by category shown as vertical columns"
                >
                  {categoryTotals.filter((item) => item.total > 0).map((item) => (
                    <button type="button" className="category-column" key={item.name} aria-label={`View ${item.name} transactions: ${money.format(item.total)}`} onClick={() => selectCategory(item.name)}>
                      <div><span style={{ height: `${Math.max((item.total / topCategory.total) * 100, 7)}%`, background: `linear-gradient(180deg, ${item.color}, ${item.color}b8)` }} /></div>
                      <small aria-hidden="true">{item.icon}</small>
                    </button>
                  ))}
                </div>
                <div className="category-column-legend">
                  {categoryTotals.filter((item) => item.total > 0).map((item) => (
                    <button type="button" key={item.name} onClick={() => selectCategory(item.name)} aria-label={`View ${item.name} transactions`}>
                      <span><i style={{ background: item.color }} />{item.name}</span>
                      <strong>{money.format(item.total)} <small>&middot; {Math.round((item.total / spent) * 100)}%</small></strong>
                    </button>
                  ))}
                </div>
              </div>
            ) : <div className="chart-empty"><span aria-hidden="true">{"\u25ce"}</span><p>No expenses to chart yet.</p></div>}
          </article>

          <article className="panel chart-card" aria-labelledby="weekly-chart-title">
            <div className="section-heading">
              <div><p className="eyebrow">Spending rhythm</p><h2 id="weekly-chart-title">Weekly trend</h2></div>
              <span>{monthLabel(selectedMonth)}</span>
            </div>
            <WeeklyTrendChart values={weeklyTotals} theme={activeTheme} />
            <div className="line-chart-range" aria-hidden="true">
              <span>Days 1–7</span><span>8–14</span><span>15–21</span><span>22–28</span><span>29–{daysInSelectedMonth}</span>
            </div>
          </article>

          <div className="insight-grid" aria-label="Monthly insights">
            <article><span>Top category</span><strong>{topCategory?.name ?? "—"}</strong><small>{topCategory ? money.format(topCategory.total) : "No data"}</small></article>
            <article><span>Biggest expense</span><strong>{biggestExpense?.note || biggestExpense?.category || "—"}</strong><small>{biggestExpense ? money.format(biggestExpense.amount) : "No data"}</small></article>
            <article><span>Daily average</span><strong>{money.format(spent / daysInSelectedMonth)}</strong><small>Across {daysInSelectedMonth} days</small></article>
          </div>
        </section>
      )}

      {activeView === "salary" && (
        <section className="planner-view" aria-labelledby="salary-title">
          <div className="panel planner-intro"><p className="eyebrow">Personal planning</p><h2 id="salary-title">Plan your salary</h2><p>Set a monthly take-home amount and decide how you want to divide it. These figures are an editable guide, not transactions or financial advice.</p></div>
          <form className="panel salary-form" onSubmit={saveSalaryPlan}>
            <label className="salary-amount">Monthly take-home salary <input type="number" min="1" max="1000000000" step="1" inputMode="numeric" value={salaryDraft} onChange={(event) => setSalaryDraft(event.target.value)} placeholder="₹ Amount" required /></label>
            <div className="section-heading"><div><p className="eyebrow">Your allocation</p><h2>Where it can go</h2></div><span>{Object.values(sharesDraft).reduce((sum, share) => sum + share, 0)}%</span></div>
            <div className="salary-buckets">{salaryBuckets.map(({ key, label }) => <label key={key}><span>{label}</span><span className="salary-share-input"><input type="number" min="0" max="100" step="1" inputMode="numeric" value={sharesDraft[key]} onChange={(event) => setSharesDraft((current) => ({ ...current, [key]: Number(event.target.value) }))} aria-label={`${label} percentage`} />%</span><strong>{Object.values(sharesDraft).reduce((sum, share) => sum + share, 0) === 100 && Number(salaryDraft) > 0 ? money.format(salaryAllocation({ salary: Number(salaryDraft), shares: sharesDraft })[key]) : "—"}</strong></label>)}</div>
            <p className="planner-hint">Start with this example or adjust every percentage to fit your costs. The total must be 100%.</p>
            {salaryMessage && <p className="form-message" role="status">{salaryMessage}</p>}
            <button className="primary-button" type="submit">Save plan for {monthLabel(selectedMonth)}</button>
          </form>
          <section className="panel split-estimate" aria-labelledby="split-title"><p className="eyebrow">Quick tool</p><h2 id="split-title">Split a bill</h2><p>Estimate an equal share before you record your own expense. This does not track other people or settle balances.</p><div><label>Total bill<input type="number" min="0" step="0.01" inputMode="decimal" value={splitAmount} onChange={(event) => setSplitAmount(event.target.value)} placeholder="₹ 0" /></label><label>People<input type="number" min="2" max="100" step="1" inputMode="numeric" value={splitPeople} onChange={(event) => setSplitPeople(event.target.value)} /></label></div><strong>{Number(splitAmount) > 0 && Number(splitPeople) >= 2 ? `${money.format(Number(splitAmount) / Number(splitPeople))} each` : "Enter a bill to calculate"}</strong></section>
        </section>
      )}

      {activeView === "account" && (
        <section className="settings-view" aria-labelledby="settings-title">
          <article className="settings-profile-card">
            <span className="settings-avatar" aria-hidden="true">{ownerName.slice(0, 1).toUpperCase()}</span>
            <div>
              <p className="eyebrow">Local profile</p>
              <h2 id="settings-title">{ownerName === defaultOwnerName ? "Expense Studio" : ownerName}</h2>
              <span>{ownerName === defaultOwnerName ? "Add your name for personalised headings" : "Your name is shown only on this device"}</span>
            </div>
            <button type="button" onClick={openNameEditor}>Edit</button>
          </article>

          <div className="settings-grid">
            <article className="panel settings-card">
              <div className="settings-card-heading">
                <span className="settings-card-icon" aria-hidden="true">{"\u2726"}</span>
                <div><p className="eyebrow">Appearance</p><h2>Make Expense Studio yours</h2></div>
              </div>
              <div className="theme-selector" role="group" aria-label="Choose app appearance">
                <button type="button" className={activeTheme === "light" ? "active" : ""} onClick={() => setTheme("light")}>Light</button>
                <button type="button" className={activeTheme === "dark" ? "active" : ""} onClick={() => setTheme("dark")}>Dark</button>
              </div>
            </article>

            <article className="panel settings-card settings-card-wide category-manager" id="manage-categories">
              <div className="settings-card-heading"><span className="settings-card-icon" aria-hidden="true">🏷️</span><div><p className="eyebrow">Personalisation</p><h2>Expense categories</h2></div></div>
              <p>Add a category or hide one you do not use. Existing transactions stay unchanged.</p>
              <form className="category-create-form" onSubmit={saveCategory}><input value={categoryNameDraft} onChange={(event) => setCategoryNameDraft(event.target.value)} placeholder="Category name" aria-label="New category name" maxLength={24} required /><select value={categoryEmojiDraft} onChange={(event) => setCategoryEmojiDraft(event.target.value)} aria-label="Category emoji"><option>🏷️</option><option>🍜</option><option>🏠</option><option>📚</option><option>🎁</option><option>🐾</option><option>💼</option><option>💊</option><option>☕</option><option>🎮</option></select><input type="color" value={categoryColorDraft} onChange={(event) => setCategoryColorDraft(event.target.value)} aria-label="Category colour" /><button type="submit">Add</button></form>
              {categoryMessage && <p className="form-message" role="status">{categoryMessage}</p>}
              <div className="category-manage-list">{categoryCatalog.map((item) => <div key={item.name}><span aria-hidden="true">{item.icon}</span><strong>{item.name}</strong><button type="button" onClick={() => toggleCategoryVisibility(item.name)}>{hiddenCategories.includes(item.name) ? "Show" : "Hide"}</button>{customCategories.some((candidate) => candidate.name === item.name) && <button type="button" onClick={() => removeCustomCategory(item.name)} aria-label={`Remove ${item.name} category`}>Remove</button>}</div>)}</div>
            </article>

            <article className="panel settings-card settings-card-wide"><div className="settings-card-heading"><span className="settings-card-icon" aria-hidden="true">₹</span><div><p className="eyebrow">Planning</p><h2>Salary and bill tools</h2></div></div><button className="settings-action" type="button" onClick={() => changeView("salary")}>Open salary planner <span aria-hidden="true">›</span></button></article>

            <article className="panel settings-card">
              <div className="settings-card-heading">
                <span className="settings-card-icon" aria-hidden="true">{"\u25ce"}</span>
                <div><p className="eyebrow">Monthly plan</p><h2>{monthLabel(selectedMonth)}</h2></div>
              </div>
              <div className="settings-summary-row"><span>Starting balance</span><strong>{hasOpeningBalance ? money.format(openingBalance) : "Not set"}</strong></div>
              <div className="settings-summary-row"><span>Spending target</span><strong>{hasTarget ? money.format(target) : "Not set"}</strong></div>
              <div className="settings-summary-row"><span>Savings goal</span><strong>{hasSavingsTarget ? money.format(savingsTarget) : "Not set"}</strong></div>
              <button className="settings-action" type="button" onClick={openTarget}>Manage monthly plan <span aria-hidden="true">{"\u203a"}</span></button>
            </article>

            <article className="panel settings-card settings-card-wide">
              <div className="settings-card-heading">
                <span className="settings-card-icon" aria-hidden="true">{"\u21e9"}</span>
                <div><p className="eyebrow">Your data</p><h2>Backup &amp; restore</h2></div>
              </div>
              <div className="settings-data-summary">
                <div><span>Entries</span><strong>{expenses.length + incomes.length}</strong></div>
                <div><span>Monthly plans</span><strong>{new Set([...Object.keys(openingBalances), ...Object.keys(targets), ...Object.keys(savingsTargets)]).size}</strong></div>
                <div><span>Last backup</span><strong>{lastBackupAt ? new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short" }).format(new Date(lastBackupAt)) : "Not yet"}</strong></div>
              </div>
              <button className="settings-action" type="button" onClick={openBackup}>Open backup tools <span aria-hidden="true">{"\u203a"}</span></button>
            </article>

            <article className="panel settings-card settings-card-wide">
              <div className="settings-card-heading">
                <span className="settings-card-icon" aria-hidden="true">↻</span>
                <div><p className="eyebrow">Automatic entries</p><h2>Repeating transactions</h2></div>
              </div>
              {recurring.length ? recurring.map((item) => (
                <div className="recurring-row" key={item.id}>
                  <div><strong>{item.type === "income" ? item.source || "Income" : item.label || item.note || item.category}</strong>
                    <span>{money.format(item.amount)} · {item.frequency} · {item.paused ? "Paused" : `Next ${nextOccurrence(item, today()) ?? "—"}`}</span></div>
                  <div className="recurring-actions">
                    <button type="button" onClick={() => toggleRecurring(item.id)}>{item.paused ? "Resume" : "Pause"}</button>
                    {!item.paused && <button type="button" onClick={() => skipNextRecurring(item.id)}>Skip next</button>}
                    <button type="button" onClick={() => stopRecurring(item.id)}>Stop</button>
                  </div>
                </div>
              )) : <p className="recurring-empty">Choose “Repeat automatically” when adding an expense or income.</p>}
            </article>
          </div>

          <p className="settings-version">Expense Studio &middot; Version 1.5.2 · This is a local profile, not an online account</p>
        </section>
      )}

      {filtersOpen && <div className="choice-backdrop" role="presentation" onMouseDown={() => setFiltersOpen(false)}>
        <section className="choice-sheet" role="dialog" aria-modal="true" aria-labelledby="filter-title" onMouseDown={(event) => event.stopPropagation()}>
          <div className="choice-heading"><div><p className="eyebrow">Transactions</p><h2 id="filter-title">Filter expenses</h2></div><button type="button" onClick={() => setFiltersOpen(false)} aria-label="Close filters">×</button></div>
          <div className="choice-list" role="radiogroup" aria-label="Expense category">
            {(["All", ...categoryCatalog.map((item) => item.name)] as LedgerFilter[]).map((filter) => <button key={filter} type="button" role="radio" aria-checked={ledgerFilter === filter} className={ledgerFilter === filter ? "selected" : ""} onClick={() => { changeLedgerFilter(filter); setFiltersOpen(false); }}><span>{filter === "All" ? "All expenses" : filter}</span><span aria-hidden="true" className="choice-indicator" /></button>)}
          </div>
        </section>
      </div>}

      {entryMenu && <div className="choice-backdrop" role="presentation" onMouseDown={() => setEntryMenu(null)}>
        <section className="choice-sheet entry-action-sheet" role="dialog" aria-modal="true" aria-labelledby="entry-actions-title" onMouseDown={(event) => event.stopPropagation()}>
          <div className="choice-heading"><div><p className="eyebrow">Transaction</p><h2 id="entry-actions-title">{entryMenu.type === "income" ? entryMenu.entry.source || "Income" : entryMenu.entry.note || entryMenu.entry.category}</h2></div><button type="button" onClick={() => setEntryMenu(null)} aria-label="Close transaction actions">×</button></div>
          <div className="choice-list">
            <button type="button" onClick={() => entryMenu.type === "income" ? openEditIncome(entryMenu.entry) : openEditExpense(entryMenu.entry)}>Edit transaction <span aria-hidden="true">›</span></button>
            <button type="button" onClick={() => { if (entryMenu.type === "income") openDuplicateIncome(entryMenu.entry); else openDuplicateExpense(entryMenu.entry); setEntryMenu(null); }}>Make a copy <span aria-hidden="true">›</span></button>
            <button className="destructive-choice" type="button" onClick={() => { if (entryMenu.type === "income") removeIncome(entryMenu.entry.id); else removeExpense(entryMenu.entry.id); setEntryMenu(null); }}>Delete transaction <span aria-hidden="true">›</span></button>
          </div>
        </section>
      </div>}

      <nav className="bottom-nav professional-nav" aria-label="Main app navigation">
        <button type="button" className={activeView === "home" ? "active" : ""} onClick={() => changeView("home")} aria-current={activeView === "home" ? "page" : undefined}><span aria-hidden="true">{"\u2302"}</span><small>Home</small></button>
        <button type="button" className={activeView === "transactions" ? "active" : ""} onClick={() => changeView("transactions")} aria-current={activeView === "transactions" ? "page" : undefined}><span aria-hidden="true">{"\u2261"}</span><small>Transactions</small></button>
        <button type="button" className={activeView === "reports" ? "active" : ""} onClick={() => changeView("reports")} aria-current={activeView === "reports" ? "page" : undefined}><span aria-hidden="true">{"\u25a5"}</span><small>Reports</small></button>
      </nav>
      <button className="floating-add" type="button" onClick={openAddExpense} aria-label="Add expense or income">+</button>

      {entryAdded && (
        <div className="app-toast" role="status" aria-live="polite">
          <span aria-hidden="true">{"\u2713"}</span>
          {entryAdded === "income" ? "Income" : "Expense"} added successfully
        </div>
      )}
      {deletedEntry && (
        <div className="app-toast undo-toast" role="status" aria-live="polite">
          Transaction deleted <button type="button" onClick={undoDelete}>Undo</button>
        </div>
      )}

      {addingExpense && (
        <div className="modal-backdrop add-expense-backdrop" role="presentation" onMouseDown={() => setAddingExpense(false)}>
          <form className="target-modal add-expense-modal" onSubmit={addEntry} onMouseDown={(event) => event.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="new-expense-title">
            <button className="modal-close" type="button" onClick={() => setAddingExpense(false)} aria-label="Close">{"\u00d7"}</button>
            <h2 id="new-expense-title">{editingEntry ? "Edit" : "Add"} {entryType}</h2>

            {!editingEntry && <div className="entry-type-toggle" role="group" aria-label="Entry type">
              <button type="button" className={entryType === "expense" ? "active" : ""} onClick={() => setEntryType("expense")}>Expense</button>
              <button type="button" className={entryType === "income" ? "active income-active" : ""} onClick={() => setEntryType("income")}>Income</button>
            </div>}

            <label className="expense-amount-field">
              <span>Amount</span>
              <div className="amount-wrap modal-amount-wrap">
                <span>{"\u20b9"}</span>
                <input autoFocus value={amount} onChange={(event) => setAmount(event.target.value)} type="number" min="1" step="1" inputMode="decimal" placeholder="0" aria-label={`${entryType} amount`} required />
              </div>
            </label>

            {entryType === "expense" ? <div className="paper-entry-row">
              <span>Category</span>
              <button type="button" onClick={() => setCategoryPickerOpen(true)} aria-haspopup="dialog" aria-expanded={categoryPickerOpen}>{category}<span aria-hidden="true">›</span></button>
            </div> : (
              <label className="income-source-field">
                <span>Source</span>
                <input value={source} onChange={(event) => setSource(event.target.value)} placeholder="Who or where from?" aria-label="Income source" />
              </label>
            )}

            {entryType === "expense" && category === "Other" && (
              <label className="other-label-field">
                <span>Name within Other (optional)</span>
                <input value={otherLabelDraft} onChange={(event) => setOtherLabelDraft(event.target.value)} list="other-label-suggestions" maxLength={40} placeholder="e.g. SIP, Gifts, Home" />
                <small>Use the same name to see its combined total in Other.</small>
                <datalist id="other-label-suggestions">{existingOtherLabels.map((label) => <option key={label} value={label} />)}</datalist>
              </label>
            )}
            <div className="details-row modal-details-row">
              {entryType === "expense" && <label><span>Note</span><input value={note} onChange={(event) => setNote(event.target.value)} placeholder="What was it for?" aria-label="Expense note" /></label>}
              <label><span>Date</span><input value={date} onChange={(event) => setDate(event.target.value)} type="date" aria-label="Expense date" required /></label>
            </div>
            {!editingEntry && <div className="repeat-field">
              <span>Repeat</span>
              <button className="repeat-trigger" type="button" onClick={() => setRepeatPickerOpen((open) => !open)} aria-expanded={repeatPickerOpen} aria-controls="repeat-options">
                <span>{repeatFrequency === "none" ? "Does not repeat" : repeatFrequency === "daily" ? "Every day" : repeatFrequency === "weekly" ? "Every week" : repeatFrequency === "monthly" ? "Every month" : "Every year"}</span><span aria-hidden="true">⌄</span>
              </button>
              {repeatPickerOpen && <div id="repeat-options" className="repeat-options" role="radiogroup" aria-label="Repeat schedule">
                {([ ["none", "Does not repeat"], ["daily", "Every day"], ["weekly", "Every week"], ["monthly", "Every month"], ["yearly", "Every year"] ] as [Frequency | "none", string][]).map(([value, label]) =>
                  <button type="button" key={value} role="radio" aria-checked={repeatFrequency === value} className={repeatFrequency === value ? "selected" : ""} onClick={() => { setRepeatFrequency(value); setRepeatPickerOpen(false); }}><span>{label}</span><span className="choice-indicator" aria-hidden="true" /></button>
                )}
              </div>}
              {repeatFrequency !== "none" && <small>Due entries are recorded the next time you open Expense Studio on or after their scheduled date.</small>}
            </div>}
            <button className="primary-button" type="submit">{editingEntry ? "Save changes" : `Save ${entryType}`}</button>
          </form>
        </div>
      )}

      {addingExpense && categoryPickerOpen && <div className="choice-backdrop category-choice-backdrop" role="presentation" onMouseDown={() => setCategoryPickerOpen(false)}>
        <section className="choice-sheet" role="dialog" aria-modal="true" aria-labelledby="category-picker-title" onMouseDown={(event) => event.stopPropagation()}>
          <div className="choice-heading"><h2 id="category-picker-title">Choose category</h2><button type="button" onClick={() => setCategoryPickerOpen(false)} aria-label="Close categories">×</button></div>
          <div className="choice-list" role="radiogroup" aria-label="Expense category">
            {categoryCatalog.filter((item) => !hiddenCategories.includes(item.name) || (editingEntry?.type === "expense" && category === item.name)).map((item) => <button key={item.name} type="button" role="radio" aria-checked={category === item.name} className={category === item.name ? "selected" : ""} onClick={() => { setCategory(item.name); setCategoryPickerOpen(false); }}><span>{item.icon} {item.name}</span><span className="choice-indicator" aria-hidden="true" /></button>)}
          </div>
        </section>
      </div>}

      {editingName && (
        <div className="modal-backdrop" role="presentation" onMouseDown={() => setEditingName(false)}>
          <form className="target-modal name-modal" onSubmit={saveName} onMouseDown={(event) => event.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="name-title">
            <button className="modal-close" type="button" onClick={() => setEditingName(false)} aria-label="Close">×</button>
            <p className="eyebrow">Personalise Expense Studio</p>
            <h2 id="name-title">Add your name</h2>
            <p className="modal-description">No login is created. Add a name for personalised headings, or leave it blank to show Expense Studio.</p>
            <div className="name-input"><input autoFocus value={nameDraft} onChange={(event) => setNameDraft(event.target.value)} type="text" maxLength={24} autoComplete="name" placeholder="Your name (optional)" /></div>
            <button className="primary-button" type="submit">Save</button>
          </form>
        </div>
      )}

      {backupOpen && (
        <div className="modal-backdrop" role="presentation" onMouseDown={() => setBackupOpen(false)}>
          <section className="target-modal backup-modal" onMouseDown={(event) => event.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="backup-title">
            <button className="modal-close" type="button" onClick={() => setBackupOpen(false)} aria-label="Close">{"\u00d7"}</button>
            <p className="eyebrow">Your Expense Studio data</p>
            <h2 id="backup-title">Backup &amp; restore</h2>
            <p className="modal-description">Save every expense, income, monthly money plan, and preference in one file. The file stays on your device and is never uploaded.</p>

            <div className="backup-summary" aria-label="Backup contents">
              <div><span>Entries</span><strong>{expenses.length + incomes.length}</strong></div>
              <div><span>Monthly plans</span><strong>{new Set([...Object.keys(openingBalances), ...Object.keys(targets), ...Object.keys(savingsTargets)]).size}</strong></div>
              <div><span>Last backup</span><strong>{lastBackupAt ? new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(new Date(lastBackupAt)) : "Not yet"}</strong></div>
            </div>

            <button className="primary-button backup-primary" type="button" onClick={exportBackup}>Download backup</button>
            <button className="secondary-button" type="button" onClick={exportCsv}>Export transactions as CSV</button>
            <button className="secondary-button" type="button" onClick={chooseRestoreFile}>Restore from backup</button>
            <input className="backup-file-input" ref={backupFileRef} type="file" accept="application/json,.json" onChange={restoreBackup} tabIndex={-1} aria-hidden="true" />
            {restorePreview && <div className="restore-preview">
              <strong>Restore preview</strong>
              <span>{restorePreview.expenses.length} expenses · {restorePreview.incomes?.length ?? 0} incomes · {restorePreview.recurring?.length ?? 0} repeating plans</span>
              <span>Entry dates: {backupDateRange(restorePreview)}</span>
              <span>{new Set([...Object.keys(restorePreview.openingBalances ?? {}), ...Object.keys(restorePreview.targets)]).size} monthly plans</span>
              <p>This replaces the current data on this device. Save a backup of your current data first if you need it.</p>
              <button className="primary-button" type="button" onClick={confirmRestore}>Replace with this backup</button>
              <button className="secondary-button" type="button" onClick={() => setRestorePreview(null)}>Cancel</button>
            </div>}
            <p className={backupError ? "backup-status backup-status-error" : "backup-status"} role="status" aria-live="polite">
              {backupMessage || "Keep this file somewhere safe, such as Google Drive or your computer."}
            </p>
            {storageError && <p className="backup-status backup-status-error" role="alert">{storageError}</p>}
          </section>
        </div>
      )}

      {editingTarget && (
        <div className="modal-backdrop" role="presentation" onMouseDown={() => setEditingTarget(false)}>
          <form className="target-modal" onSubmit={saveTarget} onMouseDown={(event) => event.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="target-title">
            <button className="modal-close" type="button" onClick={() => setEditingTarget(false)} aria-label="Close">×</button>
            <p className="eyebrow">{monthLabel(selectedMonth)}</p>
            <h2 id="target-title">Set monthly money plan</h2>
            <p className="modal-description">Set your starting balance, spending target, and the amount you want to keep as savings.</p>
            <label className="plan-field">
              <span>Total available at month start</span>
              <div className="target-input"><span>₹</span><input autoFocus value={balanceDraft} onChange={(event) => { setBalanceDraft(event.target.value); setPlanError(""); }} type="number" min="1" inputMode="decimal" required /></div>
            </label>
            <label className="plan-field">
              <span>Spending target for this month</span>
              <div className="target-input"><span>₹</span><input value={targetDraft} onChange={(event) => { setTargetDraft(event.target.value); setPlanError(""); }} type="number" min="1" inputMode="decimal" required /></div>
            </label>
            {Number(balanceDraft) > 0 && (
              <div className="plan-recommendation">
                <div>
                  <span>Expense Studio suggests saving</span>
                  <strong>{draftSavingsRecommendation.amount > 0 ? money.format(draftSavingsRecommendation.amount) : "No safe amount yet"}</strong>
                </div>
                <p>{draftSavingsRecommendation.reason}</p>
                {draftSavingsRecommendation.amount > 0 && <button type="button" onClick={useDraftSavingsRecommendation}>Use this goal</button>}
              </div>
            )}
            <label className="plan-field">
              <span>Savings goal for this month (optional)</span>
              <div className="target-input"><span>₹</span><input value={savingsTargetDraft} onChange={(event) => { setSavingsTargetDraft(event.target.value); setPlanError(""); }} type="number" min="0" inputMode="decimal" placeholder="0" /></div>
            </label>
            {Number(balanceDraft) > 0 && Number(savingsTargetDraft) > 0 && (
              <div className="plan-calculation">
                <span>Available after protecting savings</span>
                <strong>{money.format(Math.max(Number(balanceDraft) - Number(savingsTargetDraft), 0))}</strong>
              </div>
            )}
            {planError && <p className="plan-error" role="alert">{planError}</p>}
            <label className="notification-toggle">
              <span><strong>Phone notification</strong><small>Notify me when the spending target is reached</small></span>
              <input type="checkbox" checked={targetAlertDraft} onChange={(event) => setTargetAlertDraft(event.target.checked)} />
            </label>
            <button className="primary-button" type="submit">Save monthly plan</button>
          </form>
        </div>
      )}
    </main>
  );
}
