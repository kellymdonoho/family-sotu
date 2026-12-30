import { useState } from "react";
import { AlertTriangle, Check, ChefHat, Clock, LifeBuoy, MessageCircle, Sparkles, Sun, CalendarCheck } from "lucide-react";
import { newId, phaseFor, profileForDate, sessionsForDay } from "./logic";
import { askClaude } from "./ai";
import { freshLog } from "./LiftScreen";
import { Button, Card, inputCls } from "./ui";

const BUTTONS = [
  { kind: "today", label: "Today", icon: Sun },
  { kind: "dinner", label: "Dinner ideas", icon: ChefHat },
  { kind: "offtrack", label: "Off track", icon: LifeBuoy },
  { kind: "short", label: "Short on time", icon: Clock },
  { kind: "weekly", label: "Weekly review", icon: CalendarCheck },
];

const show = (v, unit = "") => (v === null || v === undefined ? "not logged" : `${v}${unit}`);

function Line({ label, children }) {
  return <div className="flex justify-between gap-3 text-xs"><span className="text-stone-500">{label}</span><span className="text-slate-900 font-semibold text-right">{children}</span></div>;
}

function FactsPanel({ facts }) {
  if (!facts) return null;
  const { today: t, week: w, remaining, now } = facts;
  return (
    <div className="mt-3 p-3 bg-stone-50 rounded-xl space-y-1">
      <p className="text-[11px] font-bold text-stone-500 uppercase tracking-wider mb-1">Numbers from your logs (calculated by the app)</p>
      {facts.dinners && <Line label="Dinner ideas">{facts.dinners} meals, 30 min or less, ~{facts.proteinPerServingGoal} g protein per serving</Line>}
      {facts.herDinnerCalories && <Line label="Your planned dinner">{facts.herDinnerCalories} cal</Line>}
      {t && <>
        <Line label="Day">{t.date}{t.phase ? ` · ${t.phase}` : ""} · {t.liftDay ? "lift day" : "non-lift day"}</Line>
        <Line label="Calories">{t.logged.calories} of {show(t.targets.calories)}</Line>
        <Line label="Protein">{t.logged.protein} of {show(t.targets.protein, " g")}{t.logged.unknownProtein ? " (some unknown)" : ""}</Line>
        <Line label="Water">{t.logged.water} of {show(t.targets.water, " oz")}</Line>
        {now && <Line label="Now">{now}</Line>}
        {remaining && <Line label="Left today">{show(remaining.calories, " cal")} · {show(remaining.protein, " g protein")}{remaining.water != null ? ` · ${remaining.water} oz water` : ""}</Line>}
        {t.lifts.map((l) => (
          <div key={l.sessionId} className="text-xs pt-1">
            <p className="font-semibold text-slate-900">{l.name} · {l.time} · {l.week}: {l.sets} sets, stop {l.effort}{l.done ? " · done" : ""}</p>
            <ul className="text-stone-600">{l.exercises.map((e) => <li key={e.id}>{e.name}: {e.load}, {e.reps}</li>)}</ul>
          </div>
        ))}
        {t.meals.length > 0 && (
          <ul className="text-xs text-stone-600 pt-1">
            {t.meals.map((m) => <li key={m.name}>{m.time} {m.name}: {m.calories ?? "?"} cal · {m.protein ?? "?"} g ({m.status})</li>)}
          </ul>
        )}
      </>}
      {w && <>
        <Line label="Week">{w.from} to {w.to}</Line>
        <Line label="Average weight">{show(w.averageWeight, " lb")} ({w.weighIns} weigh-ins){w.priorAverageWeight ? `, week before ${w.priorAverageWeight} lb` : ""}</Line>
        <Line label="Average waist">{show(w.averageWaist, " in")}{w.priorAverageWaist ? `, week before ${w.priorAverageWaist} in` : ""}</Line>
        <Line label="Protein target hit">{w.proteinDays.hit} of {w.proteinDays.daysWithFood} days with food logged</Line>
        <Line label="Lifts done">{w.lifts.done} of {w.lifts.planned}</Line>
        <Line label="Restaurant meals">{w.restaurantMeals}</Line>
        <Line label="Average calories">{show(w.averageCalories)}{w.averageCalorieTarget ? ` (target ${w.averageCalorieTarget})` : ""}</Line>
        {w.rapidLoss && <Line label="Loss warning">Losing faster than your warning setting</Line>}
      </>}
    </div>
  );
}

function describe(s, ctx) {
  if (s.type === "dayTargets") {
    return [s.calories != null && `Calories ${ctx.targets.calories ?? "not set"} → ${s.calories}`, s.protein != null && `Protein ${ctx.targets.protein ?? "not set"} g → ${s.protein} g`].filter(Boolean).join(" · ") + " (today only)";
  }
  if (s.type === "planFood") return `Adds to today's log: ${s.name}, ${s.calories} cal, ${s.protein} g${s.time ? ` at ${s.time}` : ""}`;
  if (s.type === "favorite") return `Saves favorite: ${s.name}, ${s.calories} cal, ${s.protein} g`;
  if (s.type === "shortLift") {
    const lift = ctx.lifts.find((l) => l.sessionId === s.sessionId);
    const names = s.exercises.map((e) => `${lift?.exercises.find((x) => x.id === e.id)?.name || e.id}: ${e.sets} sets`);
    return `Today's ${lift?.name || "lift"} becomes: ${names.join(", ")}. Your saved workout plan is not changed, and you can restore the full workout on the Lift screen.`;
  }
  if (s.type === "phaseCalories") {
    const phase = phaseFor(ctx.baseProfile, ctx.today);
    if (!phase || phase.liftCalories == null || phase.otherCalories == null) return "";
    return `${phase.name}: lift days ${phase.liftCalories} → ${phase.liftCalories + s.delta}, other days ${phase.otherCalories} → ${phase.otherCalories + s.delta}`;
  }
  return "";
}

function SuggestionCard({ s, ctx, targets, lifts }) {
  const [state, setState] = useState("");
  const info = describe(s, { ...ctx, targets, lifts });
  if (!info || state === "dismissed") return null;
  const approve = async () => {
    const { today, baseProfile } = ctx;
    let ok = true;
    if (s.type === "dayTargets") {
      const current = ctx.days[today]?.targets || {};
      ok = await ctx.setDayTargets(today, { ...current, ...(s.calories != null ? { calories: s.calories } : {}), ...(s.protein != null ? { protein: s.protein } : {}) });
    } else if (s.type === "planFood") {
      ok = await ctx.logFood(today, { name: s.name, calories: s.calories, protein: s.protein, time: s.time || null, estimated: true });
    } else if (s.type === "favorite") {
      ok = await ctx.saveProfile({ favorites: [...(baseProfile.favorites || []), { id: newId("fav"), name: s.name, calories: s.calories, protein: s.protein }] });
    } else if (s.type === "shortLift") {
      const day = ctx.days[today] || {};
      const session = sessionsForDay(baseProfile, day, today).find((x) => x.id === s.sessionId);
      const existing = day.lifts?.[s.sessionId];
      const started = Object.values(existing?.exercises || {}).some((e) => (e.sets || []).some((x) => Number(x.reps) > 0));
      if (!session || existing?.completed || started) { setState("This lift has already started, so it wasn't changed."); return; }
      const originDate = session.originDate || today;
      const workout = profileForDate(baseProfile, originDate).workouts?.[session.workoutId];
      const keep = Object.fromEntries(s.exercises.map((e) => [e.id, e.sets]));
      const full = freshLog(workout, { sets: Math.max(...s.exercises.map((e) => e.sets)) }, ctx.profile, originDate).exercises;
      const exercises = Object.fromEntries(Object.entries(full).map(([id, log]) => [id,
        keep[id] ? { ...log, sets: log.sets.slice(0, keep[id]) } : { sets: [], note: "", skipped: true }]));
      ok = await ctx.saveLift(today, s.sessionId, { workoutId: session.workoutId, originDate, short: true, exercises });
    } else if (s.type === "phaseCalories") {
      const phase = phaseFor(baseProfile, today);
      ok = await ctx.saveProfile({ phases: baseProfile.phases.map((p) => (p.id === phase.id
        ? { ...p, liftCalories: p.liftCalories + s.delta, otherCalories: p.otherCalories + s.delta } : p)) });
    }
    setState(ok === false ? "Could not save. Try again." : "approved");
  };
  return (
    <div className="p-3 bg-white border border-stone-200 rounded-xl">
      <p className="text-sm font-bold text-slate-900">{s.title}</p>
      {s.reason && <p className="text-xs text-stone-500">{s.reason}</p>}
      <p className="text-xs text-slate-700 mt-1">{info}</p>
      {state === "approved" ? <p className="text-xs font-bold text-emerald-600 mt-2 flex items-center gap-1"><Check className="w-3.5 h-3.5" />Approved and saved</p> : (
        <div className="flex gap-2 mt-2">
          <Button small variant="success" onClick={approve}>Approve</Button>
          <Button small variant="secondary" onClick={() => setState("dismissed")}>Dismiss</Button>
          {state && <span className="text-xs text-rose-600">{state}</span>}
        </div>
      )}
    </div>
  );
}

export default function CoachScreen({ ctx }) {
  const { ai } = ctx;
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState("");
  const [reply, setReply] = useState(null);
  const [question, setQuestion] = useState("");

  if (!ai.enabled) {
    return <Card title="Coach" icon={Sparkles}><p className="text-xs text-stone-500">The coach uses Claude, which is turned off. Turn it on in Settings, under Claude.</p></Card>;
  }

  const ask = async (kind) => {
    setBusy(kind); setError(""); setReply(null);
    const res = await askClaude(ctx.getToken, { action: "coach", kind, ...(kind === "ask" ? { question } : {}) });
    setBusy(null);
    if (res.error) { setError(res.error); return; }
    setReply({ kind, id: Date.now(), ...res });
    if (kind === "ask") setQuestion("");
  };

  const r = reply?.result;
  return (
    <div className="space-y-4">
      <Card title="Coach" icon={Sparkles} right={<span className="text-[11px] text-stone-400">{ai.used} of {ai.limit} today</span>}>
        <div className="grid grid-cols-2 gap-1.5">
          {BUTTONS.map(({ kind, label, icon: Icon }) => (
            <Button key={kind} variant="secondary" disabled={!!busy} onClick={() => ask(kind)} className={kind === "weekly" ? "col-span-2" : ""}>
              <Icon className="w-4 h-4" />{busy === kind ? "Thinking..." : label}
            </Button>
          ))}
        </div>
        <div className="mt-3 flex gap-2">
          <textarea rows={2} maxLength={500} className={inputCls} placeholder="Ask the coach a question" aria-label="Question for the coach"
            value={question} onChange={(e) => setQuestion(e.target.value)} />
          <Button disabled={!!busy || !question.trim()} onClick={() => ask("ask")}><MessageCircle className="w-4 h-4" />{busy === "ask" ? "..." : "Ask"}</Button>
        </div>
        <p className="text-[11px] text-stone-400 mt-1">Replies are not saved. Nothing changes unless you tap Approve.</p>
        {error && <p role="alert" className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl p-2 mt-2">{error}</p>}
      </Card>

      {r && (
        <Card title={BUTTONS.find((b) => b.kind === reply.kind)?.label || "Answer"}>
          {r.message && <p className="text-sm text-slate-900 whitespace-pre-line">{r.message}</p>}
          {r.nextAction && <p className="mt-2 text-sm font-semibold text-emerald-800 bg-emerald-50 rounded-xl p-2.5">Next: {r.nextAction}</p>}
          {r.unverified?.length > 0 && (
            <p className="mt-2 text-xs text-amber-800 bg-amber-50 rounded-xl p-2 flex gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
              Claude mentioned {r.unverified.join(", ")}, which isn't in your logs or plan. Double-check before relying on it.
            </p>
          )}
          {r.dinners?.map((d) => (
            <details key={d.name} className="mt-2 p-3 bg-stone-50 rounded-xl">
              <summary className="text-sm font-bold text-slate-900 cursor-pointer">{d.name} · {d.minutes} min · ~{d.proteinPerServing} g protein/serving (estimate)</summary>
              <p className="text-xs font-bold text-stone-500 mt-2">Ingredients ({d.servings} servings)</p>
              <ul className="text-xs text-stone-700 list-disc pl-4">{d.ingredients.map((x, i) => <li key={i}>{x}</li>)}</ul>
              <p className="text-xs font-bold text-stone-500 mt-2">Steps</p>
              <ol className="text-xs text-stone-700 list-decimal pl-4">{d.steps.map((x, i) => <li key={i}>{x}</li>)}</ol>
            </details>
          ))}
          {r.suggestions?.length > 0 && (
            <div className="mt-3 space-y-2">
              <p className="text-[11px] font-bold text-stone-500 uppercase tracking-wider">Suggested changes</p>
              {r.suggestions.map((s, i) => (
                <SuggestionCard key={`${reply.id}-${i}`} s={s} ctx={ctx}
                  targets={reply.facts?.today?.targets || {}} lifts={reply.facts?.today?.lifts || []} />
              ))}
            </div>
          )}
          <FactsPanel facts={reply.facts} />
        </Card>
      )}
    </div>
  );
}
