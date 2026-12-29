import { useState } from "react";
import { AlertTriangle, Check, Clock, Dumbbell, Droplets, Undo2, CalendarClock, SkipForward } from "lucide-react";
import {
  sessionsForDay, targetsFor, totalsFor, routineForDay, dinnerConflicts, missedLiftOffers,
  rapidLoss, phaseFor, formatTime, formatDate, toMinutes, fromMinutes, prescription,
} from "./logic";
import { Button, Card, Field, Progress, inputCls, numOrNull } from "./ui";
import { FoodEditor, WaterButtons } from "./FoodScreen";

export function useDay(ctx, date) {
  const { profile, days } = ctx;
  const day = days[date] || {};
  const sessions = sessionsForDay(profile, day, date);
  const targets = targetsFor(profile, sessions, date, day);
  const totals = totalsFor(day);
  return { day, sessions, targets, totals };
}

export function TargetSummary({ ctx, date }) {
  const { profile } = ctx;
  const { day, targets, totals } = useDay(ctx, date);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({});
  const lastPhase = [...(profile.phases || [])].sort((a, b) => a.end.localeCompare(b.end)).pop();
  const afterPlan = !targets.phase && lastPhase && date > lastPhase.end;

  return (
    <Card>
      <div className="flex items-center justify-between mb-3">
        <p className="text-xs font-bold text-stone-500 uppercase tracking-wider">
          {targets.phase ? targets.phase.name : "No phase"} · {targets.liftDay ? "Lift day" : "Non-lift day"}
        </p>
        <button className="text-xs text-stone-400 underline" onClick={() => {
          setForm({ calories: day.targets?.calories ?? "", protein: day.targets?.protein ?? "", water: day.targets?.water ?? "" });
          setEditing(!editing);
        }}>{editing ? "Close" : "Adjust this day"}</button>
      </div>
      <div className="space-y-3">
        <Progress label="Calories" value={totals.calories} target={targets.calories} />
        <Progress label="Protein" value={totals.protein} target={targets.protein} unit=" g" win={targets.proteinWin}
          note={[
            targets.proteinWin && totals.protein >= targets.proteinWin && totals.protein < targets.protein ? `Win: ${targets.proteinWin} g reached` : null,
            totals.unknownProtein ? "Some items have unknown protein" : null,
          ].filter(Boolean).join(" · ") || null} />
        <Progress label="Water" value={totals.water} target={targets.water} unit=" oz" />
      </div>
      {afterPlan && (
        <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-xl p-2.5 mt-3">
          Your plan ended {formatDate(lastPhase.end)}. Choose your next phase in Settings to set calorie targets.
        </p>
      )}
      {editing && (
        <div className="mt-3 pt-3 border-t border-stone-100">
          <p className="text-xs text-stone-500 mb-2">Targets for {formatDate(date)} only. Leave blank to use the plan.</p>
          <div className="grid grid-cols-3 gap-2">
            {[["calories", "Calories"], ["protein", "Protein (g)"], ["water", "Water (oz)"]].map(([k, label]) => (
              <Field key={k} label={label}>
                <input type="number" inputMode="numeric" className={inputCls} value={form[k]} onChange={(e) => setForm({ ...form, [k]: e.target.value })} />
              </Field>
            ))}
          </div>
          <Button small className="mt-2" onClick={async () => {
            await ctx.setDayTargets(date, { calories: numOrNull(form.calories), protein: numOrNull(form.protein), water: numOrNull(form.water) });
            setEditing(false);
          }}>Save</Button>
        </div>
      )}
    </Card>
  );
}

function MoveForm({ ctx, date, session, onDone }) {
  const [toDate, setToDate] = useState(date);
  const [toTime, setToTime] = useState(session.time || "");
  const [error, setError] = useState("");
  return (
    <div className="mt-2 p-3 bg-stone-50 rounded-xl space-y-2">
      <div className="grid grid-cols-2 gap-2">
        <Field label="Date"><input type="date" className={inputCls} min={ctx.minDate} value={toDate} onChange={(e) => setToDate(e.target.value)} /></Field>
        <Field label="Time (blank = flexible)"><input type="time" className={inputCls} value={toTime} onChange={(e) => setToTime(e.target.value)} /></Field>
      </div>
      {error && <p className="text-xs text-rose-600">{error}</p>}
      <div className="flex gap-2">
        <Button small onClick={async () => {
          if (!toDate || toDate < ctx.minDate) { setError("Pick a date on or after the start date."); return; }
          const err = await ctx.moveSession(ctx.profile, date, session, toDate, toTime);
          if (err) setError(err); else onDone();
        }}>Move</Button>
        <Button small variant="secondary" onClick={onDone}>Cancel</Button>
      </div>
    </div>
  );
}

function SessionRow({ ctx, date, session }) {
  const [moving, setMoving] = useState(false);
  const [undoError, setUndoError] = useState("");
  const done = !!ctx.days[date]?.lifts?.[session.id]?.completed;
  const end = session.time ? fromMinutes(toMinutes(session.time) + (Number(session.duration) || 0)) : null;
  const moved = session.originDate && session.originDate !== date;
  const rx = session.type === "lift" ? prescription(ctx.profile, session.originDate || date) : null;
  return (
    <div className={"border rounded-xl p-3 " + (session.skipped ? "bg-stone-50 border-stone-200 opacity-70" : session.type === "lift" ? "bg-blue-50 border-blue-100" : "bg-white border-stone-200")}>
      <div className="flex items-start gap-2">
        {session.type === "lift" ? <Dumbbell className="w-4 h-4 text-blue-600 mt-0.5" /> : <Clock className="w-4 h-4 text-stone-400 mt-0.5" />}
        <div className="flex-1 min-w-0">
          <p className={"text-sm font-bold text-slate-900 " + (session.skipped ? "line-through" : "")}>{session.name}</p>
          <p className="text-xs text-stone-500">
            {session.timeLabel || (session.time ? `${formatTime(session.time)}–${formatTime(end)}` : "Flexible time")}
            {session.c2 ? " · C2" : ""}{session.recovery ? " · recovery" : ""}
            {rx ? ` · ${rx.sets} sets, ${rx.effort}` : ""}
          </p>
          {moved && <p className="text-xs text-blue-700">Moved from {formatDate(session.originDate)}</p>}
        </div>
        {done && <span className="text-xs font-bold text-emerald-600 flex items-center gap-1"><Check className="w-3.5 h-3.5" />Done</span>}
      </div>
      <div className="flex flex-wrap gap-1.5 mt-2">
        {session.type === "lift" && !session.skipped && <Button small onClick={() => ctx.openLift(session.id)}>{done ? "View lift" : "Log lift"}</Button>}
        {!done && <Button small variant="secondary" onClick={() => setMoving(!moving)}><CalendarClock className="w-3 h-3" />Move</Button>}
        {!done && <Button small variant="secondary" onClick={() => ctx.setSession(date, session.id, { skipped: !session.skipped })}>
          {session.skipped ? <><Undo2 className="w-3 h-3" />Unskip</> : <><SkipForward className="w-3 h-3" />Skip</>}
        </Button>}
        {moved && session.id.includes("@") && !done && <Button small variant="soft" onClick={async () => setUndoError(await ctx.restoreSession(date, session) || "")}>Undo move</Button>}
      </div>
      {undoError && <p className="text-xs text-rose-600 mt-1">{undoError}</p>}
      {moving && <MoveForm ctx={ctx} date={date} session={session} onDone={() => setMoving(false)} />}
    </div>
  );
}

export function RoutineRow({ ctx, date, item, logged, skipped }) {
  const [editing, setEditing] = useState(false);
  const [dinnerEdit, setDinnerEdit] = useState(false);
  const [dinnerTime, setDinnerTime] = useState(item.plannedTime || "");
  const planned = `${item.calories ?? "?"} cal · ${item.protein ?? "?"} g`;
  return (
    <div className={"border rounded-xl p-3 " + (logged ? "bg-emerald-50 border-emerald-100" : skipped ? "bg-stone-50 border-stone-200 opacity-70" : "bg-white border-stone-200")}>
      <div className="flex items-start gap-2">
        <div className="flex-1 min-w-0">
          <p className={"text-sm font-bold text-slate-900 " + (skipped ? "line-through" : "")}>{logged ? logged.name : item.name}</p>
          <p className="text-xs text-stone-500">
            {logged ? `Logged: ${logged.calories ?? "?"} cal · ${logged.protein ?? "?"} g` : `Planned: ${planned}`}
            {item.note ? ` · ${item.note}` : ""}
          </p>
        </div>
        {!logged && !skipped && <Button small variant="success" onClick={() => ctx.logFood(date, {
          name: item.name, calories: item.calories ?? null, protein: item.protein ?? null, routineId: item.id, time: item.plannedTime || null,
        })}><Check className="w-3 h-3" />Log</Button>}
      </div>
      <div className="flex flex-wrap gap-1.5 mt-2">
        {logged && <Button small variant="secondary" onClick={() => setEditing(!editing)}>Edit</Button>}
        {logged && <Button small variant="soft" onClick={() => ctx.removeFood(date, logged.id)}>Undo</Button>}
        {!logged && <Button small variant="secondary" onClick={() => ctx.setRoutineSkip(date, item.id, !skipped)}>{skipped ? "Unskip" : "Skip"}</Button>}
        {item.isDinner && <Button small variant="secondary" onClick={() => setDinnerEdit(!dinnerEdit)}>Change time today</Button>}
      </div>
      {editing && logged && <FoodEditor entry={logged} onSave={async (patch) => { await ctx.updateFood(date, logged.id, patch); setEditing(false); }} onCancel={() => setEditing(false)} />}
      {dinnerEdit && (
        <div className="mt-2 flex items-end gap-2">
          <Field label="Dinner time on this day" className="flex-1"><input type="time" className={inputCls} value={dinnerTime} onChange={(e) => setDinnerTime(e.target.value)} /></Field>
          <Button small onClick={async () => { await ctx.setDinnerTime(date, dinnerTime); setDinnerEdit(false); }}>Save</Button>
          <Button small variant="soft" onClick={async () => { await ctx.setDinnerTime(date, null); setDinnerEdit(false); }}>Reset</Button>
        </div>
      )}
    </div>
  );
}

function FoodRow({ ctx, date, entry }) {
  const [editing, setEditing] = useState(false);
  return (
    <div className="border rounded-xl p-3 bg-emerald-50 border-emerald-100">
      <div className="flex items-start gap-2">
        <div className="flex-1">
          <p className="text-sm font-bold text-slate-900">{entry.name}</p>
          <p className="text-xs text-stone-500">{entry.calories ?? "?"} cal · {entry.protein ?? "?"} g</p>
        </div>
        <Button small variant="secondary" onClick={() => setEditing(!editing)}>Edit</Button>
      </div>
      {editing && <FoodEditor entry={entry} withTime onDelete={() => ctx.removeFood(date, entry.id)}
        onSave={async (patch) => { await ctx.updateFood(date, entry.id, patch); setEditing(false); }} onCancel={() => setEditing(false)} />}
    </div>
  );
}

function Alerts({ ctx, date }) {
  const { profile, days, today } = ctx;
  const { day, sessions } = useDay(ctx, date);
  const alerts = [];
  for (const s of dinnerConflicts(profile, day, sessions)) {
    alerts.push(<p key={"d" + s.id}>{s.name} overlaps dinner. Move the workout or change dinner's time for this day.</p>);
  }
  const phase = phaseFor(profile, date);
  if (phase?.trimPrompt && !profile.prompts?.[`trim-${phase.id}`] && date >= phase.start) {
    alerts.push(
      <div key="trim">
        <p className="font-bold">{phase.name} starts {formatDate(phase.start)}.</p>
        <p>Trim lunch, dinner and dessert to fit {phase.liftCalories} / {phase.otherCalories} calories. Keep protein the same.</p>
        <div className="flex gap-2 mt-2">
          <Button small onClick={() => ctx.goTo("settings")}>Edit meals</Button>
          <Button small variant="secondary" onClick={() => ctx.saveProfile({ prompts: { [`trim-${phase.id}`]: true } })}>Done</Button>
        </div>
      </div>,
    );
  }
  if (date === today && rapidLoss(days, today, profile.lossAlert?.lbPerWeek ?? 1.5, profile.lossAlert?.weeks ?? 2)) {
    alerts.push(<p key="loss">Your weekly average has dropped more than {profile.lossAlert?.lbPerWeek ?? 1.5} lb a week for {profile.lossAlert?.weeks ?? 2} weeks. Consider eating more, and check in with your prescriber.</p>);
  }
  if (date === today) {
    for (const offer of missedLiftOffers(profile, days, today)) {
      alerts.push(
        <div key={"m" + offer.session.id}>
          <p>Missed {offer.session.name} on {formatDate(offer.date)}. {offer.note || ""}</p>
          <div className="flex gap-2 mt-2">
            <Button small onClick={() => ctx.moveSession(profile, offer.date, offer.session, offer.toDate, offer.toTime)}>
              Move to {formatDate(offer.toDate)}{offer.toTime ? ` ${formatTime(offer.toTime)}` : ""}
            </Button>
            {offer.canSkip && <Button small variant="secondary" onClick={() => ctx.setSession(offer.date, offer.session.id, { skipped: true })}>Skip it</Button>}
          </div>
        </div>,
      );
    }
  }
  if (!alerts.length) return null;
  return (
    <div className="bg-amber-50 border border-amber-200 rounded-2xl p-3.5 space-y-3 text-xs text-amber-800">
      <AlertTriangle className="w-4 h-4 text-amber-600" />
      {alerts}
    </div>
  );
}

export default function TodayScreen({ ctx }) {
  const { profile, date } = ctx;
  const { day, sessions } = useDay(ctx, date);
  const routine = routineForDay(profile, day, date, sessions);
  const food = day.food || [];
  const skips = day.routineSkips || {};
  const items = [
    ...sessions.map((s) => ({ key: "s" + s.id, time: s.time, node: <SessionRow ctx={ctx} date={date} session={s} /> })),
    ...routine.map((r) => {
      const logged = food.find((f) => f.routineId === r.id);
      return { key: "r" + r.id, time: logged?.time || r.plannedTime, node: <RoutineRow ctx={ctx} date={date} item={r} logged={logged} skipped={!!skips[r.id]} /> };
    }),
    ...food.filter((f) => !f.routineId || !routine.some((r) => r.id === f.routineId))
      .map((f) => ({ key: "f" + f.id, time: f.time, node: <FoodRow ctx={ctx} date={date} entry={f} /> })),
  ];
  const timed = items.filter((i) => i.time).sort((a, b) => a.time.localeCompare(b.time));
  const untimed = items.filter((i) => !i.time);

  return (
    <div className="space-y-4">
      <TargetSummary ctx={ctx} date={date} />
      <Alerts ctx={ctx} date={date} />
      <Card title="Water" icon={Droplets}><WaterButtons ctx={ctx} date={date} /></Card>
      <div className="space-y-2">
        {timed.map((i) => (
          <div key={i.key} className="flex gap-2">
            <span className="w-16 flex-shrink-0 text-xs font-bold text-stone-400 pt-3 text-right">{formatTime(i.time)}</span>
            <div className="flex-1 min-w-0">{i.node}</div>
          </div>
        ))}
      </div>
      {untimed.length > 0 && (
        <div>
          <p className="text-xs font-bold text-stone-400 uppercase tracking-widest mb-2">Any time</p>
          <div className="space-y-2">{untimed.map((i) => <div key={i.key}>{i.node}</div>)}</div>
        </div>
      )}
      {!items.length && <p className="text-sm text-stone-400 text-center">Nothing planned for this day.</p>}
    </div>
  );
}
