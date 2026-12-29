// Vercel serverless function — writes a new event to the family Google Calendar
// using a service account. Credentials stay server-side (no VITE_ prefix).
//   GOOGLE_CLIENT_EMAIL   – the service account email
//   GOOGLE_PRIVATE_KEY    – the service account private key (with \n escapes)
//   GOOGLE_CALENDAR_ID    – the family calendar's ID (share it with the account)
import crypto from "crypto";
import { requireUser, PARENTS_ONLY } from "./_auth.js";
import { parseObjectBody } from "./_request.js";

const TZ = "America/Denver";
const MAX_TITLE_LENGTH = 200;
const MAX_NOTES_LENGTH = 2000;
const ALLOWED_WHO = new Set(["family", "Kelly", "Kevin"]);

function isDateKey(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function isOptionalTime(value) {
  return value == null || value === "" ||
    (typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value));
}

// Returns an error message for the caller, or null when the input is usable.
export function validateEventInput(body) {
  if (!body) return "Invalid request";
  const { title, date, allDay, startTime, endTime, notes, who } = body;
  if (typeof title !== "string" || !title.trim() || !isDateKey(date)) {
    return "Title and date are required";
  }
  if (
    title.length > MAX_TITLE_LENGTH ||
    !isOptionalTime(startTime) ||
    !isOptionalTime(endTime) ||
    (notes != null && (typeof notes !== "string" || notes.length > MAX_NOTES_LENGTH)) ||
    (who != null && !ALLOWED_WHO.has(who)) ||
    (allDay != null && typeof allDay !== "boolean")
  ) {
    return "Invalid request";
  }
  return null;
}

const b64url = (input) =>
  Buffer.from(input).toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");

async function getAccessToken(clientEmail, privateKey) {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: "RS256", typ: "JWT" };
  const claim = {
    iss: clientEmail,
    scope: "https://www.googleapis.com/auth/calendar.events",
    aud: "https://oauth2.googleapis.com/token",
    exp: now + 3600,
    iat: now,
  };
  const unsigned = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(claim))}`;
  const signature = crypto
    .createSign("RSA-SHA256")
    .update(unsigned)
    .sign(privateKey)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
  const jwt = `${unsigned}.${signature}`;

  const resp = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: jwt,
    }),
  });
  const data = await resp.json();
  if (!data.access_token) throw new Error(data.error_description || data.error || "Token request failed");
  return data.access_token;
}

// "18:00" + 60 min -> "19:00"
function addMinutes(timeStr, mins) {
  const [h, m] = timeStr.split(":").map(Number);
  const total = h * 60 + m + mins;
  const hh = String(Math.floor((total % 1440) / 60)).padStart(2, "0");
  const mm = String(total % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

function nextDay(dateStr) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + 1));
  return dt.toISOString().slice(0, 10);
}

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
  if (!(await requireUser(req, res, PARENTS_ONLY))) return;

  const clientEmail = process.env.GOOGLE_CLIENT_EMAIL;
  const rawKey = process.env.GOOGLE_PRIVATE_KEY;
  const calendarId = process.env.GOOGLE_CALENDAR_ID;
  if (!clientEmail || !rawKey || !calendarId) {
    return res.status(500).json({ error: "Could not add the event." });
  }
  const privateKey = rawKey.replace(/\\n/g, "\n");

  const body = parseObjectBody(req.body);
  const inputError = validateEventInput(body);
  if (inputError) return res.status(400).json({ error: inputError });
  const { title, date, allDay, startTime, endTime, notes, who } = body;

  // Attribute the event so the read side can color-code it by person
  const cleanTitle = title.trim();
  const summary = who && who !== "family" ? `${who} - ${cleanTitle}` : cleanTitle;

  let start, end;
  if (allDay || !startTime) {
    start = { date };
    end = { date: nextDay(date) };
  } else {
    const st = startTime;
    const et = endTime && endTime > st ? endTime : addMinutes(st, 60);
    start = { dateTime: `${date}T${st}:00`, timeZone: TZ };
    end = { dateTime: `${date}T${et}:00`, timeZone: TZ };
  }

  try {
    const token = await getAccessToken(clientEmail, privateKey);
    const resp = await fetch(
      `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`,
      {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ summary, description: notes || "", start, end }),
      }
    );
    const data = await resp.json();
    if (!resp.ok) throw new Error(data.error?.message || "Calendar insert failed");
    res.json({ ok: true, id: data.id, htmlLink: data.htmlLink });
  } catch (e) {
    console.error("Create event error:", e);
    res.status(500).json({ error: "Could not add the event." });
  }
}
