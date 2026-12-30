import { useMemo, useState } from "react";
import { Sun, Dumbbell, Utensils, Sparkles, TrendingUp, Settings as SettingsIcon } from "lucide-react";
import { useFitness } from "./useFitness";
import { useAiSettings } from "./ai";
import { profileForDate, todayKey } from "./logic";
import { DateBar } from "./ui";
import TodayScreen from "./TodayScreen";
import LiftScreen from "./LiftScreen";
import FoodScreen from "./FoodScreen";
import ProgressScreen from "./ProgressScreen";
import SettingsScreen from "./SettingsScreen";
import CoachScreen from "./CoachScreen";

const SCREENS = [
  { id: "today", label: "Today", icon: Sun },
  { id: "lift", label: "Lift", icon: Dumbbell },
  { id: "food", label: "Food", icon: Utensils },
  { id: "coach", label: "Coach", icon: Sparkles },
  { id: "progress", label: "Progress", icon: TrendingUp },
  { id: "settings", label: "Settings", icon: SettingsIcon },
];

export default function FitnessTab({ db, uid, getToken }) {
  const fitness = useFitness(db, uid);
  const ai = useAiSettings(db, uid);
  const today = todayKey();
  const [screen, setScreen] = useState("today");
  const [date, setDate] = useState(today);
  const [liftSessionId, setLiftSessionId] = useState(null);
  const { profile, status } = fitness;
  const minDate = profile?.startDate || today;

  const ctx = useMemo(() => ({
    ...fitness, profile: profile && profileForDate(profile, date), baseProfile: profile, today, date, setDate, minDate,
    openLift: (sessionId) => { setLiftSessionId(sessionId); setScreen("lift"); },
    goTo: setScreen, ai, getToken,
  }), [fitness, ai, getToken, today, date, minDate]);

  if (status === "loading") {
    return <div className="flex justify-center py-12"><div className="w-6 h-6 border-2 border-slate-900 border-t-transparent rounded-full animate-spin" /></div>;
  }
  if (status !== "ready" || !profile?.enabled) {
    return <p className="text-sm text-stone-500 text-center py-12">Fitness isn't available for this account.</p>;
  }

  return (
    <div className="space-y-4">
      {fitness.saveError && <p role="alert" className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-xl p-3">{fitness.saveError}</p>}
      <p role="status" className="text-[11px] text-stone-400 text-right">{fitness.pending ? "Saving, keep Fitness open..." : "Changes saved to your private account"}</p>
      <div className="grid grid-cols-6 gap-0.5 bg-white border border-stone-200 rounded-2xl p-1 shadow-sm">
        {SCREENS.map((s) => {
          const Icon = s.icon;
          const active = screen === s.id;
          return (
            <button key={s.id} onClick={() => setScreen(s.id)}
              className={"flex flex-col items-center gap-0.5 py-2 rounded-xl text-[10px] font-semibold transition-colors " + (active ? "bg-slate-900 text-white" : "text-stone-500 hover:bg-stone-50")}>
              <Icon className="w-4 h-4" />{s.label}
            </button>
          );
        })}
      </div>
      {!["settings", "progress", "coach"].includes(screen) && (
        <DateBar date={date} setDate={setDate} minDate={minDate} today={today} />
      )}
      {screen === "today" && <TodayScreen key={date} ctx={ctx} />}
      {screen === "lift" && <LiftScreen key={date} ctx={ctx} sessionId={liftSessionId} setSessionId={setLiftSessionId} />}
      {screen === "food" && <FoodScreen key={date} ctx={ctx} />}
      {screen === "coach" && <CoachScreen ctx={{ ...ctx, profile: profileForDate(profile, today), date: today }} />}
      {screen === "progress" && <ProgressScreen ctx={ctx} />}
      {screen === "settings" && <SettingsScreen ctx={{ ...ctx, profile }} />}
    </div>
  );
}
