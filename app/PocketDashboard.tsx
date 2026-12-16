"use client";

import { ChangeEvent, FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { Capacitor, registerPlugin } from "@capacitor/core";
import { ExpenseRange, filterExpenses, otherLabel, summarizeOther } from "./expenseFilters";
import { buildCsv } from "./csvExport";
import { Frequency, RecurringSchedule, nextOccurrence, occurrencesThrough, recurringEntryId, validDate } from "./recurrence";
import { CategoryDefinition, PocketNote, SalaryPlan, investBands, suggestedInvestPercent, withInvestShare, bucketForCategory, categoryLimits, parseCustomCategories, parseHiddenCategories, parseCurrency, parsePocketNotes, parseSalaryPlans, currencies, moneyFormatter, renameCategoryIn, salaryAllocation, salaryBuckets, starterShares } from "./pocketExtras";
import { closingBalance, monthPlan } from "./moneyPlan";
import { Icon } from "./Icon";
import { DatePickerSheet } from "./DatePickerSheet";
import { TripSheet, TripsScreen } from "./TripsScreen";
import { Trip, TripExpense, expenseShares, linkedExpenseId, parseTrips } from "./trips";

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
type AppView = "home" | "transactions" | "reports" | "trips" | "account" | "categories" | "notes" | "salary" | "privacy";
type LockConfig = { salt: string; hash: string };

type PocketBackupPlugin = {
  saveBackup(options: { fileName: string; data: string; mimeType?: string }): Promise<{ saved: boolean }>;
  openBackup(): Promise<{ data: string | null }>;
};
type PocketDataPlugin = {
  readSnapshot(): Promise<{ data: string | null }>;
  writeSnapshot(options: { data: string }): Promise<{ saved: boolean }>;
  setPrivacyScreen(options: { enabled: boolean }): Promise<void>;
};

const NativeBackup = registerPlugin<PocketBackupPlugin>("PocketBackup");
const NativeData = registerPlugin<PocketDataPlugin>("PocketData");

type PocketBackup = {
  app: "Pocket" | "Rupelle" | "Expense Studio";
  version: 1 | 2 | 3 | 4 | 5 | 6 | 7;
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
    currency?: string;
    trips?: Trip[];
  };
};

const categories: CategoryDefinition[] = [
  { name: "Food", icon: "🍜", color: "#d88768" },
  { name: "Travel", icon: "🚃", color: "#6999bb" },
  { name: "Shopping", icon: "🛍️", color: "#a285bc" },
  { name: "Bills", icon: "🧾", color: "#c49c61" },
  { name: "Rent", icon: "🏠", color: "#8f7a9c" },
  { name: "Health", icon: "🩺", color: "#74a98e" },
  { name: "Recharge", icon: "📱", color: "#6999bb" },
  { name: "Petrol", icon: "⛽", color: "#ca786e" },
  { name: "Invest", icon: "📈", color: "#2f9e75" },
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
const setupDoneStorageKey = "pocket-setup-done";
const appLockStorageKey = "pocket-app-lock-v1";
const autoBackupPrefix = "pocket-auto-backup-";
const autoBackupsKept = 7;
const appVersion = "1.7.0";
const defaultOwnerName = "Expense Studio";
const legacyDefaultOwnerNames = new Set(["rachit", "ratchet"]);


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
    (backup.version !== 1 && backup.version !== 2 && backup.version !== 3 && backup.version !== 4 && backup.version !== 5 && backup.version !== 6 && backup.version !== 7) ||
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
  const trips = parseTrips(data.trips ?? []);
  if (!customCategories || !hiddenCategories || !notes || !salaryPlans || !trips) return null;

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
    currency: parseCurrency(data.currency),
    trips,
  };
}

async function hashPin(pin: string, salt: string) {
  const bytes = new TextEncoder().encode(`${salt}:${pin}`);
  if (globalThis.crypto?.subtle) {
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
  }
  // Older WebViews without Web Crypto still get a one-way value, never the PIN itself.
  let hash = 2166136261;
  for (const byte of bytes) hash = Math.imul(hash ^ byte, 16777619);
  return `f${(hash >>> 0).toString(16)}`;
}

function loadLockConfig(): LockConfig | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(appLockStorageKey) ?? "null") as Partial<LockConfig> | null;
    return parsed && typeof parsed.salt === "string" && typeof parsed.hash === "string" ? { salt: parsed.salt, hash: parsed.hash } : null;
  } catch {
    return null;
  }
}

function listAutoBackups() {
  const dates: string[] = [];
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index);
    if (key?.startsWith(autoBackupPrefix)) dates.push(key.slice(autoBackupPrefix.length));
  }
  return dates.filter(validDate).sort().reverse();
}

function backupDateRange(data: PocketBackup["data"]) {
  const dates = [...data.expenses.map((item) => item.date), ...(data.incomes ?? []).map((item) => item.date)].sort();
  if (!dates.length) return "No dated entries";
  return dates[0] === dates.at(-1) ? dates[0] : `${dates[0]} to ${dates.at(-1)}`;
}

function WeeklyTrendChart({ values, theme, money }: { values: number[]; theme: Theme; money: Intl.NumberFormat }) {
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
      area.addColorStop(0, "rgba(59,130,246,.30)");
      area.addColorStop(.45, "rgba(59,130,246,.12)");
      area.addColorStop(1, "rgba(59,130,246,0)");
      context.fillStyle = area;
      context.fill();

      tracePath();
      const line = context.createLinearGradient(chart.left, 0, width - chart.right, 0);
      line.addColorStop(0, theme === "dark" ? "#4f8ff7" : "#1d4ed8");
      line.addColorStop(.52, theme === "dark" ? "#6ea8fe" : "#2563eb");
      line.addColorStop(1, theme === "dark" ? "#7cc0ff" : "#60a5fa");
      context.strokeStyle = line;
      context.lineWidth = 3;
      context.lineCap = "round";
      context.lineJoin = "round";
      context.shadowColor = "rgba(81,43,53,.18)";
      context.shadowBlur = 10;
      context.stroke();
      context.shadowBlur = 0;

      const textColor = theme === "dark" ? "#a3b0c6" : "#55627a";
      context.fillStyle = textColor;
      context.font = "400 11px Outfit, system-ui, sans-serif";
      context.textAlign = "center";
      points.forEach((point, index) => {
        context.beginPath();
        context.fillStyle = index === points.length - 1 ? (theme === "dark" ? "#7cc0ff" : "#60a5fa") : theme === "dark" ? "#6ea8fe" : "#2563eb";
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
  }, [money, theme, values]);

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
  const [trips, setTrips] = useState<Trip[]>([]);
  const [tripDetailId, setTripDetailId] = useState<string | null>(null);
  const [tripSheet, setTripSheet] = useState<TripSheet>(null);
  const [datePicker, setDatePicker] = useState<"entry" | "filterFrom" | "filterTo" | null>(null);
  const [moreCategoriesOpen, setMoreCategoriesOpen] = useState(false);
  const [categorySearch, setCategorySearch] = useState("");
  const [quickCategoryDraft, setQuickCategoryDraft] = useState("");
  const [shareNotice, setShareNotice] = useState("");
  const [noteDraft, setNoteDraft] = useState("");
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [categoryNameDraft, setCategoryNameDraft] = useState("");
  const [categoryEmojiDraft, setCategoryEmojiDraft] = useState("🏷️");
  const [categoryColorDraft, setCategoryColorDraft] = useState("#6999bb");
  const [categoryMessage, setCategoryMessage] = useState("");
  const [salaryDraft, setSalaryDraft] = useState("");
  const [sharesDraft, setSharesDraft] = useState<SalaryPlan["shares"]>(starterShares);
  const [salaryMessage, setSalaryMessage] = useState("");
  const [investTipHidden, setInvestTipHidden] = useState(false);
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
  const [currency, setCurrency] = useState("INR");
  const money = useMemo(() => moneyFormatter(currency), [currency]);
  const currencySymbol = money.formatToParts(0).find((part) => part.type === "currency")?.value ?? "₹";
  const [filterFrom, setFilterFrom] = useState("");
  const [filterTo, setFilterTo] = useState("");
  const [filterMin, setFilterMin] = useState("");
  const [filterMax, setFilterMax] = useState("");
  const [renameTarget, setRenameTarget] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [backTick, setBackTick] = useState(0);
  const historyPushed = useRef(false);
  const ignorePop = useRef(false);
  const [salaryLockDraft, setSalaryLockDraft] = useState(true);
  const [salarySavingsDraft, setSalarySavingsDraft] = useState(true);
  const [limitWarning, setLimitWarning] = useState<{ key: string; label: string; limit: number; over: number } | null>(null);
  const [setupOpen, setSetupOpen] = useState(false);
  const [setupBalance, setSetupBalance] = useState("");
  const [setupSavings, setSetupSavings] = useState("");
  const [lockConfig, setLockConfig] = useState<LockConfig | null>(null);
  const [locked, setLocked] = useState(false);
  const [pinEntry, setPinEntry] = useState("");
  const [pinError, setPinError] = useState("");
  const [lockSheet, setLockSheet] = useState<"set" | "remove" | null>(null);
  const [pinNew, setPinNew] = useState("");
  const [pinConfirm, setPinConfirm] = useState("");
  const [autoBackups, setAutoBackups] = useState<string[]>([]);
  const backupFileRef = useRef<HTMLInputElement>(null);
  const pendingSnapshotWrite = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    function closeTopLayer(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (datePicker) setDatePicker(null);
      else if (moreCategoriesOpen) setMoreCategoriesOpen(false);
      else if (tripSheet) setTripSheet(null);
      else if (entryMenu) setEntryMenu(null);
      else if (filtersOpen) setFiltersOpen(false);
      else if (categoryPickerOpen) setCategoryPickerOpen(false);
      else if (repeatPickerOpen) setRepeatPickerOpen(false);
      else if (addingExpense) setAddingExpense(false);
      else if (menuOpen) setMenuOpen(false);
    }
    window.addEventListener("keydown", closeTopLayer);
    return () => window.removeEventListener("keydown", closeTopLayer);
  }, [datePicker, moreCategoriesOpen, tripSheet, entryMenu, filtersOpen, categoryPickerOpen, repeatPickerOpen, addingExpense, menuOpen]);

  // Android's back button walks the browser history, so every open sheet or inner page owns one history entry.
  const overlayOpen = menuOpen || filtersOpen || Boolean(entryMenu) || addingExpense || editingName || backupOpen || editingTarget || Boolean(lockSheet) || Boolean(renameTarget) || Boolean(tripSheet) || Boolean(tripDetailId) || Boolean(datePicker) || moreCategoriesOpen;
  const backTargetExists = overlayOpen || activeView !== "home";
  useEffect(() => {
    if (backTargetExists && !historyPushed.current) {
      window.history.pushState({ expenseStudio: true }, "");
      historyPushed.current = true;
    } else if (!backTargetExists && historyPushed.current) {
      historyPushed.current = false;
      ignorePop.current = true;
      window.history.back();
    }
  }, [backTargetExists, backTick]);

  useEffect(() => {
    function goBack() {
      if (ignorePop.current) { ignorePop.current = false; return; }
      historyPushed.current = false;
      if (datePicker) setDatePicker(null);
      else if (moreCategoriesOpen) setMoreCategoriesOpen(false);
      else if (categoryPickerOpen) setCategoryPickerOpen(false);
      else if (repeatPickerOpen) setRepeatPickerOpen(false);
      else if (tripSheet) setTripSheet(null);
      else if (entryMenu) setEntryMenu(null);
      else if (filtersOpen) setFiltersOpen(false);
      else if (renameTarget) setRenameTarget(null);
      else if (lockSheet) setLockSheet(null);
      else if (addingExpense) setAddingExpense(false);
      else if (editingTarget) setEditingTarget(false);
      else if (backupOpen) setBackupOpen(false);
      else if (editingName) setEditingName(false);
      else if (menuOpen) setMenuOpen(false);
      else if (tripDetailId) setTripDetailId(null);
      else if (activeView !== "home") setActiveView("home");
      setBackTick((tick) => tick + 1);
    }
    window.addEventListener("popstate", goBack);
    return () => window.removeEventListener("popstate", goBack);
  }, [activeView, addingExpense, backupOpen, categoryPickerOpen, datePicker, editingName, editingTarget, entryMenu, filtersOpen, lockSheet, menuOpen, moreCategoriesOpen, renameTarget, repeatPickerOpen, tripDetailId, tripSheet]);

  useEffect(() => {
    // Keeps amounts out of the recent-apps preview and screenshots while the lock is on.
    if (Capacitor.isNativePlatform()) NativeData.setPrivacyScreen({ enabled: Boolean(lockConfig) }).catch(() => undefined);
  }, [lockConfig]);

  useEffect(() => {
    const hydrate = async () => {
    try {
      // Client-only local storage is intentionally hydrated after the first render.
      const legacyExpenses = loadSavedExpenses();
      let restored: PocketBackup["data"] | null = null;
      setExpenses(legacyExpenses);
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
      const savedLock = loadLockConfig();
      setLockConfig(savedLock);
      setLocked(Boolean(savedLock));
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
          restored = saved;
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
          setTrips(saved.trips ?? []);
          setCurrency(parseCurrency(saved.currency));
        }
      }
      if (localStorage.getItem(setupDoneStorageKey) !== "true") {
        const current = restored as PocketBackup["data"] | null;
        const hasSavedData = legacyExpenses.length > 0 || Object.keys(savedOpeningBalances).length > 0 ||
          Boolean(current && (current.expenses.length || current.incomes?.length || Object.keys(current.openingBalances ?? {}).length));
        if (hasSavedData) localStorage.setItem(setupDoneStorageKey, "true");
        else setSetupOpen(true);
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
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "light" ? "#f4f6fa" : "#0a101d");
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
      app: "Expense Studio", version: 7, exportedAt: new Date().toISOString(),
      data: { expenses, incomes, recurring, targets, openingBalances, savingsTargets, ownerName, targetAlertsEnabled, theme, customCategories, hiddenCategories, notes, salaryPlans, currency, trips },
    };
    const data = JSON.stringify(snapshot);
    try {
      localStorage.setItem(snapshotStorageKey, data);
      if (expenses.length + incomes.length > 0) {
        // One copy per day, so a mistake made today can be undone from an earlier day.
        localStorage.setItem(`${autoBackupPrefix}${today()}`, data);
        listAutoBackups().slice(autoBackupsKept).forEach((date) => localStorage.removeItem(`${autoBackupPrefix}${date}`));
      }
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
  }, [currency, customCategories, databaseReady, expenses, hiddenCategories, hydrated, incomes, notes, openingBalances, ownerName, recurring, salaryPlans, savingsTargets, targetAlertsEnabled, targets, theme, trips]);

  useEffect(() => {
    if (!lockConfig) return;
    const lockWhenHidden = () => { if (document.hidden) { setLocked(true); setPinEntry(""); setPinError(""); } };
    document.addEventListener("visibilitychange", lockWhenHidden);
    return () => document.removeEventListener("visibilitychange", lockWhenHidden);
  }, [lockConfig]);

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
    setFilterFrom("");
    setFilterTo("");
    setFilterMin("");
    setFilterMax("");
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
  const manualTarget = targets[selectedMonth] ?? 0;
  const savingsTarget = savingsTargets[selectedMonth] ?? 0;
  const hasSavingsTarget = savingsTarget > 0;
  const plan = monthPlan({ openingBalance, income: incomeReceived, spent, manualTarget, savingsGoal: savingsTarget });
  const totalAvailable = plan.totalAvailable;
  const hasAvailableBalance = totalAvailable > 0;
  const saved = plan.saved;
  const balanceDifference = hasAvailableBalance ? plan.balance : 0;
  const balanceExceeded = plan.overBalance;
  // With a savings goal the limit is worked out from the money available; otherwise it is the typed target.
  const target = plan.spendingLimit;
  const hasTarget = plan.limitSource !== "none";
  const targetFromSavings = plan.limitSource === "savings";
  const targetDifference = plan.limitLeft;
  const rawTargetProgress = plan.limitUsedPercent;
  const targetProgress = Math.min(rawTargetProgress, 100);
  const targetReached = plan.limitReached;
  const savingsGoalDifference = hasSavingsTarget ? saved - savingsTarget : 0;
  const savingsGoalProtected = plan.savingsGoalMet;
  const safeToSpend = hasAvailableBalance && hasSavingsTarget ? Math.max(plan.limitLeft, 0) : 0;
  const savingsProgress = hasSavingsTarget ? Math.min((saved / savingsTarget) * 100, 100) : 0;
  const isCompletedMonth = selectedMonth < monthKey();
  const completedSavingsGoal = hasAvailableBalance && plan.savingsGoalMet;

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
  }, [hydrated, money, selectedMonth, spent, target, targetAlertsEnabled, targetReached]);

  const builtInNames = new Set(categories.map((item) => item.name.toLocaleLowerCase()));
  const knownCategories = [...categories, ...customCategories.filter((item) => !builtInNames.has(item.name.toLocaleLowerCase()))];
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

  const previousMonth = shiftMonth(selectedMonth, -1);
  const previousMonthIncome = incomes
    .filter((income) => income.date.startsWith(previousMonth))
    .reduce((total, income) => total + income.amount, 0);
  const carryOver = hasOpeningBalance ? 0 : closingBalance(openingBalances[previousMonth] ?? 0, previousMonthIncome, previousMonthSpent);

  const salaryPlan = salaryPlans[selectedMonth];
  const bucketLimits = salaryPlan ? categoryLimits(salaryPlan, monthExpenses, availableCategories.map((item) => item.name)).filter((item) => item.key !== "invest" || item.limit > 0) : [];
  const limitsLocked = Boolean(salaryPlan) && salaryPlan.lockLimits !== false;

  function bucketLimitFor(categoryName: string, entryDate: string, entryAmount: number, ignoreId?: string) {
    const month = entryDate.slice(0, 7);
    const monthSalaryPlan = salaryPlans[month];
    if (!monthSalaryPlan) return null;
    const bucket = bucketForCategory(categoryName);
    const limit = salaryAllocation(monthSalaryPlan)[bucket];
    // Plans from before the invest share have none; investing then has no limit rather than a zero one.
    if (bucket === "invest" && limit === 0) return null;
    const used = expenses
      .filter((expense) => expense.id !== ignoreId && expense.date.startsWith(month) && bucketForCategory(expense.category) === bucket)
      .reduce((total, expense) => total + expense.amount, 0);
    return {
      label: salaryBuckets.find((item) => item.key === bucket)?.label ?? "Other spending",
      limit, used, left: limit - used - entryAmount,
      locked: monthSalaryPlan.lockLimits !== false,
    };
  }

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

  const savingsRecommendation = recommendSavings(totalAvailable, manualTarget);
  const draftSavingsRecommendation = recommendSavings(Number(balanceDraft), Number(targetDraft));
  const topCategory = categoryTotals[0]?.total > 0 ? categoryTotals[0] : null;
  const biggestExpense = monthExpenses.reduce<Expense | null>(
    (biggest, expense) => !biggest || expense.amount > biggest.amount ? expense : biggest,
    null,
  );

  const ledgerExpenses = useMemo(
    () => {
      const range: ExpenseRange = {
        from: validDate(filterFrom) ? filterFrom : undefined,
        to: validDate(filterTo) ? filterTo : undefined,
        min: Number(filterMin) > 0 ? Number(filterMin) : undefined,
        max: Number(filterMax) > 0 ? Number(filterMax) : undefined,
      };
      return filterExpenses(monthExpenses, ledgerFilter, otherFilter, ledgerSearch, range);
    },
    [filterFrom, filterMax, filterMin, filterTo, ledgerFilter, ledgerSearch, monthExpenses, otherFilter],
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
    if (entryType === "expense") {
      const bucket = bucketLimitFor(category, entryDate, parsedAmount, editingEntry?.type === "expense" ? editingEntry.id : undefined);
      const warningKey = `${parsedAmount}|${category}|${entryDate}`;
      if (bucket?.locked && bucket.left < 0 && limitWarning?.key !== warningKey) {
        setLimitWarning({ key: warningKey, label: bucket.label, limit: bucket.limit, over: -bucket.left });
        return;
      }
    }
    setLimitWarning(null);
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
    if (!Number.isFinite(parsedBalance) || parsedBalance <= 0) {
      setPlanError("Enter the money you have at the start of this month.");
      return;
    }
    if (!Number.isFinite(parsedSavingsTarget) || parsedSavingsTarget < 0) {
      setPlanError("Your savings goal cannot be negative.");
      return;
    }
    if (parsedSavingsTarget > 0 && parsedSavingsTarget >= parsedBalance + incomeReceived) {
      setPlanError("Your savings goal must be less than the money available this month.");
      return;
    }
    if (parsedSavingsTarget === 0 && (!Number.isFinite(parsedTarget) || parsedTarget <= 0)) {
      setPlanError("Enter a spending target, or set a savings goal and the target is worked out for you.");
      return;
    }
    setOpeningBalances((current) => ({ ...current, [selectedMonth]: parsedBalance }));
    if (Number.isFinite(parsedTarget) && parsedTarget > 0) setTargets((current) => ({ ...current, [selectedMonth]: parsedTarget }));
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
    setBalanceDraft(hasOpeningBalance ? String(openingBalance) : carryOver > 0 ? String(carryOver) : "");
    setTargetDraft(manualTarget > 0 ? String(manualTarget) : "");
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
    setTargetDraft(manualTarget > 0 ? String(manualTarget) : "");
    setSavingsTargetDraft(String(savingsRecommendation.amount));
    setTargetAlertDraft(targetAlertsEnabled);
    setPlanError("");
    setEditingTarget(true);
  }

  function useDraftSavingsRecommendation() {
    if (draftSavingsRecommendation.amount <= 0) return;
    setSavingsTargetDraft(String(draftSavingsRecommendation.amount));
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
    setAutoBackups(listAutoBackups());
    setBackupOpen(true);
  }

  function previewAutoBackup(date: string) {
    const text = localStorage.getItem(`${autoBackupPrefix}${date}`);
    if (text) previewBackup(text);
  }

  function finishSetup(event: FormEvent) {
    event.preventDefault();
    const balance = Number(setupBalance);
    const goal = Number(setupSavings);
    if (setupSavings && balance > 0 && goal >= balance) { setPlanError("Your savings goal must be less than your starting balance."); return; }
    const nextName = nameDraft.trim().slice(0, 24);
    if (nextName) setOwnerName(nextName);
    if (Number.isFinite(balance) && balance > 0) setOpeningBalances((current) => ({ ...current, [monthKey()]: balance }));
    if (Number.isFinite(goal) && goal > 0 && balance > 0) setSavingsTargets((current) => ({ ...current, [monthKey()]: goal }));
    closeSetup();
  }

  function closeSetup() {
    localStorage.setItem(setupDoneStorageKey, "true");
    setPlanError("");
    setSetupOpen(false);
  }

  async function unlock(event: FormEvent) {
    event.preventDefault();
    if (!lockConfig) { setLocked(false); return; }
    if (await hashPin(pinEntry, lockConfig.salt) === lockConfig.hash) {
      setLocked(false);
      setPinError("");
    } else {
      setPinError("That PIN is not right. Try again.");
    }
    setPinEntry("");
  }

  function openLockSheet(mode: "set" | "remove") {
    setPinNew("");
    setPinConfirm("");
    setPinEntry("");
    setPinError("");
    setLockSheet(mode);
  }

  async function saveLock(event: FormEvent) {
    event.preventDefault();
    if (lockSheet === "remove") {
      if (!lockConfig || await hashPin(pinEntry, lockConfig.salt) !== lockConfig.hash) { setPinError("That PIN is not right."); setPinEntry(""); return; }
      localStorage.removeItem(appLockStorageKey);
      setLockConfig(null);
    } else {
      if (!/^\d{4,6}$/.test(pinNew)) { setPinError("Use 4 to 6 digits."); return; }
      if (pinNew !== pinConfirm) { setPinError("The two PINs do not match."); return; }
      const salt = Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) => byte.toString(16).padStart(2, "0")).join("");
      const next = { salt, hash: await hashPin(pinNew, salt) };
      localStorage.setItem(appLockStorageKey, JSON.stringify(next));
      setLockConfig(next);
    }
    setPinEntry("");
    setPinError("");
    setLockSheet(null);
  }

  async function deleteAllData() {
    if (!window.confirm("Delete every expense, income, plan, note and setting from this phone? This cannot be undone. Backup files you saved elsewhere are not touched.")) return;
    const empty: PocketBackup = {
      app: "Expense Studio", version: 7, exportedAt: new Date().toISOString(),
      data: { expenses: [], incomes: [], recurring: [], targets: {}, openingBalances: {}, savingsTargets: {}, ownerName: defaultOwnerName, targetAlertsEnabled: false, theme: activeTheme, customCategories: [], hiddenCategories: [], notes: [], salaryPlans: {}, trips: [] },
    };
    try {
      await pendingSnapshotWrite.current.catch(() => undefined);
      if (Capacitor.isNativePlatform()) await NativeData.writeSnapshot({ data: JSON.stringify(empty) });
    } catch {
      setStorageError("Expense Studio could not clear its local database. Nothing was deleted.");
      return;
    }
    const keys: string[] = [];
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index);
      if (key?.startsWith("pocket-")) keys.push(key);
    }
    keys.forEach((key) => localStorage.removeItem(key));
    window.location.reload();
  }

  async function exportBackup() {
    if (!hydrated) return;
    const exportedAt = new Date().toISOString();
    const fileName = `expense-studio-backup-${today()}.json`;
    const backup: PocketBackup = {
      app: "Expense Studio",
      version: 7,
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
        currency,
        trips,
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
    const snapshot: PocketBackup = { app: "Expense Studio", version: 7, exportedAt: new Date().toISOString(), data: parsed };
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
      setTrips(parsed.trips ?? []);
      setCurrency(parseCurrency(parsed.currency));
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

  /** Keeps your share of a trip expense in your monthly spending, as one linked expense. */
  function syncTripExpense(trip: Trip, expenseId: string, item: TripExpense | null) {
    const id = linkedExpenseId(trip.id, expenseId);
    const yourShare = item ? expenseShares(item, trip.members.length)[0] ?? 0 : 0;
    setExpenses((current) => {
      const rest = current.filter((entry) => entry.id !== id);
      if (!item || yourShare <= 0) return rest;
      return [...rest, { id, amount: yourShare, category: item.category, note: `${item.title} (${trip.name})`, label: item.category === "Other" ? trip.name.slice(0, 40) : undefined, date: item.date }];
    });
  }

  function removeTripLinks(trip: Trip) {
    const prefix = `trip:${trip.id}:`;
    setExpenses((current) => current.filter((entry) => !entry.id.startsWith(prefix)));
  }

  function openTripFor(expenseId: string) {
    const tripId = expenseId.split(":")[1];
    if (!trips.some((trip) => trip.id === tripId)) return false;
    setEntryMenu(null);
    setTripDetailId(tripId);
    setActiveView("trips");
    window.scrollTo({ top: 0 });
    return true;
  }

  async function shareText(text: string) {
    try {
      if (navigator.share) { await navigator.share({ text }); return; }
    } catch (error) {
      if ((error as Error)?.name === "AbortError") return;
    }
    try { await navigator.clipboard?.writeText(text); } catch { /* Clipboard can be unavailable; WhatsApp still gets the text. */ }
    setShareNotice("Summary copied. Opening WhatsApp…");
    window.setTimeout(() => setShareNotice(""), 3000);
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank");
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

  const activeFilterCount = [ledgerFilter !== "All", Boolean(filterFrom || filterTo), Number(filterMin) > 0 || Number(filterMax) > 0].filter(Boolean).length;

  function clearFilters() {
    setLedgerFilter("All");
    setOtherFilter(null);
    setFilterFrom("");
    setFilterTo("");
    setFilterMin("");
    setFilterMax("");
  }

  function saveRename(event: FormEvent) {
    event.preventDefault();
    if (!renameTarget) return;
    const name = renameDraft.trim().replace(/\s+/g, " ");
    if (name === renameTarget) { setRenameTarget(null); return; }
    if (name.length < 2 || name.length > 24) { setCategoryMessage("Use a name between 2 and 24 characters."); return; }
    if (categoryCatalog.some((item) => item.name !== renameTarget && item.name.toLocaleLowerCase() === name.toLocaleLowerCase())) { setCategoryMessage("That category already exists."); return; }
    setCustomCategories((current) => current.map((item) => item.name === renameTarget ? { ...item, name } : item));
    setExpenses((current) => renameCategoryIn(current, renameTarget, name));
    setRecurring((current) => renameCategoryIn(current, renameTarget, name));
    setHiddenCategories((current) => current.map((item) => item === renameTarget ? name : item));
    if (ledgerFilter === renameTarget) setLedgerFilter(name);
    setCategoryMessage(`${renameTarget} is now ${name}. Past entries moved with it.`);
    setRenameTarget(null);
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
      setSalaryLockDraft(plan?.lockLimits !== false);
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
      setSalaryLockDraft(plan?.lockLimits !== false);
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
    const nextPlan: SalaryPlan = { salary, shares: { ...sharesDraft }, ...(salaryLockDraft ? {} : { lockLimits: false }) };
    setSalaryPlans((current) => ({ ...current, [selectedMonth]: nextPlan }));
    const savingsShare = salaryAllocation(nextPlan).savings;
    const setGoal = salarySavingsDraft && savingsShare > 0;
    if (setGoal) setSavingsTargets((current) => ({ ...current, [selectedMonth]: savingsShare }));
    setSalaryMessage([
      `Saved for ${monthLabel(selectedMonth)}.`,
      salaryLockDraft ? "Each share is now a locked limit for its categories." : "Each share is now a guide for its categories.",
      setGoal ? `Savings goal set to ${money.format(savingsShare)}.` : "",
    ].filter(Boolean).join(" "));
  }

  function openAddExpense() {
    setLimitWarning(null);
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
    if (expense.id.startsWith("trip:") && openTripFor(expense.id)) return;
    setLimitWarning(null);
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
  const categoryUse = expenses.reduce<Record<string, number>>((counts, item) => { counts[item.category] = (counts[item.category] ?? 0) + 1; return counts; }, {});
  const monthCategoryUse = monthExpenses.reduce<Record<string, number>>((counts, item) => { counts[item.category] = (counts[item.category] ?? 0) + 1; return counts; }, {});
  const pickable = categoryCatalog.filter((item) => !hiddenCategories.includes(item.name) || (editingEntry?.type === "expense" && category === item.name));
  const quickCategories = (() => {
    const ranked = [...pickable].filter((item) => item.name !== "Other")
      .sort((a, b) => (categoryUse[b.name] ?? 0) - (categoryUse[a.name] ?? 0) || pickable.indexOf(a) - pickable.indexOf(b))
      .slice(0, 4);
    if (category && category !== "Other" && !ranked.some((item) => item.name === category)) {
      const selected = pickable.find((item) => item.name === category);
      if (selected) ranked[Math.min(ranked.length, 3)] = selected;
    }
    return ranked;
  })();
  const moreCategories = pickable.filter((item) => !quickCategories.some((quick) => quick.name === item.name))
    .filter((item) => item.name.toLocaleLowerCase().includes(categorySearch.trim().toLocaleLowerCase()));
  const entryDates = new Set([...expenses.map((item) => item.date), ...incomes.map((item) => item.date)]);
  const shortDate = (value: string) => value === clockDate ? `Today, ${new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short" }).format(new Date(`${value}T12:00:00`))}` : new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short" }).format(new Date(`${value}T12:00:00`));
  const activeTrip = trips.find((trip) => trip.startDate <= clockDate && trip.endDate >= clockDate)
    ?? [...trips].filter((trip) => trip.endDate >= clockDate).sort((a, b) => a.startDate.localeCompare(b.startDate))[0]
    ?? null;
  const unspentPercent = hasAvailableBalance ? Math.max(Math.round((Math.max(balanceDifference, 0) / totalAvailable) * 100), 0) : 0;
  // The lock warning only counts for the exact entry it was shown for.
  const activeLimitWarning = limitWarning?.key === `${Number(amount)}|${category}|${date || today()}` ? limitWarning : null;
  const entryLimit = addingExpense && entryType === "expense"
    ? bucketLimitFor(category, date || today(), Number(amount) > 0 ? Number(amount) : 0, editingEntry?.type === "expense" ? editingEntry.id : undefined)
    : null;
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
          : activeView === "privacy" ? "Privacy"
          : activeView === "trips" ? "Trips"
            : "Account";

  if (locked) {
    return (
      <main className="lock-screen">
        <form onSubmit={unlock} aria-labelledby="unlock-title">
          <span className="brand-mark" aria-hidden="true" />
          <h1 id="unlock-title">Expense Studio is locked</h1>
          <label className="plan-field"><span>Enter your PIN</span><div className="name-input"><input autoFocus value={pinEntry} onChange={(event) => { setPinEntry(event.target.value.replace(/\D/g, "").slice(0, 6)); setPinError(""); }} type="password" inputMode="numeric" autoComplete="current-password" required /></div></label>
          {pinError && <p className="plan-error" role="alert">{pinError}</p>}
          <button className="primary-button" type="submit">Unlock</button>
        </form>
      </main>
    );
  }

  return (
    <main className="app-shell">
      <header className="topbar">
        <button className="menu-trigger" type="button" onClick={() => setMenuOpen(true)} aria-label="Open menu" aria-expanded={menuOpen} aria-controls="pocket-menu">
          <Icon name="menu" />
        </button>
        <div className="brand-lockup">
          <span className="brand-mark" aria-hidden="true" />
          <div>
            <h1>{activeTitle}</h1>
          </div>
        </div>
      </header>

      {menuOpen && <div className="drawer-backdrop" onMouseDown={() => setMenuOpen(false)} role="presentation">
        <nav id="pocket-menu" className="app-drawer" role="dialog" aria-modal="true" aria-label="Expense Studio menu" onMouseDown={(event) => event.stopPropagation()}>
          <div className="drawer-heading"><span className="drawer-monogram" aria-hidden="true" /><div><strong>Expense Studio</strong><small>Track spending. Plan savings.</small></div><button type="button" onClick={() => setMenuOpen(false)} aria-label="Close menu"><Icon name="close" /></button></div>
          <div className="drawer-links">
            <button type="button" onClick={() => changeView("home")}>Home <Icon name="chevronRight" /></button>
            <button type="button" onClick={() => changeView("transactions")}>Transactions <Icon name="chevronRight" /></button>
            <button type="button" onClick={() => changeView("reports")}>Reports <Icon name="chevronRight" /></button>
            <button type="button" onClick={() => { setTripDetailId(null); changeView("trips"); }}>Trips &amp; splits <Icon name="chevronRight" /></button>
            <button type="button" onClick={() => changeView("categories")}>Category spend <Icon name="chevronRight" /></button>
            <button type="button" onClick={() => changeView("notes")}>Notes <Icon name="chevronRight" /></button>
          </div>
          <p>Plan &amp; manage</p>
          <div className="drawer-links">
            <button type="button" onClick={() => changeView("salary")}>Salary planner <Icon name="chevronRight" /></button>
            <button type="button" onClick={() => { setMenuOpen(false); openBackup(); }}>Backup &amp; restore <Icon name="chevronRight" /></button>
            <button type="button" onClick={() => changeView("privacy")}>Privacy <Icon name="chevronRight" /></button>
          </div>
          <div className="drawer-bottom"><button type="button" onClick={() => changeView("account")}>Account &amp; settings <Icon name="chevronRight" /></button><small>Expense Studio · stored on this device</small></div>
        </nav>
      </div>}

      {activeView !== "account" && activeView !== "privacy" && activeView !== "trips" && <section className="month-nav" aria-label="Choose month">
        <button type="button" onClick={() => changeMonth(-1)} aria-label="Previous month"><Icon name="chevronLeft" /></button>
        <strong>{monthLabel(selectedMonth)}</strong>
        <button type="button" onClick={() => changeMonth(1)} aria-label="Next month"><Icon name="chevronRight" /></button>
      </section>}

      {activeView === "home" && (
        <div className="home-view">
          <div className="home-primary">
          <section className={targetReached ? "money-card bank-card bank-card-over" : "money-card bank-card"} aria-labelledby="target-card-title">
            <span className="money-card-ring" aria-hidden="true" />
            <span className="bank-card-glow" aria-hidden="true" />
            <div className="bank-card-top">
              <span className="bank-brand"><span className="bank-logo" aria-hidden="true" />Expense Studio</span>
              <span className="bank-contactless" aria-hidden="true"><Icon name="contactless" /></span>
            </div>
            <span className="bank-chip" aria-hidden="true" />
            <span id="target-card-title" className="card-label">{hasTarget ? (targetDifference < 0 ? "Over your spending limit" : "Left to spend") : hasAvailableBalance ? "Available this month" : "No plan for this month yet"}</span>
            <strong className="card-figure card-figure-xl">{hasTarget ? money.format(Math.abs(targetDifference)) : hasAvailableBalance ? money.format(totalAvailable) : money.format(spent)}</strong>
            {hasTarget && <div className="card-track" role="progressbar" aria-label="Spending limit used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(targetProgress)}><span style={{ width: `${targetProgress}%` }} /></div>}
            <div className="bank-card-foot">
              <span><small>Card holder</small><strong>{ownerName === defaultOwnerName ? "You" : ownerName}</strong></span>
              <span><small>{targetFromSavings ? "Spending limit" : "Monthly limit"}</small><strong>{hasTarget ? money.format(target) : "Not set"}</strong></span>
              <span><small>Resets</small><strong>{`${String(daysInSelectedMonth).padStart(2, "0")}/${selectedMonth.slice(5, 7)}`}</strong></span>
            </div>
            <button className="card-edit" type="button" onClick={openTarget}>{hasOpeningBalance ? "Edit plan" : carryOver > 0 ? "Carry over" : "Set plan"}</button>
          </section>
          <p className="card-caption">{targetFromSavings
            ? `Spend up to ${money.format(target)} to keep ${money.format(savingsTarget)} saved.`
            : hasTarget ? `${Math.round(rawTargetProgress)}% of your spending target used.`
            : carryOver > 0 ? `${money.format(carryOver)} left from ${monthLabel(previousMonth)}. Tap Carry over to use it.` : "Set a plan to see how much you can spend."}
            {incomeReceived > 0 && hasOpeningBalance ? ` ${money.format(openingBalance)} at start + ${money.format(incomeReceived)} income.` : ""}</p>
          <div className="target-inline-metrics" aria-label="Monthly plan figures">
            <span><small>Spent</small><strong>{money.format(spent)}</strong></span>
            <span><small>{balanceExceeded ? "Over balance" : "Balance"}</small><strong>{hasAvailableBalance ? money.format(Math.abs(balanceDifference)) : "Not set"}</strong></span>
            <span><small>Income</small><strong className={incomeReceived > 0 ? "positive" : ""}>{incomeReceived > 0 ? `+${money.format(incomeReceived)}` : money.format(0)}</strong></span>
          </div>
          {activeTrip && (
            <button type="button" className="trip-banner" onClick={() => { setTripDetailId(activeTrip.id); changeView("trips"); }}>
              <span className="row-tile" aria-hidden="true"><Icon name="trip" /></span>
              <span className="row-copy"><strong>{activeTrip.name}</strong><small>{money.format(activeTrip.expenses.reduce((total, item) => total + item.amount, 0))} spent · {activeTrip.members.length === 1 ? "personal trip" : `${activeTrip.members.length} people`}</small></span>
              <Icon name="chevronRight" />
            </button>
          )}
          {targetReached && (
            <aside className="target-alert" role="status">
              <span className="target-alert-icon"><Icon name="alert" /></span>
              <div>
                <strong>{targetDifference < 0 ? "Over your spending limit" : "Spending limit reached"}</strong>
                <p>{targetDifference < 0
                  ? targetFromSavings ? `${money.format(Math.abs(targetDifference))} has come out of your savings goal.` : `You are ${money.format(Math.abs(targetDifference))} over your target.`
                  : targetFromSavings ? "Anything more you spend comes out of your savings goal." : "You have reached your monthly spending target."}</p>
              </div>
              <button type="button" onClick={openTarget}>Adjust</button>
            </aside>
          )}

            <section className={hasSavingsTarget && !savingsGoalProtected ? "savings-goal-card savings-goal-card-warning" : "savings-goal-card"} aria-labelledby="savings-goal-title">
              <div className="savings-goal-heading">
                <span className="savings-goal-icon"><Icon name="target" /></span>
                <div>
                  <span className="stat-label">{hasSavingsTarget ? "Savings goal" : "Suggested savings goal"}</span>
                  <strong id="savings-goal-title">{hasSavingsTarget ? money.format(savingsTarget) : savingsRecommendation.amount > 0 ? money.format(savingsRecommendation.amount) : "No safe amount yet"}</strong>
                </div>
              </div>
              {hasSavingsTarget ? (
                <>
                  <div className="savings-goal-stats">
                    <span><small>Saved now</small><strong>{money.format(saved)}</strong></span>
                    <span><small>{savingsGoalProtected ? "Left to spend" : "Goal shortfall"}</small><strong>{money.format(savingsGoalProtected ? safeToSpend : Math.abs(savingsGoalDifference))}</strong></span>
                  </div>
                  <div className="savings-goal-track" role="progressbar" aria-label="Current savings compared with savings goal" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(savingsProgress)}>
                    <span style={{ width: `${savingsProgress}%` }} />
                  </div>
                  <p>{savingsGoalProtected ? "Your spending limit already sets this amount aside." : `You are ${money.format(Math.abs(savingsGoalDifference))} short. Income you record this month closes the gap.`}</p>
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

            {bucketLimits.length > 0 && (
              <section className="panel limits-card" aria-labelledby="limits-title">
                <div className="section-heading">
                  <h2 id="limits-title">Category limits</h2>
                  <button type="button" className="text-button" onClick={() => changeView("salary")}>{limitsLocked ? <><Icon name="lock" /> Locked</> : "Edit"}</button>
                </div>
                <ul className="limit-list">
                  {bucketLimits.map((item) => {
                    const used = item.limit > 0 ? Math.min((item.spent / item.limit) * 100, 100) : item.spent > 0 ? 100 : 0;
                    return (
                      <li key={item.key} className={item.left < 0 ? "limit-row limit-row-over" : "limit-row"}>
                        <div className="limit-row-top">
                          <strong>{item.label}</strong>
                          <span>{item.left < 0 ? `${money.format(-item.left)} over` : `${money.format(item.left)} left`}</span>
                        </div>
                        <div className="limit-track" role="progressbar" aria-label={`${item.label} limit used`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(used)}><span style={{ width: `${used}%` }} /></div>
                        <small>{money.format(item.spent)} of {money.format(item.limit)}{item.categories.length ? ` · ${item.categories.join(", ")}` : ""}</small>
                      </li>
                    );
                  })}
                </ul>
              </section>
            )}

          </div>

        </div>
      )}

      {activeView === "notes" && (
        <section className="panel pocket-notes pocket-notes-page" aria-labelledby="pocket-notes-title">
          <div className="section-heading"><div><h2 id="pocket-notes-title">My notes</h2></div><span>{notes.length} {notes.length === 1 ? "note" : "notes"}</span></div>
          <form onSubmit={saveNote} className="pocket-note-form"><textarea value={noteDraft} onChange={(event) => setNoteDraft(event.target.value)} placeholder="Write a money reminder…" aria-label="Money note" maxLength={500} required /><button type="submit">{editingNoteId ? "Update note" : "Add note"}</button></form>
          {notes.length > 0 && <div className="pocket-note-list">{notes.map((item) => <article key={item.id}><p>{item.text}</p><div><button type="button" onClick={() => { setNoteDraft(item.text); setEditingNoteId(item.id); }}>Edit</button><button type="button" onClick={() => { setNotes((current) => current.filter((candidate) => candidate.id !== item.id)); if (editingNoteId === item.id) { setEditingNoteId(null); setNoteDraft(""); } }}>Remove</button></div></article>)}</div>}
        </section>
      )}

      {activeView === "categories" && (
          <section className="panel category-spend category-page" aria-labelledby="category-spend-title">
            <div className="section-heading">
              <div>
                <h2 id="category-spend-title">Category spend</h2>
              </div>
              <span>{monthExpenses.length} {monthExpenses.length === 1 ? "entry" : "entries"}</span>
            </div>

            <div className="category-overview-grid">
              {categoryTotals.map((item) => (
                <button className="category-tile" key={item.name} type="button" onClick={() => selectCategory(item.name)} aria-label={`View ${item.name} transactions`}>
                  <span className="category-tile-top">
                    <span className="category-icon" style={{ background: `${item.color}22`, color: item.color }} aria-hidden="true">{item.icon}</span>
                    <span className="row-chevron"><Icon name="chevronRight" /></span>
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
          <article className="money-card ledger-card" aria-label={`${monthLabel(selectedMonth)} spending overview`}>
            <span className="money-card-ring" aria-hidden="true" />
            <div className="bank-card-top"><span className="card-label">Money out, {monthLabel(selectedMonth)}</span><span className="bank-brand bank-brand-small"><span className="bank-logo" aria-hidden="true" />Expense Studio</span></div>
            <strong className="card-figure">{money.format(spent)}</strong>
            <span className="card-label">{hasTarget ? (spent > target ? `${money.format(spent - target)} over your spending limit` : `${money.format(target - spent)} left to spend`) : "No spending limit set"}</span>
            <div className="card-stats">
              <span><small>Money in</small><strong className="positive">+{money.format(incomeReceived)}</strong></span>
              <span><small>Entries</small><strong>{monthExpenses.length + monthIncomes.length}</strong></span>
              <span><small>Limit used</small><strong>{hasTarget ? `${Math.round(rawTargetProgress)}%` : "—"}</strong></span>
            </div>
          </article>
          {monthIncomes.length > 0 && (
            <section className="income-ledger" aria-labelledby="income-ledger-title">
              <div className="section-heading income-heading">
                <div><h2 id="income-ledger-title">Income</h2></div>
                <strong>+{money.format(incomeReceived)}</strong>
              </div>
              <div className="income-list">
                {monthIncomes.map((income) => (
                  <article className="expense-row income-row" key={income.id}>
                    <button className="transaction-main" type="button" onClick={() => openEditIncome(income)} aria-label={`Edit ${income.source || "income"}, ${money.format(income.amount)}`}>
                      <span className="expense-icon income-icon"><Icon name="incoming" /></span>
                      <span className="expense-copy"><strong>{income.source || "Income"}</strong><span>{expenseDateLabel(income.date)} · Income</span></span>
                      <strong className="income-amount">+{money.format(income.amount)}</strong>
                    </button>
                    <button className="transaction-more" type="button" onClick={() => setEntryMenu({ type: "income", entry: income })} aria-label={`More options for ${income.source || "income"}`}><Icon name="more" /></button>
                  </article>
                ))}
              </div>
            </section>
          )}
          <div className="ledger-control-card"><div className="section-heading expense-heading">
            <div>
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
            <button type="button" className={activeFilterCount === 0 ? "ledger-filter-trigger" : "ledger-filter-trigger is-filtered"} onClick={() => setFiltersOpen(true)} aria-haspopup="dialog">
              <Icon name="filter" /> {activeFilterCount === 0 ? "Filter" : activeFilterCount === 1 && ledgerFilter !== "All" ? ledgerFilter : `${activeFilterCount} ${activeFilterCount === 1 ? "filter" : "filters"}`}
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
                          <button className="transaction-more" type="button" onClick={() => setEntryMenu({ type: "expense", entry: expense })} aria-label={`More options for ${expense.note || expense.category} expense`}><Icon name="more" /></button>
                        </article>
                      );
                    })}
                  </div>
                </div>
              ))}
              {ledgerExpenses.length > 8 && <button className="back-to-top" type="button" onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}>Back to top</button>}
            </div>
          ) : (
            <div className="empty-state"><Icon name="empty" /><strong>{monthExpenses.length ? "No expenses match" : "No expenses this month"}</strong><p>{monthExpenses.length ? "Change the search or clear the filters." : "Tap + to record the first one."}</p>
              {activeFilterCount > 0 && <button type="button" className="text-button" onClick={clearFilters}>Clear filters</button>}</div>
          )}
        </section>
      )}

      {activeView === "reports" && (
        <section className="reports-view" aria-labelledby="reports-title">
          <article className="money-card report-card">
            <span className="money-card-ring" aria-hidden="true" />
            <h2 id="reports-title" className="card-label">{ownerHeading} report, {monthLabel(selectedMonth)}</h2>
            <p className="card-headline">{hasAvailableBalance
              ? balanceExceeded ? `${money.format(Math.abs(balanceDifference))} more spent than you had` : `${unspentPercent}% of your money is still unspent`
              : `${money.format(spent)} spent this month`}</p>
            <div className="card-stats card-stats-wrap">
              <span><small>Spent</small><strong>{money.format(spent)}</strong></span>
              <span><small>Daily average</small><strong>{money.format(spent / daysInSelectedMonth)}</strong></span>
              <span><small>Income</small><strong>{money.format(incomeReceived)}</strong></span>
              <span><small>Starting balance</small><strong>{hasOpeningBalance ? money.format(openingBalance) : "Not set"}</strong></span>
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
              <div><h2 id="savings-chart-title">Spent &amp; saved</h2></div>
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
                    <span><small>{savingsGoalProtected ? "Left to spend" : "Goal shortfall"}</small><strong>{money.format(savingsGoalProtected ? safeToSpend : Math.abs(savingsGoalDifference))}</strong></span>
                  </div>
                )}
              </div>
            ) : (
              <button className="report-empty-action" type="button" onClick={openTarget}>Set a starting balance to see monthly savings</button>
            )}
          </article>

          <article className="panel chart-card" aria-labelledby="category-chart-title">
            <div className="section-heading">
              <div><h2 id="category-chart-title">By category</h2></div>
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
            ) : <div className="chart-empty"><Icon name="chart" /><p>No expenses to chart yet.</p></div>}
          </article>

          <article className="panel chart-card" aria-labelledby="weekly-chart-title">
            <div className="section-heading">
              <div><h2 id="weekly-chart-title">Weekly trend</h2></div>
              <span>{monthLabel(selectedMonth)}</span>
            </div>
            <WeeklyTrendChart values={weeklyTotals} theme={activeTheme} money={money} />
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

      {activeView === "salary" && (() => {
        const salaryValue = Number(salaryDraft) > 0 ? Number(salaryDraft) : 0;
        const shareTotal = Object.values(sharesDraft).reduce((sum, share) => sum + share, 0);
        const ready = shareTotal === 100 && salaryValue > 0;
        const allocation = ready ? salaryAllocation({ salary: salaryValue, shares: sharesDraft }) : null;
        const needs = sharesDraft.rent + sharesDraft.food + sharesDraft.health + sharesDraft.travel + sharesDraft.bills;
        const suggestion = suggestedInvestPercent(salaryValue);
        const groups = [
          { label: "Needs", share: needs, color: "#ffffff" },
          { label: "Wants", share: sharesDraft.flexible, color: "#60a5fa" },
          { label: "Invest", share: sharesDraft.invest, color: "#34d399" },
          { label: "Save", share: sharesDraft.savings, color: "#bfdbfe" },
        ];
        const step = (key: keyof SalaryPlan["shares"], delta: number) => setSharesDraft((current) => ({ ...current, [key]: Math.min(Math.max(current[key] + delta, 0), 100) }));
        return (
        <section className="planner-view" aria-labelledby="salary-title">
          <article className="money-card planner-card">
            <span className="money-card-ring" aria-hidden="true" />
            <h2 id="salary-title" className="card-label">Monthly salary, {monthLabel(selectedMonth)}</h2>
            <strong className="card-figure">{salaryValue ? money.format(salaryValue) : "Enter below"}</strong>
            <div className="share-bar" aria-hidden="true">{groups.map((group) => group.share > 0 && <span key={group.label} style={{ width: `${group.share}%`, background: group.color }} />)}</div>
            <div className="card-stats card-stats-four">
              {groups.map((group) => <span key={group.label}><small>{group.label} {group.share}%</small><strong className={group.label === "Invest" ? "positive" : ""}>{salaryValue ? money.format(Math.round(salaryValue * group.share / 100)) : "—"}</strong></span>)}
            </div>
          </article>
          <form className="salary-form plain-form" onSubmit={saveSalaryPlan}>
            <label className="field"><span>Monthly take-home salary</span><input type="number" min="1" max="1000000000" step="1" inputMode="numeric" value={salaryDraft} onChange={(event) => { setSalaryDraft(event.target.value); setInvestTipHidden(false); }} placeholder={`${currencySymbol} Amount`} required /></label>
            {salaryValue > 0 && !investTipHidden && sharesDraft.invest !== suggestion && (
              <aside className="invest-tip">
                <Icon name="trend" />
                <div>
                  <strong>Suggested for {money.format(salaryValue)}: invest {suggestion}%</strong>
                  <p>{investBands.map((band, index) => index === investBands.length - 1 ? `Above: ${band.percent}%.` : `${index === 0 ? "Up to" : `${money.format(investBands[index - 1].upTo)} to`} ${money.format(band.upTo)}: ${band.percent}%.`).join(" ")}</p>
                  <small>A common rule of thumb, not financial advice.</small>
                  <div className="invest-tip-actions">
                    <button type="button" onClick={() => { setSharesDraft((current) => withInvestShare(current, suggestion)); setInvestTipHidden(true); }}>Use {suggestion}%</button>
                    <button type="button" onClick={() => setInvestTipHidden(true)}>Set my own</button>
                  </div>
                </div>
              </aside>
            )}
            <div className="section-row"><h3>Where it can go</h3><span className={shareTotal === 100 ? "" : "warning-text"}>{shareTotal}% planned</span></div>
            <div className="share-rows">
              {salaryBuckets.map(({ key, label }) => (
                <div className="share-row" key={key}>
                  <span className="share-copy"><strong>{label}</strong><small>{allocation ? `${money.format(allocation[key])} a month` : key === "savings" ? "Becomes your savings goal" : key === "invest" ? "SIP, mutual funds, FD" : availableCategories.filter((item) => bucketForCategory(item.name) === key).map((item) => item.name).join(", ") || "No category yet"}</small></span>
                  <button type="button" className="stepper" onClick={() => step(key, -1)} aria-label={`Less for ${label}`}><Icon name="minus" /></button>
                  <label className="share-value"><input type="number" min="0" max="100" step="1" inputMode="numeric" value={sharesDraft[key]} onChange={(event) => setSharesDraft((current) => ({ ...current, [key]: Math.min(Math.max(Number(event.target.value) || 0, 0), 100) }))} aria-label={`${label} percentage`} />%</label>
                  <button type="button" className="stepper" onClick={() => step(key, 1)} aria-label={`More for ${label}`}><Icon name="plus" /></button>
                </div>
              ))}
            </div>
            <p className="planner-hint">{shareTotal === 100 ? "Each share becomes this month's limit for the categories under it. Record investments with the Invest category." : `Adjust the percentages so they add up to 100%. ${shareTotal > 100 ? `${shareTotal - 100}% too much.` : `${100 - shareTotal}% still to place.`}`}</p>
            <label className="notification-toggle">
              <span><strong>Lock these limits</strong><small>Ask before saving an expense that goes over a share</small></span>
              <input type="checkbox" checked={salaryLockDraft} onChange={(event) => setSalaryLockDraft(event.target.checked)} />
            </label>
            <label className="notification-toggle">
              <span><strong>Set the savings goal</strong><small>Use the savings share as this month&apos;s goal</small></span>
              <input type="checkbox" checked={salarySavingsDraft} onChange={(event) => setSalarySavingsDraft(event.target.checked)} />
            </label>
            {salaryMessage && <p className="form-message" role="status">{salaryMessage}</p>}
            <button className="primary-button" type="submit">Save plan for {monthLabel(selectedMonth)}</button>
          </form>
          <button type="button" className="trip-banner" onClick={() => { setTripDetailId(null); changeView("trips"); }}>
            <span className="row-tile" aria-hidden="true"><Icon name="people" /></span>
            <span className="row-copy"><strong>Splitting a bill with friends?</strong><small>Make a trip to track who paid and who owes.</small></span>
            <Icon name="chevronRight" />
          </button>
        </section>
        );
      })()}
      {activeView === "trips" && (
        <TripsScreen
          trips={trips}
          setTrips={(update) => setTrips(update)}
          detailId={tripDetailId}
          setDetailId={(id) => { setTripDetailId(id); window.scrollTo({ top: 0 }); }}
          sheet={tripSheet}
          setSheet={setTripSheet}
          money={money}
          today={clockDate}
          categories={availableCategories}
          ownerName={ownerName}
          onTripExpense={syncTripExpense}
          onTripRemoved={removeTripLinks}
          share={(text) => { void shareText(text); }}
        />
      )}

      {activeView === "privacy" && (
        <section className="privacy-view" aria-labelledby="privacy-title">
          <article className="panel privacy-card">
            <h2 id="privacy-title">Your money data stays on this phone</h2>
            <p>Expense Studio has no account, no sign-in, no adverts and no analytics. Nothing you enter is sent to a server.</p>
            <h3>What is stored</h3>
            <p>Your expenses, income, monthly plans, salary plans, categories, notes, name and theme. They are kept in the app&apos;s private storage on this phone.</p>
            <h3>Backups</h3>
            <p>A backup file is made only when you tap Download backup, and it goes where you choose. The app also keeps a copy from each of the last {autoBackupsKept} days you used it, inside its own storage. Android&apos;s cloud backup is switched off for this app.</p>
            <h3>Permissions</h3>
            <p>Notifications, only if you turn on the spending alert. The app is allowed network access by Android, but it does not use it to send or fetch your data.</p>
            <h3>App lock</h3>
            <p>If you set a PIN, only a scrambled form of it is stored. While the lock is on, the app is hidden in the recent-apps view and screenshots are blocked. A forgotten PIN cannot be recovered: you would need to clear the app&apos;s data in Android settings and restore a backup file.</p>
            <h3>Deleting your data</h3>
            <p>This removes everything from this phone, including the automatic copies. Backup files you saved elsewhere are yours to delete.</p>
            <button className="secondary-button destructive-button" type="button" onClick={deleteAllData}>Delete all data on this phone</button>
            {storageError && <p className="backup-status backup-status-error" role="alert">{storageError}</p>}
          </article>
        </section>
      )}

      {activeView === "account" && (
        <section className="settings-view" aria-labelledby="settings-title">
          <article className="settings-profile-card">
            <span className="settings-avatar" aria-hidden="true">{ownerName.slice(0, 1).toUpperCase()}</span>
            <div>
              <h2 id="settings-title">{ownerName === defaultOwnerName ? "Expense Studio" : ownerName}</h2>
              <span>{ownerName === defaultOwnerName ? "Add your name for personalised headings" : "Your name is shown only on this device"}</span>
            </div>
            <button type="button" onClick={openNameEditor}>Edit</button>
          </article>

          <div className="settings-grid">
            <article className="panel settings-card">
              <div className="settings-card-heading">
                <span className="settings-card-icon"><Icon name="sun" /></span>
                <div><h2>Make Expense Studio yours</h2></div>
              </div>
              <div className="theme-selector" role="group" aria-label="Choose app appearance">
                <button type="button" className={activeTheme === "light" ? "active" : ""} onClick={() => setTheme("light")}>Light</button>
                <button type="button" className={activeTheme === "dark" ? "active" : ""} onClick={() => setTheme("dark")}>Dark</button>
              </div>
              <label className="settings-select"><span>Currency</span><select value={currency} onChange={(event) => setCurrency(event.target.value)}>{currencies.map((item) => <option key={item.code} value={item.code}>{item.label}</option>)}</select></label>
            </article>

            <article className="panel settings-card settings-card-wide category-manager" id="manage-categories">
              <div className="settings-card-heading"><span className="settings-card-icon"><Icon name="tag" /></span><div><h2>Expense categories</h2></div></div>
              <p>Add a category or hide one you do not use. Existing transactions stay unchanged.</p>
              <form className="category-create-form" onSubmit={saveCategory}><input value={categoryNameDraft} onChange={(event) => setCategoryNameDraft(event.target.value)} placeholder="Category name" aria-label="New category name" maxLength={24} required /><select value={categoryEmojiDraft} onChange={(event) => setCategoryEmojiDraft(event.target.value)} aria-label="Category emoji"><option>🏷️</option><option>🍜</option><option>🏠</option><option>📚</option><option>🎁</option><option>🐾</option><option>💼</option><option>💊</option><option>☕</option><option>🎮</option></select><input type="color" value={categoryColorDraft} onChange={(event) => setCategoryColorDraft(event.target.value)} aria-label="Category colour" /><button type="submit">Add</button></form>
              {categoryMessage && <p className="form-message" role="status">{categoryMessage}</p>}
              <div className="category-manage-list">{categoryCatalog.map((item) => <div key={item.name}><span aria-hidden="true">{item.icon}</span><strong>{item.name}</strong><button type="button" onClick={() => toggleCategoryVisibility(item.name)}>{hiddenCategories.includes(item.name) ? "Show" : "Hide"}</button>{customCategories.some((candidate) => candidate.name === item.name) && <button type="button" onClick={() => { setRenameDraft(item.name); setCategoryMessage(""); setRenameTarget(item.name); }} aria-label={`Rename ${item.name} category`}>Rename</button>}{customCategories.some((candidate) => candidate.name === item.name) && <button type="button" onClick={() => removeCustomCategory(item.name)} aria-label={`Remove ${item.name} category`}>Remove</button>}</div>)}</div>
            </article>

            <article className="panel settings-card settings-card-wide"><div className="settings-card-heading"><span className="settings-card-icon"><Icon name="calculator" /></span><div><h2>Salary and bill tools</h2></div></div><button className="settings-action" type="button" onClick={() => changeView("salary")}>Open salary planner <Icon name="chevronRight" /></button></article>

            <article className="panel settings-card">
              <div className="settings-card-heading">
                <span className="settings-card-icon"><Icon name="wallet" /></span>
                <div><h2>Plan for {monthLabel(selectedMonth)}</h2></div>
              </div>
              <div className="settings-summary-row"><span>Starting balance</span><strong>{hasOpeningBalance ? money.format(openingBalance) : "Not set"}</strong></div>
              <div className="settings-summary-row"><span>{targetFromSavings ? "Spending limit (automatic)" : "Spending target"}</span><strong>{hasTarget ? money.format(target) : "Not set"}</strong></div>
              <div className="settings-summary-row"><span>Savings goal</span><strong>{hasSavingsTarget ? money.format(savingsTarget) : "Not set"}</strong></div>
              <button className="settings-action" type="button" onClick={openTarget}>Manage monthly plan <Icon name="chevronRight" /></button>
            </article>

            <article className="panel settings-card settings-card-wide">
              <div className="settings-card-heading">
                <span className="settings-card-icon"><Icon name="download" /></span>
                <div><h2>Backup &amp; restore</h2></div>
              </div>
              <div className="settings-data-summary">
                <div><span>Entries</span><strong>{expenses.length + incomes.length}</strong></div>
                <div><span>Monthly plans</span><strong>{new Set([...Object.keys(openingBalances), ...Object.keys(targets), ...Object.keys(savingsTargets)]).size}</strong></div>
                <div><span>Last backup</span><strong>{lastBackupAt ? new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short" }).format(new Date(lastBackupAt)) : "Not yet"}</strong></div>
              </div>
              <button className="settings-action" type="button" onClick={openBackup}>Open backup tools <Icon name="chevronRight" /></button>
            </article>

            <article className="panel settings-card">
              <div className="settings-card-heading">
                <span className="settings-card-icon"><Icon name="lock" /></span>
                <div><h2>App lock</h2></div>
              </div>
              <p>{lockConfig ? "A PIN is asked for every time you open or return to Expense Studio." : "Ask for a PIN before anyone can see your money."}</p>
              <button className="settings-action" type="button" onClick={() => openLockSheet(lockConfig ? "remove" : "set")}>{lockConfig ? "Turn off app lock" : "Turn on app lock"} <Icon name="chevronRight" /></button>
            </article>

            <article className="panel settings-card">
              <div className="settings-card-heading">
                <span className="settings-card-icon"><Icon name="shield" /></span>
                <div><h2>Privacy</h2></div>
              </div>
              <p>Your data stays on this phone. See exactly what is stored and delete it.</p>
              <button className="settings-action" type="button" onClick={() => changeView("privacy")}>Open privacy <Icon name="chevronRight" /></button>
            </article>

            <article className="panel settings-card settings-card-wide">
              <div className="settings-card-heading">
                <span className="settings-card-icon"><Icon name="repeat" /></span>
                <div><h2>Repeating transactions</h2></div>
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

          <p className="settings-version">Expense Studio &middot; Version {appVersion} · This is a local profile, not an online account</p>
        </section>
      )}

      {filtersOpen && <div className="choice-backdrop" role="presentation" onMouseDown={() => setFiltersOpen(false)}>
        <section className="choice-sheet" role="dialog" aria-modal="true" aria-labelledby="filter-title" onMouseDown={(event) => event.stopPropagation()}>
          <div className="choice-heading"><div><h2 id="filter-title">Filter expenses</h2></div><button type="button" onClick={() => setFiltersOpen(false)} aria-label="Close filters"><Icon name="close" /></button></div>
          <div className="filter-ranges">
            <div className="filter-date"><span>From</span><button type="button" className="pill-field" onClick={() => setDatePicker("filterFrom")}><Icon name="calendar" />{filterFrom ? shortDate(filterFrom) : "Start of month"}</button></div>
            <div className="filter-date"><span>To</span><button type="button" className="pill-field" onClick={() => setDatePicker("filterTo")}><Icon name="calendar" />{filterTo ? shortDate(filterTo) : "End of month"}</button></div>
            <label><span>Amount from</span><input type="number" min="0" inputMode="decimal" placeholder={`${currencySymbol} 0`} value={filterMin} onChange={(event) => setFilterMin(event.target.value)} /></label>
            <label><span>Amount up to</span><input type="number" min="0" inputMode="decimal" placeholder="Any" value={filterMax} onChange={(event) => setFilterMax(event.target.value)} /></label>
          </div>
          <div className="filter-actions">
            <button type="button" className="secondary-button" onClick={clearFilters} disabled={activeFilterCount === 0}>Clear filters</button>
            <button type="button" className="primary-button" onClick={() => setFiltersOpen(false)}>Show {ledgerExpenses.length} {ledgerExpenses.length === 1 ? "expense" : "expenses"}</button>
          </div>
          <h3 className="filter-subheading">Category</h3>
          <div className="choice-list" role="radiogroup" aria-label="Expense category">
            {(["All", ...categoryCatalog.map((item) => item.name)] as LedgerFilter[]).map((filter) => <button key={filter} type="button" role="radio" aria-checked={ledgerFilter === filter} className={ledgerFilter === filter ? "selected" : ""} onClick={() => { changeLedgerFilter(filter); setFiltersOpen(false); }}><span>{filter === "All" ? "All expenses" : filter}</span><span aria-hidden="true" className="choice-indicator" /></button>)}
          </div>
        </section>
      </div>}

      {entryMenu && <div className="choice-backdrop" role="presentation" onMouseDown={() => setEntryMenu(null)}>
        <section className="choice-sheet entry-action-sheet" role="dialog" aria-modal="true" aria-labelledby="entry-actions-title" onMouseDown={(event) => event.stopPropagation()}>
          <div className="choice-heading"><div><h2 id="entry-actions-title">{entryMenu.type === "income" ? entryMenu.entry.source || "Income" : entryMenu.entry.note || entryMenu.entry.category}</h2></div><button type="button" onClick={() => setEntryMenu(null)} aria-label="Close transaction actions"><Icon name="close" /></button></div>
          <div className="choice-list">
            <button type="button" onClick={() => entryMenu.type === "income" ? openEditIncome(entryMenu.entry) : openEditExpense(entryMenu.entry)}>Edit transaction <Icon name="chevronRight" /></button>
            <button type="button" onClick={() => { if (entryMenu.type === "income") openDuplicateIncome(entryMenu.entry); else openDuplicateExpense(entryMenu.entry); setEntryMenu(null); }}>Make a copy <Icon name="chevronRight" /></button>
            <button className="destructive-choice" type="button" onClick={() => { if (entryMenu.type === "income") removeIncome(entryMenu.entry.id); else removeExpense(entryMenu.entry.id); setEntryMenu(null); }}>Delete transaction <Icon name="chevronRight" /></button>
          </div>
        </section>
      </div>}

      <nav className="bottom-nav professional-nav" aria-label="Main app navigation">
        <button type="button" className={activeView === "home" ? "active" : ""} onClick={() => changeView("home")} aria-current={activeView === "home" ? "page" : undefined}><Icon name="home" /><small>Home</small></button>
        <button type="button" className={activeView === "transactions" ? "active" : ""} onClick={() => changeView("transactions")} aria-current={activeView === "transactions" ? "page" : undefined}><Icon name="list" /><small>Transactions</small></button>
        <span className="nav-add-slot"><button className="floating-add" type="button" onClick={openAddExpense} aria-label="Add expense or income"><Icon name="plus" /></button></span>
        <button type="button" className={activeView === "trips" ? "active" : ""} onClick={() => { setTripDetailId(null); changeView("trips"); }} aria-current={activeView === "trips" ? "page" : undefined}><Icon name="trip" /><small>Trips</small></button>
        <button type="button" className={activeView === "reports" ? "active" : ""} onClick={() => changeView("reports")} aria-current={activeView === "reports" ? "page" : undefined}><Icon name="chart" /><small>Reports</small></button>
      </nav>
      {entryAdded && (
        <div className="app-toast" role="status" aria-live="polite">
          <Icon name="check" />
          {entryAdded === "income" ? "Income" : "Expense"} added successfully
        </div>
      )}
      {shareNotice && <div className="app-toast" role="status" aria-live="polite"><Icon name="share" />{shareNotice}</div>}
      {deletedEntry && (
        <div className="app-toast undo-toast" role="status" aria-live="polite">
          Transaction deleted <button type="button" onClick={undoDelete}>Undo</button>
        </div>
      )}

      {addingExpense && (
        <div className="modal-backdrop add-expense-backdrop" role="presentation" onMouseDown={() => setAddingExpense(false)}>
          <form className="entry-screen" onSubmit={addEntry} onMouseDown={(event) => event.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="new-expense-title">
            <div className="entry-top">
              <button className="icon-button" type="button" onClick={() => setAddingExpense(false)} aria-label="Close"><Icon name="close" /></button>
              {editingEntry
                ? <h2 id="new-expense-title">Edit {entryType}</h2>
                : <>
                  <h2 id="new-expense-title" className="visually-hidden">Add {entryType}</h2>
                  <div className="segmented entry-type-toggle" role="group" aria-label="Entry type">
                    <button type="button" className={entryType === "expense" ? "active" : ""} onClick={() => setEntryType("expense")}>Expense</button>
                    <button type="button" className={entryType === "income" ? "active income-active" : ""} onClick={() => setEntryType("income")}>Income</button>
                  </div>
                </>}
            </div>

            <div className={entryType === "income" ? "entry-card entry-card-income" : "entry-card"}>
              <span className="entry-card-glow" aria-hidden="true" /><span className="entry-card-ring" aria-hidden="true" /><span className="entry-card-ring entry-card-ring-small" aria-hidden="true" />
              <span className="entry-card-label">{entryType === "income" ? "Money in" : "Amount"}</span>
              <label className="entry-card-amount">
                <span>{currencySymbol}</span>
                <input autoFocus value={amount} onChange={(event) => setAmount(event.target.value)} type="number" min="1" step="1" inputMode="decimal" placeholder="0" aria-label={`${entryType} amount`} required style={{ width: `${Math.max(amount.length, 1) + 0.6}ch` }} />
              </label>
              {entryType === "expense"
                ? <input className="entry-card-note" value={note} onChange={(event) => setNote(event.target.value)} placeholder="Add a note" aria-label="Expense note" maxLength={80} />
                : <input className="entry-card-note" value={source} onChange={(event) => setSource(event.target.value)} placeholder="Who or where from?" aria-label="Income source" maxLength={60} />}
            </div>

            {entryType === "expense" && <div className="paper-entry-row category-tiles" role="radiogroup" aria-label="Expense category">
              {quickCategories.map((item) => (
                <button key={item.name} type="button" role="radio" aria-checked={category === item.name} className={category === item.name ? "category-tile-pick selected" : "category-tile-pick"} onClick={() => setCategory(item.name)}>
                  <span aria-hidden="true">{item.icon}</span><small>{item.name}</small>
                </button>
              ))}
              <button type="button" className={quickCategories.some((item) => item.name === category) ? "category-tile-pick" : "category-tile-pick selected"} onClick={() => { setCategorySearch(""); setMoreCategoriesOpen(true); }} aria-haspopup="dialog" aria-expanded={moreCategoriesOpen}>
                <span aria-hidden="true">{quickCategories.some((item) => item.name === category) ? <Icon name="grid" /> : pickable.find((item) => item.name === category)?.icon ?? "🏷️"}</span><small>{quickCategories.some((item) => item.name === category) ? "Other" : category}</small>
              </button>
            </div>}

            {entryLimit && (
              <p className={entryLimit.left < 0 ? "entry-limit entry-limit-over" : "entry-limit"}>
                {entryLimit.left < 0
                  ? `${money.format(-entryLimit.left)} over the ${money.format(entryLimit.limit)} ${entryLimit.label} limit`
                  : `${money.format(entryLimit.left)} left of ${money.format(entryLimit.limit)} for ${entryLimit.label}`}
              </p>
            )}

            {entryType === "expense" && category === "Other" && (
              <label className="field other-label-field">
                <span>Name within Other (optional)</span>
                <input value={otherLabelDraft} onChange={(event) => setOtherLabelDraft(event.target.value)} list="other-label-suggestions" maxLength={40} placeholder="e.g. Gifts, Home" />
                <datalist id="other-label-suggestions">{existingOtherLabels.map((label) => <option key={label} value={label} />)}</datalist>
              </label>
            )}

            <div className="pill-row">
              <button type="button" className="pill-field" onClick={() => setDatePicker("entry")} aria-label={`Date: ${shortDate(date || clockDate)}. Change date`}><Icon name="calendar" />{shortDate(date || clockDate)}</button>
              {!editingEntry && <button className="pill-field repeat-trigger" type="button" onClick={() => setRepeatPickerOpen((open) => !open)} aria-expanded={repeatPickerOpen} aria-controls="repeat-options">
                <Icon name="repeat" />{repeatFrequency === "none" ? "Does not repeat" : repeatFrequency === "daily" ? "Every day" : repeatFrequency === "weekly" ? "Every week" : repeatFrequency === "monthly" ? "Every month" : "Every year"}
              </button>}
            </div>
            {!editingEntry && repeatPickerOpen && <div id="repeat-options" className="repeat-options" role="radiogroup" aria-label="Repeat schedule">
              {([ ["none", "Does not repeat"], ["daily", "Every day"], ["weekly", "Every week"], ["monthly", "Every month"], ["yearly", "Every year"] ] as [Frequency | "none", string][]).map(([value, label]) =>
                <button type="button" key={value} role="radio" aria-checked={repeatFrequency === value} className={repeatFrequency === value ? "selected" : ""} onClick={() => { setRepeatFrequency(value); setRepeatPickerOpen(false); }}><span>{label}</span><span className="choice-indicator" aria-hidden="true" /></button>
              )}
            </div>}
            {!editingEntry && repeatFrequency !== "none" && <p className="hint-line">Due entries are recorded the next time you open Expense Studio on or after their date.</p>}
            {activeLimitWarning && (
              <div className="limit-lock-warning" role="alert">
                <Icon name="lock" />
                <div>
                  <strong>{activeLimitWarning.label} is locked at {money.format(activeLimitWarning.limit)}</strong>
                  <p>This expense takes it {money.format(activeLimitWarning.over)} over. Lower the amount, pick another category, or record it anyway.</p>
                </div>
              </div>
            )}
            <div className="entry-foot"><button className="primary-button" type="submit">{activeLimitWarning ? "Record over the limit" : editingEntry ? "Save changes" : `Save ${entryType}`}</button></div>
          </form>
        </div>
      )}

      {addingExpense && moreCategoriesOpen && <div className="choice-backdrop category-choice-backdrop" role="presentation" onMouseDown={() => setMoreCategoriesOpen(false)}>
        <section className="choice-sheet more-categories" role="dialog" aria-modal="true" aria-labelledby="category-picker-title" onMouseDown={(event) => event.stopPropagation()}>
          <span className="sheet-handle" aria-hidden="true" />
          <div className="choice-heading"><div><h2 id="category-picker-title">Other categories</h2><small>The ones you have saved</small></div><button type="button" onClick={() => setMoreCategoriesOpen(false)} aria-label="Close categories"><Icon name="close" /></button></div>
          <label className="search-field"><Icon name="search" /><input value={categorySearch} onChange={(event) => setCategorySearch(event.target.value)} placeholder="Search categories" aria-label="Search categories" /></label>
          <div className="choice-list category-rows" role="radiogroup" aria-label="Expense category">
            {moreCategories.map((item) => <button key={item.name} type="button" role="radio" aria-checked={category === item.name} className={category === item.name ? "selected" : ""} onClick={() => { setCategory(item.name); setMoreCategoriesOpen(false); setCategoryPickerOpen(false); }}>
              <span className="row-tile" style={{ background: `${item.color}22` }} aria-hidden="true">{item.icon}</span>
              <span className="row-copy"><strong>{item.name}</strong><small>{monthCategoryUse[item.name] ? `Used ${monthCategoryUse[item.name] === 1 ? "once" : `${monthCategoryUse[item.name]} times`} this month` : customCategories.some((custom) => custom.name === item.name) ? "Saved by you" : categoryUse[item.name] ? `Used ${categoryUse[item.name] === 1 ? "once" : `${categoryUse[item.name]} times`}` : "Built in"}</small></span>
              <span className="choice-indicator" aria-hidden="true" />
            </button>)}
            {moreCategories.length === 0 && <p className="muted-line">No saved category matches “{categorySearch}”.</p>}
          </div>
          <form className="quick-category" onSubmit={(event) => {
            event.preventDefault();
            const name = (quickCategoryDraft || categorySearch).trim().replace(/\s+/g, " ");
            if (name.length < 2 || name.length > 24) { setCategoryMessage("Use a name between 2 and 24 characters."); return; }
            const existing = categoryCatalog.find((item) => item.name.toLocaleLowerCase() === name.toLocaleLowerCase());
            if (!existing) {
              if (customCategories.length >= 40) { setCategoryMessage("The category limit has been reached."); return; }
              setCustomCategories((current) => [...current, { name, icon: "🏷️", color: "#6999bb" }]);
            } else if (hiddenCategories.includes(existing.name)) setHiddenCategories((current) => current.filter((item) => item !== existing.name));
            setCategory(existing?.name ?? name);
            setQuickCategoryDraft("");
            setCategoryMessage("");
            setMoreCategoriesOpen(false);
          }}>
            <input value={quickCategoryDraft} onChange={(event) => { setQuickCategoryDraft(event.target.value); setCategoryMessage(""); }} placeholder={categorySearch.trim() ? `Add “${categorySearch.trim()}”` : "New category name"} aria-label="New category name" maxLength={24} />
            <button type="submit" className="dashed-button"><Icon name="plus" />New category</button>
          </form>
          {categoryMessage && moreCategoriesOpen && <p className="plan-error" role="alert">{categoryMessage}</p>}
        </section>
      </div>}

      {datePicker && (
        <DatePickerSheet
          title={datePicker === "entry" ? "Pick a date" : datePicker === "filterFrom" ? "Show from" : "Show up to"}
          value={datePicker === "entry" ? date : datePicker === "filterFrom" ? filterFrom : filterTo}
          today={clockDate}
          marked={datePicker === "entry" ? entryDates : undefined}
          min={datePicker === "entry" ? undefined : datePicker === "filterTo" && filterFrom ? filterFrom : `${selectedMonth}-01`}
          max={datePicker === "entry" ? undefined : `${selectedMonth}-${String(daysInSelectedMonth).padStart(2, "0")}`}
          onClose={() => setDatePicker(null)}
          onClear={datePicker === "entry" ? undefined : () => { if (datePicker === "filterFrom") setFilterFrom(""); else setFilterTo(""); setDatePicker(null); }}
          onPick={(value) => {
            if (datePicker === "entry") setDate(value);
            else if (datePicker === "filterFrom") setFilterFrom(value);
            else setFilterTo(value);
            setDatePicker(null);
          }}
        />
      )}
      {editingName && (
        <div className="modal-backdrop" role="presentation" onMouseDown={() => setEditingName(false)}>
          <form className="target-modal name-modal" onSubmit={saveName} onMouseDown={(event) => event.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="name-title">
            <button className="modal-close" type="button" onClick={() => setEditingName(false)} aria-label="Close"><Icon name="close" /></button>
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
            <button className="modal-close" type="button" onClick={() => setBackupOpen(false)} aria-label="Close"><Icon name="close" /></button>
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
            {autoBackups.length > 0 && !restorePreview && (
              <div className="auto-backups">
                <strong>Automatic copies on this phone</strong>
                <ul>{autoBackups.map((date) => <li key={date}><span>{expenseDateLabel(date)}</span><button type="button" onClick={() => previewAutoBackup(date)}>Review</button></li>)}</ul>
              </div>
            )}
            {restorePreview && <div className="restore-preview">
              <strong>Restore preview</strong>
              <span>{restorePreview.expenses.length} expenses · {restorePreview.incomes?.length ?? 0} incomes · {restorePreview.recurring?.length ?? 0} repeating plans · {restorePreview.trips?.length ?? 0} trips</span>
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

      {setupOpen && (
        <div className="modal-backdrop" role="presentation">
          <form className="target-modal setup-modal" onSubmit={finishSetup} role="dialog" aria-modal="true" aria-labelledby="setup-title">
            <h2 id="setup-title">Set up Expense Studio</h2>
            <p className="modal-description">A few optional answers and you are ready. Everything stays on this phone and can be changed later.</p>
            <label className="plan-field"><span>Your name</span><div className="name-input"><input value={nameDraft} onChange={(event) => setNameDraft(event.target.value)} type="text" maxLength={24} autoComplete="given-name" placeholder="Optional" /></div></label>
            <label className="plan-field settings-select"><span>Currency</span><select value={currency} onChange={(event) => setCurrency(event.target.value)}>{currencies.map((item) => <option key={item.code} value={item.code}>{item.label}</option>)}</select></label>
            <label className="plan-field"><span>Money you have right now</span><div className="target-input"><span>{currencySymbol}</span><input value={setupBalance} onChange={(event) => { setSetupBalance(event.target.value); setPlanError(""); }} type="number" min="0" inputMode="decimal" placeholder="0" /></div></label>
            <label className="plan-field"><span>What you want to save this month</span><div className="target-input"><span>{currencySymbol}</span><input value={setupSavings} onChange={(event) => { setSetupSavings(event.target.value); setPlanError(""); }} type="number" min="0" inputMode="decimal" placeholder="0" /></div></label>
            {Number(setupBalance) > Number(setupSavings) && Number(setupSavings) > 0 && <div className="plan-calculation"><span>Spending limit this month</span><strong>{money.format(Number(setupBalance) - Number(setupSavings))}</strong></div>}
            {planError && <p className="plan-error" role="alert">{planError}</p>}
            <button className="primary-button" type="submit">Start tracking</button>
            <button className="secondary-button" type="button" onClick={closeSetup}>Skip for now</button>
          </form>
        </div>
      )}

      {renameTarget && (
        <div className="modal-backdrop" role="presentation" onMouseDown={() => setRenameTarget(null)}>
          <form className="target-modal" onSubmit={saveRename} onMouseDown={(event) => event.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="rename-title">
            <button className="modal-close" type="button" onClick={() => setRenameTarget(null)} aria-label="Close"><Icon name="close" /></button>
            <h2 id="rename-title">Rename {renameTarget}</h2>
            <p className="modal-description">Every past expense and repeating entry in this category moves to the new name.</p>
            <div className="name-input"><input autoFocus value={renameDraft} onChange={(event) => { setRenameDraft(event.target.value); setCategoryMessage(""); }} type="text" maxLength={24} aria-label="New category name" required /></div>
            {categoryMessage && <p className="plan-error" role="alert">{categoryMessage}</p>}
            <button className="primary-button" type="submit">Rename</button>
          </form>
        </div>
      )}

      {lockSheet && (
        <div className="modal-backdrop" role="presentation" onMouseDown={() => setLockSheet(null)}>
          <form className="target-modal" onSubmit={saveLock} onMouseDown={(event) => event.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="lock-title">
            <button className="modal-close" type="button" onClick={() => setLockSheet(null)} aria-label="Close"><Icon name="close" /></button>
            <h2 id="lock-title">{lockSheet === "set" ? "Turn on app lock" : "Turn off app lock"}</h2>
            {lockSheet === "set" ? (
              <>
                <p className="modal-description">Choose a PIN of 4 to 6 digits. A forgotten PIN cannot be recovered, so save a backup file first.</p>
                <label className="plan-field"><span>New PIN</span><div className="name-input"><input autoFocus value={pinNew} onChange={(event) => { setPinNew(event.target.value.replace(/\D/g, "").slice(0, 6)); setPinError(""); }} type="password" inputMode="numeric" autoComplete="new-password" required /></div></label>
                <label className="plan-field"><span>Enter it again</span><div className="name-input"><input value={pinConfirm} onChange={(event) => { setPinConfirm(event.target.value.replace(/\D/g, "").slice(0, 6)); setPinError(""); }} type="password" inputMode="numeric" autoComplete="new-password" required /></div></label>
              </>
            ) : (
              <label className="plan-field"><span>Current PIN</span><div className="name-input"><input autoFocus value={pinEntry} onChange={(event) => { setPinEntry(event.target.value.replace(/\D/g, "").slice(0, 6)); setPinError(""); }} type="password" inputMode="numeric" autoComplete="current-password" required /></div></label>
            )}
            {pinError && <p className="plan-error" role="alert">{pinError}</p>}
            <button className="primary-button" type="submit">{lockSheet === "set" ? "Turn on" : "Turn off"}</button>
          </form>
        </div>
      )}

      {editingTarget && (
        <div className="modal-backdrop" role="presentation" onMouseDown={() => setEditingTarget(false)}>
          <form className="target-modal" onSubmit={saveTarget} onMouseDown={(event) => event.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="target-title">
            <button className="modal-close" type="button" onClick={() => setEditingTarget(false)} aria-label="Close"><Icon name="close" /></button>
            <h2 id="target-title">Plan for {monthLabel(selectedMonth)}</h2>
            <p className="modal-description">Enter what you have and what you want to keep. Your spending limit is worked out from the two.</p>
            <label className="plan-field">
              <span>Money you have at the start of the month</span>
              <div className="target-input"><span>{currencySymbol}</span><input autoFocus value={balanceDraft} onChange={(event) => { setBalanceDraft(event.target.value); setPlanError(""); }} type="number" min="1" inputMode="decimal" required /></div>
              {!hasOpeningBalance && carryOver > 0 && <small>{money.format(carryOver)} was left at the end of {monthLabel(previousMonth)}.</small>}
            </label>
            <label className="plan-field">
              <span>Savings goal for this month</span>
              <div className="target-input"><span>{currencySymbol}</span><input value={savingsTargetDraft} onChange={(event) => { setSavingsTargetDraft(event.target.value); setPlanError(""); }} type="number" min="0" inputMode="decimal" placeholder="0" /></div>
            </label>
            {Number(balanceDraft) > 0 && !(Number(savingsTargetDraft) > 0) && draftSavingsRecommendation.amount > 0 && (
              <div className="plan-recommendation">
                <div>
                  <span>Suggested savings goal</span>
                  <strong>{money.format(draftSavingsRecommendation.amount)}</strong>
                </div>
                <p>{draftSavingsRecommendation.reason}</p>
                <button type="button" onClick={useDraftSavingsRecommendation}>Use this goal</button>
              </div>
            )}
            {Number(savingsTargetDraft) > 0 ? (
              <div className="plan-calculation">
                <span>Spending limit this month</span>
                <strong>{money.format(Math.max(Number(balanceDraft) + incomeReceived - Number(savingsTargetDraft), 0))}</strong>
                <small>{incomeReceived > 0 ? `Includes ${money.format(incomeReceived)} income recorded so far. ` : ""}It rises by the same amount whenever you record income.</small>
              </div>
            ) : (
              <label className="plan-field">
                <span>Spending target for this month</span>
                <div className="target-input"><span>{currencySymbol}</span><input value={targetDraft} onChange={(event) => { setTargetDraft(event.target.value); setPlanError(""); }} type="number" min="1" inputMode="decimal" /></div>
                <small>Only needed when you have no savings goal.</small>
              </label>
            )}
            {planError && <p className="plan-error" role="alert">{planError}</p>}
            <label className="notification-toggle">
              <span><strong>Phone notification</strong><small>Notify me when the spending limit is reached</small></span>
              <input type="checkbox" checked={targetAlertDraft} onChange={(event) => setTargetAlertDraft(event.target.checked)} />
            </label>
            <button className="primary-button" type="submit">Save monthly plan</button>
          </form>
        </div>
      )}
    </main>
  );
}
