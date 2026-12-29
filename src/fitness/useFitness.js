import { useEffect, useMemo, useRef, useState } from "react";
import { collection, doc, onSnapshot, runTransaction } from "firebase/firestore";
import { hasLift, newId, sessionsForDay, todayKey } from "./logic";

const refuse = (message) => Object.assign(new Error(message), { userFacing: true });

export function useFitness(db, uid) {
  const [profile, setProfile] = useState(null);
  const [days, setDays] = useState({});
  const [status, setStatus] = useState("loading");
  const [pending, setPending] = useState(0);
  const [saveError, setSaveError] = useState("");
  const active = useRef(false);

  useEffect(() => {
    active.current = true;
    let profileReady = false, daysReady = false;
    const ready = () => { if (profileReady && daysReady) setStatus("ready"); };
    const failed = (err) => {
      if (!active.current) return;
      setProfile(null);
      setDays({});
      setStatus(err?.code === "permission-denied" ? "denied" : "error");
    };
    const unsubProfile = onSnapshot(doc(db, "fitness", uid), (snap) => {
      if (!active.current) return;
      setProfile(snap.exists() ? snap.data() : null);
      profileReady = true; ready();
    }, failed);
    const unsubDays = onSnapshot(collection(db, "fitness", uid, "days"), (snap) => {
      if (!active.current) return;
      const next = {};
      snap.forEach((d) => { next[d.id] = d.data(); });
      setDays(next);
      daysReady = true; ready();
    }, failed);
    return () => {
      active.current = false;
      unsubProfile();
      unsubDays();
    };
  }, [db, uid]);

  const api = useMemo(() => {
    const profileRef = doc(db, "fitness", uid);
    const dayRef = (date) => doc(db, "fitness", uid, "days", date);
    let queue = Promise.resolve();
    const write = (fn) => {
      if (!active.current) return false;
      setPending((n) => n + 1);
      setSaveError("");
      queue = queue.then(async () => {
        try {
          await runTransaction(db, async (tx) => {
            if (!active.current) throw new Error("Account changed");
            await fn(tx);
          });
          return true;
        } catch (err) {
          // Rule refusals (e.g. a second lift) are shown next to the action instead.
          if (active.current && !err?.userFacing) setSaveError("Could not save your change. Check your connection and try again.");
          return false;
        } finally {
          if (active.current) setPending((n) => n - 1);
        }
      });
      return queue;
    };
    const updateDay = (date, change) => write(async (tx) => {
      const ref = dayRef(date);
      const snap = await tx.get(ref);
      const current = snap.data() || {};
      tx.set(ref, { ...current, date, ...change(current) });
    });
    const saveDay = (date, patch) => updateDay(date, () => patch);
    const changeSession = (date, id, patch) => updateDay(date, (d) => ({
      sessions: { ...d.sessions, [id]: { ...d.sessions?.[id], ...patch } },
    }));

    return {
      saveProfile: (patch) => write(async (tx) => {
        const snap = await tx.get(profileRef);
        const current = snap.data() || {};
        const { history = [], ...plan } = current;
        const before = todayKey();
        const archived = history.some((r) => r.before === before) ? history : [...history, { before, plan }];
        tx.set(profileRef, { ...plan, ...patch, history: archived,
          ...(patch.prompts ? { prompts: { ...plan.prompts, ...patch.prompts } } : {}) });
      }),
      saveDay,
      logFood: (date, entry) => {
        const food = { id: newId("food"), loggedAt: new Date().toISOString(), ...entry };
        return updateDay(date, (d) => ({ food: [...(d.food || []), food] }));
      },
      updateFood: (date, id, patch) => updateDay(date, (d) => ({ food: (d.food || []).map((f) => f.id === id ? { ...f, ...patch } : f) })),
      removeFood: (date, id) => updateDay(date, (d) => ({ food: (d.food || []).filter((f) => f.id !== id) })),
      addWater: (date, oz) => {
        const water = { id: newId("water"), oz, at: new Date().toISOString() };
        return updateDay(date, (d) => ({ water: [...(d.water || []), water] }));
      },
      removeWater: (date, id) => updateDay(date, (d) => ({ water: (d.water || []).filter((w) => w.id !== id) })),
      setRoutineSkip: (date, id, skipped) => updateDay(date, (d) => ({ routineSkips: { ...d.routineSkips, [id]: skipped } })),
      setDinnerTime: (date, time) => saveDay(date, { dinnerTime: time || null }),
      setDayTargets: (date, targets) => saveDay(date, { targets }),
      setSession: changeSession,
      saveLift: (date, id, lift) => updateDay(date, (d) => ({ lifts: { ...d.lifts, [id]: lift } })),
      saveMeasurement: (date, field, value) => saveDay(date, { [field]: value === "" || value === null ? null : Number(value) }),
      addLift: (date, session) => write(async (tx) => {
        const [p, d] = await Promise.all([tx.get(profileRef), tx.get(dayRef(date))]);
        const day = d.data() || {};
        // A skipped lift still occupies the day. Unskip it instead of creating
        // a second lift that could later be re-enabled.
        if (sessionsForDay(p.data(), day, date).some((s) => s.type === "lift")) throw refuse("Lift exists");
        tx.set(dayRef(date), { ...day, date, added: [...(day.added || []), session] });
      }),
      moveSession: async (_profile, fromDate, session, toDate, toTime) => {
        let error = null;
        const ok = await write(async (tx) => {
          const [p, f, t] = await Promise.all([tx.get(profileRef), tx.get(dayRef(fromDate)), tx.get(dayRef(toDate))]);
          const from = f.data() || {}, to = t.data() || {};
          const profile = p.data();
          const liveSession = sessionsForDay(profile, from, fromDate).find((s) => s.id === session.id);
          if (!liveSession || from.lifts?.[session.id]?.completed) throw new Error("Session changed");
          if (toDate === fromDate) {
            tx.set(dayRef(fromDate), { ...from, date: fromDate, sessions: { ...from.sessions,
              [session.id]: { ...from.sessions?.[session.id], time: toTime || null, skipped: false } } });
            return;
          }
          if (session.type === "lift" && sessionsForDay(profile, to, toDate).some((s) => s.type === "lift")) {
            error = "That day already has a lift. Only one lift per day.";
            throw refuse(error);
          }
          const isAdded = (from.added || []).some((s) => s.id === session.id);
          const moved = { ...liveSession, id: isAdded ? session.id : `${session.id}@${session.originDate || fromDate}`, time: toTime || null, skipped: false };
          const remainingLifts = { ...from.lifts };
          delete remainingLifts[session.id];
          tx.set(dayRef(fromDate), { ...from, date: fromDate,
            lifts: remainingLifts,
            ...(isAdded ? { added: from.added.filter((s) => s.id !== session.id) }
              : { sessions: { ...from.sessions, [session.id]: { ...from.sessions?.[session.id], movedTo: toDate } } }) });
          const lifts = { ...to.lifts };
          if (from.lifts?.[session.id]) lifts[moved.id] = from.lifts[session.id];
          tx.set(dayRef(toDate), { ...to, date: toDate, lifts, added: [...(to.added || []), moved] });
        });
        return ok ? null : error || "Could not move the workout. Please try again.";
      },
      restoreSession: async (toDate, session) => {
        let error = null;
        const ok = await write(async (tx) => {
          const origin = session.originDate;
          const [p, t, o] = await Promise.all([tx.get(profileRef), tx.get(dayRef(toDate)), tx.get(dayRef(origin))]);
          const to = t.data() || {}, original = o.data() || {};
          const baseId = session.id.split("@")[0];
          const sessions = { ...original.sessions };
          const restored = { ...sessions[baseId] };
          delete restored.movedTo;
          sessions[baseId] = restored;
          const nextOrigin = { ...original, sessions };
          if (session.type === "lift" && hasLift(sessionsForDay(p.data(), nextOrigin, origin).filter((s) => s.id !== baseId))) {
            error = "The original day already has a lift. Move or skip that one first.";
            throw refuse(error);
          }
          const remainingLifts = { ...to.lifts };
          delete remainingLifts[session.id];
          tx.set(dayRef(toDate), { ...to, lifts: remainingLifts, added: (to.added || []).filter((s) => s.id !== session.id) });
          const lifts = { ...original.lifts };
          if (to.lifts?.[session.id]) lifts[baseId] = to.lifts[session.id];
          tx.set(dayRef(origin), { ...nextOrigin, date: origin, lifts });
        });
        return ok ? null : error || "Could not undo the move. Please try again.";
      },
    };
  }, [db, uid]);

  return { profile, days, status, pending, saveError, ...api };
}
