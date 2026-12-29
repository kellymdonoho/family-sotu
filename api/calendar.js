// Vercel serverless function — fetches family calendar iCal and returns JSON
// The ICAL_URL env var stays server-side (no VITE_ prefix) so it never reaches the browser

function addDays(dateKey, days) {
  const date = new Date(`${dateKey}T12:00:00`);
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
}

function formatTime(hour, minute) {
  const numericHour = Number(hour);
  const suffix = numericHour >= 12 ? "PM" : "AM";
  const displayHour = numericHour % 12 || 12;
  return `${displayHour}:${minute} ${suffix}`;
}

function parseRule(raw) {
  return Object.fromEntries((raw || "").split(";").filter(Boolean).map(part => {
    const [key, ...values] = part.split("=");
    return [key, values.join("=")];
  }));
}

function parseExceptionDates(rawValues) {
  return rawValues.flatMap(raw => raw.split(",")).map(value => {
    const clean = value.includes(":") ? value.split(":").pop() : value;
    if (!clean) return null;
    if (!clean.includes("T")) {
      return `${clean.slice(0,4)}-${clean.slice(4,6)}-${clean.slice(6,8)}`;
    }
    const yr = clean.slice(0,4), mo = clean.slice(4,6), dy = clean.slice(6,8);
    const hr = clean.slice(9,11), mn = clean.slice(11,13);
    if (clean.endsWith("Z")) {
      return new Date(`${yr}-${mo}-${dy}T${hr}:${mn}:00Z`)
        .toLocaleDateString("en-CA", { timeZone: "America/Denver" });
    }
    return `${yr}-${mo}-${dy}`;
  }).filter(Boolean);
}

const HIDDEN_EVENT_PATTERNS = [
  /\byoga\b/i,
  /\bpilates\b/i,
  /\bcheck[\s-]?in\b/i,
];

// Expand the common Google Calendar recurrence shapes into individual dates.
// The app only needs a bounded future window, so expansion is capped at 730 days.
function expandDates(startDate, rawRule) {
  if (!rawRule) return [startDate];

  const rule = parseRule(rawRule);
  const freq = rule.FREQ;
  if (!["DAILY", "WEEKLY", "MONTHLY"].includes(freq)) return [startDate];

  const interval = Math.max(1, Number(rule.INTERVAL) || 1);
  const start = new Date(`${startDate}T12:00:00`);
  const startWeekday = start.getDay();
  const byDays = (rule.BYDAY || "").split(",").filter(Boolean).map(day => ({
    SU:0, MO:1, TU:2, WE:3, TH:4, FR:5, SA:6
  }[day.replace(/^[+-]?\d+/, "")])).filter(day => day !== undefined);
  const count = Number(rule.COUNT) || Infinity;
  const until = rule.UNTIL
    ? `${rule.UNTIL.slice(0,4)}-${rule.UNTIL.slice(4,6)}-${rule.UNTIL.slice(6,8)}`
    : addDays(startDate, 730);
  const dates = [];
  let occurrence = 0;

  for (let cursor = new Date(start); cursor <= new Date(`${until}T12:00:00`); cursor.setDate(cursor.getDate() + 1)) {
    const daysSinceStart = Math.round((cursor - start) / 86400000);
    const weeksSinceStart = Math.floor(daysSinceStart / 7);
    const monthDelta = (cursor.getFullYear() - start.getFullYear()) * 12 + cursor.getMonth() - start.getMonth();
    const sameMonthDay = cursor.getDate() === start.getDate();
    let matches = false;

    if (freq === "DAILY") {
      matches = daysSinceStart % interval === 0;
    } else if (freq === "WEEKLY") {
      matches = weeksSinceStart % interval === 0 &&
        (byDays.length ? byDays.includes(cursor.getDay()) : cursor.getDay() === startWeekday);
    } else if (freq === "MONTHLY") {
      matches = monthDelta >= 0 && monthDelta % interval === 0 && sameMonthDay;
    }

    if (!matches) continue;
    occurrence += 1;
    if (occurrence > count) break;
    dates.push(cursor.toISOString().slice(0, 10));
  }

  return dates.length ? dates : [startDate];
}

function parseIcal(text) {
  // Unfold line continuations (iCal wraps long lines)
  const unfolded = text.replace(/\r\n[ \t]/g, "").replace(/\n[ \t]/g, "");
  const events = [];
  const blocks = unfolded.split("BEGIN:VEVENT");
  const cancelledOccurrences = new Map();

  blocks.slice(1).forEach(block => {
    const endIdx = block.indexOf("END:VEVENT");
    if (endIdx === -1) return;
    const evt = block.slice(0, endIdx);
    const getField = (name) => {
      const line = evt.split(/\r?\n/).find(value =>
        value.startsWith(name + ":") || value.startsWith(name + ";")
      );
      return line ? line.split(":").slice(1).join(":").trim() : "";
    };
    const status = getField("STATUS");
    const uid = getField("UID");
    const recurrenceId = getField("RECURRENCE-ID");
    if (status === "CANCELLED" && uid && recurrenceId) {
      const date = parseExceptionDates([recurrenceId])[0];
      if (date) {
        const dates = cancelledOccurrences.get(uid) || new Set();
        dates.add(date);
        cancelledOccurrences.set(uid, dates);
      }
    }
  });

  blocks.slice(1).forEach(block => {
    const endIdx = block.indexOf("END:VEVENT");
    if (endIdx === -1) return;
    const evt = block.slice(0, endIdx);

    const getField = (name) => {
      const lines = evt.split(/\r?\n/);
      for (const line of lines) {
        if (line.startsWith(name + ":") || line.startsWith(name + ";")) {
          return line.split(":").slice(1).join(":").trim()
            .replace(/\\n/g, " ").replace(/\\,/g, ",").replace(/\\;/g, ";");
        }
      }
      return "";
    };
    const getFields = (name) => evt.split(/\r?\n/)
      .filter(line => line.startsWith(name + ":") || line.startsWith(name + ";"))
      .map(line => line.split(":").slice(1).join(":").trim());

    const summary     = getField("SUMMARY");
    const dtstartRaw  = getField("DTSTART");
    const status      = getField("STATUS");
    const uid         = getField("UID");
    const description = getField("DESCRIPTION");
    const location    = getField("LOCATION");
    const recurrence  = getField("RRULE");
    const excludedDates = new Set(parseExceptionDates(getFields("EXDATE")));

    if (
      status === "CANCELLED" ||
      !summary ||
      !dtstartRaw ||
      HIDDEN_EVENT_PATTERNS.some(pattern => pattern.test(summary))
    ) return;

    // Parse the date/time value (may have TZID prefix before the colon)
    const clean = dtstartRaw.includes(":") ? dtstartRaw.split(":").pop() : dtstartRaw;
    const isAllDay = !clean.includes("T");

    let dateStr, timeStr;
    if (isAllDay) {
      dateStr = `${clean.slice(0,4)}-${clean.slice(4,6)}-${clean.slice(6,8)}`;
      timeStr = "All day";
    } else {
      const yr = clean.slice(0,4), mo = clean.slice(4,6), dy = clean.slice(6,8);
      const hr = clean.slice(9,11), mn = clean.slice(11,13);
      const isUTC = clean.endsWith("Z");
      if (isUTC) {
        const d = new Date(`${yr}-${mo}-${dy}T${hr}:${mn}:00Z`);
        // Derive date in Mountain Time so UTC events don't shift to the wrong day.
        dateStr = d.toLocaleDateString("en-CA", { timeZone: "America/Denver" });
        timeStr = d.toLocaleTimeString("en-US", {
          hour: "numeric", minute: "2-digit", hour12: true, timeZone: "America/Denver"
        });
      } else {
        // DTSTART values with TZID (or no timezone suffix) are local wall-clock
        // times. Keep the calendar's displayed date/time instead of parsing them
        // as the server's UTC timezone.
        dateStr = `${yr}-${mo}-${dy}`;
        timeStr = formatTime(hr, mn);
      }
    }

    // Detect who the event belongs to from title keywords
    const lower = summary.toLowerCase();
    let who = "family";
    if (lower.includes("kelly") && !lower.includes("kevin")) who = "Kelly";
    else if (lower.includes("kevin") && !lower.includes("kelly")) who = "Kevin";

    const cancelledDates = cancelledOccurrences.get(uid) || new Set();
    const occurrenceDates = expandDates(dateStr, recurrence)
      .filter(occurrenceDate =>
        !excludedDates.has(occurrenceDate) && !cancelledDates.has(occurrenceDate)
      );
    const baseId = uid || Math.random().toString(36).slice(2);
    occurrenceDates.forEach((occurrenceDate, index) => {
      events.push({
        id: recurrence ? `${baseId}_${index}` : baseId,
        title: summary,
        date: occurrenceDate,
        time: timeStr,
        who,
        notes: description,
        location
      });
    });
  });

  // Return all future/today events, sorted for the app's weekly navigator.
  const todayStr = new Date().toISOString().split("T")[0];
  return events
    .filter(e => e.date >= todayStr)
    .sort((a, b) => a.date.localeCompare(b.date));
}

export default async function handler(req, res) {
  const icalUrl = process.env.ICAL_URL;
  if (!icalUrl) {
    return res.status(500).json({ error: "ICAL_URL environment variable not set" });
  }
  try {
    const response = await fetch(icalUrl);
    if (!response.ok) throw new Error(`iCal fetch failed: ${response.status}`);
    const text = await response.text();
    const events = parseIcal(text);
    // Cache for 5 minutes so every page load doesn't hit Google
    res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=60");
    res.json({ events, fetched: new Date().toISOString() });
  } catch (e) {
    console.error("Calendar error:", e);
    res.status(500).json({ error: e.message });
  }
}
