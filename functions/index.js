const { onSchedule } = require("firebase-functions/v2/scheduler");
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { initializeApp } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const { getMessaging } = require("firebase-admin/messaging");

initializeApp();

const APP_URL = "https://family-sotu.vercel.app";

// Firebase account IDs. Tokens are stored at fcm_tokens/{uid}, and only the
// account owner can write that doc. Keep in sync with firestore.rules.
const UID_BY_NAME = {
  Kelly: "8FIUQTF9d7MQFa855oNpiTfwwCz1",
  Kevin: "J5wNTDQhHlNvXe7Y5HSUg2V44bd2",
  "Nana & Grumpa": "Kxq3pJjydkestKZcNOP71JXk2eT2",
};
const PARENT_UIDS = new Set([UID_BY_NAME.Kelly, UID_BY_NAME.Kevin]);
const WEEK_ID_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const WEEKDAY_FULL = { 1: "Monday", 2: "Tuesday", 3: "Wednesday", 4: "Thursday", 5: "Friday" };

// ── SATURDAY REMINDER ───────────────────────────────────────────────────────
// Runs every Saturday at 7:00 PM Mountain Time. Sends one push notification
// to each person with a registered FCM token.
exports.sundayMeetingReminder = onSchedule(
  {
    schedule: "0 19 * * 6",
    timeZone: "America/Denver",
  },
  async () => {
    const db = getFirestore();
    const messaging = getMessaging();

    const tokensSnap = await db.collection("fcm_tokens").get();
    if (tokensSnap.empty) {
      console.log("No FCM tokens found");
      return;
    }

    const tokens = tokensSnap.docs.map((doc) => doc.data().token).filter(Boolean);
    if (!tokens.length) return;

    const message = {
      notification: {
        title: "Sunday SotU tomorrow",
        body: "Meeting ready whenever you are. Takes 25 minutes.",
      },
      webpush: {
        notification: {
          icon: `${APP_URL}/icon-192.png`,
          badge: `${APP_URL}/icon-192.png`,
          vibrate: [200, 100, 200],
        },
        fcm_options: {
          link: APP_URL,
        },
      },
      tokens,
    };

    const response = await messaging.sendEachForMulticast(message);
    console.log(`Sent ${response.successCount} / ${tokens.length} notifications`);
    response.responses.forEach((r, i) => {
      if (!r.success) console.error(`Token ${i} failed:`, r.error);
    });

    // Clean up invalid tokens
    const failedTokens = [];
    response.responses.forEach((resp, idx) => {
      if (!resp.success) failedTokens.push(tokensSnap.docs[idx].id);
    });
    await Promise.all(failedTokens.map((id) => db.collection("fcm_tokens").doc(id).delete()));
  }
);

// ── LILY PICK-UP REMINDER ───────────────────────────────────────────────────
// Callable function — the app calls this when parents complete the Sunday
// meeting. Reads the week's logistics from Firestore, figures out who picks
// up Lily each weekday, and sends each person a reminder with their days.
exports.sendPickupReminders = onCall(async (request) => {
  if (!request.auth) {
    throw new HttpsError("unauthenticated", "Not authorized");
  }
  if (!PARENT_UIDS.has(request.auth.uid) || request.auth.token?.email_verified !== true) {
    throw new HttpsError("permission-denied", "Not authorized");
  }

  const weekId = request.data?.weekId;
  if (typeof weekId !== "string" || !WEEK_ID_PATTERN.test(weekId)) {
    throw new HttpsError("invalid-argument", "Invalid request");
  }

  const db = getFirestore();

  // Read the week's logistics data from Firestore
  const weekDoc = await db.collection("sou").doc(weekId).get();
  if (!weekDoc.exists) {
    return { ok: false, message: "No data found for this week." };
  }

  const weekData = weekDoc.data();
  const logistics = weekData.logistics;
  if (!logistics) {
    return { ok: false, message: "No logistics data for this week." };
  }

  // Don't send twice for the same week
  if (weekData.pickupRemindersSent) {
    return { ok: false, message: "Reminders already sent for this week." };
  }

  // Build a map: person name → list of day names they pick up Lily
  const pickupDays = {}; // { Kelly: ["Mon", "Wed"], Kevin: ["Tue", "Thu"] }

  Object.entries(logistics).forEach(([dateKey, dayLog]) => {
    if (!dayLog || !dayLog.lily) return;
    const dow = new Date(dateKey + "T12:00:00Z").getUTCDay();
    if (dow < 1 || dow > 5) return; // weekdays only (Mon-Fri)

    // Determine who picks up Lily:
    //   afterCare="Us" + afterWho=Kelly/Kevin → that parent picks up
    //   afterCare="Nana & Grumpa" → Nana & Grumpa pick up
    if (dayLog.lily.afterCare === "Us" && dayLog.lily.afterWho) {
      const person = dayLog.lily.afterWho;
      if (!pickupDays[person]) pickupDays[person] = [];
      pickupDays[person].push(DAY_NAMES[dow]);
    } else if (dayLog.lily.afterCare === "Nana & Grumpa") {
      if (!pickupDays["Nana & Grumpa"]) pickupDays["Nana & Grumpa"] = [];
      pickupDays["Nana & Grumpa"].push(DAY_NAMES[dow]);
    }
  });

  const people = Object.keys(pickupDays).filter((p) => UID_BY_NAME[p]);
  if (!people.length) {
    return { ok: false, message: "No pick-up assignments found." };
  }

  const messaging = getMessaging();
  const results = [];

  for (const person of people) {
    const days = pickupDays[person];

    const tokenDoc = await db.collection("fcm_tokens").doc(UID_BY_NAME[person]).get();
    const token = tokenDoc.exists ? tokenDoc.data().token : null;
    if (!token) {
      results.push({ person, status: "no_token" });
      continue;
    }

    // Build the message body
    let dayList;
    if (days.length === 1) {
      const dateKey = Object.keys(logistics).find((k) => {
        const dl = logistics[k];
        if (person === "Nana & Grumpa") return dl?.lily?.afterCare === "Nana & Grumpa";
        return dl?.lily?.afterCare === "Us" && dl?.lily?.afterWho === person;
      });
      const dow = new Date(dateKey + "T12:00:00Z").getUTCDay();
      dayList = WEEKDAY_FULL[dow];
    } else {
      dayList = days.join(", ");
    }

    const message = {
      notification: {
        title: "Lily pick-up reminder",
        body: `Remember Lily pick up at 3:27 this week on: ${dayList}`,
      },
      webpush: {
        notification: {
          icon: `${APP_URL}/icon-192.png`,
          badge: `${APP_URL}/icon-192.png`,
          vibrate: [200, 100, 200],
        },
        fcm_options: {
          link: APP_URL,
        },
      },
      token,
    };

    try {
      const resp = await messaging.send(message);
      results.push({ person, status: "sent", messageId: resp });
    } catch (e) {
      console.error(`Pick-up reminder failed for ${person}:`, e);
      results.push({ person, status: "error" });
    }
  }

  // Mark reminders as sent so we don't re-send if called again
  await db.collection("sou").doc(weekId).set(
    { pickupRemindersSent: true },
    { merge: true }
  );

  return { ok: true, results };
});
