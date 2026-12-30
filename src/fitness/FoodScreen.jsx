import { useState } from "react";
import { Droplets, Star, RotateCcw, Plus, Trash2, Utensils } from "lucide-react";
import { addDays, formatTime, newId, routineForDay } from "./logic";
import { Button, Card, Field, inputCls, numOrNull } from "./ui";
import { RoutineRow, TargetSummary, useDay } from "./TodayScreen";
import EstimateCard from "./EstimateCard";

export const WATER_AMOUNTS = [8, 16, 24, 32, 40];

export function WaterButtons({ ctx, date }) {
  const water = ctx.days[date]?.water || [];
  const last = water[water.length - 1];
  return (
    <div>
      <div className="grid grid-cols-5 gap-1.5">
        {WATER_AMOUNTS.map((oz) => (
          <button key={oz} onClick={() => ctx.addWater(date, oz)}
            className="py-2.5 rounded-xl bg-sky-50 border border-sky-100 text-sky-700 text-sm font-bold hover:bg-sky-100">+{oz}</button>
        ))}
      </div>
      {last && (
        <button onClick={() => ctx.removeWater(date, last.id)} className="mt-2 text-xs text-stone-400 underline">
          Undo last ({last.oz} oz)
        </button>
      )}
    </div>
  );
}

export function FoodEditor({ entry = {}, onSave, onCancel, onDelete, withTime, saveLabel = "Save" }) {
  const [form, setForm] = useState({
    name: entry.name || "", calories: entry.calories ?? "", protein: entry.protein ?? "", time: entry.time || "",
  });
  const [error, setError] = useState("");
  return (
    <div className="mt-2 p-3 bg-stone-50 rounded-xl space-y-2">
      <Field label="Name"><input className={inputCls} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
      <div className={"grid gap-2 " + (withTime ? "grid-cols-3" : "grid-cols-2")}>
        <Field label="Calories"><input type="number" inputMode="numeric" className={inputCls} value={form.calories} onChange={(e) => setForm({ ...form, calories: e.target.value })} /></Field>
        <Field label="Protein (g)"><input type="number" inputMode="decimal" className={inputCls} value={form.protein} onChange={(e) => setForm({ ...form, protein: e.target.value })} placeholder="unknown" /></Field>
        {withTime && <Field label="Time"><input type="time" className={inputCls} value={form.time} onChange={(e) => setForm({ ...form, time: e.target.value })} /></Field>}
      </div>
      {error && <p className="text-xs text-rose-600">{error}</p>}
      <div className="flex gap-2">
        <Button small onClick={() => {
          if (!form.name.trim()) { setError("Add a name."); return; }
          const patch = { name: form.name.trim(), calories: numOrNull(form.calories), protein: numOrNull(form.protein) };
          if (withTime) patch.time = form.time || null;
          onSave(patch);
        }}>{saveLabel}</Button>
        {onCancel && <Button small variant="secondary" onClick={onCancel}>Cancel</Button>}
        {onDelete && <Button small variant="danger" onClick={onDelete}><Trash2 className="w-3 h-3" />Delete</Button>}
      </div>
    </div>
  );
}

function nowTime() {
  return new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "America/Denver" });
}

export default function FoodScreen({ ctx }) {
  const { profile, days, date, today } = ctx;
  const { day, sessions } = useDay(ctx, date);
  const routine = routineForDay(profile, day, date, sessions);
  const food = day.food || [];
  const skips = day.routineSkips || {};
  const [manual, setManual] = useState(false);
  const [saveFav, setSaveFav] = useState(false);
  const [restaurant, setRestaurant] = useState(false);
  const [editing, setEditing] = useState(null);
  const time = date === today ? nowTime() : null;

  const recent = [];
  const seen = new Set();
  for (let i = 0; i <= 14 && recent.length < 8; i++) {
    const d = addDays(date, -i);
    for (const f of [...(days[d]?.food || [])].reverse()) {
      const key = f.name.toLowerCase();
      if (f.routineId || seen.has(key)) continue;
      seen.add(key);
      recent.push(f);
    }
  }

  const add = (f) => ctx.logFood(date, { name: f.name, calories: f.calories ?? null, protein: f.protein ?? null, time });

  return (
    <div className="space-y-4">
      <TargetSummary ctx={ctx} date={date} />
      <Card title="Water" icon={Droplets}><WaterButtons ctx={ctx} date={date} /></Card>

      <Card title="Routine meals" icon={Utensils}>
        <div className="space-y-2">
          {routine.map((r) => (
            <RoutineRow key={r.id} ctx={ctx} date={date} item={r} logged={food.find((f) => f.routineId === r.id)} skipped={!!skips[r.id]} />
          ))}
          {!routine.length && <p className="text-xs text-stone-400">No routine meals on this day.</p>}
        </div>
      </Card>

      <Card title="Favorites" icon={Star}>
        <div className="flex flex-wrap gap-1.5">
          {(profile.favorites || []).map((f) => (
            <button key={f.id} onClick={() => add(f)} className="text-left px-3 py-2 rounded-xl bg-amber-50 border border-amber-100 hover:bg-amber-100">
              <span className="block text-sm font-bold text-slate-900">{f.name}</span>
              <span className="block text-xs text-stone-500">{f.calories ?? "?"} cal · {f.protein ?? "?"} g</span>
            </button>
          ))}
          {!(profile.favorites || []).length && <p className="text-xs text-stone-400">Save favorites from manual entry or Settings.</p>}
        </div>
      </Card>

      {recent.length > 0 && (
        <Card title="Repeat a recent meal" icon={RotateCcw}>
          <div className="flex flex-wrap gap-1.5">
            {recent.map((f) => (
              <button key={f.id} onClick={() => add(f)} className="text-left px-3 py-2 rounded-xl bg-stone-50 border border-stone-200 hover:bg-stone-100">
                <span className="block text-sm font-semibold text-slate-900">{f.name}</span>
                <span className="block text-xs text-stone-500">{f.calories ?? "?"} cal · {f.protein ?? "?"} g</span>
              </button>
            ))}
          </div>
        </Card>
      )}

      <EstimateCard ctx={ctx} date={date} defaultTime={time} />

      <Card title="Add food" icon={Plus}>
        {!manual ? <Button onClick={() => setManual(true)} className="w-full"><Plus className="w-4 h-4" />Manual entry</Button> : (
          <>
            <label className="flex items-center gap-2 text-xs text-stone-600">
              <input type="checkbox" checked={saveFav} onChange={(e) => setSaveFav(e.target.checked)} /> Also save as a favorite
            </label>
            <label className="flex items-center gap-2 text-xs text-stone-600 mt-1">
              <input type="checkbox" checked={restaurant} onChange={(e) => setRestaurant(e.target.checked)} /> Restaurant meal
            </label>
            <FoodEditor withTime entry={{ time }} saveLabel="Add" onCancel={() => setManual(false)} onSave={async (patch) => {
              await ctx.logFood(date, restaurant ? { ...patch, restaurant: true } : patch);
              if (saveFav) await ctx.saveProfile({ favorites: [...(ctx.baseProfile.favorites || []), { id: newId("fav"), name: patch.name, calories: patch.calories, protein: patch.protein }] });
              setManual(false); setSaveFav(false); setRestaurant(false);
            }} />
          </>
        )}
      </Card>

      <Card title="Logged on this day">
        <div className="space-y-1.5">
          {food.map((f) => (
            <div key={f.id}>
              <button onClick={() => setEditing(editing === f.id ? null : f.id)} className="w-full flex items-center gap-2 text-left px-3 py-2 rounded-xl bg-stone-50 hover:bg-stone-100">
                <span className="text-xs text-stone-400 w-16">{f.time ? formatTime(f.time) : "—"}</span>
                <span className="flex-1 text-sm text-slate-900">{f.name}{f.restaurant && <span className="ml-1.5 text-[10px] font-bold text-amber-700 bg-amber-50 rounded px-1">Restaurant</span>}</span>
                <span className="text-xs text-stone-500">{f.calories ?? "?"} cal · {f.protein ?? "?"} g</span>
              </button>
              {editing === f.id && f.items?.length > 0 && (
                <ul className="mt-1 px-3 text-xs text-stone-500 space-y-0.5">
                  {f.items.map((i, n) => <li key={n}>{i.name}{i.portion ? ` (${i.portion})` : ""}: {i.calories ?? "?"} cal · {i.protein ?? "?"} g</li>)}
                  <li className="text-stone-400">Item breakdown from the estimate when saved.</li>
                </ul>
              )}
              {editing === f.id && <FoodEditor entry={f} withTime onDelete={async () => { await ctx.removeFood(date, f.id); setEditing(null); }}
                onSave={async (patch) => { await ctx.updateFood(date, f.id, patch); setEditing(null); }} onCancel={() => setEditing(null)} />}
            </div>
          ))}
          {(day.water || []).map((w) => (
            <div key={w.id} className="flex items-center gap-2 px-3 py-2 rounded-xl bg-sky-50">
              <span className="flex-1 text-sm text-sky-800">Water {w.oz} oz</span>
              <button aria-label="Remove water" onClick={() => ctx.removeWater(date, w.id)} className="text-stone-400 hover:text-rose-600"><Trash2 className="w-3.5 h-3.5" /></button>
            </div>
          ))}
          {!food.length && !(day.water || []).length && <p className="text-xs text-stone-400">Nothing logged yet.</p>}
        </div>
      </Card>
    </div>
  );
}
