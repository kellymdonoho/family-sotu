import { useState } from "react";
import { Scale, Target, TrendingUp, Dumbbell, Beef } from "lucide-react";
import { formatDate, mondayOf, proteinHitDays, strengthHistory, todayKey, weeklyAverages, daysBetween, addDays, totalsFor } from "./logic";
import { Button, Card, Field, inputCls, numOrNull } from "./ui";

function Sparkline({ values, color = "#0f172a" }) {
  if (values.length < 2) return null;
  const min = Math.min(...values), max = Math.max(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 100},${30 - ((v - min) / span) * 26 - 2}`).join(" ");
  return <svg viewBox="0 0 100 30" className="w-full h-10" preserveAspectRatio="none"><polyline points={pts} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" /></svg>;
}

function WeeklyTable({ rows, unit, decimals = 1 }) {
  if (!rows.length) return <p className="text-xs text-stone-400">No entries yet.</p>;
  return (
    <div className="space-y-1">
      {rows.slice(-8).reverse().map((r, i, arr) => {
        const prev = arr[i + 1];
        const change = prev ? r.average - prev.average : null;
        return (
          <div key={r.week} className="flex items-center text-sm">
            <span className="flex-1 text-stone-500 text-xs">Week of {formatDate(r.week, { month: "short", day: "numeric" })}</span>
            <span className="font-bold text-slate-900 w-20 text-right">{r.average.toFixed(decimals)} {unit}</span>
            <span className={"w-16 text-right text-xs " + (change === null ? "text-stone-300" : change < 0 ? "text-emerald-600" : "text-stone-500")}>
              {change === null ? "" : `${change > 0 ? "+" : ""}${change.toFixed(decimals)}`}
            </span>
            <span className="w-10 text-right text-[10px] text-stone-400">{r.count}×</span>
          </div>
        );
      })}
    </div>
  );
}

export default function ProgressScreen({ ctx }) {
  const { profile, days, today, minDate } = ctx;
  const [date, setDate] = useState(today);
  const entry = days[date] || {};
  const [form, setForm] = useState({ weight: entry.weight ?? "", waist: entry.waist ?? "" });
  const [saved, setSaved] = useState(false);
  const [showDaily, setShowDaily] = useState(false);
  const weightWeeks = weeklyAverages(days, "weight");
  const waistWeeks = weeklyAverages(days, "waist");
  const protein = proteinHitDays(profile, days, today);
  const thisMonday = mondayOf(today);
  const weekDays = Array.from({ length: 7 }, (_, i) => addDays(thisMonday, i)).filter((d) => d <= today);
  const exercises = Object.values(profile.workouts || {}).flatMap((w) => w.exercises || []);
  const uniqueExercises = exercises.filter((e, i) => exercises.findIndex((x) => x.id === e.id) === i);
  const goal = profile.goal || {};
  const weeksLeft = goal.date ? Math.max(0, Math.ceil(daysBetween(today, goal.date) / 7)) : null;
  const latestAvg = weightWeeks[weightWeeks.length - 1];

  return (
    <div className="space-y-4">
      {(goal.text || goal.date) && (
        <Card title="Goal" icon={Target}>
          <p className="text-sm font-semibold text-slate-900">{goal.text}</p>
          <p className="text-xs text-stone-500">
            {goal.date ? `By ${formatDate(goal.date, { month: "long", day: "numeric", year: "numeric" })}` : ""}
            {weeksLeft !== null ? ` · ${weeksLeft} weeks to go` : ""}
            {latestAvg ? ` · latest weekly average ${latestAvg.average.toFixed(1)} lb` : ""}
          </p>
        </Card>
      )}

      <Card title="Log weight and waist" icon={Scale}>
        <div className="grid grid-cols-3 gap-2 items-end">
          <Field label="Date"><input type="date" className={inputCls} min={minDate} value={date} onChange={(e) => {
            const d = e.target.value; if (!d || d < minDate) return;
            setDate(d); setForm({ weight: days[d]?.weight ?? "", waist: days[d]?.waist ?? "" }); setSaved(false);
          }} /></Field>
          <Field label="Weight (lb)"><input type="number" inputMode="decimal" className={inputCls} value={form.weight} onChange={(e) => { setForm({ ...form, weight: e.target.value }); setSaved(false); }} /></Field>
          <Field label="Waist (in)"><input type="number" inputMode="decimal" className={inputCls} value={form.waist} onChange={(e) => { setForm({ ...form, waist: e.target.value }); setSaved(false); }} /></Field>
        </div>
        <Button small className="mt-2" onClick={async () => {
          await ctx.saveDay(date, { weight: numOrNull(form.weight), waist: numOrNull(form.waist) });
          setSaved(true);
        }}>{saved ? "Saved" : "Save"}</Button>
        <p className="text-xs text-stone-400 mt-2">Daily weight bounces around. Watch the weekly averages below.</p>
      </Card>

      <Card title="Weekly average weight" icon={TrendingUp}>
        <Sparkline values={weightWeeks.map((w) => w.average)} />
        <WeeklyTable rows={weightWeeks} unit="lb" />
        <button className="text-xs text-stone-400 underline mt-2" onClick={() => setShowDaily(!showDaily)}>{showDaily ? "Hide" : "Show"} daily entries</button>
        {showDaily && (
          <div className="mt-2 grid grid-cols-2 gap-1 text-xs text-stone-500">
            {Object.keys(days).filter((d) => days[d]?.weight).sort().reverse().slice(0, 28).map((d) => (
              <span key={d}>{formatDate(d)}: {days[d].weight} lb{days[d].waist ? `, ${days[d].waist} in` : ""}</span>
            ))}
          </div>
        )}
      </Card>

      <Card title="Weekly average waist" icon={TrendingUp}>
        <Sparkline values={waistWeeks.map((w) => w.average)} color="#e11d48" />
        <WeeklyTable rows={waistWeeks} unit="in" />
      </Card>

      <Card title="Protein" icon={Beef}>
        <p className="text-sm text-slate-900"><span className="font-bold">{protein.hit}</span> of {protein.logged} logged days hit {profile.protein?.target} g; <span className="font-bold">{protein.win}</span> reached the {profile.protein?.win} g win.</p>
        <div className="flex gap-1 mt-3">
          {weekDays.map((d) => {
            const p = totalsFor(days[d]).protein;
            const has = (days[d]?.food || []).length > 0;
            const cls = !has ? "bg-stone-100 text-stone-400" : p >= (profile.protein?.target || Infinity) ? "bg-emerald-500 text-white" : p >= (profile.protein?.win || Infinity) ? "bg-emerald-200 text-emerald-800" : "bg-amber-100 text-amber-800";
            return <div key={d} className={"flex-1 rounded-lg py-1.5 text-center text-[11px] font-bold " + cls}>{formatDate(d, { weekday: "narrow" })}<br />{has ? Math.round(p) : "–"}</div>;
          })}
        </div>
        <p className="text-[11px] text-stone-400 mt-1">This week, Monday to Sunday.</p>
      </Card>

      <Card title="Strength by exercise" icon={Dumbbell}>
        <div className="space-y-3">
          {uniqueExercises.map((ex) => {
            const hist = strengthHistory(days, ex.id);
            if (!hist.length) return null;
            const latest = hist[hist.length - 1], first = hist[0];
            return (
              <div key={ex.id}>
                <div className="flex items-baseline justify-between">
                  <p className="text-sm font-semibold text-slate-900">{ex.name}</p>
                  <p className="text-xs text-stone-500">{hist.length} session{hist.length !== 1 ? "s" : ""}</p>
                </div>
                <p className="text-xs text-stone-500">
                  Latest {formatDate(latest.date)}: {latest.weight ? `${latest.weight} lb × ` : ""}{latest.reps} best set, {latest.totalReps} total reps
                  {hist.length > 1 ? ` · first: ${first.weight ? `${first.weight} lb × ` : ""}${first.reps}` : ""}
                </p>
                <Sparkline values={hist.map((h) => (h.weight || 1) * h.reps)} color="#2563eb" />
              </div>
            );
          })}
          {!uniqueExercises.some((ex) => strengthHistory(days, ex.id).length) && <p className="text-xs text-stone-400">Log a lift to see strength trends.</p>}
        </div>
      </Card>
    </div>
  );
}
