import { useEffect, useState } from "react";
import { Check, Dumbbell, Plus, Trash2, Video, Lightbulb } from "lucide-react";
import {
  activeSessions, exerciseActive, formatDate, hasLift, lastExerciseLog, newId,
  prescription, progressionSuggestion, profileForDate,
} from "./logic";
import { Button, Card, Field, inputCls } from "./ui";
import { useDay } from "./TodayScreen";

export function loadLabel(ex) {
  if (ex.implement === "bodyweight") return "Bodyweight";
  if (ex.implement === "band") return "Band";
  if (!ex.weight) return ex.implement || "";
  const kind = ex.implement === "kettlebell" ? " kettlebell" : "";
  return Number(ex.count) === 2 ? `2 x ${ex.weight} lb${kind}` : `${ex.weight} lb${kind}`;
}

function repsLabel(ex) {
  const range = ex.repMin && ex.repMax && ex.repMin !== ex.repMax ? `${ex.repMin}-${ex.repMax}` : `${ex.repMax || ex.repMin || "?"}`;
  return `${range} reps${ex.perSide ? ` per ${ex.sideLabel || "side"}` : ""}`;
}

function usesWeight(ex) {
  return ex.implement === "dumbbell" || ex.implement === "kettlebell" || ex.implement === "other" || ex.implement === "ankle";
}

export function freshLog(workout, rx, profile, originDate) {
  const exercises = {};
  for (const ex of workout?.exercises || []) {
    if (!exerciseActive(profile, ex, originDate)) continue;
    exercises[ex.id] = { sets: Array.from({ length: rx.sets }, () => ({ weight: usesWeight(ex) ? ex.weight ?? "" : "", reps: "" })), note: "" };
  }
  return { exercises };
}

function ExerciseBlock({ ctx, profile, date, workoutId, ex, log, onChange }) {
  const last = lastExerciseLog(ctx.days, ex.id, date);
  const lastRx = last ? prescription(profile, last.date) : null;
  const suggestion = last ? progressionSuggestion(profile, ex, last, lastRx.sets) : null;
  const sets = log?.sets || [];
  const setSets = (next) => onChange({ ...log, sets: next });
  const approve = async () => {
    const workouts = { ...ctx.baseProfile.workouts };
    const w = workouts[workoutId];
    workouts[workoutId] = { ...w, exercises: w.exercises.map((e) => (e.id === ex.id ? { ...e, weight: suggestion.weight } : e)) };
    await ctx.saveProfile({ workouts });
  };
  return (
    <Card className={log?.skipped ? "opacity-60" : ""}>
      <div className="flex items-start gap-2 mb-2">
        <div className="flex-1">
          <p className="text-sm font-bold text-slate-900">{ex.name}</p>
          <p className="text-xs text-stone-500">Target: {loadLabel(ex)} · {repsLabel(ex)}</p>
          {ex.alternate && <p className="text-xs text-stone-400">Alternate: {ex.alternate}</p>}
        </div>
        {ex.videoUrl && /^https:\/\//.test(ex.videoUrl) && (
          <a href={ex.videoUrl} target="_blank" rel="noopener noreferrer" className="p-2 rounded-lg text-stone-500 hover:bg-stone-100" aria-label="Watch video"><Video className="w-4 h-4" /></a>
        )}
      </div>
      <p className="text-xs text-stone-500 mb-2">
        Last time: {last ? `${formatDate(last.date)} · ${(last.sets || []).filter((s) => Number(s.reps) > 0).map((s) => (s.weight ? `${s.weight}×${s.reps}` : `${s.reps}`)).join(", ")}${last.note ? ` · "${last.note}"` : ""}` : "no earlier log"}
      </p>
      {suggestion && (
        <div className="flex items-start gap-2 bg-emerald-50 border border-emerald-100 rounded-xl p-2.5 mb-2">
          <Lightbulb className="w-4 h-4 text-emerald-600 flex-shrink-0 mt-0.5" />
          <div className="flex-1 text-xs text-emerald-800">
            <p>{suggestion.text}</p>
            {suggestion.kind === "weight" && Number(ex.weight) !== suggestion.weight && (
              <Button small variant="success" className="mt-1.5" onClick={approve}>Approve {suggestion.weight} lb</Button>
            )}
          </div>
        </div>
      )}
      {!log?.skipped && (
        <div className="space-y-1.5">
          {sets.map((s, i) => (
            <div key={i} className="flex items-center gap-2">
              <span className="text-xs font-bold text-stone-400 w-10">Set {i + 1}</span>
              {usesWeight(ex) && (
                <input type="number" inputMode="decimal" aria-label={`Set ${i + 1} weight`} className={inputCls + " w-20"} value={s.weight}
                  onChange={(e) => setSets(sets.map((x, j) => (j === i ? { ...x, weight: e.target.value } : x)))} />
              )}
              {usesWeight(ex) && <span className="text-xs text-stone-400">lb ×</span>}
              <input type="number" inputMode="numeric" aria-label={`Set ${i + 1} reps`} placeholder="reps" className={inputCls + " w-20"} value={s.reps}
                onChange={(e) => setSets(sets.map((x, j) => (j === i ? { ...x, reps: e.target.value } : x)))} />
              <button aria-label="Remove set" onClick={() => setSets(sets.filter((_, j) => j !== i))} className="p-1.5 text-stone-300 hover:text-rose-600"><Trash2 className="w-3.5 h-3.5" /></button>
            </div>
          ))}
          <Button small variant="soft" onClick={() => setSets([...sets, { weight: usesWeight(ex) ? (sets[sets.length - 1]?.weight ?? ex.weight ?? "") : "", reps: "" }])}>
            <Plus className="w-3 h-3" />Add set
          </Button>
        </div>
      )}
      <Field label="Note" className="mt-2">
        <input className={inputCls} value={log?.note || ""} placeholder="How did it feel?" onChange={(e) => onChange({ ...log, note: e.target.value })} />
      </Field>
      <label className="flex items-center gap-2 text-xs text-stone-500 mt-2">
        <input type="checkbox" checked={!!log?.skipped} onChange={(e) => onChange({ ...log, skipped: e.target.checked })} /> Not done today
      </label>
    </Card>
  );
}

export default function LiftScreen({ ctx, sessionId, setSessionId }) {
  const { profile, date } = ctx;
  const { day, sessions } = useDay(ctx, date);
  const lifts = activeSessions(sessions).filter((s) => s.type === "lift");
  const session = lifts.find((s) => s.id === sessionId) || lifts[0] || null;
  const originDate = session?.originDate || date;
  const rx = prescription(profile, originDate);
  const originProfile = profileForDate(ctx.baseProfile, originDate);
  const workout = session ? originProfile.workouts?.[session.workoutId] : null;
  const saved = session ? day.lifts?.[session.id] : null;
  const [log, setLog] = useState(null);
  const [pickWorkout, setPickWorkout] = useState(Object.keys(profile.workouts || {})[0] || "");

  const key = `${date}|${session?.id || ""}`;
  useEffect(() => {
    setLog(saved || (session ? { workoutId: session.workoutId, originDate, ...freshLog(workout, rx, profile, originDate) } : null));
    // Reset only when switching day or session; later edits come from local state.
  }, [key]);

  const update = (next) => {
    setLog(next);
    void ctx.saveLift(date, session.id, next);
  };

  if (!session) {
    const blocked = sessions.some((s) => s.type === "lift");
    return (
      <Card title="No lift on this day" icon={Dumbbell}>
        <p className="text-xs text-stone-500 mb-3">Log a workout here if you lifted on an unplanned day.</p>
        <div className="flex gap-2">
          <select className={inputCls} value={pickWorkout} onChange={(e) => setPickWorkout(e.target.value)}>
            {Object.entries(profile.workouts || {}).map(([id, w]) => <option key={id} value={id}>{w.name}</option>)}
          </select>
          <Button disabled={!pickWorkout || blocked} onClick={async () => {
            const w = profile.workouts[pickWorkout];
            const added = { id: newId("lift"), type: "lift", workoutId: pickWorkout, name: w.name, time: null, duration: 45, originDate: date };
            if (await ctx.addLift(date, added)) setSessionId(added.id);
          }}>Add</Button>
        </div>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      {lifts.length > 1 && (
        <div className="flex gap-1.5">{lifts.map((l) => <Button key={l.id} small variant={l.id === session.id ? "primary" : "secondary"} onClick={() => setSessionId(l.id)}>{l.name}</Button>)}</div>
      )}
      <Card title={session.name} icon={Dumbbell} right={saved?.completed ? <span className="text-xs font-bold text-emerald-600 flex items-center gap-1"><Check className="w-3.5 h-3.5" />Done</span> : null}>
        <p className="text-sm text-slate-900 font-semibold">{rx.label}: {rx.sets} sets, stop {rx.effort}</p>
        {originDate !== date && <p className="text-xs text-blue-700">Moved from {formatDate(originDate)}; keeps that day's sets and effort.</p>}
        {profile.warmupMin ? <p className="text-xs text-stone-500 mt-1">Start with a {profile.warmupMin}-minute easy warm-up.</p> : null}
        {!workout && <p className="text-xs text-rose-600 mt-1">This workout no longer exists in Settings.</p>}
        {saved?.short && (
          <div className="mt-2 text-xs text-blue-800 bg-blue-50 rounded-xl p-2.5">
            <p>Short version approved from Coach. Your workout plan is unchanged.</p>
            {workout && !Object.values(saved.exercises || {}).some((e) => (e.sets || []).some((s) => Number(s.reps) > 0)) && (
              <Button small variant="secondary" className="mt-1.5" onClick={() => {
                const full = { workoutId: session.workoutId, originDate, ...freshLog(workout, rx, profile, originDate) };
                setLog(full);
                void ctx.saveLift(date, session.id, full);
              }}>Restore full workout</Button>
            )}
          </div>
        )}
      </Card>
      {workout && log && workout.exercises.filter((ex) => exerciseActive(profile, ex, originDate) || log.exercises?.[ex.id]).map((ex) => (
        <ExerciseBlock key={ex.id} ctx={ctx} profile={profile} date={date} workoutId={session.workoutId} ex={ex}
          log={log.exercises?.[ex.id] || { sets: [], note: "" }}
          onChange={(exLog) => update({ ...log, exercises: { ...log.exercises, [ex.id]: exLog } })} />
      ))}
      {workout?.exercises.some((ex) => !exerciseActive(profile, ex, originDate)) && (
        <p className="text-xs text-stone-400 text-center">Optional exercises start in a later week.</p>
      )}
      {log && (
        <Button className="w-full" variant={saved?.completed ? "secondary" : "primary"} onClick={() => {
          const next = { ...log, completed: !saved?.completed, completedAt: saved?.completed ? null : new Date().toISOString() };
          setLog(next);
          void ctx.saveLift(date, session.id, next);
        }}>{saved?.completed ? "Mark not finished" : <><Check className="w-4 h-4" />Finish workout</>}</Button>
      )}
    </div>
  );
}
