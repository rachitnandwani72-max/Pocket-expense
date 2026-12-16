"use client";

import { useState } from "react";
import { Icon } from "./Icon";

const pad = (value: number) => String(value).padStart(2, "0");
const keyOf = (year: number, month: number, day: number) => `${year}-${pad(month + 1)}-${pad(day)}`;
const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function shiftDays(value: string, days: number) {
  const date = new Date(`${value}T12:00:00`);
  date.setDate(date.getDate() + days);
  return keyOf(date.getFullYear(), date.getMonth(), date.getDate());
}

function shortLabel(value: string) {
  return new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short" }).format(new Date(`${value}T12:00:00`));
}

/** A calendar drawn inside the app, so picking a date never opens the phone's own date dialog. */
export function DatePickerSheet({ title = "Pick a date", value, today, marked, min, max, onPick, onClose, onClear }: {
  title?: string;
  value: string;
  today: string;
  marked?: Set<string>;
  min?: string;
  max?: string;
  onPick: (value: string) => void;
  onClose: () => void;
  onClear?: () => void;
}) {
  const start = value || today;
  const [view, setView] = useState({ year: Number(start.slice(0, 4)), month: Number(start.slice(5, 7)) - 1 });
  const [chosen, setChosen] = useState(value || today);
  const firstWeekday = (new Date(view.year, view.month, 1).getDay() + 6) % 7;
  const daysInMonth = new Date(view.year, view.month + 1, 0).getDate();
  const cells = [...Array.from({ length: firstWeekday }, () => 0), ...Array.from({ length: daysInMonth }, (_, index) => index + 1)];
  const allowed = (key: string) => (!min || key >= min) && (!max || key <= max);
  const monthName = new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric" }).format(new Date(view.year, view.month, 1));
  const move = (delta: number) => setView((current) => {
    const date = new Date(current.year, current.month + delta, 1);
    return { year: date.getFullYear(), month: date.getMonth() };
  });
  const quick = [["Today", today], ["Yesterday", shiftDays(today, -1)], ["2 days ago", shiftDays(today, -2)]].filter(([, key]) => allowed(key));

  return (
    <div className="choice-backdrop date-backdrop" role="presentation" onMouseDown={onClose}>
      <section className="choice-sheet date-sheet" role="dialog" aria-modal="true" aria-labelledby="date-sheet-title" onMouseDown={(event) => event.stopPropagation()}>
        <span className="sheet-handle" aria-hidden="true" />
        <div className="choice-heading"><h2 id="date-sheet-title">{title}</h2><button type="button" onClick={onClose} aria-label="Close calendar"><Icon name="close" /></button></div>
        {quick.length > 0 && <div className="date-quick">
          {quick.map(([label, key]) => <button key={label} type="button" className={chosen === key ? "selected" : ""} onClick={() => { setChosen(key); setView({ year: Number(key.slice(0, 4)), month: Number(key.slice(5, 7)) - 1 }); }}>{label}</button>)}
        </div>}
        <div className="date-month">
          <button type="button" onClick={() => move(-1)} aria-label="Previous month"><Icon name="chevronLeft" /></button>
          <strong aria-live="polite">{monthName}</strong>
          <button type="button" onClick={() => move(1)} aria-label="Next month"><Icon name="chevronRight" /></button>
        </div>
        <div className="date-grid date-weekdays" aria-hidden="true">{weekdays.map((day) => <span key={day}>{day}</span>)}</div>
        <div className="date-grid" role="grid" aria-label={monthName}>
          {cells.map((day, index) => {
            if (!day) return <span key={`blank-${index}`} />;
            const key = keyOf(view.year, view.month, day);
            const classes = [chosen === key ? "selected" : "", key === today ? "today" : "", marked?.has(key) ? "marked" : "", key > today ? "future" : ""].filter(Boolean).join(" ");
            return <button key={key} type="button" className={classes} disabled={!allowed(key)} aria-pressed={chosen === key} aria-label={new Intl.DateTimeFormat("en-IN", { weekday: "long", day: "numeric", month: "long" }).format(new Date(`${key}T12:00:00`))} onClick={() => setChosen(key)}>{day}</button>;
          })}
        </div>
        {marked && marked.size > 0 && <p className="date-note">Shaded days already have entries.</p>}
        <div className="date-actions">
          {onClear ? <button type="button" className="secondary-button" onClick={onClear}>Clear</button> : <button type="button" className="secondary-button" onClick={onClose}>Cancel</button>}
          <button type="button" className="primary-button" onClick={() => onPick(chosen)}>Use {shortLabel(chosen)}</button>
        </div>
      </section>
    </div>
  );
}
