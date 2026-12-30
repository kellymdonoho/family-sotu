import { useEffect, useState } from "react";
import { doc, onSnapshot, setDoc } from "firebase/firestore";
import { todayKey } from "./logic";

export const DEFAULT_DAILY_LIMIT = 15;

// Claude settings and today's request count, both in the owner's private records.
export function useAiSettings(db, uid) {
  const [settings, setSettings] = useState(null);
  const [used, setUsed] = useState(0);
  const today = todayKey();
  useEffect(() => {
    const unsubSettings = onSnapshot(doc(db, "fitness", uid, "ai", "settings"),
      (snap) => setSettings(snap.exists() ? snap.data() : {}), () => setSettings({}));
    const unsubUsage = onSnapshot(doc(db, "fitness", uid, "aiUsage", today),
      (snap) => setUsed(Number(snap.data()?.count) || 0), () => {});
    return () => { unsubSettings(); unsubUsage(); };
  }, [db, uid, today]);
  return {
    settings,
    enabled: !!settings?.enabled,
    limit: Number(settings?.dailyLimit) || DEFAULT_DAILY_LIMIT,
    used,
    saveSettings: (patch) => setDoc(doc(db, "fitness", uid, "ai", "settings"), { ...patch, updatedAt: new Date().toISOString() }, { merge: true }),
  };
}

const MESSAGES = {
  off: "Claude is turned off. Turn it on in Fitness Settings, or enter food manually.",
  busy: "Too many requests in one minute. Wait a moment and try again.",
  "photo-size": "That photo is too large. Try a closer, simpler photo.",
  invalid: "Claude couldn't use that request. Check what you entered and try again.",
  nolift: "There's no unstarted lift today to shorten.",
  unavailable: "Claude isn't available right now. You can still enter food manually.",
};

export function aiErrorMessage(body, status) {
  if (body?.error === "limit") {
    const count = body.limit ? `all ${body.limit}` : "all your";
    return `You've used ${count} Claude requests for today. They reset at midnight. Manual entry still works, and you can raise the limit in Settings.`;
  }
  if (status === 401 || status === 403) return "Claude is only available to the Fitness owner.";
  return MESSAGES[body?.error] || MESSAGES.unavailable;
}

export async function askClaude(getToken, payload) {
  let res, body = null;
  try {
    const token = await getToken();
    res = await fetch("/api/fitness-ai", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify(payload),
    });
    body = await res.json().catch(() => null);
  } catch {
    return { error: MESSAGES.unavailable };
  }
  if (!res.ok || !body?.result) return { error: aiErrorMessage(body, res.status) };
  return body;
}

// Shrinks a photo in the browser and returns base64 JPEG. The photo is only
// sent with this one request; it is never saved.
export async function photoForClaude(file, maxSide = 1280) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = reject;
      i.src = url;
    });
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.8);
    return { mediaType: "image/jpeg", data: dataUrl.slice(dataUrl.indexOf(",") + 1) };
  } finally {
    URL.revokeObjectURL(url);
  }
}
