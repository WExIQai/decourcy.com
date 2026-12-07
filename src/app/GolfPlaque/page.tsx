"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { FadeIn } from "@/components/FadeIn";
import type { LabelInfo } from "./engine";
import {
  DERIVED,
  DERIVED_AFTER,
  DERIVED_BY_ID,
  GROUPS,
  MEASUREMENT_BY_ID,
  MEASUREMENTS,
  TOOL_LABEL,
  type DerivedDef,
  type Measurement,
} from "./measurements";
import { derive, displayValue, fmtIn, fmtMM, isValid, type Check, type PlaqueParams, type Values } from "./plaque";
import { getStation, type Face } from "./stations";

const PlaqueViewer = dynamic(() => import("./PlaqueViewer"), { ssr: false });

const MAIZE = "#FFCB05";

// ─── SAVED READINGS ───────────────────────────────────────────
// Readings live in localStorage on this device. A tiny external store keeps
// the server render (no readings) and the client render in sync on hydration.

const STORE_KEY = "golfplaque.measurements.v1";
const EMPTY = "{}";
const listeners = new Set<() => void>();
let memory: string | null = null;

function readStore(): string {
  if (memory === null) {
    try {
      memory = localStorage.getItem(STORE_KEY) ?? EMPTY;
    } catch {
      memory = EMPTY;
    }
  }
  return memory;
}

function writeStore(values: Values) {
  memory = JSON.stringify(values);
  try {
    localStorage.setItem(STORE_KEY, memory);
  } catch {
    /* storage full or blocked: keep the in-memory copy */
  }
  listeners.forEach((l) => l());
}

function subscribeStore(cb: () => void) {
  listeners.add(cb);
  const onStorage = (e: StorageEvent) => {
    if (e.key !== STORE_KEY) return;
    memory = e.newValue ?? EMPTY;
    cb();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", onStorage);
  };
}

function parseStore(raw: string): Values {
  try {
    const v = JSON.parse(raw);
    return v && typeof v === "object" ? (v as Values) : {};
  } catch {
    return {};
  }
}

const FACE_LABEL: Record<Face, string> = {
  front: "Front view",
  back: "Back view · face-down",
  section: "Section view",
  "3d": "3D view",
};

type Row = { type: "m"; m: Measurement } | { type: "d"; d: DerivedDef };

function rowsFor(groupId: string): Row[] {
  const rows: Row[] = [];
  for (const m of MEASUREMENTS.filter((x) => x.group === groupId)) {
    rows.push({ type: "m", m });
    for (const d of DERIVED) if (DERIVED_AFTER[d.id] === m.id) rows.push({ type: "d", d });
  }
  return rows;
}

function inputModeFor(m: Measurement): "text" | "decimal" | "numeric" {
  if (m.kind === "count") return "numeric";
  if (m.kind === "weight") return "decimal";
  if (m.kind === "length" && m.tools.every((t) => t === "mic")) return "decimal";
  return "text";
}

// ─── PAGE ─────────────────────────────────────────────────────

export default function GolfPlaquePage() {
  const stored = useSyncExternalStore(subscribeStore, readStore, () => EMPTY);
  const values = useMemo(() => parseStore(stored), [stored]);
  const [active, setActive] = useState<string>("VIEW_3D");
  const [nonce, setNonce] = useState(0);
  const [viewportH, setViewportH] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const inputRefs = useRef(new Map<string, HTMLInputElement>());

  // Keep the layout above the on-screen keyboard (iOS / Android).
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const onResize = () => {
      setViewportH(vv.height);
      window.scrollTo(0, 0);
    };
    vv.addEventListener("resize", onResize);
    return () => vv.removeEventListener("resize", onResize);
  }, []);

  const derivation = useMemo(() => derive(values), [values]);

  // Geometry rebuilds trail typing slightly; labels update on every keystroke.
  const [params, setParams] = useState<PlaqueParams>(derivation.params);
  useEffect(() => {
    const next = derivation.params;
    const t = setTimeout(() => setParams((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next)), 260);
    return () => clearTimeout(t);
  }, [derivation.params]);

  const labels = useMemo(() => {
    const out: Record<string, LabelInfo> = {};
    for (const m of MEASUREMENTS) {
      let v = displayValue(m.id, values[m.id]);
      if (v && m.kind === "note" && v.length > 36) v = `${v.slice(0, 34)}…`;
      out[m.id] = { tag: m.id, value: v };
    }
    for (const d of DERIVED) {
      const v = derivation.derived[d.id];
      out[d.id] = { tag: d.id, value: v === null ? null : fmtIn(v) };
    }
    return out;
  }, [values, derivation.derived]);

  const required = MEASUREMENTS.filter((m) => !m.optional);
  const doneRequired = required.filter((m) => isValid(m.id, values[m.id])).length;

  const select = useCallback((id: string) => {
    setActive(id);
    setNonce((n) => n + 1);
  }, []);

  const focusMeasurement = useCallback(
    (id: string) => {
      const el = inputRefs.current.get(id);
      if (el) {
        el.focus({ preventScroll: true });
        el.scrollIntoView({ block: "center", behavior: "smooth" });
      }
      select(id);
    },
    [select],
  );

  const nextBlank = () => {
    const start = Math.max(0, MEASUREMENTS.findIndex((m) => m.id === active));
    const order = [...MEASUREMENTS.slice(start + 1), ...MEASUREMENTS.slice(0, start + 1)];
    const next = order.find((m) => !m.optional && !isValid(m.id, values[m.id]));
    if (next) focusMeasurement(next.id);
  };

  const onEnter = (id: string) => {
    const i = MEASUREMENTS.findIndex((m) => m.id === id);
    const next = MEASUREMENTS[i + 1];
    if (next) focusMeasurement(next.id);
    else inputRefs.current.get(id)?.blur();
  };

  const setValue = (id: string, raw: string) => writeStore({ ...parseStore(readStore()), [id]: raw });

  const exportCsv = () => {
    const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;
    const lines = [["id", "group", "measurement", "entered", "inches", "mm", "tools", "optional"].join(",")];
    for (const m of MEASUREMENTS) {
      const raw = values[m.id] ?? "";
      const n = derivation.num[m.id];
      lines.push(
        [
          m.id,
          m.group,
          esc(m.label),
          esc(raw),
          n === null || n === undefined ? "" : n.toFixed(4),
          n === null || n === undefined ? "" : (n * 25.4).toFixed(3),
          esc(m.tools.map((t) => TOOL_LABEL[t]).join(" + ")),
          m.optional ? "yes" : "",
        ].join(","),
      );
    }
    for (const d of DERIVED) {
      const n = derivation.derived[d.id];
      lines.push(
        [d.id, d.group, esc(`${d.label} (computed)`), esc(d.formula), n === null ? "" : n.toFixed(4), n === null ? "" : (n * 25.4).toFixed(3), "", ""].join(","),
      );
    }
    const blob = new Blob([lines.join("\n")], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "golf-plaque-measurements.csv";
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const copyJson = async () => {
    const payload = {
      plaque: "Tee marker, hole 13 (cast bronze)",
      units: "inches",
      readings: Object.fromEntries(MEASUREMENTS.map((m) => [m.id, { entered: values[m.id] ?? null, inches: derivation.num[m.id] ?? null }])),
      computed: derivation.derived,
      thread: derivation.thread,
    };
    try {
      await navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      /* clipboard blocked */
    }
  };

  const clearAll = () => {
    if (window.confirm("Clear every measurement saved on this device?")) writeStore({});
  };

  const station = useMemo(() => getStation(active, params), [active, params]);
  const activeM = MEASUREMENT_BY_ID.get(active);
  const activeD = DERIVED_BY_ID.get(active);
  const activeValue = labels[active]?.value ?? null;

  return (
    <div
      className="flex h-dvh flex-col overflow-hidden bg-[#00274C] font-[family-name:var(--font-plaque-sans)] text-white"
      style={viewportH ? { height: `${viewportH}px` } : undefined}
    >
      {/* ─── HEADER ─── */}
      <header className="flex flex-none items-center justify-between gap-3 border-b border-[#FFCB05]/25 bg-[#001c38] px-3 py-2 sm:px-5 sm:py-3">
        <FadeIn className="min-w-0">
          <h1 className="truncate text-sm font-bold uppercase tracking-[0.14em] sm:text-lg">
            <span className="text-[#FFCB05]">Golf Plaque</span>{" "}
            <span className="hidden text-white/90 sm:inline">Fit Measurements</span>
          </h1>
          <p className="hidden truncate text-[10px] font-bold uppercase tracking-[0.22em] text-white/50 sm:block">
            Tee marker · Hole 13 · Cast bronze · Data for a CNC back pocket
          </p>
        </FadeIn>
        <div className="flex flex-none items-center gap-2">
          <div className="text-right">
            <div className="font-[family-name:var(--font-plaque-mono)] text-sm font-semibold text-[#FFCB05] sm:text-base">
              {doneRequired}
              <span className="text-white/40">/{required.length}</span>
            </div>
            <div className="text-[9px] font-bold uppercase tracking-[0.2em] text-white/45">Measured</div>
          </div>
          <button
            onClick={nextBlank}
            className="rounded border border-[#FFCB05]/70 bg-[#FFCB05] px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-[#00274C] transition hover:bg-[#ffd84a] sm:px-3"
          >
            Next blank
          </button>
        </div>
      </header>
      <div className="h-[3px] flex-none bg-[#001c38]">
        <div
          className="h-full bg-[#FFCB05] transition-[width] duration-500"
          style={{ width: `${(doneRequired / required.length) * 100}%` }}
        />
      </div>

      <main className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {/* ─── 3D VIEWER ─── */}
        <section
          className="relative h-[40%] flex-none overflow-hidden border-b border-[#FFCB05]/20 lg:h-auto lg:flex-1 lg:border-b-0 lg:border-r"
          style={{
            backgroundColor: "#00213f",
            backgroundImage: [
              "radial-gradient(ellipse at 50% 45%, rgba(20,80,150,0.35), rgba(0,20,40,0) 70%)",
              "linear-gradient(rgba(143,179,224,0.10) 1px, transparent 1px)",
              "linear-gradient(90deg, rgba(143,179,224,0.10) 1px, transparent 1px)",
              "linear-gradient(rgba(143,179,224,0.045) 1px, transparent 1px)",
              "linear-gradient(90deg, rgba(143,179,224,0.045) 1px, transparent 1px)",
            ].join(","),
            backgroundSize: "100% 100%, 120px 120px, 120px 120px, 24px 24px, 24px 24px",
          }}
        >
          <PlaqueViewer params={params} stationId={active} stationNonce={nonce} labels={labels} />

          {/* HUD: what's in focus */}
          <div className="pointer-events-none absolute left-2 top-2 max-w-[78%] sm:left-4 sm:top-4">
            <div className="text-[9px] font-bold uppercase tracking-[0.22em] text-[#a8c9f0]/80">{FACE_LABEL[station.face]}</div>
            {activeM || activeD ? (
              <div className="mt-1 hidden rounded border border-[#FFCB05]/50 bg-[#001c38]/85 px-2.5 py-1.5 backdrop-blur-sm sm:block">
                <div className="flex items-baseline gap-2">
                  <span className="font-[family-name:var(--font-plaque-mono)] text-[10px] text-[#FFCB05]/80">{active}</span>
                  <span className="truncate text-[11px] font-bold uppercase tracking-wider sm:text-xs">
                    {activeM?.label ?? `${activeD!.label} (computed)`}
                  </span>
                </div>
                <div className="font-[family-name:var(--font-plaque-mono)] text-base font-semibold sm:text-xl" style={{ color: activeValue ? MAIZE : "rgba(255,255,255,0.4)" }}>
                  {activeValue ?? "— — —"}
                </div>
              </div>
            ) : (
              <div className="mt-1 hidden text-[11px] font-bold uppercase tracking-[0.16em] text-white/70 sm:block">
                Pick a measurement to fly to it
              </div>
            )}
          </div>

          <div className="pointer-events-none absolute right-3 top-3 hidden text-[9px] font-bold uppercase tracking-[0.2em] text-white/35 sm:block">
            Drag to orbit · Scroll to zoom · Right-drag to pan
          </div>

          {/* View buttons */}
          <div className="absolute bottom-2 left-2 flex gap-1.5 sm:bottom-4 sm:left-4">
            {(
              [
                ["VIEW_3D", "3D"],
                ["VIEW_FRONT", "Front"],
                ["VIEW_BACK", "Back"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                onClick={() => select(id)}
                className={`rounded border px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] transition ${
                  active === id
                    ? "border-[#FFCB05] bg-[#FFCB05] text-[#00274C]"
                    : "border-[#a8c9f0]/35 bg-[#001c38]/80 text-white/80 hover:border-[#FFCB05]/70"
                }`}
              >
                {label}
              </button>
            ))}
            <button
              onClick={() => setNonce((n) => n + 1)}
              title="Fly back to this measurement's view"
              className="rounded border border-[#a8c9f0]/35 bg-[#001c38]/80 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-white/80 transition hover:border-[#FFCB05]/70"
            >
              Re-center
            </button>
          </div>

          {/* Drawing title block */}
          <div className="pointer-events-none absolute bottom-4 right-4 hidden border border-[#a8c9f0]/30 bg-[#001c38]/70 font-[family-name:var(--font-plaque-mono)] text-[9px] uppercase leading-relaxed tracking-wider text-[#a8c9f0]/70 lg:block">
            <div className="border-b border-[#a8c9f0]/20 px-2 py-1 text-[#FFCB05]/80">Tee marker · Hole 13</div>
            <div className="grid grid-cols-2">
              <span className="border-r border-[#a8c9f0]/20 px-2 py-0.5">Units: in</span>
              <span className="px-2 py-0.5">Scale: NTS</span>
              <span className="border-r border-t border-[#a8c9f0]/20 px-2 py-0.5">Mat&apos;l: bronze</span>
              <span className="border-t border-[#a8c9f0]/20 px-2 py-0.5">
                {doneRequired === 0 ? "Nominal" : doneRequired === required.length ? "As measured" : "Partial"}
              </span>
            </div>
          </div>
        </section>

        {/* ─── MEASUREMENT PANEL ─── */}
        <aside className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-[#001c38] lg:w-[460px] lg:flex-none">
          <FadeIn className="border-b border-[#a8c9f0]/15 px-4 py-4">
            <p className="text-[13px] leading-relaxed text-white/75">
              Every reading needed to cut a tight-fit pocket for the back of this plaque. Tap a row and the model flies to
              that spot. Blank rows are not measured yet; until you fill them in, the model uses the rough 12&quot; × 18&quot; × 1&quot;
              sizing.
            </p>
            <p className="mt-2 text-[11px] leading-relaxed text-white/50">
              Type <Mono>11 15/16</Mono>, <Mono>11.9375</Mono> or <Mono>302 mm</Mono>. Enter jumps to the next reading. Saved
              on this device as you type.
            </p>
          </FadeIn>

          {GROUPS.map((g) => {
            const rows = rowsFor(g.id);
            const ms = MEASUREMENTS.filter((m) => m.group === g.id);
            const done = ms.filter((m) => isValid(m.id, values[m.id])).length;
            return (
              <section key={g.id}>
                <div className="sticky top-0 z-10 border-b border-t border-[#a8c9f0]/15 bg-[#00274C]/95 px-4 py-2 backdrop-blur">
                  <div className="flex items-baseline justify-between gap-2">
                    <h2 className="text-xs font-bold uppercase tracking-[0.2em] text-[#FFCB05]">{g.title}</h2>
                    <span className="font-[family-name:var(--font-plaque-mono)] text-[10px] text-white/45">
                      {done}/{ms.length}
                    </span>
                  </div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-white/40">{g.subtitle}</p>
                </div>
                <FadeIn>
                  {rows.map((row) =>
                    row.type === "m" ? (
                      <MeasurementRow
                        key={row.m.id}
                        m={row.m}
                        raw={values[row.m.id] ?? ""}
                        inches={derivation.num[row.m.id] ?? null}
                        active={active === row.m.id}
                        onSelect={() => select(row.m.id)}
                        onChange={(raw) => setValue(row.m.id, raw)}
                        onEnter={() => onEnter(row.m.id)}
                        inputRef={(el) => {
                          if (el) inputRefs.current.set(row.m.id, el);
                          else inputRefs.current.delete(row.m.id);
                        }}
                      />
                    ) : (
                      <DerivedRow
                        key={row.d.id}
                        d={row.d}
                        value={derivation.derived[row.d.id]}
                        active={active === row.d.id}
                        onSelect={() => select(row.d.id)}
                      />
                    ),
                  )}
                </FadeIn>
              </section>
            );
          })}

          <section>
            <div className="sticky top-0 z-10 border-b border-t border-[#a8c9f0]/15 bg-[#00274C]/95 px-4 py-2 backdrop-blur">
              <h2 className="text-xs font-bold uppercase tracking-[0.2em] text-[#FFCB05]">Cross-checks</h2>
              <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-white/40">Do the readings agree with each other?</p>
            </div>
            <FadeIn className="divide-y divide-[#a8c9f0]/10">
              {derivation.checks.map((c) => (
                <CheckRow key={c.id} c={c} />
              ))}
            </FadeIn>
          </section>

          <FadeIn className="space-y-3 border-t border-[#a8c9f0]/15 px-4 py-5">
            <div className="flex flex-wrap gap-2">
              <PanelButton onClick={exportCsv}>Export CSV</PanelButton>
              <PanelButton onClick={copyJson}>{copied ? "Copied" : "Copy JSON"}</PanelButton>
              <PanelButton onClick={clearAll} danger>
                Clear all
              </PanelButton>
            </div>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[11px] text-white/55">
              <dt className="font-bold uppercase tracking-wider text-white/70">Top</dt>
              <dd>The green / &quot;13&quot; end</dd>
              <dt className="font-bold uppercase tracking-wider text-white/70">Map side</dt>
              <dd>Long edge behind the hole map</dd>
              <dt className="font-bold uppercase tracking-wider text-white/70">Number side</dt>
              <dd>Long edge behind 13 and the yardages</dd>
              <dt className="font-bold uppercase tracking-wider text-white/70">B1–B4</dt>
              <dd>Bosses as seen face-down, top away from you: B1 top-left, B2 top-right, B3 bottom-right, B4 bottom-left</dd>
            </dl>
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-white/35">
              Model, measurement plan and page built with Claude from three phone photos.
            </p>
          </FadeIn>
        </aside>
      </main>
    </div>
  );
}

// ─── ROWS ─────────────────────────────────────────────────────

function Mono({ children }: { children: React.ReactNode }) {
  return <span className="font-[family-name:var(--font-plaque-mono)] text-white/80">{children}</span>;
}

function StatusDot({ state }: { state: "empty" | "done" | "invalid" | "derived" }) {
  const cls =
    state === "done"
      ? "border-[#FFCB05] bg-[#FFCB05]"
      : state === "invalid"
        ? "border-[#ff8a7a] bg-transparent"
        : state === "derived"
          ? "border-[#a8c9f0]/60 bg-[#a8c9f0]/30"
          : "border-white/35 bg-transparent";
  return <span className={`inline-block h-2.5 w-2.5 flex-none rounded-full border ${cls}`} />;
}

function MeasurementRow({
  m,
  raw,
  inches,
  active,
  onSelect,
  onChange,
  onEnter,
  inputRef,
}: {
  m: Measurement;
  raw: string;
  inches: number | null;
  active: boolean;
  onSelect: () => void;
  onChange: (raw: string) => void;
  onEnter: () => void;
  inputRef: (el: HTMLInputElement | null) => void;
}) {
  const shown = displayValue(m.id, raw);
  const invalid = raw.trim() !== "" && shown === null;

  return (
    <div
      onClick={onSelect}
      className={`cursor-pointer border-l-2 px-4 py-3 transition-colors ${
        active ? "border-[#FFCB05] bg-[#00305c]" : "border-transparent hover:bg-[#002547]"
      }`}
    >
      <div className="flex items-center gap-2">
        <StatusDot state={invalid ? "invalid" : shown ? "done" : "empty"} />
        <span className="font-[family-name:var(--font-plaque-mono)] text-[10px] text-[#FFCB05]/75">{m.id}</span>
        <span className="min-w-0 flex-1 truncate text-[12px] font-bold uppercase tracking-wider">{m.label}</span>
        {m.optional && (
          <span className="flex-none rounded-sm border border-white/20 px-1 text-[8px] font-bold uppercase tracking-wider text-white/45">
            Optional
          </span>
        )}
      </div>
      <div className="mt-2 flex items-center gap-2 pl-[18px]">
        <input
          ref={inputRef}
          value={raw}
          onChange={(e) => onChange(e.target.value)}
          onFocus={onSelect}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              onEnter();
            }
          }}
          placeholder={m.placeholder ?? "— — —"}
          inputMode={inputModeFor(m)}
          enterKeyHint="next"
          autoCapitalize="off"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
          aria-label={`${m.id} ${m.label}`}
          className={`w-full min-w-0 flex-1 rounded border bg-[#00172e] px-2.5 py-1.5 font-[family-name:var(--font-plaque-mono)] text-base text-white outline-none transition placeholder:text-white/25 sm:text-sm ${
            invalid ? "border-[#ff8a7a]/70" : active ? "border-[#FFCB05]/70" : "border-[#a8c9f0]/20 focus:border-[#FFCB05]/70"
          }`}
        />
        <div className="w-[104px] flex-none text-right font-[family-name:var(--font-plaque-mono)] text-[11px] leading-tight">
          {invalid ? (
            <span className="text-[#ff8a7a]">Can&apos;t read</span>
          ) : shown ? (
            <>
              <div className="text-[#FFCB05]">{m.kind === "note" ? "noted" : shown}</div>
              {inches !== null && <div className="text-white/40">{fmtMM(inches)}</div>}
            </>
          ) : (
            <span className="text-white/25">blank</span>
          )}
        </div>
      </div>
      {active && (
        <div className="mt-2.5 space-y-1.5 pl-[18px] text-[12px] leading-relaxed">
          <div className="flex flex-wrap gap-1">
            {m.tools.map((t) => (
              <span
                key={t}
                className="rounded-sm border border-[#a8c9f0]/30 px-1.5 py-px text-[9px] font-bold uppercase tracking-[0.14em] text-[#a8c9f0]"
              >
                {TOOL_LABEL[t]}
              </span>
            ))}
          </div>
          <p className="text-white/80">
            <span className="mr-1 text-[10px] font-bold uppercase tracking-[0.16em] text-[#FFCB05]/80">How</span>
            {m.how}
          </p>
          <p className="text-white/55">
            <span className="mr-1 text-[10px] font-bold uppercase tracking-[0.16em] text-[#a8c9f0]/80">Why</span>
            {m.why}
          </p>
        </div>
      )}
    </div>
  );
}

function DerivedRow({
  d,
  value,
  active,
  onSelect,
}: {
  d: DerivedDef;
  value: number | null;
  active: boolean;
  onSelect: () => void;
}) {
  return (
    <div
      onClick={onSelect}
      className={`cursor-pointer border-l-2 bg-[#001a33] px-4 py-2.5 transition-colors ${
        active ? "border-[#a8c9f0] bg-[#00305c]" : "border-transparent hover:bg-[#002547]"
      }`}
    >
      <div className="flex items-center gap-2">
        <StatusDot state="derived" />
        <span className="font-[family-name:var(--font-plaque-mono)] text-[10px] text-[#a8c9f0]/75">{d.id}</span>
        <span className="min-w-0 flex-1 truncate text-[11px] font-bold uppercase tracking-wider text-white/80">{d.label}</span>
        <span className="flex-none font-[family-name:var(--font-plaque-mono)] text-[12px]">
          {value === null ? <span className="text-white/25">—</span> : <span className="text-[#a8c9f0]">{fmtIn(value)}</span>}
        </span>
      </div>
      <div className="mt-0.5 pl-[18px] font-[family-name:var(--font-plaque-mono)] text-[10px] text-white/40">= {d.formula}</div>
      {active && <p className="mt-1.5 pl-[18px] text-[12px] text-white/55">{d.why}</p>}
    </div>
  );
}

function CheckRow({ c }: { c: Check }) {
  const tone =
    c.status === "ok"
      ? "text-[#7fe0a6]"
      : c.status === "warn"
        ? "text-[#FFCB05]"
        : c.status === "info"
          ? "text-[#a8c9f0]"
          : "text-white/30";
  const badge = c.status === "ok" ? "OK" : c.status === "warn" ? "Check" : c.status === "info" ? "Info" : "Waiting";
  return (
    <div className="px-4 py-2.5">
      <div className="flex items-baseline gap-2">
        <span className={`w-14 flex-none text-[9px] font-bold uppercase tracking-[0.16em] ${tone}`}>{badge}</span>
        <span className="min-w-0 flex-1 truncate text-[11px] font-bold uppercase tracking-wider text-white/80">{c.label}</span>
        {c.value && <span className={`flex-none font-[family-name:var(--font-plaque-mono)] text-[12px] ${tone}`}>{c.value}</span>}
      </div>
      <p className="mt-0.5 pl-16 text-[11px] leading-snug text-white/45">{c.note}</p>
    </div>
  );
}

function PanelButton({ children, onClick, danger }: { children: React.ReactNode; onClick: () => void; danger?: boolean }) {
  return (
    <button
      onClick={onClick}
      className={`rounded border px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.16em] transition ${
        danger
          ? "border-[#ff8a7a]/40 text-[#ff8a7a]/80 hover:border-[#ff8a7a]"
          : "border-[#a8c9f0]/35 text-white/80 hover:border-[#FFCB05]/70 hover:text-[#FFCB05]"
      }`}
    >
      {children}
    </button>
  );
}
