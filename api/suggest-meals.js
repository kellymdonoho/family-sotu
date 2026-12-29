// Vercel serverless function: suggest dinner ideas with Claude, based on the
// family's liked/disliked meals. ANTHROPIC_API_KEY stays server-side.

import { callClaude, parseJson } from "./_anthropic.js";
import { requireUser, ALL_FAMILY } from "./_auth.js";
import { boundedStringList, parseObjectBody } from "./_request.js";
import { checkRateLimit } from "./_rate-limit.js";

const MAX_LIST_ITEMS = 50;
const MAX_ITEM_LENGTH = 100;
const MAX_SUGGESTIONS = 12;
const RATE_LIMIT = 5;
const RATE_WINDOW_MS = 60_000;

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  const user = await requireUser(req, res, ALL_FAMILY);
  if (!user) return;

  const rate = checkRateLimit(`suggest-meals:${user.uid}`, RATE_LIMIT, RATE_WINDOW_MS);
  if (!rate.allowed) {
    res.setHeader("Retry-After", String(rate.retryAfterSeconds));
    return res.status(429).json({ error: "Too many requests" });
  }

  const body = parseObjectBody(req.body);
  if (!body) return res.status(400).json({ error: "Invalid request" });
  const liked = boundedStringList(body.liked ?? [], MAX_LIST_ITEMS, MAX_ITEM_LENGTH);
  const disliked = boundedStringList(body.disliked ?? [], MAX_LIST_ITEMS, MAX_ITEM_LENGTH);
  const recent = boundedStringList(body.recent ?? [], MAX_LIST_ITEMS, MAX_ITEM_LENGTH);
  const count = body.count ?? 6;
  if (
    liked === null ||
    disliked === null ||
    recent === null ||
    !Number.isInteger(count) ||
    count < 1 ||
    count > MAX_SUGGESTIONS
  ) {
    return res.status(400).json({ error: "Invalid request" });
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) return res.status(500).json({ error: "Could not get meal suggestions" });

  const prompt = `Suggest ${count} easy weeknight dinner ideas for a busy family with young kids.
Meals they love (lean toward this style): ${liked.length ? liked.join(", ") : "n/a"}.
Meals to avoid: ${disliked.length ? disliked.join(", ") : "none"}.
Recently made (do not repeat these): ${recent.length ? recent.join(", ") : "none"}.
Return ONLY minified JSON: {"suggestions":[{"name":"","time":"","note":"","ingredients":[],"steps":[]}]}. "time" like "30 min". "note" is a short reason, max 8 words. "ingredients" is the full grocery list for that dinner as strings with quantities (e.g. "Ground beef, 1.5 lbs"). "steps" is the cooking instructions as an array of short numbered-free strings, 4-8 steps, using only the ingredients listed.`;

  try {
    const raw = await callClaude(apiKey, prompt, 2048);
    const result = parseJson(raw);
    const suggestions = Array.isArray(result.suggestions)
      ? result.suggestions.filter((s) => s && typeof s === "object").slice(0, count).map((s) => ({
          name: (s.name || "").toString(),
          time: (s.time || "").toString(),
          note: (s.note || "").toString(),
          ingredients: Array.isArray(s.ingredients) ? s.ingredients.map(String) : [],
          steps: Array.isArray(s.steps) ? s.steps.map(String) : [],
        })).filter((s) => s.name)
      : [];
    res.json({ suggestions });
  } catch (e) {
    console.error("Suggest error:", e);
    res.status(500).json({ error: "Could not get meal suggestions" });
  }
}
