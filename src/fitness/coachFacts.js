// Facts the coach may talk about. The app and the server both compute them
// from the owner's private records, so every number shown comes from logs or
// the plan, never from Claude.
import {
  activeSessions, addDays, exerciseActive, formatDate, formatTime, mondayOf, phaseFor, prescription,
  profileForDate, rapidLoss, routineForDay, sessionsForDay, targetsFor, totalsFor,
} from "./logic.js";

const round1 = (n) => Math.round(n * 10) / 10;

export function loadText(ex) {
  if (ex.implement === "bodyweight") return "bodyweight";
  if (ex.implement === "band") return "band";
  if (!ex.weight) return ex.implement || "";
  const kind = ex.implement === "kettlebell" ? " kettlebell" : "";
  return Number(ex.count) === 2 ? `2 x ${ex.weight} lb${kind}` : `${ex.weight} lb${kind}`;
}

function repsText(ex) {
  const range = ex.repMin && ex.repMax && ex.repMin !== ex.repMax ? `${ex.repMin}-${ex.repMax}` : `${ex.repMax || ex.repMin || "?"}`;
  return `${range} reps${ex.perSide ? ` per ${ex.sideLabel || "side"}` : ""}`;
}

export function liftPlan(profile, day, date, session) {
  const originDate = session.originDate || date;
  const rx = prescription(profile, originDate);
  const workout = profileForDate(profile, originDate).workouts?.[session.workoutId];
  const log = day?.lifts?.[session.id];
  return {
    sessionId: session.id,
    name: session.name,
    time: session.time ? formatTime(session.time) : "flexible",
    week: rx.label,
    sets: rx.sets,
    effort: rx.effort,
    warmupMin: profile.warmupMin ?? null,
    done: !!log?.completed,
    started: Object.values(log?.exercises || {}).some((e) => (e.sets || []).some((s) => Number(s.reps) > 0)),
    exercises: (workout?.exercises || []).filter((ex) => exerciseActive(profile, ex, originDate)).map((ex) => ({
      id: ex.id, name: ex.name, load: loadText(ex), reps: repsText(ex),
    })),
  };
}

export function todayFacts(profile, days, date) {
  const day = days[date] || {};
  const sessions = sessionsForDay(profile, day, date);
  const targets = targetsFor(profile, sessions, date, day);
  const totals = totalsFor(day);
  const food = day.food || [];
  const skips = day.routineSkips || {};
  const routine = routineForDay(profile, day, date, sessions);
  return {
    date: formatDate(date),
    phase: targets.phase?.name || null,
    liftDay: targets.liftDay,
    targets: { calories: targets.calories, protein: targets.protein, proteinWin: targets.proteinWin, water: targets.water },
    logged: { calories: Math.round(totals.calories), protein: Math.round(totals.protein), water: totals.water, unknownProtein: totals.unknownProtein },
    sessions: sessions.map((s) => ({
      name: s.name, type: s.type || "class", time: s.timeLabel || (s.time ? formatTime(s.time) : "flexible"),
      skipped: !!s.skipped, c2: !!s.c2,
    })),
    lifts: activeSessions(sessions).filter((s) => s.type === "lift").map((s) => liftPlan(profile, day, date, s)),
    meals: routine.map((r) => {
      const logged = food.find((f) => f.routineId === r.id);
      return {
        name: r.name, time: r.plannedTime ? formatTime(r.plannedTime) : "any time",
        calories: logged ? logged.calories ?? null : r.calories ?? null,
        protein: logged ? logged.protein ?? null : r.protein ?? null,
        status: logged ? "logged" : skips[r.id] ? "skipped" : "planned",
      };
    }),
    otherFood: food.filter((f) => !f.routineId).map((f) => ({
      name: f.name, time: f.time ? formatTime(f.time) : null, calories: f.calories ?? null, protein: f.protein ?? null,
      ...(f.restaurant ? { restaurant: true } : {}),
    })),
  };
}

export function remainingToday(facts) {
  const { targets, logged } = facts;
  return {
    calories: targets.calories == null ? null : Math.round(targets.calories - logged.calories),
    protein: targets.protein == null ? null : Math.round(targets.protein - logged.protein),
    water: targets.water == null ? null : Math.max(0, Math.round(targets.water - logged.water)),
  };
}

const avg = (vals) => (vals.length ? round1(vals.reduce((s, v) => s + v, 0) / vals.length) : null);

function windowDates(end, n) {
  return Array.from({ length: n }, (_, i) => addDays(end, i - n + 1));
}

// Last 7 days ending today, with the 7 days before for comparison.
export function weeklyFacts(profile, days, today) {
  const week = windowDates(today, 7).filter((d) => !profile.startDate || d >= profile.startDate);
  const prior = windowDates(addDays(today, -7), 7);
  const values = (dates, field) => dates.map((d) => Number(days[d]?.[field])).filter((v) => v > 0);
  let proteinHit = 0, foodDays = 0, liftsPlanned = 0, liftsDone = 0, restaurant = 0;
  const calories = [], calorieTargets = [], proteinMisses = [], skippedSessions = [], missedLifts = [], skippedMeals = {};
  for (const date of week) {
    const day = days[date] || {};
    const sessions = sessionsForDay(profile, day, date);
    const targets = targetsFor(profile, sessions, date, day);
    const totals = totalsFor(day);
    if ((day.food || []).length) {
      foodDays++;
      calories.push(totals.calories);
      if (targets.calories) calorieTargets.push(targets.calories);
      if (targets.protein && totals.protein >= targets.protein) proteinHit++;
      else if (date < today) proteinMisses.push(formatDate(date));
    }
    restaurant += (day.food || []).filter((f) => f.restaurant).length;
    for (const s of sessions) {
      if (s.skipped) { skippedSessions.push(`${s.name} (${formatDate(date)})`); continue; }
      if (s.type !== "lift") continue;
      liftsPlanned++;
      if (day.lifts?.[s.id]?.completed) liftsDone++;
      else if (date < today) missedLifts.push(`${s.name} (${formatDate(date)})`);
    }
    for (const r of routineForDay(profile, day, date, sessions)) {
      if (day.routineSkips?.[r.id]) skippedMeals[r.name] = (skippedMeals[r.name] || 0) + 1;
    }
  }
  const weights = values(week, "weight"), priorWeights = values(prior, "weight");
  const waists = values(week, "waist"), priorWaists = values(prior, "waist");
  const weighInsLast21 = windowDates(today, 21).filter((d) => Number(days[d]?.weight) > 0).length;
  return {
    from: formatDate(week[0] || today), to: formatDate(today),
    averageWeight: avg(weights), weighIns: weights.length, priorAverageWeight: avg(priorWeights),
    averageWaist: avg(waists), waistMeasurements: waists.length, priorAverageWaist: avg(priorWaists),
    proteinDays: { hit: proteinHit, daysWithFood: foodDays },
    lifts: { done: liftsDone, planned: liftsPlanned },
    restaurantMeals: restaurant,
    averageCalories: calories.length ? Math.round(calories.reduce((s, v) => s + v, 0) / calories.length) : null,
    averageCalorieTarget: calorieTargets.length ? Math.round(calorieTargets.reduce((s, v) => s + v, 0) / calorieTargets.length) : null,
    misses: { proteinDays: proteinMisses, skippedSessions, missedLifts, skippedMeals },
    weighInsLast21Days: weighInsLast21,
    rapidLoss: rapidLoss(days, today, profile.lossAlert?.lbPerWeek ?? 1.5, profile.lossAlert?.weeks ?? 2),
    weekStarting: formatDate(mondayOf(today)),
  };
}

export function goalFacts(profile, date) {
  const phase = phaseFor(profile, date);
  return {
    goal: profile.goal?.text || null, goalWeight: profile.goal?.weight ?? null,
    goalDate: profile.goal?.date ? formatDate(profile.goal.date, { month: "short", day: "numeric", year: "numeric" }) : null,
    phase: phase ? { name: phase.name, liftDayCalories: phase.liftCalories, otherDayCalories: phase.otherCalories } : null,
    proteinTarget: profile.protein?.target ?? null,
  };
}

// Numbers Claude mentioned that appear nowhere in the facts it was given.
export function unverifiedNumbers(text, ...sources) {
  const found = (s) => (String(s).match(/\d+(?:\.\d+)?/g) || []).map(Number);
  const allowed = new Set(sources.flatMap((s) => found(typeof s === "string" ? s : JSON.stringify(s))));
  return [...new Set(found(text))].filter((n) => !allowed.has(n) && n > 10);
}
