import { useRef, useState } from "react";
import { Camera, Plus, Sparkles, Trash2, X } from "lucide-react";
import { newId } from "./logic";
import { askClaude, photoForClaude } from "./ai";
import { Button, Card, Field, inputCls, numOrNull } from "./ui";

const smallInput = inputCls + " text-xs py-1.5 px-2";
const sum = (items, key) => items.reduce((s, i) => s + (Number(i[key]) || 0), 0);
const mealName = (items) => items.map((i) => i.name).filter(Boolean).join(", ").slice(0, 80);

function toDraft(source, { restaurant, time }) {
  const items = source.items.map((i) => ({ ...i, key: newId("item") }));
  return { items, low: source.low, high: source.high, note: source.note || "", name: (source.name || mealName(items)).slice(0, 80), restaurant, time, favorite: false };
}

function MealEditor({ draft, setDraft, onSave, onCancel, saving }) {
  const items = draft.items;
  const setItem = (key, patch) => setDraft({ ...draft, items: items.map((i) => (i.key === key ? { ...i, ...patch } : i)) });
  const calories = Math.round(sum(items, "calories"));
  const protein = Math.round(sum(items, "protein"));
  const valid = draft.name.trim() && items.length && items.every((i) => i.name.trim() && i.calories !== "" && i.calories !== null);
  return (
    <div className="mt-3 p-3 bg-stone-50 rounded-xl space-y-2">
      <p className="text-[11px] font-bold text-amber-700 uppercase tracking-wider">Estimate, check and edit before saving</p>
      {items.map((i) => (
        <div key={i.key} className="bg-white border border-stone-200 rounded-lg p-2 space-y-1.5">
          <div className="flex gap-1.5">
            <input aria-label="Item name" className={smallInput} value={i.name} onChange={(e) => setItem(i.key, { name: e.target.value })} />
            <button aria-label="Remove item" onClick={() => setDraft({ ...draft, items: items.filter((x) => x.key !== i.key) })}
              className="p-1 text-stone-400 hover:text-rose-600"><Trash2 className="w-3.5 h-3.5" /></button>
          </div>
          <div className="grid grid-cols-[1fr_4.5rem_4rem] gap-1.5">
            <input aria-label="Portion" placeholder="portion" className={smallInput} value={i.portion} onChange={(e) => setItem(i.key, { portion: e.target.value })} />
            <input aria-label="Item calories" type="number" inputMode="numeric" placeholder="cal" className={smallInput} value={i.calories ?? ""}
              onChange={(e) => setItem(i.key, { calories: numOrNull(e.target.value) })} />
            <input aria-label="Item protein" type="number" inputMode="decimal" placeholder="g" className={smallInput} value={i.protein ?? ""}
              onChange={(e) => setItem(i.key, { protein: numOrNull(e.target.value) })} />
          </div>
        </div>
      ))}
      <Button small variant="soft" onClick={() => setDraft({ ...draft, items: [...items, { key: newId("item"), name: "", portion: "", calories: null, protein: null }] })}>
        <Plus className="w-3 h-3" />Add item
      </Button>
      <div className="flex items-baseline justify-between pt-1">
        <span className="text-sm font-bold text-slate-900">Total: {calories} cal · {protein} g protein</span>
      </div>
      {draft.low != null && draft.high != null && (
        <p className="text-xs text-stone-500">Claude's estimate range: {draft.low}–{draft.high} cal{draft.note ? `. ${draft.note}` : ""}</p>
      )}
      <Field label="Meal name"><input className={inputCls} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} /></Field>
      <Field label="Time"><input type="time" className={inputCls} value={draft.time || ""} onChange={(e) => setDraft({ ...draft, time: e.target.value })} /></Field>
      <label className="flex items-center gap-2 text-xs text-stone-600">
        <input type="checkbox" checked={draft.restaurant} onChange={(e) => setDraft({ ...draft, restaurant: e.target.checked })} /> Restaurant meal
      </label>
      <label className="flex items-center gap-2 text-xs text-stone-600">
        <input type="checkbox" checked={draft.favorite} onChange={(e) => setDraft({ ...draft, favorite: e.target.checked })} /> Also save as a favorite
      </label>
      {!valid && <p className="text-xs text-rose-600">Each item needs a name and calories, and the meal needs a name.</p>}
      <div className="flex gap-2">
        <Button disabled={!valid || saving} onClick={() => onSave({ calories, protein })}>Save to log</Button>
        <Button variant="secondary" onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}

export default function EstimateCard({ ctx, date, defaultTime }) {
  const { ai } = ctx;
  const [mode, setMode] = useState("meal");
  const [text, setText] = useState("");
  const [photo, setPhoto] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [question, setQuestion] = useState(null);
  const [orders, setOrders] = useState(null);
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState("");
  const fileRef = useRef(null);

  const clearPhoto = () => {
    setPhoto(null);
    if (fileRef.current) fileRef.current.value = "";
  };
  const reset = () => {
    setText(""); clearPhoto(); setQuestion(null); setOrders(null); setDraft(null); setError("");
  };

  const run = async (followUp) => {
    setBusy(true); setError(""); setSaved("");
    try {
      const encoded = photo ? await photoForClaude(photo).catch(() => null) : null;
      if (photo && !encoded) { setError("Couldn't read that photo. Try another one."); return; }
      const res = await askClaude(ctx.getToken, {
        action: mode === "menu" ? "menu" : "estimate", text,
        ...(encoded ? { photo: encoded } : {}), ...(followUp ? { followUp } : {}),
      });
      if (res.error) { setError(res.error); return; }
      // The photo is kept only while Claude's one question is waiting for an answer.
      if (mode === "menu") {
        setOrders(res.result.orders);
        setDraft(null);
        clearPhoto();
      } else {
        const r = res.result;
        setDraft(toDraft(r, { restaurant: r.restaurant, time: defaultTime || "" }));
        setQuestion(r.question ? { question: r.question, options: r.options } : null);
        if (!r.question) clearPhoto();
      }
    } finally {
      setBusy(false);
    }
  };

  const save = async ({ calories, protein }) => {
    setSaving(true);
    const items = draft.items.map(({ name, portion, calories: c, protein: p }) => ({ name: name.trim(), portion: portion.trim(), calories: c, protein: p }));
    const entry = { name: draft.name.trim(), calories, protein, time: draft.time || null, items, estimated: true, ...(draft.restaurant ? { restaurant: true } : {}) };
    const ok = await ctx.logFood(date, entry);
    if (ok && draft.favorite) {
      await ctx.saveProfile({ favorites: [...(ctx.baseProfile.favorites || []), { id: newId("fav"), name: entry.name, calories, protein }] });
    }
    setSaving(false);
    if (ok) { reset(); setSaved(`Saved ${entry.name}.`); }
  };

  if (!ai.enabled) {
    return (
      <Card title="Estimate a meal" icon={Sparkles}>
        <p className="text-xs text-stone-500">Claude estimates are off. Turn them on in Settings, under Claude. Manual entry below always works.</p>
      </Card>
    );
  }

  return (
    <Card title="Estimate a meal" icon={Sparkles} right={<span className="text-[11px] text-stone-400">{ai.used} of {ai.limit} today</span>}>
      <div className="grid grid-cols-2 gap-1 bg-stone-100 rounded-xl p-1 mb-2">
        {[["meal", "What I ate"], ["menu", "Restaurant menu"]].map(([id, label]) => (
          <button key={id} onClick={() => { setMode(id); setOrders(null); setDraft(null); setQuestion(null); setError(""); }}
            className={"py-1.5 rounded-lg text-xs font-bold " + (mode === id ? "bg-white text-slate-900 shadow-sm" : "text-stone-500")}>{label}</button>
        ))}
      </div>
      <textarea rows={mode === "menu" ? 4 : 2} className={inputCls} value={text} maxLength={2000}
        aria-label={mode === "menu" ? "Menu" : "What did you eat?"}
        placeholder={mode === "menu" ? "Paste the menu or add a photo of it" : "Type or use the keyboard mic, e.g. turkey sandwich and an apple"}
        onChange={(e) => setText(e.target.value)} />
      <div className="flex items-center gap-2 mt-2">
        <label className="inline-flex items-center gap-1.5 text-xs font-bold px-2.5 py-1.5 rounded-xl bg-white border border-stone-200 text-slate-700 cursor-pointer">
          <Camera className="w-3.5 h-3.5" />{photo ? "Change photo" : "Add photo"}
          <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => setPhoto(e.target.files?.[0] || null)} />
        </label>
        {photo && (
          <button onClick={() => { setPhoto(null); if (fileRef.current) fileRef.current.value = ""; }} className="inline-flex items-center gap-1 text-xs text-stone-500">
            <X className="w-3 h-3" />Remove photo
          </button>
        )}
        <Button small className="ml-auto" disabled={busy || (!text.trim() && !photo)} onClick={() => run()}>
          {busy ? "Asking Claude..." : mode === "menu" ? "Pick 2 orders" : "Estimate"}
        </Button>
      </div>
      <p className="text-[11px] text-stone-400 mt-1">Photos are only used for this estimate, then removed. They are never saved.</p>
      {error && <p role="alert" className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-xl p-2 mt-2">{error}</p>}
      {saved && <p role="status" className="text-xs text-emerald-700 mt-2">{saved}</p>}

      {question && (
        <div className="mt-3 p-3 bg-amber-50 border border-amber-100 rounded-xl">
          <p className="text-sm text-slate-900 font-semibold">{question.question}</p>
          <div className="flex flex-wrap gap-1.5 mt-2">
            {question.options.map((o) => (
              <Button key={o} small variant="secondary" disabled={busy} onClick={() => run({ question: question.question, answer: o })}>{o}</Button>
            ))}
            <Button small variant="soft" disabled={busy} onClick={() => { setQuestion(null); clearPhoto(); }}>Skip, use this estimate</Button>
          </div>
        </div>
      )}

      {orders && !draft && (
        <div className="mt-3 space-y-2">
          {orders.map((o) => (
            <div key={o.name} className="p-3 bg-stone-50 rounded-xl">
              <p className="text-sm font-bold text-slate-900">{o.name}</p>
              <p className="text-xs text-stone-500">{o.why}</p>
              <p className="text-xs text-stone-600 mt-1">Estimate: {Math.round(sum(o.items, "calories"))} cal ({o.low}–{o.high}) · {Math.round(sum(o.items, "protein"))} g protein</p>
              <Button small className="mt-2" onClick={() => setDraft(toDraft(o, { restaurant: true, time: defaultTime || "" }))}>Use this order</Button>
            </div>
          ))}
        </div>
      )}

      {draft && <MealEditor draft={draft} setDraft={setDraft} saving={saving} onSave={save} onCancel={() => { setDraft(null); setQuestion(null); clearPhoto(); }} />}
    </Card>
  );
}
