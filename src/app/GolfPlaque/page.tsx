"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FadeIn } from "@/components/FadeIn";
import type { LabelInfo, ViewMode } from "./engine";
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
import { derive, displayValue, fmtIn, fmtMM, isValid, type Check } from "./plaque";
import { FORMULA_REVISIONS, LOCKED_READINGS, MEASURED_ON, READINGS, REVISIONS } from "./readings";
import type { ScanStatus } from "./scan";
import type { BronzeStatus } from "./bronze";
import type { ExportKind } from "./exporter";
import { getStation, type Face } from "./stations";

const PlaqueViewer = dynamic(() => import("./PlaqueViewer"), { ssr: false });

const MAIZE = "#FFCB05";

// The readings are final (see readings.ts): everything below is computed once.
const values = READINGS;
const derivation = derive(values);
const params = derivation.params;

// A computed value as shown: inches, or "flat" for the back radius of a plate with no curve.
function derivedText(id: string): string | null {
  const v = derivation.derived[id];
  if (v !== null && v !== undefined) return fmtIn(v);
  if (id === "CURVE_R" && params.curveL === 0) return "flat";
  return null;
}

function revisionNote(id: string): string {
  const r = REVISIONS[id];
  if (r) return `Entered ${LOCKED_READINGS[id] ?? "blank"}. ${r.reason}`;
  const f = FORMULA_REVISIONS[id];
  return f ? `Was ${f.was}. ${f.reason}` : "";
}

function revisionFor(id: string) {
  const r = REVISIONS[id];
  if (!r) return undefined;
  return { from: LOCKED_READINGS[id] ?? "blank", to: r.label ?? displayValue(id, r.value) ?? r.value, reason: r.reason };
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

// ─── PAGE ─────────────────────────────────────────────────────

export default function GolfPlaquePage() {
  const [active, setActive] = useState<string>("VIEW_3D");
  const [nonce, setNonce] = useState(0);
  const [viewportH, setViewportH] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const [view, setView] = useState<ViewMode>("model");
  const [scanStatus, setScanStatus] = useState<ScanStatus>("idle");
  const [bronzeStatus, setBronzeStatus] = useState<BronzeStatus>("idle");
  const exportRef = useRef<((kind: ExportKind) => Promise<Blob>) | null>(null);
  const [exporting, setExporting] = useState<ExportKind | null>(null);
  const [exportFailed, setExportFailed] = useState(false);

  // Track the visual viewport (mobile browser chrome showing and hiding).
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

  const labels = useMemo(() => {
    const out: Record<string, LabelInfo> = {};
    for (const m of MEASUREMENTS) {
      let v = displayValue(m.id, values[m.id]);
      if (v && m.kind === "note" && v.length > 36) v = `${v.slice(0, 34)}…`;
      out[m.id] = { tag: m.id, value: v };
    }
    for (const d of DERIVED) {
      out[d.id] = { tag: d.id, value: derivedText(d.id) };
    }
    return out;
  }, []);

  const required = MEASUREMENTS.filter((m) => !m.optional);
  const doneRequired = required.filter((m) => isValid(m.id, values[m.id])).length;

  const select = useCallback((id: string) => {
    setActive(id);
    setNonce((n) => n + 1);
  }, []);

  const exportCsv = () => {
    const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;
    const lines = [["id", "group", "measurement", "entered", "inches", "mm", "tools", "optional", "note"].join(",")];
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
          esc(revisionNote(m.id)),
        ].join(","),
      );
    }
    for (const d of DERIVED) {
      const n = derivation.derived[d.id];
      lines.push(
        [d.id, d.group, esc(`${d.label} (computed)`), esc(d.formula), n === null ? "" : n.toFixed(4), n === null ? "" : (n * 25.4).toFixed(3), "", "", esc([n === null ? derivedText(d.id) ?? "" : "", revisionNote(d.id)].filter(Boolean).join(" · "))].join(","),
      );
    }
    const blob = new Blob([lines.join("\n")], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "golf-plaque-measurements.csv";
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const downloadModel = async (kind: ExportKind) => {
    const run = exportRef.current;
    if (!run || exporting) return;
    setExporting(kind);
    setExportFailed(false);
    try {
      const blob = await run(kind);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `golf-plaque-hole-13.${kind}`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    } catch {
      setExportFailed(true);
    } finally {
      setExporting(null);
    }
  };

  const copyJson = async () => {
    const payload = {
      plaque: "Tee marker, hole 13 (cast bronze)",
      measured: MEASURED_ON,
      units: "inches",
      readings: Object.fromEntries(
        MEASUREMENTS.map((m) => [
          m.id,
          REVISIONS[m.id]
            ? { entered: LOCKED_READINGS[m.id] ?? null, revised: values[m.id], inches: derivation.num[m.id] ?? null, reason: REVISIONS[m.id].reason }
            : { entered: values[m.id] ?? null, inches: derivation.num[m.id] ?? null },
        ]),
      ),
      computed: derivation.derived,
      formulaRevisions: FORMULA_REVISIONS,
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

  const station = useMemo(() => getStation(active, params), [active]);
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
          <div
            title={`Final readings, ${MEASURED_ON}`}
            className="flex items-center gap-1.5 rounded border border-[#FFCB05]/70 bg-[#FFCB05] px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-[0.14em] text-[#00274C] sm:px-3"
          >
            <svg viewBox="0 0 12 14" className="h-3 w-2.5" aria-hidden="true">
              <rect x="1" y="6" width="10" height="7.5" rx="1" fill="currentColor" />
              <path d="M3.2 6V4.2a2.8 2.8 0 0 1 5.6 0V6" fill="none" stroke="currentColor" strokeWidth="1.6" />
            </svg>
            Locked
          </div>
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
          <PlaqueViewer
            params={params}
            stationId={active}
            stationNonce={nonce}
            labels={labels}
            mode={view}
            onScanStatus={setScanStatus}
            onBronzeStatus={setBronzeStatus}
            exportRef={exportRef}
          />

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

          {/* Model / bronze / scan switch */}
          <div className="absolute right-2 top-2 flex flex-col items-end gap-1 sm:right-4 sm:top-4">
            <div role="group" aria-label="Show" className="flex overflow-hidden rounded border border-[#a8c9f0]/35 bg-[#001c38]/80">
              {(
                [
                  ["model", "Model"],
                  ["bronze", "Bronze"],
                  ["scan", "Scan"],
                ] as const
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  onClick={() => setView(mode)}
                  aria-pressed={view === mode}
                  className={`px-2 py-1 text-[10px] font-bold uppercase tracking-[0.12em] transition sm:px-2.5 sm:tracking-[0.14em] ${
                    view === mode ? "bg-[#FFCB05] text-[#00274C]" : "text-white/80 hover:text-[#FFCB05]"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            {view === "bronze" && (
              <div className="pointer-events-none max-w-[200px] rounded bg-[#001c38]/85 px-1.5 py-0.5 text-right text-[9px] font-bold uppercase leading-snug tracking-[0.16em] text-[#a8c9f0]/85">
                {bronzeStatus === "error" ? (
                  "Bronze did not load"
                ) : bronzeStatus === "ready" ? (
                  <>
                    Colors from the 3D scans<span className="hidden sm:inline"> · on the measured model</span>
                  </>
                ) : (
                  "Loading bronze…"
                )}
              </div>
            )}
            {view === "scan" && (
              <div className="pointer-events-none max-w-[200px] rounded bg-[#001c38]/85 px-1.5 py-0.5 text-right text-[9px] font-bold uppercase leading-snug tracking-[0.16em] text-[#a8c9f0]/85">
                {scanStatus === "error" ? (
                  "Scan did not load"
                ) : scanStatus === "ready" ? (
                  <>
                    Phone 3D scan<span className="hidden sm:inline"> · sized to the measured length and width</span>
                  </>
                ) : (
                  "Loading scan…"
                )}
              </div>
            )}
            <div className="pointer-events-none hidden text-[9px] font-bold uppercase tracking-[0.2em] text-white/35 lg:block">
              Drag to orbit · Scroll to zoom · Right-drag to pan
            </div>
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
              Every reading needed to cut a tight-fit pocket for the back of this plaque, as measured. Tap a row and the
              model flies to that spot.
            </p>
            <p className="mt-2 text-[11px] leading-relaxed text-white/50">
              Final readings, {MEASURED_ON}, locked as entered. Two 3D scans of the plaque later corrected the lengthwise
              curve (now flat), where B3 and B4 sit, and how boss height is computed. Each revised row is tagged and says why.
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
                        revision={revisionFor(row.m.id)}
                        active={active === row.m.id}
                        onSelect={() => select(row.m.id)}
                      />
                    ) : (
                      <DerivedRow
                        key={row.d.id}
                        d={row.d}
                        text={derivedText(row.d.id)}
                        revision={FORMULA_REVISIONS[row.d.id]}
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
              <PanelButton onClick={() => downloadModel("glb")}>{exporting === "glb" ? "Preparing…" : "3D model · GLB"}</PanelButton>
              <PanelButton onClick={() => downloadModel("usdz")}>{exporting === "usdz" ? "Preparing…" : "3D model · USDZ"}</PanelButton>
            </div>
            <p className="text-[11px] leading-snug text-white/55">
              The 3D models carry the bronze colors at real size. Use GLB for Blender, PowerPoint and most 3D tools. Use USDZ for Keynote and iPhone.
              {exportFailed && <span className="text-[#FFCB05]"> The 3D model could not be made. Try again.</span>}
            </p>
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
  revision,
  active,
  onSelect,
}: {
  m: Measurement;
  raw: string;
  inches: number | null;
  revision?: { from: string; to: string; reason: string };
  active: boolean;
  onSelect: () => void;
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
        {revision && (
          <span className="flex-none rounded-sm border border-[#FFCB05]/50 px-1 text-[8px] font-bold uppercase tracking-wider text-[#FFCB05]/85">
            Revised
          </span>
        )}
      </div>
      <div className="mt-2 flex items-center gap-2 pl-[18px]">
        <div
          aria-label={`${m.id} ${m.label}: ${raw || "not recorded"}`}
          className={`min-w-0 flex-1 truncate rounded border bg-[#00172e] px-2.5 py-1.5 font-[family-name:var(--font-plaque-mono)] text-sm text-white ${
            invalid ? "border-[#ff8a7a]/70" : active ? "border-[#FFCB05]/70" : "border-[#a8c9f0]/20"
          }`}
        >
          {raw || <span className="text-white/25">— — —</span>}
        </div>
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
      {revision && (
        <p className="mt-1.5 pl-[18px] font-[family-name:var(--font-plaque-mono)] text-[10px] text-white/45">
          Entered <span className="text-white/70 line-through decoration-[#FFCB05]/60">{revision.from}</span> · revised to {revision.to}
        </p>
      )}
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
          {revision && (
            <p className="text-white/80">
              <span className="mr-1 text-[10px] font-bold uppercase tracking-[0.16em] text-[#FFCB05]/80">Revised</span>
              {revision.reason}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function DerivedRow({
  d,
  text,
  revision,
  active,
  onSelect,
}: {
  d: DerivedDef;
  text: string | null;
  revision?: { was: string; reason: string };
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
        {revision && (
          <span className="flex-none rounded-sm border border-[#FFCB05]/50 px-1 text-[8px] font-bold uppercase tracking-wider text-[#FFCB05]/85">
            Revised
          </span>
        )}
        <span className="flex-none font-[family-name:var(--font-plaque-mono)] text-[12px]">
          {text === null ? <span className="text-white/25">—</span> : <span className="text-[#a8c9f0]">{text}</span>}
        </span>
      </div>
      <div className="mt-0.5 pl-[18px] font-[family-name:var(--font-plaque-mono)] text-[10px] text-white/40">= {d.formula}</div>
      {revision && (
        <div className="mt-0.5 pl-[18px] font-[family-name:var(--font-plaque-mono)] text-[10px] text-white/40">
          was <span className="text-white/60 line-through decoration-[#FFCB05]/60">{revision.was}</span>
        </div>
      )}
      {active && <p className="mt-1.5 pl-[18px] text-[12px] text-white/55">{d.why}</p>}
      {active && revision && (
        <p className="mt-1 pl-[18px] text-[12px] text-white/80">
          <span className="mr-1 text-[10px] font-bold uppercase tracking-[0.16em] text-[#FFCB05]/80">Revised</span>
          {revision.reason}
        </p>
      )}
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

function PanelButton({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className="rounded border border-[#a8c9f0]/35 px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.16em] text-white/80 transition hover:border-[#FFCB05]/70 hover:text-[#FFCB05]"
    >
      {children}
    </button>
  );
}
