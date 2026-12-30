// Fixtures use made-up numbers. Real plans and coach instructions live only in
// the owner's private records.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import {
  anthropicCaller, cleanEstimate, cleanMenu, cleanSuggestions, createFitnessAiHandler, MODEL, OWNER_UID,
} from "../api/_fitness-ai.js";
import { verifyRequest } from "../api/_auth.js";
import { createRateLimiter } from "../api/_rate-limit.js";
import { todayFacts, unverifiedNumbers, weeklyFacts, remainingToday } from "../src/fitness/coachFacts.js";

const PARTNER = "J5wNTDQhHlNvXe7Y5HSUg2V44bd2";
const CALENDAR = "Kxq3pJjydkestKZcNOP71JXk2eT2";
const NOW = new Date("2030-01-08T19:00:00Z"); // Tuesday, noon in Denver
const TODAY = "2030-01-08";

const profile = {
  enabled: true, startDate: "2029-12-20", programStart: "2030-01-01", warmupMin: 5,
  goal: { text: "Get stronger", weight: 150, date: "2030-06-01" },
  phases: [{ id: "a", name: "Build", start: "2029-12-01", end: "2030-02-28", liftCalories: 2000, otherCalories: 1900 }],
  protein: { target: 120, win: 100 }, water: { c2: 80, other: 60 },
  schedule: {
    2: [{ id: "t-c2", type: "class", name: "C2", time: "06:00", duration: 60, c2: true },
        { id: "t-lift", type: "lift", workoutId: "upper", name: "Upper", time: "19:00", duration: 45 }],
  },
  routine: [
    { id: "lunch", name: "Lunch", calories: 500, protein: 30, time: "12:00" },
    { id: "dinner", name: "Dinner", calories: 600, protein: 35, time: "17:00", duration: 30, isDinner: true },
  ],
  workouts: { upper: { name: "Upper", exercises: [
    { id: "press", name: "Press", implement: "dumbbell", count: 2, weight: 20, repMin: 8, repMax: 12 },
    { id: "row", name: "Row", implement: "dumbbell", count: 1, weight: 30, repMin: 8, repMax: 12, perSide: true },
    { id: "plank", name: "Plank", implement: "bodyweight", repMin: 30, repMax: 30 },
  ] } },
};
const days = {
  [TODAY]: { date: TODAY, weight: 160.2, food: [{ id: "f1", name: "Eggs", calories: 300, protein: 25, time: "07:00" }] },
  "2030-01-07": { date: "2030-01-07", weight: 160.8, waist: 31, food: [{ id: "f2", name: "Tacos", calories: 900, protein: 40, restaurant: true }] },
  "2029-12-31": { date: "2029-12-31", weight: 161.5 },
};

// ── Pure helpers ────────────────────────────────────────────────────────────
test("facts come from logs and plan, not Claude", () => {
  const facts = todayFacts(profile, days, TODAY);
  assert.deepEqual(facts.targets, { calories: 2000, protein: 120, proteinWin: 100, water: 80 });
  assert.deepEqual(facts.logged, { calories: 300, protein: 25, water: 0, unknownProtein: false });
  assert.deepEqual(remainingToday(facts), { calories: 1700, protein: 95, water: 80 });
  assert.equal(facts.lifts[0].sets, 3);
  assert.deepEqual(facts.lifts[0].exercises.map((e) => e.load), ["2 x 20 lb", "30 lb", "bodyweight"]);
  const week = weeklyFacts(profile, days, TODAY);
  assert.equal(week.averageWeight, 160.5);
  assert.equal(week.priorAverageWeight, 161.5);
  assert.equal(week.restaurantMeals, 1);
  assert.equal(week.averageWaist, 31);
});

test("numbers Claude adds that aren't in the facts are flagged", () => {
  assert.deepEqual(unverifiedNumbers("You ate 300 cal and need 95 g; try 47 more", { a: 300, b: 95 }), [47]);
  assert.deepEqual(unverifiedNumbers("Do 3 sets", {}), []);
});

test("estimates are checked and capped", () => {
  const r = cleanEstimate({ items: [{ name: "Pizza", portion: "2 slices", calories: 570, protein: 24 }, { name: "", calories: 5, protein: 1 }],
    low: 480, high: 700, restaurant: true, question: "Thin or thick crust?", options: ["Thin", "Thick"], note: "" }, false);
  assert.equal(r.items.length, 1);
  assert.equal(r.question, "Thin or thick crust?");
  assert.equal(cleanEstimate({ items: [{ name: "A", portion: "", calories: 100, protein: 1 }], question: "Q?", options: ["x", "y"] }, true).question, "");
  assert.equal(cleanEstimate({ items: [{ name: "A", portion: "", calories: 100, protein: 1 }], question: "Q?", options: ["only one"] }, false).question, "");
  assert.throws(() => cleanEstimate({ items: [{ name: "A", calories: -5, protein: 1 }] }, false));
  const range = cleanEstimate({ items: [{ name: "A", portion: "", calories: 500, protein: 1 }], low: 600, high: 400 }, false);
  assert.ok(range.low <= 500 && range.high >= 500);
  assert.equal(cleanMenu({ orders: [1, 2, 3].map((n) => ({ name: `O${n}`, why: "", items: [{ name: "x", portion: "", calories: 400, protein: 30 }], low: 350, high: 450 })) }).orders.length, 2);
});

test("suggestions outside the rules are dropped", () => {
  const lifts = todayFacts(profile, days, TODAY).lifts;
  const ctx = { kind: "today", targets: { calories: 2000, protein: 120 }, lifts, phase: { name: "Build" }, weighIns: 3 };
  const out = cleanSuggestions([
    { type: "dayTargets", title: "Bump", calories: 2100, protein: 0 },
    { type: "dayTargets", title: "Way off", calories: 1200, protein: 0 },
    { type: "shortLift", title: "Short", exercises: [{ id: "press", sets: 2 }, { id: "made-up", sets: 2 }, { id: "row", sets: 9 }] },
    { type: "phaseCalories", title: "Cut", delta: -150 },
  ], ctx);
  assert.deepEqual(out.map((s) => s.type), ["dayTargets", "shortLift"]);
  assert.deepEqual(out[1].exercises, [{ id: "press", sets: 2 }]);
  const weekly = cleanSuggestions([{ type: "phaseCalories", title: "Cut", delta: -150 }, { type: "phaseCalories", title: "Tiny", delta: -60 }],
    { ...ctx, kind: "weekly", weighIns: 14 });
  assert.deepEqual(weekly.map((s) => s.delta), [-150]);
});

test("real token check rejects unsigned tokens", async () => {
  const enc = (v) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const forged = `${enc({ alg: "none" })}.${enc({ sub: OWNER_UID, email_verified: true, aud: "family-sotu", iss: "https://securetoken.google.com/family-sotu" })}.`;
  assert.equal(await verifyRequest({ headers: { authorization: `Bearer ${forged}` } }), null);
  assert.equal(await verifyRequest({ headers: {} }), null);
});

test("Claude request uses the server key, the chosen model, and structured output", async () => {
  let seen;
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => {
      seen = { headers: req.headers, body: JSON.parse(body), url: req.url };
      res.setHeader("content-type", "application/json");
      if (seen.body.max_tokens === 1) { res.statusCode = 529; return res.end("{}"); }
      res.end(JSON.stringify({ stop_reason: "end_turn", content: [{ type: "text", text: '{"ok":true}' }] }));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const call = anthropicCaller(() => "test-key", base);
    const out = await call({ system: "S", content: "C", schema: { type: "object" }, effort: "low", maxTokens: 100 });
    assert.deepEqual(out, { ok: true });
    assert.equal(seen.url, "/v1/messages");
    assert.equal(seen.headers["x-api-key"], "test-key");
    assert.equal(seen.body.model, MODEL);
    assert.equal(MODEL, "claude-sonnet-5-6");
    assert.deepEqual(seen.body.output_config, { effort: "low", format: { type: "json_schema", schema: { type: "object" } } });
    await assert.rejects(call({ system: "S", content: "C", schema: {}, effort: "low", maxTokens: 1 }), (e) => e.code === "claude-529");
    await assert.rejects(anthropicCaller(() => "", base)({ maxTokens: 5 }), (e) => e.code === "claude-no-key");
  } finally {
    server.close();
  }
});

// ── Endpoint against the database emulator (real rules) ────────────────────
const host = process.env.FIRESTORE_EMULATOR_HOST;
const project = "demo-sotu-rules";
const docs = `http://${host}/v1/projects/${project}/databases/(default)/documents`;
const enc = (v) => Buffer.from(JSON.stringify(v)).toString("base64url");
const token = (uid) => `${enc({ alg: "none", typ: "JWT" })}.${enc({
  sub: uid, user_id: uid, email_verified: true, aud: project, iss: `https://securetoken.google.com/${project}`,
  iat: 1, exp: 9999999999, firebase: { sign_in_provider: "custom" },
})}.`;
const FAMILY = [OWNER_UID, PARTNER, CALENDAR];
// Stands in for the Google signature check, which the emulator's tokens can't pass.
const fakeVerify = async (req) => {
  const m = (req.headers.authorization || "").match(/^Bearer [^.]+\.([^.]+)\./);
  if (!m) return null;
  const { sub } = JSON.parse(Buffer.from(m[1], "base64url").toString());
  return FAMILY.includes(sub) ? { uid: sub } : null;
};
const value = (v) => v === null ? { nullValue: null } : Array.isArray(v) ? { arrayValue: { values: v.map(value) } }
  : typeof v === "object" ? { mapValue: { fields: fieldsOf(v) } } : typeof v === "boolean" ? { booleanValue: v }
  : typeof v === "number" ? { doubleValue: v } : { stringValue: v };
const fieldsOf = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, value(v)]));
async function put(path, data) {
  const r = await fetch(`${docs}/${path}`, { method: "PATCH", headers: { authorization: "Bearer owner", "content-type": "application/json" },
    body: JSON.stringify({ fields: fieldsOf(data) }) });
  assert.equal(r.status, 200, `fixture ${path}`);
}
async function usage() {
  const r = await fetch(`${docs}/fitness/${OWNER_UID}/aiUsage/${TODAY}`, { headers: { authorization: "Bearer owner" } });
  return r.status === 404 ? 0 : Number((await r.json()).fields.count.integerValue);
}
const reply = (body) => ({
  headers: {}, statusCode: 200, body: null,
  setHeader(k, v) { this.headers[k] = v; }, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; },
});
const SECRET_INSTRUCTIONS = "TEST-INSTRUCTIONS-zebra";
const SECRET_MEAL = "TEST-MEAL-walrus";

function setup(claudeImpl) {
  const calls = [], logs = [];
  const handler = createFitnessAiHandler({
    verify: fakeVerify, firestore: { url: `http://${host}/v1`, project }, limiter: createRateLimiter(),
    now: () => NOW, log: (m) => logs.push(m),
    claude: async (req) => { calls.push(req); return claudeImpl(req); },
  });
  const call = async (uid, body) => {
    const res = reply();
    await handler({ method: "POST", headers: uid ? { authorization: `Bearer ${token(uid)}` } : {}, body }, res);
    return res;
  };
  return { call, calls, logs };
}
const estimateReply = () => ({ items: [{ name: "Pizza", portion: "2 slices", calories: 570, protein: 24 }], low: 500, high: 650,
  restaurant: false, question: "", options: [], note: "" });

test("Claude endpoint", { skip: !host }, async (t) => {
  await fetch(`${docs}/fitness/${OWNER_UID}/aiUsage/${TODAY}`, { method: "DELETE", headers: { authorization: "Bearer owner" } });
  await put(`fitness/${OWNER_UID}`, profile);
  for (const [date, d] of Object.entries(days)) await put(`fitness/${OWNER_UID}/days/${date}`, d);
  await put(`fitness/${OWNER_UID}/ai/settings`, { enabled: true, dailyLimit: 4, instructions: SECRET_INSTRUCTIONS });

  await t.test("Kevin, Mom, strangers and signed-out visitors are refused before Claude is called", async () => {
    const { call, calls } = setup(estimateReply);
    for (const [uid, status] of [[PARTNER, 403], [CALENDAR, 403], ["stranger-uid", 401], [null, 401]]) {
      const res = await call(uid, { action: "estimate", text: "toast" });
      assert.equal(res.statusCode, status);
      assert.equal(res.body.result, undefined);
      assert.equal(res.headers["Cache-Control"], "private, no-store");
    }
    assert.equal(calls.length, 0);
    assert.equal(await usage(), 0);
  });

  await t.test("owner estimate sends only the meal, never plan data or instructions", async () => {
    const { call, calls, logs } = setup(estimateReply);
    const res = await call(OWNER_UID, { action: "estimate", text: `2 slices pizza ${SECRET_MEAL}` });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.result.items[0].calories, 570);
    assert.deepEqual(res.body.usage, { used: 1, limit: 4 });
    const sent = JSON.stringify(calls[0]);
    assert.ok(sent.includes(SECRET_MEAL));
    for (const s of [SECRET_INSTRUCTIONS, "Get stronger", "Eggs", "Tacos", "160.2"]) assert.ok(!sent.includes(s), s);
    assert.equal(logs.length, 0);
  });

  await t.test("coach gets app-computed facts and the private instructions", async () => {
    const { call, calls } = setup(() => ({ message: "Lift at 7 pm. You have 1700 cal and 95 g left.", nextAction: "Eat lunch",
      suggestions: [{ type: "shortLift", title: "Short", reason: "", calories: 0, protein: 0, name: "", time: "", delta: 0, exercises: [{ id: "press", sets: 2 }] }] }));
    const res = await call(OWNER_UID, { action: "coach", kind: "today" });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.facts.today.logged.calories, 300);
    assert.deepEqual(res.body.result.unverified, []);
    assert.equal(res.body.result.suggestions[0].sessionId, "t-lift");
    assert.ok(calls[0].system.includes(SECRET_INSTRUCTIONS));
    assert.ok(!JSON.stringify(calls[0]).includes("Tacos"), "today's coach doesn't get other days' food");
  });

  await t.test("a failed Claude call is not counted and logs only a short code", async () => {
    const before = await usage();
    const { call, logs } = setup(() => { throw new Error(`boom ${SECRET_MEAL}`); });
    const res = await call(OWNER_UID, { action: "estimate", text: SECRET_MEAL });
    assert.equal(res.statusCode, 502);
    assert.equal(res.body.error, "unavailable");
    assert.equal(await usage(), before);
    assert.deepEqual(logs, ["fitness-ai: estimate failed (claude)"]);
  });

  await t.test("bad input is refused without using a request", async () => {
    const { call, calls } = setup(estimateReply);
    const before = await usage();
    assert.equal((await call(OWNER_UID, { action: "estimate", photo: { mediaType: "image/jpeg", data: "A".repeat(3_500_001) } })).statusCode, 413);
    assert.equal((await call(OWNER_UID, { action: "estimate", photo: { mediaType: "image/gif", data: "AAAA" } })).statusCode, 400);
    assert.equal((await call(OWNER_UID, { action: "coach", kind: "delete-everything" })).statusCode, 400);
    assert.equal((await call(OWNER_UID, { action: "estimate", text: "" })).statusCode, 400);
    assert.equal(calls.length, 0);
    assert.equal(await usage(), before);
  });

  await t.test("the daily limit holds, even for requests sent at the same time", async () => {
    const { call, calls } = setup(estimateReply);
    const before = await usage();
    assert.equal(before, 2);
    const results = await Promise.all([1, 2, 3, 4, 5].map(() => call(OWNER_UID, { action: "estimate", text: "toast" })));
    const ok = results.filter((r) => r.statusCode === 200).length;
    assert.equal(ok, 2);
    const refused = results.find((r) => r.statusCode === 429);
    assert.deepEqual(refused.body, { error: "limit", used: 4, limit: 4 });
    assert.equal(calls.length, 2);
    assert.equal(await usage(), 4);
  });

  await t.test("turning Claude off stops requests", async () => {
    await put(`fitness/${OWNER_UID}/ai/settings`, { enabled: false, dailyLimit: 15, instructions: SECRET_INSTRUCTIONS });
    const { call, calls } = setup(estimateReply);
    const res = await call(OWNER_UID, { action: "estimate", text: "toast" });
    assert.equal(res.statusCode, 409);
    assert.equal(res.body.error, "off");
    assert.equal(calls.length, 0);
  });
});
