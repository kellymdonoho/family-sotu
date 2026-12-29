import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { addDays, formatDate } from "./logic";

export function Card({ title, icon: Icon, right, children, className = "" }) {
  return (
    <div className={"bg-white border border-stone-200 rounded-2xl p-4 shadow-sm " + className}>
      {(title || right) && (
        <div className="flex items-center gap-2 mb-3">
          {Icon && <Icon className="w-4 h-4 text-stone-400 flex-shrink-0" />}
          <h2 className="text-xs font-bold text-slate-900 uppercase tracking-widest flex-1">{title}</h2>
          {right}
        </div>
      )}
      {children}
    </div>
  );
}

export function Button({ children, onClick, variant = "primary", small, disabled, className = "", type = "button" }) {
  const base = "inline-flex items-center justify-center gap-1.5 font-bold rounded-xl transition-colors disabled:opacity-40 ";
  const size = small ? "text-xs px-2.5 py-1.5 " : "text-sm px-3.5 py-2.5 ";
  const styles = {
    primary: "bg-slate-900 text-white hover:bg-slate-800 ",
    secondary: "bg-white border border-stone-200 text-slate-700 hover:bg-stone-50 ",
    soft: "bg-stone-100 text-slate-700 hover:bg-stone-200 ",
    danger: "bg-white border border-rose-200 text-rose-600 hover:bg-rose-50 ",
    success: "bg-emerald-500 text-white hover:bg-emerald-600 ",
  };
  return (
    <button type={type} onClick={onClick} disabled={disabled} className={base + size + styles[variant] + className}>
      {children}
    </button>
  );
}

export const inputCls = "w-full text-sm border border-stone-200 rounded-xl px-3 py-2 focus:outline-none focus:border-slate-400 text-slate-900 bg-white";

export function Field({ label, children, className = "" }) {
  return (
    <label className={"block " + className}>
      <span className="block text-xs font-bold text-stone-500 mb-1">{label}</span>
      {children}
    </label>
  );
}

export function Progress({ label, value, target, unit = "", win, note }) {
  const pct = target ? Math.min(100, Math.round((value / target) * 100)) : 0;
  const reached = target && value >= target;
  const won = win && value >= win;
  return (
    <div>
      <div className="flex items-baseline justify-between mb-1">
        <span className="text-xs font-bold text-stone-500 uppercase tracking-wider">{label}</span>
        <span className="text-sm font-bold text-slate-900">
          {Math.round(value)}{unit}
          <span className="text-stone-400 font-semibold"> / {target ? `${target}${unit}` : "not set"}</span>
        </span>
      </div>
      <div className="h-2 bg-stone-100 rounded-full overflow-hidden">
        <div className={"h-full rounded-full transition-all " + (reached ? "bg-emerald-500" : won ? "bg-emerald-400" : "bg-slate-700")} style={{ width: pct + "%" }} />
      </div>
      {note && <p className="text-xs text-stone-400 mt-1">{note}</p>}
    </div>
  );
}

export function DateBar({ date, setDate, minDate, today }) {
  return (
    <div className="flex items-center gap-2 bg-white border border-stone-200 rounded-2xl px-2 py-1.5 shadow-sm">
      <button aria-label="Previous day" disabled={date <= minDate} onClick={() => setDate(addDays(date, -1))}
        className="p-2 rounded-lg text-stone-500 hover:bg-stone-100 disabled:opacity-30"><ChevronLeft className="w-4 h-4" /></button>
      <div className="flex-1 text-center">
        <p className="text-sm font-bold text-slate-900">{date === today ? "Today" : formatDate(date)}</p>
        {date !== today && <button onClick={() => setDate(today)} className="text-xs text-stone-400 underline">Back to today</button>}
      </div>
      <input type="date" aria-label="Choose date" value={date} min={minDate}
        onChange={(e) => e.target.value && e.target.value >= minDate && setDate(e.target.value)}
        className="text-xs border border-stone-200 rounded-lg px-2 py-1.5 text-slate-700 bg-white w-32" />
      <button aria-label="Next day" onClick={() => setDate(addDays(date, 1))}
        className="p-2 rounded-lg text-stone-500 hover:bg-stone-100"><ChevronRight className="w-4 h-4" /></button>
    </div>
  );
}

// Text/number input that keeps local edits and saves after a short pause or
// on blur, so typing doesn't write on every keystroke.
export function SavingInput({ value, onSave, type = "text", className = inputCls, ...rest }) {
  const [local, setLocal] = useState(value ?? "");
  const timer = useRef(null);
  const latest = useRef(value ?? "");
  useEffect(() => { setLocal(value ?? ""); latest.current = value ?? ""; }, [value]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const flush = () => {
    clearTimeout(timer.current);
    if (local !== latest.current) { latest.current = local; onSave(local); }
  };
  return (
    <input type={type} value={local} className={className} {...rest}
      onChange={(e) => {
        const v = e.target.value;
        setLocal(v);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => { if (v !== latest.current) { latest.current = v; onSave(v); } }, 800);
      }}
      onBlur={flush} />
  );
}

export function numOrNull(v) {
  if (v === "" || v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
