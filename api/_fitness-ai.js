// Claude food estimates and coaching for the Fitness owner only.
// Files prefixed with "_" are not exposed as routes.
//
// Privacy: the server reads Fitness records with the owner's own sign-in, so
// database rules apply on top of the account check below. Request content
// (food text, photos, questions, replies, coach instructions) is never logged
// or stored; errors are logged as short codes only.

import { checkRateLimit } from "./_rate-limit.js";
import { parseObjectBody } from "./_request.js";
import { addDays, todayKey, TZ } from "../src/fitness/logic.js";
import { goalFacts, remainingToday, todayFacts, unverifiedNumbers, weeklyFacts } from "../src/fitness/coachFacts.js";

export const OWNER_UID = "8FIUQTF9d7MQFa855oNpiTfwwCz1";
export const MODEL = "claude-sonnet-5-6";
export const DEFAULT_DAILY_LIMIT = 15;
const MAX_DAILY_LIMIT = 100;
const MAX_TEXT = 2000;
const MAX_QUESTION = 500;
const MAX_PHOTO_CHARS = 3_500_000;
const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];
const COACH_KINDS = ["today", "dinner", "offtrack", "short", "weekly", "ask"];
const SUGGESTION_TYPES = ["dayTargets", "planFood", "shortLift", "favorite", "phaseCalories"];

const fail = (status, code, extra = {}) => Object.assign(new Error(code), { status, code, extra });

// ── Firestore (REST, as the signed-in owner) ────────────────────────────────
function decode(v) {
  if (!v || "nullValue" in v) return null;
  if ("booleanValue" in v) return v.booleanValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return v.doubleValue;
  if ("stringValue" in v) return v.stringValue;
  if ("timestampValue" in v) return v.timestampValue;
  if ("arrayValue" in v) return (v.arrayValue.values || []).map(decode);
  if ("mapValue" in v) return decodeFields(v.mapValue.fields);
  return null;
}
const decodeFields = (fields = {}) => Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, decode(v)]));

function ownerStore({ url, project }, token, uid) {
  const prefix = `projects/${project}/databases/(default)/documents`;
  const root = `${prefix}/fitness/${uid}`;
  const headers = { authorization: `Bearer ${token}`, "content-type": "application/json" };
  async function get(path) {
    const r = await fetch(`${url}/${root}${path}`, { headers });
    if (r.status === 404) return null;
    if (!r.ok) throw fail(r.status === 403 ? 403 : 502, `store-${r.status}`);
    const d = await r.json();
    return { data: decodeFields(d.fields), updateTime: d.updateTime };
  }
  async function days(from, to) {
    const ref = (date) => ({ referenceValue: `${root}/days/${date}` });
    const r = await fetch(`${url}/${root}:runQuery`, { method: "POST", headers, body: JSON.stringify({ structuredQuery: {
      from: [{ collectionId: "days" }],
      where: { compositeFilter: { op: "AND", filters: [
        { fieldFilter: { field: { fieldPath: "__name__" }, op: "GREATER_THAN_OR_EQUAL", value: ref(from) } },
        { fieldFilter: { field: { fieldPath: "__name__" }, op: "LESS_THAN_OR_EQUAL", value: ref(to) } },
      ] } },
    } }) });
    if (!r.ok) throw fail(502, `days-${r.status}`);
    const out = {};
    for (const row of await r.json()) {
      if (row.document) out[row.document.name.split("/").pop()] = decodeFields(row.document.fields);
    }
    return out;
  }
  // Optimistic update guarded by the document's last update time, so two
  // requests at once cannot both use the last remaining slot.
  async function bumpUsage(date, delta, limit) {
    for (let attempt = 0; attempt < 5; attempt++) {
      const current = await get(`/aiUsage/${date}`);
      const count = Number(current?.data.count) || 0;
      if (delta > 0 && count >= limit) return { allowed: false, used: count };
      const next = Math.max(0, count + delta);
      const r = await fetch(`${url}/${prefix}:commit`, { method: "POST", headers, body: JSON.stringify({ writes: [{
        update: { name: `${root}/aiUsage/${date}`, fields: {
          count: { integerValue: String(next) }, updatedAt: { timestampValue: new Date().toISOString() },
        } },
        currentDocument: current ? { updateTime: current.updateTime } : { exists: false },
      }] }) });
      if (r.ok) return { allowed: true, used: next };
      if (![400, 409, 412].includes(r.status)) throw fail(502, `usage-${r.status}`);
    }
    throw fail(503, "usage-busy");
  }
  return { get, days, bumpUsage };
}

// ── Claude ──────────────────────────────────────────────────────────────────
export function anthropicCaller(getKey, baseUrl = "https://api.anthropic.com") {
  return async ({ system, content, schema, effort, maxTokens }) => {
    const apiKey = getKey();
    if (!apiKey) throw fail(502, "claude-no-key");
    const r = await fetch(`${baseUrl}/v1/messages`, {
      method: "POST",
      headers: { "x-api-key": apiKey, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({
        model: MODEL, max_tokens: maxTokens, system, messages: [{ role: "user", content }],
        output_config: { effort, format: { type: "json_schema", schema } },
      }),
    });
    if (!r.ok) throw fail(502, `claude-${r.status}`);
    const data = await r.json();
    if (data.stop_reason !== "end_turn") throw fail(502, `claude-stop-${data.stop_reason}`);
    const text = (data.content || []).filter((b) => b.type === "text").map((b) => b.text).join("");
    try { return JSON.parse(text); } catch { throw fail(502, "claude-json"); }
  };
}

const obj = (properties) => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });
const S = { type: "string" }, N = { type: "number" };
const ITEM = obj({ name: S, portion: S, calories: N, protein: N });
const SCHEMAS = {
  estimate: obj({ items: { type: "array", items: ITEM }, low: N, high: N, restaurant: { type: "boolean" }, question: S, options: { type: "array", items: S }, note: S }),
  menu: obj({ orders: { type: "array", items: obj({ name: S, why: S, items: { type: "array", items: ITEM }, low: N, high: N }) } }),
  coach: obj({
    message: S, nextAction: S,
    suggestions: { type: "array", items: obj({
      type: { type: "string", enum: SUGGESTION_TYPES }, title: S, reason: S, calories: N, protein: N, name: S, time: S, delta: N,
      exercises: { type: "array", items: obj({ id: S, sets: N }) },
    }) },
  }),
  dinner: obj({ message: S, dinners: { type: "array", items: obj({
    name: S, minutes: N, servings: N, proteinPerServing: N, ingredients: { type: "array", items: S }, steps: { type: "array", items: S },
  }) } }),
};

// ── Input checks ────────────────────────────────────────────────────────────
const str = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const num = (v, min, max) => {
  const n = Number(v);
  return v !== null && v !== "" && Number.isFinite(n) && n >= min && n <= max ? Math.round(n) : null;
};

function readPhoto(photo) {
  if (photo === undefined || photo === null) return null;
  if (typeof photo !== "object" || !PHOTO_TYPES.includes(photo.mediaType) || typeof photo.data !== "string") throw fail(400, "photo");
  if (photo.data.length > MAX_PHOTO_CHARS) throw fail(413, "photo-size");
  if (!/^[A-Za-z0-9+/]+=*$/.test(photo.data)) throw fail(400, "photo");
  return { type: "image", source: { type: "base64", media_type: photo.mediaType, data: photo.data } };
}

function readRequest(body) {
  const action = body?.action;
  if (action === "estimate" || action === "menu") {
    const text = body.text === undefined ? "" : body.text;
    if (typeof text !== "string" || text.length > MAX_TEXT) throw fail(400, "text");
    const photo = readPhoto(body.photo);
    if (!text.trim() && !photo) throw fail(400, "empty");
    let followUp = null;
    if (action === "estimate" && body.followUp !== undefined) {
      const q = body.followUp?.question, a = body.followUp?.answer;
      if (typeof q !== "string" || typeof a !== "string" || !q.trim() || !a.trim() || q.length > 200 || a.length > 200) throw fail(400, "followup");
      followUp = { question: q.trim(), answer: a.trim() };
    }
    return { action, text: text.trim(), photo, followUp };
  }
  if (action === "coach") {
    if (!COACH_KINDS.includes(body.kind)) throw fail(400, "kind");
    const question = body.kind === "ask" ? body.question : "";
    if (body.kind === "ask" && (typeof question !== "string" || !question.trim() || question.length > MAX_QUESTION)) throw fail(400, "question");
    return { action, kind: body.kind, question: question.trim() };
  }
  throw fail(400, "action");
}

// ── Output checks ───────────────────────────────────────────────────────────
function cleanItems(items) {
  return (Array.isArray(items) ? items : []).slice(0, 15).map((i) => ({
    name: str(i?.name, 80), portion: str(i?.portion, 60), calories: num(i?.calories, 0, 3000), protein: num(i?.protein, 0, 250),
  })).filter((i) => i.name && i.calories !== null && i.protein !== null);
}

function withRange(raw, items) {
  const total = items.reduce((s, i) => s + i.calories, 0);
  const low = num(raw?.low, 0, 20000) ?? total;
  const high = num(raw?.high, 0, 20000) ?? total;
  return { low: Math.min(low, total), high: Math.max(high, total) };
}

export function cleanEstimate(raw, answered) {
  const items = cleanItems(raw?.items);
  if (!items.length) throw fail(502, "estimate-empty");
  const question = answered ? "" : str(raw?.question, 160);
  const options = question && Array.isArray(raw?.options) ? raw.options.map((o) => str(o, 40)).filter(Boolean).slice(0, 4) : [];
  const ask = question && options.length >= 2;
  return { items, ...withRange(raw, items), restaurant: raw?.restaurant === true, question: ask ? question : "", options: ask ? options : [], note: str(raw?.note, 200) };
}

export function cleanMenu(raw) {
  const orders = (Array.isArray(raw?.orders) ? raw.orders : []).slice(0, 2).map((o) => {
    const items = cleanItems(o?.items);
    return { name: str(o?.name, 100), why: str(o?.why, 200), items, ...withRange(o, items) };
  }).filter((o) => o.name && o.items.length);
  if (!orders.length) throw fail(502, "menu-empty");
  return { orders };
}

export function cleanSuggestions(list, ctx) {
  const out = [];
  for (const s of (Array.isArray(list) ? list : []).slice(0, 3)) {
    const base = { type: s?.type, title: str(s?.title, 80), reason: str(s?.reason, 200) };
    if (!base.title) continue;
    const positive = (v, min, max) => (Number(v) === 0 ? null : num(v, min, max));
    if (s.type === "dayTargets") {
      const calories = positive(s.calories, 800, 5000), protein = positive(s.protein, 30, 300);
      const okCal = calories === null || (ctx.targets.calories != null && Math.abs(calories - ctx.targets.calories) <= 150 && calories !== ctx.targets.calories);
      const okPro = protein === null || (ctx.targets.protein != null && Math.abs(protein - ctx.targets.protein) <= 30 && protein !== ctx.targets.protein);
      if ((calories !== null || protein !== null) && okCal && okPro) out.push({ ...base, calories, protein });
    } else if (s.type === "planFood" || s.type === "favorite") {
      const name = str(s.name, 80), calories = num(s.calories, 0, 2000), protein = num(s.protein, 0, 150);
      const time = s.type === "planFood" && /^([01]\d|2[0-3]):[0-5]\d$/.test(s.time || "") ? s.time : null;
      if (name && calories !== null && protein !== null) out.push({ ...base, name, calories, protein, ...(s.type === "planFood" ? { time } : {}) });
    } else if (s.type === "shortLift") {
      const lift = ctx.lifts.find((l) => !l.done && !l.started);
      if (!lift) continue;
      const exercises = (Array.isArray(s.exercises) ? s.exercises : [])
        .map((e) => ({ id: str(e?.id, 80), sets: num(e?.sets, 1, lift.sets) }))
        .filter((e, i, all) => e.sets !== null && lift.exercises.some((x) => x.id === e.id) && all.findIndex((y) => y.id === e.id) === i);
      if (exercises.length) out.push({ ...base, sessionId: lift.sessionId, exercises });
    } else if (s.type === "phaseCalories") {
      const delta = num(s.delta, -150, 150);
      if (["weekly", "ask"].includes(ctx.kind) && ctx.phase && ctx.weighIns >= 14 && delta !== null && Math.abs(delta) >= 100) {
        out.push({ ...base, delta, phaseName: ctx.phase.name });
      }
    }
  }
  return out;
}

function cleanDinners(raw) {
  const dinners = (Array.isArray(raw?.dinners) ? raw.dinners : []).map((d) => ({
    name: str(d?.name, 100), minutes: num(d?.minutes, 1, 30), servings: num(d?.servings, 1, 12),
    proteinPerServing: num(d?.proteinPerServing, 0, 150),
    ingredients: (Array.isArray(d?.ingredients) ? d.ingredients : []).map((x) => str(x, 100)).filter(Boolean).slice(0, 20),
    steps: (Array.isArray(d?.steps) ? d.steps : []).map((x) => str(x, 240)).filter(Boolean).slice(0, 10),
  })).filter((d) => d.name && d.minutes !== null && d.ingredients.length && d.steps.length).slice(0, 3);
  if (!dinners.length) throw fail(502, "dinner-empty");
  return { message: str(raw?.message, 600), dinners };
}

// ── Prompts ─────────────────────────────────────────────────────────────────
const ESTIMATE_SYSTEM = `You estimate calories and protein for food in a private fitness log.
- List each food item with a realistic portion, calories, and protein in grams (whole numbers). Use typical US portions unless the user says otherwise.
- low and high are a likely calorie range for the whole meal.
- restaurant is true if this looks like a restaurant or takeout meal.
- Ask at most one question, and only if the answer would change total calories by more than about 20%. Give 2 to 4 short answer options. Otherwise use "" for question and [] for options.
- note is one short sentence about your main assumption.`;

const MENU_SYSTEM = `You pick the 2 best orders from a restaurant menu for someone focused on protein and staying near a calorie target.
- Use only dishes on the menu. Prefer high protein and fitting the remaining calories and protein given.
- For each order give why (one short sentence), the items with portion, calories, protein in grams (whole numbers), and a likely calorie range (low, high).`;

function coachSystem(instructions) {
  return `You are the coach inside a private fitness app. Follow the owner's coach instructions below.
Rules that always apply:
- Use only numbers that appear in FACTS or in the instructions. Don't do your own arithmetic: use the totals and remaining amounts given. If something isn't logged, say so. Never make up logged values, weights, or totals. The app shows the facts next to your reply.
- Be brief: message at most 120 words. nextAction is one specific next step.
- You cannot change anything. Put any change in suggestions; the owner approves each one. Use 0 or "" for fields a suggestion type doesn't use. At most 3 suggestions; use [] if none.
  dayTargets: change today's calorie and/or protein target (calories, protein).
  planFood: a food to eat later today (name, calories, protein, time as HH:MM 24-hour or "").
  shortLift: a shorter version of today's lift; exercises is a list of {id, sets} using ids from FACTS.
  favorite: save a food as a favorite (name, calories, protein).
  phaseCalories: change the current phase's daily calories by delta, 100 to 150 up or down (only with 2+ weeks of weigh-ins).
- Never give medication advice; refer medication questions to her prescriber. For sharp pain, dizziness, or faintness, tell her to stop.

COACH INSTRUCTIONS:
${instructions}`;
}

const TASKS = {
  today: "Give today's plan: the workout with weights, today's targets, and meals with times. Explain briefly, then one next action.",
  offtrack: "She is off track today. Fix only the rest of today from the current time. Never suggest skipping meals, fasting, or extra cardio.",
  short: "She is short on time. Make a 20-minute version of today's lift using only the listed exercises and weights, with fewer sets or exercises. Return it as a shortLift suggestion. Include the warm-up only if it fits.",
  weekly: "Weekly review: average weight, waist, protein days, lifts done, restaurant meals, then one win and one fix. If the same miss happened twice, name the pattern and suggest one change.",
  ask: "Answer her question using the facts.",
};

function nowLabel(now) {
  return now.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: TZ });
}

// ── Handler ─────────────────────────────────────────────────────────────────
export function createFitnessAiHandler({
  verify, claude, firestore = { url: "https://firestore.googleapis.com/v1", project: "family-sotu" },
  limiter = checkRateLimit, now = () => new Date(), log = console.error,
}) {
  return async function handler(req, res) {
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Vary", "Authorization");
    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
    const user = await verify(req);
    if (!user) return res.status(401).json({ error: "Not authorized" });
    if (user.uid !== OWNER_UID) return res.status(403).json({ error: "Not authorized" });

    const rate = limiter(`fitness-ai:${user.uid}`, 8, 60_000);
    if (!rate.allowed) {
      res.setHeader("Retry-After", String(rate.retryAfterSeconds));
      return res.status(429).json({ error: "busy" });
    }

    let action = "unknown";
    let charged = null;
    let store;
    try {
      const input = readRequest(parseObjectBody(req.body));
      action = input.action === "coach" ? `coach-${input.kind}` : input.action;
      const token = req.headers.authorization.slice("Bearer ".length);
      store = ownerStore(firestore, token, user.uid);

      const settings = (await store.get("/ai/settings"))?.data || {};
      const profile = (await store.get(""))?.data;
      if (!settings.enabled || !profile?.enabled) throw fail(409, "off");
      const instructions = str(settings.instructions, 8000);
      const limit = Math.min(MAX_DAILY_LIMIT, Math.max(1, Math.round(Number(settings.dailyLimit)) || DEFAULT_DAILY_LIMIT));

      const current = now();
      const today = todayKey(current);
      const needsHistory = input.action === "coach" && ["weekly", "ask"].includes(input.kind);
      const days = input.action === "estimate" ? {} : await store.days(addDays(today, needsHistory ? -20 : 0), today);

      let request, clean, facts = null;
      if (input.action === "estimate") {
        const content = [
          ...(input.photo ? [input.photo] : []),
          { type: "text", text: `Meal: ${input.text || "(see photo)"}${input.followUp ? `\nYou asked: ${input.followUp.question}\nAnswer: ${input.followUp.answer}\nDo not ask another question; use "" and [].` : ""}` },
        ];
        request = { system: ESTIMATE_SYSTEM, content, schema: SCHEMAS.estimate, effort: "low", maxTokens: 4000 };
        clean = (raw) => cleanEstimate(raw, !!input.followUp);
      } else if (input.action === "menu") {
        const remaining = remainingToday(todayFacts(profile, days, today));
        const content = [
          ...(input.photo ? [input.photo] : []),
          { type: "text", text: `Remaining today: ${JSON.stringify(remaining)}\nMenu:\n${input.text || "(see photo)"}` },
        ];
        request = { system: MENU_SYSTEM, content, schema: SCHEMAS.menu, effort: "low", maxTokens: 5000 };
        clean = cleanMenu;
      } else if (input.kind === "dinner") {
        const dinner = (profile.routine || []).find((r) => r.isDinner);
        facts = { dinners: 3, maxMinutes: 30, proteinPerServingGoal: 35, ...(dinner?.calories ? { herDinnerCalories: dinner.calories } : {}) };
        request = {
          system: coachSystem(instructions), schema: SCHEMAS.dinner, effort: "medium", maxTokens: 8000,
          content: `Suggest 3 family dinners her husband can make in 30 minutes or less, about 35 g protein per serving. Give minutes, servings, protein per serving (estimate), ingredients with amounts, and short steps. message: one sentence on fitting her portion to her dinner calories.\nFACTS: ${JSON.stringify(facts)}`,
        };
        clean = cleanDinners;
      } else {
        const day = todayFacts(profile, days, today);
        if (input.kind === "short" && !day.lifts.some((l) => !l.done && !l.started)) throw fail(400, "nolift");
        const week = needsHistory ? weeklyFacts(profile, days, today) : null;
        facts = {
          goal: goalFacts(profile, today),
          ...(input.kind === "weekly" ? { week } : { today: day }),
          ...(input.kind === "ask" ? { week } : {}),
          ...(input.kind === "offtrack" ? { now: nowLabel(current) } : {}),
          ...(input.kind !== "weekly" ? { remaining: remainingToday(day) } : {}),
        };
        const ctx = { kind: input.kind, targets: day.targets, lifts: day.lifts, phase: goalFacts(profile, today).phase, weighIns: week?.weighInsLast21Days ?? 0 };
        request = {
          system: coachSystem(instructions), schema: SCHEMAS.coach, effort: "medium", maxTokens: 8000,
          content: `${TASKS[input.kind]}${input.kind === "ask" ? `\nQUESTION: ${input.question}` : ""}\nFACTS: ${JSON.stringify(facts)}`,
        };
        clean = (raw) => {
          const suggestions = cleanSuggestions(raw?.suggestions, ctx);
          const message = str(raw?.message, 1500), nextAction = str(raw?.nextAction, 300);
          if (!message) throw fail(502, "coach-empty");
          const said = [message, nextAction, ...suggestions.flatMap((s) => [s.title, s.reason])].join(" ");
          return { message, nextAction, suggestions, unverified: unverifiedNumbers(said, facts, instructions, suggestions, input.question) };
        };
      }

      const usage = await store.bumpUsage(today, 1, limit);
      if (!usage.allowed) throw fail(429, "limit", { used: usage.used, limit });
      charged = today;
      let result;
      try {
        result = clean(await claude(request));
      } catch (e) {
        throw e.status ? e : fail(502, "claude");
      }
      return res.status(200).json({ result, facts, usage: { used: usage.used, limit } });
    } catch (e) {
      const status = e.status || 500;
      log(`fitness-ai: ${action} failed (${e.code || "error"})`);
      // A failed Claude call doesn't use up one of the day's requests.
      if (charged && status >= 500) await store.bumpUsage(charged, -1, Infinity).catch(() => {});
      const error = status === 429 ? "limit" : status === 409 ? "off" : status === 400 && e.code === "nolift" ? "nolift"
        : status === 413 ? "photo-size" : status === 400 ? "invalid" : status === 403 ? "Not authorized" : "unavailable";
      return res.status(status >= 500 ? 502 : status).json({ error, ...e.extra });
    }
  };
}
