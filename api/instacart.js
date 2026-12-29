// Vercel serverless function: turn the grocery list into an Instacart shopping
// list page and return a shareable link. INSTACART_API_KEY stays server-side.
// Base URL: prod is https://connect.instacart.com; for a dev key set
// INSTACART_BASE=https://connect.dev.instacart.tools

import { requireUser, PARENTS_ONLY } from "./_auth.js";
import { boundedStringList, parseObjectBody } from "./_request.js";
import { checkRateLimit } from "./_rate-limit.js";

const MAX_ITEMS = 150;
const MAX_ITEM_LENGTH = 100;
const MAX_TITLE_LENGTH = 100;
const RATE_LIMIT = 10;
const RATE_WINDOW_MS = 60_000;

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  const user = await requireUser(req, res, PARENTS_ONLY);
  if (!user) return;

  const rate = checkRateLimit(`instacart:${user.uid}`, RATE_LIMIT, RATE_WINDOW_MS);
  if (!rate.allowed) {
    res.setHeader("Retry-After", String(rate.retryAfterSeconds));
    return res.status(429).json({ error: "Too many requests" });
  }

  const body = parseObjectBody(req.body);
  if (!body) return res.status(400).json({ error: "Invalid request" });
  const items = boundedStringList(body.items, MAX_ITEMS, MAX_ITEM_LENGTH);
  const title = body.title ?? "Family SotU groceries";
  if (items === null || typeof title !== "string" || title.length > MAX_TITLE_LENGTH) {
    return res.status(400).json({ error: "Invalid request" });
  }

  const apiKey = process.env.INSTACART_API_KEY;
  if (!apiKey) return res.status(500).json({ error: "Could not create the Instacart list" });
  const base = process.env.INSTACART_BASE || "https://connect.instacart.com";

  // Instacart matches on product name; strip our quantity suffix ("Lettuce, 1 head" -> "Lettuce")
  const line_items = items
    .map((s) => (s || "").split(" - add ingredients manually")[0].split(",")[0].trim())
    .filter(Boolean)
    .map((name) => ({ name }));

  if (!line_items.length) return res.status(400).json({ error: "No items to send" });

  try {
    const r = await fetch(`${base}/idp/v1/products/products_link`, {
      method: "POST",
      headers: {
        "Accept": "application/json",
        "Content-Type": "application/json",
        "Authorization": `Bearer ${apiKey}`,
      },
      body: JSON.stringify({ title, link_type: "shopping_list", line_items }),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.message || data.error || `Instacart API ${r.status}`);
    res.json({ url: data.products_link_url });
  } catch (e) {
    console.error("Instacart error:", e);
    res.status(500).json({ error: "Could not create the Instacart list" });
  }
}
