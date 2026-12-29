// Pure Fitness calculations. No personal data lives here: every number comes
// from the owner's private profile record.

export const TZ = "America/Denver";
export const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function profileForDate(profile, date) {
  const revision = [...(profile.history || [])].sort((a, b) => a.before.localeCompare(b.before))
    .find((r) => date < r.before);
  return revision?.plan || profile;
}

// ── Dates (all keys are YYYY-MM-DD in Mountain Time) ─────────────────────────
export function todayKey(now = new Date()) {
  return now.toLocaleDateString("en-CA", { timeZone: TZ });
}

export function addDays(dateKey, days) {
  const [y, m, d] = dateKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

export function dayOfWeek(dateKey) {
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function daysBetween(a, b) {
  const t = (k) => { const [y, m, d] = k.split("-").map(Number); return Date.UTC(y, m - 1, d); };
  return Math.round((t(b) - t(a)) / 86400000);
}

export function isWeekend(dateKey) {
  const dow = dayOfWeek(dateKey);
  return dow === 0 || dow === 6;
}

// Monday that starts the Monday–Sunday week containing dateKey.
export function mondayOf(dateKey) {
  const dow = dayOfWeek(dateKey);
  return addDays(dateKey, dow === 0 ? -6 : 1 - dow);
}

export function formatDate(dateKey, opts = { weekday: "short", month: "short", day: "numeric" }) {
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString("en-US", { ...opts, timeZone: "UTC" });
}

// ── Times ("HH:MM", 24-hour) ────────────────────────────────────────────────
export function toMinutes(time) {
  if (!time) return null;
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}

export function fromMinutes(total) {
  const clamped = Math.max(0, Math.min(total, 23 * 60 + 59));
  return `${String(Math.floor(clamped / 60)).padStart(2, "0")}:${String(clamped % 60).padStart(2, "0")}`;
}

export function formatTime(time) {
  if (!time) return "Any time";
  const [h, m] = time.split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h >= 12 ? "PM" : "AM"}`;
}

// ── Phases and targets ──────────────────────────────────────────────────────
export function phaseFor(profile, dateKey) {
  return (profileForDate(profile, dateKey).phases || []).find((p) => p.start <= dateKey && dateKey <= p.end) || null;
}

// The scheduled sessions for a date: the weekly template, then that day's
// changes (time edits, skips, moves away) and sessions moved in from elsewhere.
export function sessionsForDay(profile, day, dateKey) {
  profile = profileForDate(profile, dateKey);
  const template = (profile.schedule?.[dayOfWeek(dateKey)] || []).map((s) => ({ ...s, originDate: dateKey }));
  const overrides = day?.sessions || {};
  const result = [];
  for (const s of template) {
    const o = overrides[s.id] || {};
    if (o.movedTo) continue;
    result.push({ ...s, ...o, time: o.time !== undefined ? o.time : s.time, skipped: !!o.skipped });
  }
  for (const added of day?.added || []) {
    const o = overrides[added.id] || {};
    if (o.movedTo) continue;
    result.push({ ...added, ...o, time: o.time !== undefined ? o.time : added.time, skipped: !!o.skipped });
  }
  return result;
}

export function activeSessions(sessions) {
  return sessions.filter((s) => !s.skipped);
}

export function hasLift(sessions) {
  return activeSessions(sessions).some((s) => s.type === "lift");
}

export function hasC2(sessions) {
  return activeSessions(sessions).some((s) => s.c2);
}

// A day's own target edits (day.targets) win over the phase defaults.
export function targetsFor(profile, sessions, dateKey, day) {
  profile = profileForDate(profile, dateKey);
  const phase = phaseFor(profile, dateKey);
  const lift = hasLift(sessions);
  const override = day?.targets || {};
  return {
    phase,
    liftDay: lift,
    calories: override.calories ?? (phase ? (lift ? phase.liftCalories : phase.otherCalories) : null),
    protein: override.protein ?? profile.protein?.target ?? null,
    proteinWin: profile.protein?.win ?? null,
    water: override.water ?? (hasC2(sessions) ? profile.water?.c2 : profile.water?.other) ?? null,
  };
}

export function totalsFor(day) {
  const food = day?.food || [];
  return {
    calories: food.reduce((s, f) => s + (Number(f.calories) || 0), 0),
    protein: food.reduce((s, f) => s + (Number(f.protein) || 0), 0),
    unknownProtein: food.some((f) => f.protein === null || f.protein === undefined || f.protein === ""),
    water: (day?.water || []).reduce((s, w) => s + (Number(w.oz) || 0), 0),
  };
}

// ── Timeline ────────────────────────────────────────────────────────────────
function sessionEnd(s) {
  const start = toMinutes(s.time);
  return start === null ? null : start + (Number(s.duration) || 0);
}

// Where a routine item sits on a given day, or null when it has no set time.
export function routineTime(item, sessions, dateKey, dinnerTime) {
  if (item.isDinner) return dinnerTime || item.time || null;
  const active = activeSessions(sessions).filter((s) => s.time);
  if (item.anchor === "afterFirstWorkout") {
    const first = [...active].sort((a, b) => toMinutes(a.time) - toMinutes(b.time))[0];
    return first ? fromMinutes(sessionEnd(first) + (Number(item.offsetMin) || 0)) : null;
  }
  if (item.anchor === "afterEveningLift") {
    const dinnerEnd = toMinutes(dinnerTime || "17:30");
    const lift = active.find((s) => s.type === "lift" && sessionEnd(s) > dinnerEnd
      && (!item.anchorDays || item.anchorDays.includes(dayOfWeek(s.originDate || dateKey))));
    if (lift) return fromMinutes(sessionEnd(lift) + (Number(item.offsetMin) || 0));
  }
  if (isWeekend(dateKey) && item.weekendUntimed) return null;
  return item.time || null;
}

export function routineForDay(profile, day, dateKey, sessions) {
  profile = profileForDate(profile, dateKey);
  const dow = dayOfWeek(dateKey);
  const dinnerTime = day?.dinnerTime || null;
  return (profile.routine || [])
    .filter((item) => !item.days || item.days.includes(dow))
    .map((item) => ({ ...item, plannedTime: routineTime(item, sessions, dateKey, dinnerTime) }));
}

export function dinnerWindow(profile, day) {
  const dinner = (profile.routine || []).find((r) => r.isDinner);
  if (!dinner) return null;
  const start = toMinutes(day?.dinnerTime || dinner.time);
  if (start === null) return null;
  return { start, end: start + (Number(dinner.duration) || 30) };
}

export function dinnerConflicts(profile, day, sessions) {
  const w = dinnerWindow(profile, day);
  if (!w) return [];
  return activeSessions(sessions).filter((s) => {
    const start = toMinutes(s.time);
    if (start === null) return false;
    return start < w.end && sessionEnd(s) > w.start;
  });
}

// ── Program weeks and prescriptions ─────────────────────────────────────────
// Program weeks run Tuesday–Monday from programStart (week 1).
export function programWeek(profile, dateKey) {
  profile = profileForDate(profile, dateKey);
  const diff = daysBetween(profile.programStart, dateKey);
  return diff < 0 ? 0 : Math.floor(diff / 7) + 1;
}

export function prescription(profile, originDate) {
  const phase = phaseFor(profile, originDate);
  if (phase?.lighterTraining) return { sets: 2, effort: "3 reps short", lighter: true, label: "Lighter week" };
  const week = programWeek(profile, originDate);
  if (week <= 1) return { sets: 2, effort: "3 reps short", lighter: false, label: "Week 1" };
  if (week === 2) return { sets: 3, effort: "3 reps short", lighter: false, label: "Week 2" };
  if (week === 3) return { sets: 3, effort: "1-2 reps short", lighter: false, label: "Week 3" };
  if (week === 4) return { sets: 2, effort: "same weights", lighter: true, label: "Week 4 (lighter)" };
  const pos = (week - 5) % 4;
  const label = `Week ${week}`;
  if (pos === 0) return { sets: 3, effort: "2-3 reps short", lighter: false, label };
  if (pos === 3) return { sets: 2, effort: "same weights", lighter: true, label: `${label} (lighter)` };
  return { sets: 3, effort: "1-2 reps short", lighter: false, label };
}

export function exerciseActive(profile, exercise, originDate) {
  if (!exercise.fromWeek) return true;
  return programWeek(profile, originDate) >= exercise.fromWeek;
}

// ── Progression ─────────────────────────────────────────────────────────────
export function ownedWeights(profile, exercise) {
  const eq = profile.equipment || {};
  if (exercise.implement === "kettlebell" && Number(exercise.count) !== 2) return [...(eq.kettlebells || [])].sort((a, b) => a - b);
  if (exercise.implement === "dumbbell") return [...(eq.dumbbellPairs || [])].sort((a, b) => a - b);
  return [];
}

export function nextWeight(profile, exercise) {
  return ownedWeights(profile, exercise).find((w) => w > Number(exercise.weight)) ?? null;
}

// Suggest a change only after every prescribed set reached the top of the
// rep range. Returns null when there is nothing to suggest.
export function progressionSuggestion(profile, exercise, lastLog, prescribedSets) {
  if (lastLog?.skipped) return null;
  const sets = (lastLog?.sets || []).filter((s) => Number(s.reps) > 0);
  if (!sets.length || sets.length < prescribedSets) return null;
  const top = Number(exercise.repMax);
  if (["dumbbell", "kettlebell"].includes(exercise.implement)
    && sets.some((s) => Number(s.weight) !== Number(exercise.weight))) return null;
  const allTop = sets.every((s) => Number(s.reps) >= top);
  if (!allTop) return null;
  if (exercise.implement === "bodyweight" || exercise.implement === "band") {
    return { kind: "variation", text: "You hit the top reps on every set. Try a harder variation." };
  }
  const next = nextWeight(profile, exercise);
  if (next === null) return { kind: "slower", text: "You're at your heaviest weight. Add pauses or slower lowering." };
  const jump = next - Number(exercise.weight);
  if (jump >= 10) {
    const fifteens = sets.filter((s) => Number(s.reps) >= 15).length;
    if (sets.length < 3 || fifteens < 3) {
      return { kind: "slower", text: `Next weight is ${next} lb, a ${jump} lb jump. Work up to 3 sets of 15 first; add pauses or slower lowering.` };
    }
  }
  return { kind: "weight", weight: next, text: `Ready for ${next} lb${Number(exercise.count) === 2 ? " each" : ""}.` };
}

// Most recent logged session of an exercise strictly before dateKey.
export function lastExerciseLog(days, exerciseId, beforeDate) {
  const keys = Object.keys(days).filter((k) => k < beforeDate).sort().reverse();
  for (const k of keys) {
    for (const lift of Object.values(days[k]?.lifts || {})) {
      const ex = lift?.exercises?.[exerciseId];
      if (ex && (ex.sets || []).some((s) => Number(s.reps) > 0)) return { date: k, ...ex };
    }
  }
  return null;
}

// ── Missed lifts ────────────────────────────────────────────────────────────
function liftDone(day, sessionId) {
  return !!day?.lifts?.[sessionId]?.completed;
}

// Offers for lifts missed earlier in the current Monday–Sunday week.
// Offers are suggestions only; nothing moves until the owner taps one.
export function missedLiftOffers(profile, days, today) {
  const monday = mondayOf(today);
  const offers = [];
  const missed = [];
  for (let i = 0; i < 7; i++) {
    const date = addDays(monday, i);
    if (profile.startDate && date < profile.startDate) continue;
    if (date >= today) break;
    for (const s of sessionsForDay(profile, days[date], date)) {
      if (s.type !== "lift" || s.skipped || liftDone(days[date], s.id)) continue;
      missed.push({ date, session: s });
    }
  }
  const byDow = (dow) => missed.filter((m) => dayOfWeek(m.date) === dow);
  const mon = byDow(1), tue = byDow(2), sat = byDow(6);
  const thursday = addDays(monday, 3);
  if ((mon.length || tue.length) && today <= thursday) {
    const pick = mon.length ? mon[0] : tue[0];
    const note = mon.length && tue.length ? "You missed Monday and Tuesday; do Monday's." : null;
    offers.push({ ...pick, toDate: thursday, toTime: "19:00", note });
  }
  const sunday = addDays(monday, 6);
  if (sat.length && today <= sunday) offers.push({ ...sat[0], toDate: sunday, toTime: null, canSkip: true });
  return offers.filter((o) => !hasLift(sessionsForDay(profile, days[o.toDate], o.toDate)));
}

// ── Progress ────────────────────────────────────────────────────────────────
export function weeklyAverages(days, field) {
  const weeks = {};
  for (const [date, day] of Object.entries(days)) {
    const v = Number(day?.[field]);
    if (!v) continue;
    const w = mondayOf(date);
    (weeks[w] ||= []).push(v);
  }
  return Object.entries(weeks)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([week, vals]) => ({ week, average: vals.reduce((s, v) => s + v, 0) / vals.length, count: vals.length }));
}

// True when the weekly average fell faster than the limit for the last
// `weeks` complete week-over-week changes.
export function rapidLoss(days, today, lbPerWeek = 1.5, weeks = 2) {
  const thisMonday = mondayOf(today);
  const complete = weeklyAverages(days, "weight").filter((w) => w.week < thisMonday);
  if (complete.length < weeks + 1) return false;
  const recent = complete.slice(-(weeks + 1));
  for (let i = 1; i < recent.length; i++) {
    if (daysBetween(recent[i - 1].week, recent[i].week) !== 7) return false;
    if (recent[i - 1].average - recent[i].average <= lbPerWeek) return false;
  }
  return true;
}

export function proteinHitDays(profile, days, today) {
  let hit = 0, win = 0, logged = 0;
  for (const [date, day] of Object.entries(days)) {
    if (date > today || !(day?.food || []).length) continue;
    logged++;
    const p = totalsFor(day).protein;
    const targets = targetsFor(profile, sessionsForDay(profile, day, date), date, day);
    if (targets.protein && p >= targets.protein) hit++;
    if (targets.proteinWin && p >= targets.proteinWin) win++;
  }
  return { hit, win, logged };
}

export function strengthHistory(days, exerciseId) {
  return Object.keys(days).sort().flatMap((date) => Object.values(days[date]?.lifts || {}).flatMap((lift) => {
    const ex = lift?.exercises?.[exerciseId];
    const sets = (ex?.sets || []).filter((s) => Number(s.reps) > 0);
    if (!sets.length) return [];
    const best = sets.reduce((b, s) => (Number(s.weight) * Number(s.reps) > Number(b.weight) * Number(b.reps) ? s : b), sets[0]);
    return [{ date, weight: Number(best.weight) || 0, reps: Number(best.reps), sets: sets.length, totalReps: sets.reduce((t, s) => t + Number(s.reps), 0) }];
  }));
}

export function newId(prefix = "id") {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}
