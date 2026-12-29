// Fixtures use made-up numbers. Real plans live only in the owner's private record.
import test from "node:test";
import assert from "node:assert/strict";
import {
  addDays, dayOfWeek, mondayOf, programWeek, prescription, sessionsForDay, targetsFor,
  routineForDay, dinnerConflicts, nextWeight, progressionSuggestion, missedLiftOffers,
  weeklyAverages, rapidLoss, proteinHitDays, totalsFor, lastExerciseLog, profileForDate,
} from "../src/fitness/logic.js";

const profile = {
  programStart: "2030-01-01", // a Tuesday
  phases: [
    { id: "a", start: "2030-01-01", end: "2030-02-28", liftCalories: 2000, otherCalories: 1900 },
    { id: "b", start: "2030-03-01", end: "2030-05-30", liftCalories: 1700, otherCalories: 1600 },
    { id: "c", start: "2030-05-31", end: "2030-06-06", liftCalories: 1950, otherCalories: 1950, lighterTraining: true },
  ],
  protein: { target: 100, win: 90 },
  water: { c2: 80, other: 60 },
  schedule: {
    1: [{ id: "m-class", type: "class", name: "Class", time: "06:00", duration: 45 },
        { id: "m-lift", type: "lift", workoutId: "lower", name: "Lower", time: "19:00", duration: 45 }],
    2: [{ id: "t-c2", type: "class", name: "C2", time: "06:00", duration: 60, c2: true },
        { id: "t-lift", type: "lift", workoutId: "upper", name: "Upper", time: "19:00", duration: 45 }],
    4: [{ id: "th-c2", type: "class", name: "C2", time: "06:00", duration: 60, c2: true }],
    6: [{ id: "s-lift", type: "lift", workoutId: "glutes", name: "Glutes", time: null, duration: 45 }],
  },
  routine: [
    { id: "shake", name: "Shake", calories: 100, protein: 20, anchor: "afterFirstWorkout", offsetMin: 15 },
    { id: "lunch", name: "Lunch", calories: 500, protein: 30, time: "12:00", weekendUntimed: true },
    { id: "dinner", name: "Dinner", calories: 600, protein: 30, time: "17:00", duration: 30, isDinner: true },
    { id: "dessert", name: "Dessert", calories: 150, protein: 2, time: "20:00", anchor: "afterEveningLift", offsetMin: 15 },
  ],
  equipment: { dumbbellPairs: [5, 10, 20, 30], kettlebells: [10, 25] },
};

test("date helpers use calendar days", () => {
  assert.equal(dayOfWeek("2030-01-01"), 2);
  assert.equal(addDays("2030-01-31", 1), "2030-02-01");
  assert.equal(mondayOf("2030-01-06"), "2029-12-31");
  assert.equal(mondayOf("2030-01-07"), "2030-01-07");
});

test("program weeks run Tuesday to Monday and follow the block pattern", () => {
  assert.equal(programWeek(profile, "2030-01-07"), 1); // Monday ends week 1
  assert.equal(programWeek(profile, "2030-01-08"), 2);
  const sets = (date) => prescription(profile, date).sets;
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8, 9].map((w) => sets(addDays("2030-01-01", (w - 1) * 7))), [2, 3, 3, 2, 3, 3, 3, 2, 3]);
  assert.equal(prescription(profile, "2030-01-01").effort, "3 reps short");
  assert.equal(prescription(profile, addDays("2030-01-01", 28)).effort, "2-3 reps short");
  assert.equal(prescription(profile, addDays("2030-01-01", 35)).effort, "1-2 reps short");
  const final = prescription(profile, "2030-06-01");
  assert.equal(final.sets, 2);
  assert.equal(final.lighter, true);
});

test("moving a lift moves the calorie target; C2 moves the water target", () => {
  const mon = "2030-01-07", wed = "2030-01-09";
  assert.equal(targetsFor(profile, sessionsForDay(profile, {}, mon), mon).calories, 2000);
  const days = {
    [mon]: { sessions: { "m-lift": { movedTo: wed } } },
    [wed]: { added: [{ ...profile.schedule[1][1], id: "moved-m-lift", originDate: mon, time: "19:00" }] },
  };
  assert.equal(targetsFor(profile, sessionsForDay(profile, days[mon], mon), mon).calories, 1900);
  assert.equal(targetsFor(profile, sessionsForDay(profile, days[wed], wed), wed).calories, 2000);

  const tue = "2030-01-08";
  assert.equal(targetsFor(profile, sessionsForDay(profile, {}, tue), tue).water, 80);
  const skipped = { sessions: { "t-c2": { skipped: true } } };
  assert.equal(targetsFor(profile, sessionsForDay(profile, skipped, tue), tue).water, 60);
  assert.equal(targetsFor(profile, sessionsForDay(profile, {}, "2030-03-05"), "2030-03-05").calories, 1700);
});

test("after-workout items follow the workout; dinner stays put and warns", () => {
  const tue = "2030-01-08";
  const moved = { sessions: { "t-c2": { time: "09:00" }, "t-lift": { time: "17:15" } } };
  const s = sessionsForDay(profile, moved, tue);
  const items = Object.fromEntries(routineForDay(profile, moved, tue, s).map((r) => [r.id, r.plannedTime]));
  assert.equal(items.shake, "10:15");
  assert.equal(items.dinner, "17:00");
  assert.equal(items.dessert, "18:15");
  assert.deepEqual(dinnerConflicts(profile, moved, s).map((x) => x.id), ["t-lift"]);
  const dinnerMoved = { ...moved, dinnerTime: "18:30" };
  assert.deepEqual(dinnerConflicts(profile, dinnerMoved, s).map((x) => x.id), []);
  const sat = "2030-01-12";
  const satItems = Object.fromEntries(routineForDay(profile, {}, sat, sessionsForDay(profile, {}, sat)).map((r) => [r.id, r.plannedTime]));
  assert.equal(satItems.lunch, null);
  assert.equal(satItems.shake, null);
  assert.equal(satItems.dessert, "20:00");
});

test("progression suggests only owned weights and respects single kettlebells", () => {
  assert.equal(nextWeight(profile, { implement: "dumbbell", count: 2, weight: 10 }), 20);
  assert.equal(nextWeight(profile, { implement: "kettlebell", count: 1, weight: 10 }), 25);
  assert.equal(nextWeight(profile, { implement: "kettlebell", count: 2, weight: 10 }), null);
  const ex = { implement: "dumbbell", count: 2, weight: 5, repMax: 12 };
  assert.equal(progressionSuggestion(profile, ex, { sets: [{ weight: 5, reps: 12 }, { weight: 5, reps: 11 }] }, 2), null);
  assert.equal(progressionSuggestion(profile, ex, { sets: [{ weight: 5, reps: 12 }, { weight: 5, reps: 12 }] }, 2).weight, 10);
  const big = { implement: "dumbbell", count: 2, weight: 10, repMax: 12 };
  assert.equal(progressionSuggestion(profile, big, { sets: [{ weight: 10, reps: 12 }, { weight: 10, reps: 12 }, { weight: 10, reps: 12 }] }, 3).kind, "slower");
  assert.equal(progressionSuggestion(profile, big, { sets: [{ weight: 10, reps: 15 }, { weight: 10, reps: 15 }, { weight: 10, reps: 15 }] }, 3).weight, 20);
  assert.equal(progressionSuggestion(profile, { implement: "band", repMax: 12 }, { sets: [{ reps: 12 }] }, 1).kind, "variation");
});

test("changed defaults preserve earlier prescriptions, schedule, meals and targets", () => {
  const updated = {
    ...profile,
    protein: { target: 105, win: 95 },
    schedule: {}, routine: [], phases: [],
    history: [{ before: "2030-01-15", plan: profile }],
  };
  assert.equal(profileForDate(updated, "2030-01-14").protein.target, 100);
  assert.equal(profileForDate(updated, "2030-01-15").protein.target, 105);
  const date = "2030-01-14";
  const sessions = sessionsForDay(updated, {}, date);
  assert.equal(sessions.length, 2);
  assert.equal(targetsFor(updated, sessions, date).calories, 2000);
  assert.equal(routineForDay(updated, {}, date, sessions).length, 4);
  assert.equal(sessionsForDay(updated, {}, "2030-01-21").length, 0);
});

test("moved lifts retain original effort and anchored meals; partial logs do not earn progression", () => {
  const original = "2030-01-07", moved = "2030-01-10";
  const session = { ...profile.schedule[1][1], originDate: original, id: "m-lift@2030-01-07", time: "20:00" };
  const rx = prescription(profile, session.originDate);
  assert.equal(rx.sets, 2);
  assert.equal(prescription(profile, moved).sets, 3);
  const day = { added: [session] };
  const sessions = sessionsForDay(profile, day, moved);
  assert.equal(routineForDay(profile, day, moved, sessions).find((r) => r.id === "dessert").plannedTime, "21:00");
  const ex = { implement: "dumbbell", weight: 5, repMax: 10 };
  assert.equal(progressionSuggestion(profile, ex, { sets: [{ weight: 5, reps: 10 }] }, 2), null);
  assert.equal(progressionSuggestion(profile, ex, { sets: [{ weight: 1, reps: 10 }, { weight: 1, reps: 10 }] }, 2), null);
  assert.equal(progressionSuggestion(profile, ex, { skipped: true, sets: [{ weight: 5, reps: 10 }, { weight: 5, reps: 10 }] }, 2), null);
});

test("missed-lift offers do not reach before the start date", () => {
  assert.equal(missedLiftOffers({ ...profile, startDate: "2030-01-08" }, {}, "2030-01-10")[0].session.id, "t-lift");
});

test("missed lifts are offered, never moved, and never double up a day", () => {
  const thu = "2030-01-10";
  const offers = missedLiftOffers(profile, {}, thu);
  assert.equal(offers.length, 1);
  assert.equal(offers[0].session.id, "m-lift");
  assert.equal(offers[0].toDate, thu);
  assert.match(offers[0].note, /Monday's/);
  const done = { "2030-01-07": { lifts: { "m-lift": { completed: true } } } };
  assert.equal(missedLiftOffers(profile, done, thu)[0].session.id, "t-lift");
  const busy = { [thu]: { added: [{ id: "x", type: "lift", time: "07:00" }] } };
  assert.equal(missedLiftOffers(profile, busy, thu).length, 0);
  const sun = "2030-01-13";
  const satOffer = missedLiftOffers(profile, { "2030-01-07": done["2030-01-07"], "2030-01-08": { lifts: { "t-lift": { completed: true } } } }, sun);
  assert.equal(satOffer[0].session.id, "s-lift");
  assert.equal(satOffer[0].canSkip, true);
});

test("weekly averages, rapid-loss warning, protein days, and last session", () => {
  const days = {};
  const weights = [150, 148, 146, 144]; // 2 lb per week
  weights.forEach((w, i) => { days[addDays("2030-01-07", i * 7)] = { weight: w }; });
  assert.equal(weeklyAverages(days, "weight").length, 4);
  assert.equal(rapidLoss(days, "2030-02-04"), true);
  days["2030-01-28"].weight = 147;
  assert.equal(rapidLoss(days, "2030-02-04"), false);

  const food = { "2030-01-07": { food: [{ calories: 500, protein: 95 }] }, "2030-01-08": { food: [{ calories: 500, protein: 101 }, { calories: 1, protein: null }] } };
  assert.deepEqual(proteinHitDays(profile, food, "2030-01-09"), { hit: 1, win: 2, logged: 2 });
  assert.equal(totalsFor(food["2030-01-08"]).unknownProtein, true);

  const lifts = { "2030-01-07": { lifts: { a: { exercises: { sq: { sets: [{ weight: 10, reps: 8 }] } } } } } };
  assert.equal(lastExerciseLog(lifts, "sq", "2030-01-08").date, "2030-01-07");
  assert.equal(lastExerciseLog(lifts, "sq", "2030-01-07"), null);
});
