"use client";

import { FormEvent, ReactNode, useState } from "react";
import { DatePickerSheet } from "./DatePickerSheet";
import { CategoryIcon, Icon } from "./Icon";
import type { CategoryDefinition } from "./pocketExtras";
import { SplitMode, Trip, TripExpense, expenseShares, settleUp, splitProblem, tripBalances, tripSummaryText, tripTotal } from "./trips";

export type TripSheet = "new" | "edit" | "expense" | null;

const memberColors = ["#3b82f6", "#0d9488", "#db2777", "#d97706", "#7c3aed", "#059669", "#dc2626", "#0891b2"];
const newId = () => `${Date.now()}-${Math.random().toString(16).slice(2)}`;
const dayLabel = (value: string) => new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short" }).format(new Date(`${value}T12:00:00`));
function rangeLabel(trip: Pick<Trip, "startDate" | "endDate">) {
  const start = new Date(`${trip.startDate}T12:00:00`);
  const end = new Date(`${trip.endDate}T12:00:00`);
  const sameMonth = start.getMonth() === end.getMonth() && start.getFullYear() === end.getFullYear();
  if (trip.startDate === trip.endDate) return new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "long" }).format(start);
  return sameMonth
    ? `${start.getDate()} to ${new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "long" }).format(end)}`
    : `${dayLabel(trip.startDate)} to ${dayLabel(trip.endDate)}`;
}
const peopleLabel = (count: number) => (count === 1 ? "just you" : `${count} people`);

function Avatar({ name, index, size = 32 }: { name: string; index: number; size?: number }) {
  return <span className="trip-avatar" style={{ background: memberColors[index % memberColors.length], width: size, height: size }} aria-hidden="true">{name.slice(0, 1).toUpperCase()}</span>;
}

type ExpenseDraft = { id: string | null; title: string; amount: string; paidBy: number; mode: SplitMode; values: string[]; date: string; category: string };

export function TripsScreen({ trips, setTrips, detailId, setDetailId, sheet, setSheet, money, today, categories, ownerName, onTripExpense, onTripRemoved, share, menuButton }: {
  trips: Trip[];
  menuButton?: ReactNode;
  setTrips: (update: (current: Trip[]) => Trip[]) => void;
  detailId: string | null;
  setDetailId: (id: string | null) => void;
  sheet: TripSheet;
  setSheet: (sheet: TripSheet) => void;
  money: Intl.NumberFormat;
  today: string;
  categories: CategoryDefinition[];
  ownerName: string;
  onTripExpense: (trip: Trip, expenseId: string, expense: TripExpense | null) => void;
  onTripRemoved: (trip: Trip) => void;
  share: (text: string) => void;
}) {
  const trip = trips.find((item) => item.id === detailId) ?? null;
  const [tripDraft, setTripDraft] = useState({ name: "", startDate: today, endDate: today, members: ["You", ""], budget: "" });
  const [draft, setDraft] = useState<ExpenseDraft | null>(null);
  const [datePicker, setDatePicker] = useState<"start" | "end" | "expense" | null>(null);
  const [message, setMessage] = useState("");

  const format = (value: number) => money.format(value);

  function openNewTrip() {
    setTripDraft({ name: "", startDate: today, endDate: today, members: ["You", ""], budget: "" });
    setMessage("");
    setSheet("new");
  }

  function openEditTrip(current: Trip) {
    setTripDraft({ name: current.name, startDate: current.startDate, endDate: current.endDate, members: [...current.members], budget: current.budget ? String(current.budget) : "" });
    setMessage("");
    setSheet("edit");
  }

  function saveTrip(event: FormEvent) {
    event.preventDefault();
    const name = tripDraft.name.trim().slice(0, 40);
    const editing = sheet === "edit" && trip;
    const lockedCount = editing ? trip.members.length : 1;
    const members = tripDraft.members.map((item, index) => (index === 0 ? "You" : item.trim().slice(0, 24))).filter((item, index) => index < lockedCount || item);
    if (!name) { setMessage("Give the trip a name."); return; }
    if (members.some((item) => !item)) { setMessage("Every person needs a name."); return; }
    if (new Set(members.map((item) => item.toLocaleLowerCase())).size !== members.length) { setMessage("Two people have the same name."); return; }
    if (tripDraft.endDate < tripDraft.startDate) { setMessage("The trip cannot end before it starts."); return; }
    const budget = Number(tripDraft.budget) > 0 ? Number(tripDraft.budget) : 0;
    if (editing) {
      const grow = (values: number[], mode: SplitMode) => [...values, ...Array.from({ length: members.length - values.length }, () => (mode === "equal" ? 0 : 0))];
      const next = { ...trip, name, startDate: tripDraft.startDate, endDate: tripDraft.endDate, members, budget, expenses: trip.expenses.map((item) => ({ ...item, values: grow(item.values, item.mode) })) };
      setTrips((current) => current.map((item) => (item.id === trip.id ? next : item)));
      next.expenses.forEach((item) => onTripExpense(next, item.id, item));
    } else {
      const created: Trip = { id: newId(), name, startDate: tripDraft.startDate, endDate: tripDraft.endDate, members, budget, expenses: [], payments: [], createdAt: new Date().toISOString() };
      setTrips((current) => [created, ...current]);
      setDetailId(created.id);
    }
    setSheet(null);
  }

  function deleteTrip(current: Trip) {
    if (!window.confirm(`Delete ${current.name}? Its expenses are removed from your monthly spending too. This cannot be undone.`)) return;
    onTripRemoved(current);
    setTrips((list) => list.filter((item) => item.id !== current.id));
    setDetailId(null);
  }

  function openExpense(current: Trip, expense?: TripExpense) {
    setDraft(expense
      ? { id: expense.id, title: expense.title, amount: String(expense.amount), paidBy: expense.paidBy, mode: expense.mode, values: expense.values.map(String), date: expense.date, category: expense.category }
      : { id: null, title: "", amount: "", paidBy: 0, mode: "equal", values: current.members.map(() => "1"), date: today >= current.startDate && today <= current.endDate ? today : current.startDate, category: categories.find((item) => item.name === "Food")?.name ?? categories[0]?.name ?? "Other" });
    setMessage("");
    setSheet("expense");
  }

  function changeMode(mode: SplitMode, members: string[]) {
    if (!draft) return;
    const amount = Number(draft.amount) || 0;
    const count = members.length;
    const values = mode === "equal" ? members.map(() => "1")
      : mode === "percent" ? members.map((_, index) => String(index === 0 ? 100 - Math.floor(100 / count) * (count - 1) : Math.floor(100 / count)))
      : mode === "shares" ? members.map(() => "1")
      : expenseShares({ amount, mode: "equal", values: members.map(() => 1) }, count).map(String);
    setDraft({ ...draft, mode, values });
  }

  function saveExpense(event: FormEvent, current: Trip) {
    event.preventDefault();
    if (!draft) return;
    const expense: TripExpense = {
      id: draft.id ?? newId(),
      title: draft.title.trim().slice(0, 60) || draft.category,
      amount: Math.round(Number(draft.amount) * 100) / 100,
      paidBy: draft.paidBy,
      mode: draft.mode,
      values: current.members.map((_, index) => Math.max(Number(draft.values[index]) || 0, 0)),
      date: draft.date,
      category: draft.category,
    };
    const problem = splitProblem(expense, current.members.length);
    if (problem) { setMessage(problem); return; }
    const next = { ...current, expenses: draft.id ? current.expenses.map((item) => (item.id === draft.id ? expense : item)) : [...current.expenses, expense] };
    setTrips((list) => list.map((item) => (item.id === current.id ? next : item)));
    onTripExpense(next, expense.id, expense);
    setSheet(null);
  }

  function removeExpense(current: Trip, id: string) {
    const expense = current.expenses.find((item) => item.id === id);
    if (!expense || !window.confirm(`Delete ${expense.title} for ${format(expense.amount)}?`)) return;
    const next = { ...current, expenses: current.expenses.filter((item) => item.id !== id) };
    setTrips((list) => list.map((item) => (item.id === current.id ? next : item)));
    onTripExpense(next, id, null);
    setSheet(null);
  }

  function markPaid(current: Trip, from: number, to: number, amount: number) {
    if (!window.confirm(`Record that ${current.members[from]} paid ${current.members[to]} ${format(amount)}?`)) return;
    setTrips((list) => list.map((item) => (item.id === current.id ? { ...item, payments: [...item.payments, { id: newId(), from, to, amount, date: today }] } : item)));
  }

  function undoLastPayment(current: Trip) {
    setTrips((list) => list.map((item) => (item.id === current.id ? { ...item, payments: item.payments.slice(0, -1) } : item)));
  }

  const you = ownerName && ownerName !== "Expense Studio" ? ownerName : "me";

  // ----- Sheets -----
  const tripSheet = (sheet === "new" || sheet === "edit") && (
    <div className="choice-backdrop" role="presentation" onMouseDown={() => setSheet(null)}>
      <form className="choice-sheet trip-form" role="dialog" aria-modal="true" aria-labelledby="trip-form-title" onSubmit={saveTrip} onMouseDown={(event) => event.stopPropagation()}>
        <span className="sheet-handle" aria-hidden="true" />
        <div className="choice-heading"><h2 id="trip-form-title">{sheet === "edit" ? "Edit trip" : "New trip"}</h2><button type="button" onClick={() => setSheet(null)} aria-label="Close"><Icon name="close" /></button></div>
        <label className="field"><span>Trip name</span><input value={tripDraft.name} onChange={(event) => setTripDraft({ ...tripDraft, name: event.target.value })} maxLength={40} placeholder="Goa with friends" autoFocus required /></label>
        <div className="field-pair">
          <div className="field"><span>Starts</span><button type="button" className="pill-field" onClick={() => setDatePicker("start")}><Icon name="calendar" />{dayLabel(tripDraft.startDate)}</button></div>
          <div className="field"><span>Ends</span><button type="button" className="pill-field" onClick={() => setDatePicker("end")}><Icon name="calendar" />{dayLabel(tripDraft.endDate)}</button></div>
        </div>
        <div className="field">
          <span>People on the trip</span>
          <div className="member-inputs">
            {tripDraft.members.map((name, index) => (
              <div key={index} className="member-input">
                <Avatar name={index === 0 ? "Y" : name || "?"} index={index} size={30} />
                {index === 0 ? <strong>You</strong> : <input value={name} onChange={(event) => setTripDraft({ ...tripDraft, members: tripDraft.members.map((item, position) => (position === index ? event.target.value : item)) })} maxLength={24} placeholder="Friend's name" aria-label={`Person ${index + 1} name`} autoFocus={index > 1 && index === tripDraft.members.length - 1 && name === ""} />}
                {index > 0 && !(sheet === "edit" && trip && index < trip.members.length) && <button type="button" onClick={() => setTripDraft({ ...tripDraft, members: tripDraft.members.filter((_, position) => position !== index) })} aria-label="Remove person"><Icon name="close" /></button>}
              </div>
            ))}
          </div>
          {tripDraft.members.length < 20 && <button type="button" className="dashed-button" onClick={() => setTripDraft({ ...tripDraft, members: [...tripDraft.members, ""] })}><Icon name="plus" />Add a person</button>}
          <small>Friends do not need the app. Leave just yourself for a personal trip.</small>
        </div>
        <label className="field"><span>Budget (optional)</span><input value={tripDraft.budget} onChange={(event) => setTripDraft({ ...tripDraft, budget: event.target.value })} type="number" min="0" inputMode="decimal" placeholder="0" /></label>
        {message && <p className="plan-error" role="alert">{message}</p>}
        <button className="primary-button" type="submit">{sheet === "edit" ? "Save trip" : "Create trip"}</button>
        {sheet === "edit" && trip && <button className="secondary-button destructive-button" type="button" onClick={() => deleteTrip(trip)}>Delete trip</button>}
      </form>
    </div>
  );

  const expenseSheet = sheet === "expense" && trip && draft && (() => {
    const amount = Number(draft.amount) || 0;
    const numeric = trip.members.map((_, index) => Number(draft.values[index]) || 0);
    const shares = expenseShares({ amount, mode: draft.mode, values: numeric }, trip.members.length);
    const live = amount > 0 ? splitProblem({ amount, mode: draft.mode, values: numeric }, trip.members.length) : "";
    return (
      <div className="choice-backdrop" role="presentation" onMouseDown={() => setSheet(null)}>
        <form className="choice-sheet trip-expense-sheet" role="dialog" aria-modal="true" aria-labelledby="trip-expense-title" onSubmit={(event) => saveExpense(event, trip)} onMouseDown={(event) => event.stopPropagation()}>
          <span className="sheet-handle" aria-hidden="true" />
          <div className="choice-heading"><div><h2 id="trip-expense-title">{draft.id ? "Edit trip expense" : "Add trip expense"}</h2><small>{trip.name}</small></div><button type="button" onClick={() => setSheet(null)} aria-label="Close"><Icon name="close" /></button></div>
          <div className="entry-card">
            <span className="entry-card-glow" aria-hidden="true" /><span className="entry-card-ring" aria-hidden="true" />
            <label className="entry-card-amount"><span className="visually-hidden">Amount</span><span>{money.formatToParts(0).find((part) => part.type === "currency")?.value}</span><input value={draft.amount} onChange={(event) => setDraft({ ...draft, amount: event.target.value })} type="number" min="0" step="0.01" inputMode="decimal" placeholder="0" required autoFocus={!draft.id} /></label>
            <input className="entry-card-note" value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} maxLength={60} placeholder="What was it for?" aria-label="What was it for" />
          </div>
          <div className="field"><span>Paid by</span>
            <div className="chip-row">{trip.members.map((name, index) => <button key={name} type="button" className={draft.paidBy === index ? "person-chip selected" : "person-chip"} onClick={() => setDraft({ ...draft, paidBy: index })} aria-pressed={draft.paidBy === index}><Avatar name={name} index={index} size={26} />{name}</button>)}</div>
          </div>
          {trip.members.length > 1 && <div className="field"><span>Split</span>
            <div className="segmented" role="group" aria-label="How to split">{(["equal", "exact", "percent", "shares"] as SplitMode[]).map((mode) => <button key={mode} type="button" className={draft.mode === mode ? "active" : ""} onClick={() => changeMode(mode, trip.members)}>{mode === "equal" ? "Equally" : mode === "exact" ? "Exact" : mode === "percent" ? "Percent" : "Shares"}</button>)}</div>
            <div className="split-rows">
              {trip.members.map((name, index) => (
                <div className="split-row" key={name}>
                  {draft.mode === "equal"
                    ? <label className="split-check"><input type="checkbox" checked={numeric[index] > 0} onChange={(event) => setDraft({ ...draft, values: draft.values.map((value, position) => (position === index ? (event.target.checked ? "1" : "0") : value)) })} /><span className="visually-hidden">Include {name}</span></label>
                    : null}
                  <Avatar name={name} index={index} size={28} />
                  <span className="split-name">{name}</span>
                  {draft.mode !== "equal" && <span className="split-input"><input value={draft.values[index] ?? ""} onChange={(event) => setDraft({ ...draft, values: draft.values.map((value, position) => (position === index ? event.target.value : value)) })} type="number" min="0" step={draft.mode === "exact" ? "0.01" : "1"} inputMode="decimal" aria-label={`${name} ${draft.mode}`} />{draft.mode === "percent" ? "%" : draft.mode === "shares" ? "×" : ""}</span>}
                  <strong>{format(shares[index] ?? 0)}</strong>
                </div>
              ))}
            </div>
          </div>}
          <div className="field"><span>Category</span>
            <div className="chip-row">{categories.map((item) => <button key={item.name} type="button" className={draft.category === item.name ? "cat-chip selected" : "cat-chip"} onClick={() => setDraft({ ...draft, category: item.name })} aria-pressed={draft.category === item.name}><CategoryIcon name={item.name} />{item.name}</button>)}</div>
          </div>
          <div className="field"><span>Date</span><button type="button" className="pill-field" onClick={() => setDatePicker("expense")}><Icon name="calendar" />{dayLabel(draft.date)}</button></div>
          {(shares[0] ?? 0) > 0 && <p className="hint-line"><Icon name="alert" />Your {format(shares[0])} share also counts in {draft.category} for {new Intl.DateTimeFormat("en-IN", { month: "long" }).format(new Date(`${draft.date}T12:00:00`))}.</p>}
          {(message || live) && <p className="plan-error" role="alert">{message || live}</p>}
          <button className="primary-button" type="submit">{draft.id ? "Save changes" : "Save trip expense"}</button>
          {draft.id && <button type="button" className="secondary-button destructive-button" onClick={() => removeExpense(trip, draft.id!)}>Delete this expense</button>}
        </form>
      </div>
    );
  })();

  const calendar = datePicker && (
    <DatePickerSheet
      title={datePicker === "start" ? "Trip starts" : datePicker === "end" ? "Trip ends" : "Expense date"}
      value={datePicker === "start" ? tripDraft.startDate : datePicker === "end" ? tripDraft.endDate : draft?.date ?? today}
      min={datePicker === "end" ? tripDraft.startDate : undefined}
      today={today}
      onClose={() => setDatePicker(null)}
      onPick={(value) => {
        if (datePicker === "start") setTripDraft((current) => ({ ...current, startDate: value, endDate: current.endDate < value ? value : current.endDate }));
        else if (datePicker === "end") setTripDraft((current) => ({ ...current, endDate: value }));
        else setDraft((current) => (current ? { ...current, date: value } : current));
        setDatePicker(null);
      }}
    />
  );

  // ----- Trip details -----
  if (trip) {
    const { net, paid, share: shareOf } = tripBalances(trip);
    const total = tripTotal(trip);
    const settlements = settleUp(net);
    const mine = net[0];
    const expenses = [...trip.expenses].sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
    return (
      <section className="trip-view" aria-labelledby="trip-title">
        <div className="trip-head">
          <button type="button" className="icon-button" onClick={() => setDetailId(null)} aria-label="Back to trips"><Icon name="chevronLeft" /></button>
          <div><h2 id="trip-title">{trip.name}</h2><span>{rangeLabel(trip)}, {peopleLabel(trip.members.length)}</span></div>
          <button type="button" className="icon-button" onClick={() => share(tripSummaryText(trip, format))} aria-label="Share summary"><Icon name="share" /></button>
          <button type="button" className="icon-button" onClick={() => openEditTrip(trip)} aria-label="Edit trip"><Icon name="edit" /></button>
        </div>
        <article className="money-card">
          <span className="money-card-ring" aria-hidden="true" />
          <span className="card-label">Trip total</span>
          <strong className="card-figure">{format(total)}</strong>
          {trip.budget > 0 && <>
            <div className="card-track" role="progressbar" aria-label="Budget used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(Math.min((total / trip.budget) * 100, 100))}><span style={{ width: `${Math.min((total / trip.budget) * 100, 100)}%` }} /></div>
            <span className="card-label">{total > trip.budget ? `${format(total - trip.budget)} over the ${format(trip.budget)} budget` : `${format(trip.budget - total)} left of ${format(trip.budget)}`}</span>
          </>}
          <div className="card-stats">
            <span><small>You paid</small><strong>{format(paid[0])}</strong></span>
            <span><small>Your share</small><strong>{format(shareOf[0])}</strong></span>
            {trip.members.length > 1 && <span><small>{mine >= 0 ? "You get back" : "You owe"}</small><strong className={mine > 0 ? "positive" : ""}>{format(Math.abs(mine))}</strong></span>}
          </div>
        </article>

        {trip.members.length > 1 && <section className="plain-section">
          <div className="section-row"><h3>Who owes whom</h3><span>{settlements.length ? "Fewest payments" : "All settled"}</span></div>
          {settlements.length ? settlements.map((item) => (
            <div className="list-row" key={`${item.from}-${item.to}`}>
              <Avatar name={trip.members[item.from]} index={item.from} size={36} />
              <p>{item.to === 0 ? `${trip.members[item.from]} owes you` : item.from === 0 ? `You owe ${trip.members[item.to]}` : `${trip.members[item.from]} owes ${trip.members[item.to]}`} <strong className={item.to === 0 ? "positive" : ""}>{format(item.amount)}</strong></p>
              {item.to === 0 && <button type="button" className="small-button" onClick={() => share(`Hi ${trip.members[item.from]}, for ${trip.name} you owe ${you} ${format(item.amount)}. Sent from Expense Studio.`)}>Remind</button>}
              <button type="button" className="small-button" onClick={() => markPaid(trip, item.from, item.to, item.amount)}>Mark paid</button>
            </div>
          )) : <p className="muted-line">{trip.expenses.length ? "Nobody owes anything." : "Add the first expense to see who owes whom."}</p>}
          {trip.payments.length > 0 && <button type="button" className="text-button" onClick={() => undoLastPayment(trip)}>Undo last payment ({trip.members[trip.payments.at(-1)!.from]} paid {format(trip.payments.at(-1)!.amount)})</button>}
        </section>}

        <section className="plain-section">
          <div className="section-row"><h3>Expenses</h3><span>{trip.expenses.length} {trip.expenses.length === 1 ? "expense" : "expenses"}</span></div>
          {expenses.length ? expenses.map((item) => {
            return (
              <button type="button" className="list-row list-row-button" key={item.id} onClick={() => openExpense(trip, item)}>
                <span className="row-tile" aria-hidden="true"><CategoryIcon name={item.category} /></span>
                <span className="row-copy"><strong>{item.title}</strong><small>{item.paidBy === 0 ? "You" : trip.members[item.paidBy]} paid{trip.members.length > 1 ? `, ${item.mode === "equal" ? `split ${item.values.filter((value) => value > 0).length} ways` : `split by ${item.mode}`}` : ""} · {dayLabel(item.date)}</small></span>
                <strong className="row-amount">{format(item.amount)}</strong>
              </button>
            );
          }) : <p className="muted-line">No expenses yet.</p>}
        </section>
        <button type="button" className="primary-button sticky-action" onClick={() => openExpense(trip)}><Icon name="plus" />Add trip expense</button>
        {tripSheet}{expenseSheet}{calendar}
      </section>
    );
  }

  // ----- Trip list -----
  const current = trips.filter((item) => item.endDate >= today).sort((a, b) => a.startDate.localeCompare(b.startDate));
  const past = trips.filter((item) => item.endDate < today).sort((a, b) => b.endDate.localeCompare(a.endDate));
  return (
    <section className="trips-view" aria-label="Trips">
      <header className="page-head page-head-menu">{menuButton}<h1>Trips</h1><button type="button" className="tint-button" onClick={openNewTrip}><Icon name="plus" />New trip</button></header>
      {current.map((item) => {
        const { net, share: shareOf } = tripBalances(item);
        const total = tripTotal(item);
        return (
          <div key={item.id} className="trip-card-wrap">
          <p className="list-label">{item.startDate > today ? "Coming up" : "On now"}</p>
          <button type="button" className="money-card trip-card" onClick={() => setDetailId(item.id)}>
            <span className="money-card-ring" aria-hidden="true" />
            <span className="trip-card-top">
              <span><span className="trip-card-name">{item.name}</span><span className="card-label">{rangeLabel(item)}, {peopleLabel(item.members.length)}</span></span>
              <span className="avatar-stack">{item.members.slice(0, 5).map((name, index) => <Avatar key={name} name={name} index={index} size={30} />)}</span>
            </span>
            <span className="trip-card-total"><strong className="card-figure">{format(total)}</strong>{item.budget > 0 && <span className="card-label">of {format(item.budget)} budget</span>}</span>
            {item.budget > 0 && <span className="card-track"><span style={{ width: `${Math.min((total / item.budget) * 100, 100)}%` }} /></span>}
            <span className="trip-card-foot"><span className="card-label">Your share {format(shareOf[0])}</span>{item.members.length > 1 && <span className={net[0] > 0 ? "positive" : ""}>{net[0] > 0 ? `You get back ${format(net[0])}` : net[0] < 0 ? `You owe ${format(-net[0])}` : "Settled"}</span>}</span>
          </button>
          </div>
        );
      })}
      {past.length > 0 && <section className="plain-section">
        <p className="list-label">Past trips</p>
        {past.map((item) => {
          const { net } = tripBalances(item);
          const open = settleUp(net).length > 0;
          return (
            <button type="button" className="list-row list-row-button" key={item.id} onClick={() => setDetailId(item.id)}>
              <span className="row-tile" aria-hidden="true"><Icon name="navTrips" /></span>
              <span className="row-copy"><strong>{item.name}</strong><small>{new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric" }).format(new Date(`${item.startDate}T12:00:00`))}, {peopleLabel(item.members.length)}</small></span>
              <span className="row-end"><strong className="row-amount">{format(tripTotal(item))}</strong><small className={item.members.length === 1 ? "" : open ? "warning-text" : "positive"}>{item.members.length === 1 ? "Personal" : open ? "To settle" : "Settled"}</small></span>
            </button>
          );
        })}
      </section>}
      {trips.length === 0 && <div className="empty-state"><Icon name="navTrips" /><strong>No trips yet</strong><p>Create one for your next holiday or weekend away. Add who came along to split the bills.</p><button type="button" className="primary-button" onClick={openNewTrip}>Create a trip</button></div>}
      <p className="info-note"><Icon name="shield" />Trips stay on your phone. Friends don&apos;t need the app: share the summary with them on WhatsApp.</p>
      {tripSheet}{calendar}
    </section>
  );
}
