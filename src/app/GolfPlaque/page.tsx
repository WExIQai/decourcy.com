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
import type { DisplayStatus } from "./display";
import {
  CANDIDATES,
  DC01,
  DC02,
  DC02_PARTS,
  DISPLAY_STATIONS,
  DISPLAY_VIEWS,
  dc02Dims,
  displayDims,
  fmtFrac,
  type CandidateId,
} from "./displaySpec";

const PlaqueViewer = dynamic(() => import("./PlaqueViewer"), { ssr: false });
const DisplayViewer = dynamic(() => import("./DisplayViewer"), { ssr: false });

const MAIZE = "#FFCB05";

type Tab = "fit" | "display";

// The readings are final (see readings.ts): everything below is computed once.
const values = READINGS;
const derivation = derive(values);
const params = derivation.params;

// The display's rabbet is cut to the thickest edge reading.
const tMax = Math.max(...["T_TOP", "T_NUM", "T_BOT", "T_MAP"].map((k) => derivation.num[k] ?? params.tEdge));
const dims = displayDims(params, tMax);
const dims2 = dc02Dims(params, dims);
const CANDIDATE_IDS = Object.keys(CANDIDATES) as CandidateId[];
const LATEST: CandidateId = "DC02";
// #display opens the latest candidate; #display-dc01 and #display-dc02 open one by name.
const displayHash = (c: CandidateId) => `#display-${c.toLowerCase()}`;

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
  const [tab, setTab] = useState<Tab>("fit");
  const [candidate, setCandidate] = useState<CandidateId>(LATEST);
  const [dcStation, setDcStation] = useState("DC_3D");
  const [dcNonce, setDcNonce] = useState(0);
  const [displayStatus, setDisplayStatus] = useState<DisplayStatus>("idle");
  // DC-02's lid: where it is headed (a view sets it, the lid button flips it) and where it is now.
  const [lidCmd, setLidCmd] = useState({ deg: 0, nonce: 0 });
  const [lidDeg, setLidDeg] = useState(0);
  const asideRef = useRef<HTMLElement>(null);

  // Each candidate opens on its 3D view.
  const chooseCandidate = useCallback((c: CandidateId) => {
    setCandidate(c);
    setDcStation("DC_3D");
    setDcNonce((n) => n + 1);
    setLidCmd((l) => ({ deg: 0, nonce: l.nonce }));
    setLidDeg(0);
  }, []);

  // #display opens the display tab, so a link can go straight to it.
  useEffect(() => {
    const read = () => {
      const h = window.location.hash.toLowerCase();
      if (!h.startsWith("#display")) return setTab("fit");
      setTab("display");
      chooseCandidate(CANDIDATE_IDS.find((c) => h === displayHash(c)) ?? LATEST);
    };
    read();
    window.addEventListener("hashchange", read);
    return () => window.removeEventListener("hashchange", read);
  }, [chooseCandidate]);

  const switchTab = (t: Tab) => {
    setTab(t);
    window.history.replaceState(null, "", t === "display" ? displayHash(candidate) : window.location.pathname + window.location.search);
    asideRef.current?.scrollTo({ top: 0 });
  };

  const switchCandidate = (c: CandidateId) => {
    if (c === candidate) return;
    chooseCandidate(c);
    window.history.replaceState(null, "", displayHash(c));
    asideRef.current?.scrollTo({ top: 0 });
  };

  const selectDc = useCallback((id: string) => {
    setDcStation(id);
    setDcNonce((n) => n + 1);
    setLidCmd((c) => ({ deg: DISPLAY_STATIONS[id]?.lid ?? 0, nonce: c.nonce }));
  }, []);

  const toggleLid = useCallback(() => {
    setLidCmd((c) => ({ deg: c.deg > 0 ? 0 : DC02.lid.openDeg, nonce: c.nonce + 1 }));
  }, []);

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
            <span className="hidden text-white/90 sm:inline">{tab === "fit" ? "Fit Measurements" : "Display"}</span>
          </h1>
          <p className="hidden truncate text-[10px] font-bold uppercase tracking-[0.22em] text-white/50 sm:block">
            {tab === "fit"
              ? "Tee marker · Hole 13 · Cast bronze · Data for a CNC back pocket"
              : `${CANDIDATES[candidate].name} · ${CONTENT[candidate].title} · Draft for review`}
          </p>
        </FadeIn>
        {tab === "display" ? (
          <div role="group" aria-label="Design candidate" className="flex flex-none items-center gap-2">
            <span className="hidden text-[9px] font-bold uppercase tracking-[0.2em] text-white/45 sm:inline">Candidate</span>
            <div className="flex overflow-hidden rounded border border-[#FFCB05]/70">
              {CANDIDATE_IDS.map((c) => (
                <button
                  key={c}
                  aria-pressed={candidate === c}
                  title={CANDIDATES[c].name}
                  onClick={() => switchCandidate(c)}
                  className={`px-2.5 py-1.5 font-[family-name:var(--font-plaque-mono)] text-[11px] font-semibold transition sm:px-3 ${
                    candidate === c ? "bg-[#FFCB05] text-[#00274C]" : "text-[#FFCB05] hover:bg-[#FFCB05]/10"
                  }`}
                >
                  {CANDIDATES[c].short}
                </button>
              ))}
            </div>
          </div>
        ) : (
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
        )}
      </header>
      <div className="h-[3px] flex-none bg-[#001c38]">
        <div
          className="h-full bg-[#FFCB05] transition-[width] duration-500"
          style={{ width: `${(doneRequired / required.length) * 100}%` }}
        />
      </div>
      <div role="tablist" aria-label="Page" className="flex flex-none border-b border-[#a8c9f0]/15 bg-[#001c38]">
        {(
          [
            ["fit", "Measurements"],
            ["display", "Display"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            onClick={() => switchTab(id)}
            className={`flex-1 border-b-2 px-3 py-2 text-[10px] font-bold uppercase tracking-[0.18em] transition sm:flex-none sm:px-5 ${
              tab === id ? "border-[#FFCB05] text-[#FFCB05]" : "border-transparent text-white/60 hover:text-white"
            }`}
          >
            {label}
            {id === "display" && (
              <span className="ml-1.5 font-[family-name:var(--font-plaque-mono)] text-[9px] tracking-[0.06em] opacity-70">
                {CANDIDATES[candidate].short}
              </span>
            )}
          </button>
        ))}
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
          {tab === "display" ? (
            <DisplayStage
              candidate={candidate}
              station={dcStation}
              nonce={dcNonce}
              status={displayStatus}
              onStatus={setDisplayStatus}
              onSelect={selectDc}
              lidCmd={lidCmd}
              lidDeg={lidDeg}
              onLid={setLidDeg}
              onToggleLid={toggleLid}
            />
          ) : (
          <>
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
          </>
          )}
        </section>

        {/* ─── MEASUREMENT PANEL ─── */}
        <aside ref={asideRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain bg-[#001c38] lg:w-[460px] lg:flex-none">
          {tab === "display" ? (
            <DisplayPanel key={candidate} candidate={candidate} station={dcStation} onSelect={selectDc} />
          ) : (
          <>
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
          </>
          )}
        </aside>
      </main>
    </div>
  );
}

// ─── DISPLAY · DESIGN CANDIDATES ──────────────────────────────

const F = fmtFrac;
const by = (a: number, b: number) => `${F(a)} × ${F(b)}`;

interface CutRow {
  label: string;
  value: string;
  note?: string;
}

interface CutGroup {
  id: string;
  station: string;
  title: string;
  subtitle: string;
  rows: CutRow[];
}

interface HardwareItem {
  qty: string;
  name: string;
  spec: string;
  /** The view that shows the part. */
  station: string;
  source?: { vendor: string; part: string; url: string };
  note?: string;
}

interface CandidateContent {
  title: string;
  lead: string;
  note: string;
  tiles: [string, string][];
  materialsSub: string;
  materials: { swatch: string; name: string; note: string }[];
  cutList: CutGroup[];
  decisions: [string, string][];
  hardware?: HardwareItem[];
  caption: string;
  matl: string;
}

function hardwareText(items: HardwareItem[]): string {
  const rows = items.map((h) => [h.qty, h.name, h.spec, h.source ? `${h.source.vendor} ${h.source.part}` : "", h.source?.url ?? "", h.note ?? ""]);
  return [["Qty", "Part", "Spec", "Candidate", "Link", "Note"], ...rows].map((r) => r.join("\t")).join("\n");
}

const FRAME_ROWS: CutRow[] = [
  { label: "Outside", value: by(...dims.frameOuter) },
  { label: "Face width", value: F(dims.face), note: `Three times the plaque's ${params.lipSide}" lip` },
  { label: "Stock width", value: F(dims.stock) },
  { label: "Front opening", value: by(...dims.opening) },
  { label: "Rabbet", value: by(dims.rabbetW, dims.rabbetD), note: "Wide × deep, cut to the thickest edge. Shim the long sides." },
  { label: "Outer chamfer", value: `${F(DC01.frame.chamferW)} × ${DC01.frame.chamferDeg}°`, note: `${F(dims.chamferD)} deep` },
  { label: "Ledge notches", value: `${F(dims.notchR)} R`, note: "Around the two bottom bosses" },
];

const BOX_ROWS: CutRow[] = [
  { label: "Front", value: by(dims.boxW, dims.frontH), note: `${F(dims.frontIn)} tall on the inside face` },
  { label: "Back", value: by(dims.boxW, dims.backH), note: `${F(dims.backIn)} tall on the inside face` },
  { label: "Sides, two", value: F(dims.boxD), note: `Long. ${F(dims.frontH)} tall at the front, ${F(dims.backH)} at the back` },
  { label: "Panel tops", value: `${DC01.box.slopeDeg}°`, note: "Beveled to the frame's slope" },
  {
    label: "Splines",
    value: `${dims.splines.total}`,
    note: `Maize maple keys, ${F(DC01.splines.t)} thick with ${F(DC01.splines.leg)} legs, ${F(DC01.splines.pitch)} apart from ${F(DC01.splines.start)} up`,
  },
];

const BASE_GROUP: CutGroup = {
  id: "base",
  station: "DC_BASE",
  title: "Base and cork",
  subtitle: `Walnut ${F(DC01.base.height)} thick · mitered ring`,
  rows: [
    { label: "Base outside", value: by(...dims.baseOuter), note: `${F(DC01.base.over)} past the box on every side` },
    { label: "Ring width", value: F(dims.ringW) },
    { label: "Top chamfer", value: `${F(DC01.base.chamferW)} × ${DC01.base.chamferDeg}°`, note: "Matches the frame" },
    { label: "Cork", value: by(...dims.cork), note: `Dark cork sheet, ${F(DC01.cork.t)} thick, set in ${F(DC01.cork.inset)} from the base edge` },
  ],
};

const INLAY_GROUP: CutGroup = {
  id: "inlay",
  station: "DC_INLAY",
  title: "Block M",
  subtitle: "Maple dyed maize · inlaid flush",
  rows: [
    { label: "Size", value: by(dims.mW, dims.mH), note: "Wide × tall" },
    { label: "Center", value: F(dims.mCenter), note: "Above the bottom of the box, centered side to side" },
  ],
};

const WALNUT = { swatch: "#4a2c1d", name: "Walnut" };
const MAPLE = { swatch: "#dba61c", name: "Maple dyed maize", note: "Block M and splines" };
const CORK = { swatch: "#3a2f29", name: "Dark cork", note: `${F(DC01.cork.t)} sheet on the bottom` };

const L2 = DC02.lid;
const G2 = DC02.gas;
const HW2 = DC02_PARTS;
const newtons = (lbf: number) => Math.round(lbf * 4.44822);
const SP2 = HW2.spring;
const STOP = Math.round(dims2.gas.stopDeg);
const MC = (part: string) => ({ vendor: "McMaster-Carr", part, url: `https://www.mcmaster.com/${part}` });
// Thread in each boss: a 5/8" screw less its washer, the backer's web over the counterbore, and the gap to the boss tip.
const bossThread = 0.625 - HW2.screws.washerT - (DC02.backer.t - dims2.counterbore.depth) - (dims2.counterbore.depth - dims2.bossProud);

const CONTENT: Record<CandidateId, CandidateContent> = {
  DC01: {
    title: "Walnut desk display",
    lead: `A walnut frame holds the plaque flush with its face. The frame sits at ${DC01.box.slopeDeg}° on a walnut box, so the plaque reads from a chair or from standing. A maize maple block M fills the front of the box.`,
    note: "A candidate for review, drawn at real size from the locked readings. Wood grain and dye colors are drawn, not scanned. Tap a part below and the model flies to it.",
    tiles: [
      ["Frame angle", `${DC01.box.slopeDeg}°`],
      ["Front reveal", F(DC01.box.reveal)],
      ["Overhang", F(DC01.box.overhang)],
      ["Width", F(dims.overallW)],
      ["Depth", F(dims.overallD)],
      ["Height", F(dims.overallH)],
    ],
    materialsSub: "One wood, one accent, one finish",
    materials: [{ ...WALNUT, note: "Odie's Dark wood oil · frame, box and base" }, MAPLE, CORK],
    cutList: [
      { id: "frame", station: "DC_FRAME", title: "Frame", subtitle: `Walnut ${F(DC01.frame.depth)} thick · four mitered pieces`, rows: FRAME_ROWS },
      { id: "box", station: "DC_BOX", title: "Box", subtitle: `Walnut ${F(DC01.box.panel)} thick · mitered at the four corners`, rows: BOX_ROWS },
      BASE_GROUP,
      INLAY_GROUP,
    ],
    decisions: [
      ["Face width", `The frame face is three times the plaque's ${params.lipSide}" lip.`],
      ["Flush face", "The plaque's lip sits flush with the frame. The ledge is notched around the two bottom bosses."],
      [
        `${DC01.box.slopeDeg}° slope`,
        `30° looked like a lectern. At ${DC01.box.slopeDeg}° with a ${F(DC01.box.reveal)} reveal, the plaque and the M read from a chair and from standing.`,
      ],
      ["One wood", "The base and box use the frame's walnut and oil. Dyed wood cannot reach Michigan Blue, so nothing is dyed blue."],
      ["Dark cork", "The cork disappears into the shadow under the base."],
    ],
    caption: "Wood drawn, not scanned",
    matl: "walnut",
  },
  DC02: {
    title: "Walnut display with a lifting lid",
    lead: `DC-01 with the frame and plaque as a lid. The lid lifts on two brass hinges at the back and opens a box lined with navy felt. Two gas springs raise the lid and stop it at ${L2.openDeg}°.`,
    note: "A candidate for review, drawn at real size from the locked readings. Wood grain, dye and felt colors are drawn, not scanned. Tap a part below and the model flies to it. Some views open the lid.",
    tiles: [
      ["Frame angle", `${DC01.box.slopeDeg}°`],
      ["Lid stop", `${STOP}°`],
      ["Height, open", F(dims2.open.top)],
      ["Width", F(dims.overallW)],
      ["Depth", F(dims.overallD)],
      ["Height, closed", F(dims.overallH)],
    ],
    materialsSub: "One wood, one accent, felt and hardware",
    materials: [
      { ...WALNUT, note: "Odie's Dark wood oil · frame, box, base and backer" },
      MAPLE,
      { swatch: "#0c2246", name: "Navy wool felt", note: `${F(DC02.felt.t)} · inside the box` },
      { swatch: "#c49a5e", name: "Brass", note: "Hinges and screws" },
      { swatch: "#c4c8ce", name: "Stainless steel", note: "Gas springs and their brackets" },
      CORK,
    ],
    cutList: [
      {
        id: "frame",
        station: "DC_FRAME",
        title: "Frame · the lid",
        subtitle: `Walnut ${F(DC01.frame.depth)} thick · four mitered pieces`,
        rows: FRAME_ROWS,
      },
      {
        id: "backer",
        station: "DC2_LID",
        title: "Backer",
        subtitle: `Walnut ${F(DC02.backer.t)} thick · on the frame's back face`,
        rows: [
          { label: "Backer", value: by(...dims2.backer.size), note: `Laps the frame's ledge by ${F(dims2.backer.lap)} on each side` },
          {
            label: "Counterbores",
            value: `${params.bosses.length}`,
            note: `${F(dims2.counterbore.d)} across, ${F(dims2.counterbore.depth)} deep. The boss tips stand ${F(dims2.bossProud)} past the frame's back.`,
          },
          { label: "Boss screws", value: `${params.bosses.length}`, note: "Brass machine screws through the backer into the threaded bosses" },
          { label: "Ledge screws", value: "6", note: "Brass wood screws into the frame's ledge, three a side" },
          {
            label: "Felt clearance",
            value: F(Math.min(DC02.backer.side, DC02.backer.front, DC02.backer.back)),
            note: "Closest gap from the backer to the felt with the lid closed",
          },
        ],
      },
      {
        id: "box",
        station: "DC_BOX",
        title: "Box",
        subtitle: `Walnut ${F(DC01.box.panel)} thick · mitered at the four corners`,
        rows: [
          ...BOX_ROWS,
          {
            label: "Floor",
            value: by(...dims2.floor),
            note: `${F(DC02.felt.floorPanel)} walnut panel inside the four sides, under the felt floor`,
          },
        ],
      },
      {
        id: "hinges",
        station: "DC2_HINGE",
        title: "Hinges",
        subtitle: "Brass · two",
        rows: [
          {
            label: "Hinges",
            value: `${F(HW2.hinge.len)}`,
            note: `Long, with a ${F(HW2.hinge.knuckleD)} barrel. Centered ${F(L2.hingeIn)} in from each side of the box.`,
          },
          {
            label: "Hinge axis",
            value: F(L2.hingeBack),
            note: "Behind the back panel, on the frame's back face, so the knuckles clear the panel and the lid's back edge swings clear",
          },
          {
            label: "Leaf mortises",
            value: by(HW2.hinge.len, HW2.hinge.leafT),
            note: "Long × deep: one leaf in the back panel's top edge, one in the frame's back face",
          },
          {
            label: "Knuckle relief",
            value: F(HW2.hinge.knuckleD / 2),
            note: `Deep: a ${F(HW2.hinge.knuckleD)} cove under the frame's back edge at each hinge, for the top half of the knuckles`,
          },
          { label: "Lid stop", value: `${STOP}°`, note: "Set by the gas springs' full stretch. No stay or chain." },
        ],
      },
      {
        id: "gas",
        station: "DC2_GAS",
        title: "Gas springs",
        subtitle: `316 stainless · two · ${SP2.lbf} lbf each`,
        rows: [
          {
            label: "Force",
            value: `${SP2.lbf} lbf`,
            note: `${newtons(SP2.lbf)} N each, fully open. ${SP2.lbfClosed} lbf when closed.`,
          },
          {
            label: "Length, closed",
            value: F(dims2.gas.closed),
            note: `Ball center to ball center, ${F(dims2.gas.margin)} short of the spring bottoming`,
          },
          {
            label: "Length, open",
            value: F(SP2.extended),
            note: `Fully stretched, which stops the lid at ${STOP}°. Stroke ${F(SP2.extended - SP2.compressed)}.`,
          },
          {
            label: "Box ball centers",
            value: by(G2.back, G2.up),
            note: `Behind the box's front face × above the box's bottom, ${F(G2.inset)} in from the side felt`,
          },
          {
            label: "Lid ball centers",
            value: F(G2.lid),
            note: `Along the lid from the hinge axis, ${F(G2.drop)} below the backer`,
          },
        ],
      },
      {
        id: "felt",
        station: "DC2_INSIDE",
        title: "Felt box",
        subtitle: `Navy wool felt · ${F(DC02.felt.t)} thick`,
        rows: [
          { label: "Inside", value: by(dims2.inside.w, dims2.inside.l), note: "Felt face to felt face, wide × long" },
          { label: "Depth, front", value: F(dims2.inside.frontDepth), note: "Felt floor to the box's top edge" },
          { label: "Depth, back", value: F(dims2.inside.backDepth) },
          { label: "Felt", value: F(DC02.felt.t), note: `On the floor and the four walls, stopping ${F(DC02.felt.drop)} below the top edge` },
        ],
      },
      BASE_GROUP,
      INLAY_GROUP,
    ],
    decisions: [
      ["Same display", "The frame, box, base, block M and splines match DC-01."],
      ["Lid", "The frame and plaque lift as one lid. The box below opens for storage."],
      [
        `${L2.openDeg}° stop`,
        `A lid that opened past vertical tipped the display backward under a light push. At ${L2.openDeg}° it takes about four times that push to tip it.`,
      ],
      [
        "Gas springs",
        "Two gas springs stop the lid at their full stretch. Closed, the lid's weight keeps it shut. Lift it partway and the springs carry it to the stop.",
      ],
      ["Stock parts", "The springs, sockets, studs, hinges and screws are stock parts. The spring mounts are placed to fit them exactly."],
      ["Backer", "A walnut backer screwed into the plaque's bosses keeps the plaque in the frame when the lid opens."],
      ["Navy felt", "The felt brings in Michigan Blue. Dyed wood cannot reach it."],
      ["Brass and steel", "The hinges and screws are brass, to go with the bronze. The gas springs are stainless; brass ones are uncommon."],
    ],
    hardware: [
      {
        qty: "2",
        name: "Gas springs",
        spec: `316 stainless, ${SP2.lbf} lbf (${newtons(SP2.lbf)} N), ${SP2.body}" extended and ${SP2.bodyClosed}" compressed, ${F(SP2.tubeD)} body, M6 ends`,
        station: "DC2_GAS",
        source: MC("4175T602"),
        note: `$81.62 each. With the ball sockets: ${F(SP2.extended)} fully stretched, ${F(SP2.compressed)} fully compressed. 30 lbf is the next size up.`,
      },
      {
        qty: "4",
        name: "Ball sockets",
        spec: "316 stainless, M6 thread, for 10 mm balls",
        station: "DC2_GAS",
        source: MC("9424K62"),
        note: `$5.71 each. Each adds ${SP2.socketReach}" from the spring's end to the ball center.`,
      },
      {
        qty: "2",
        name: "Ball stud plates",
        spec: `Stainless triangle plate, ${F(HW2.plate.w)} × ${F(HW2.plate.h)}, 10 mm ball ${HW2.plate.height}" off the face`,
        station: "DC2_GAS",
        source: MC("9512K11"),
        note: "$7.27 each. Box ends, one on each side wall.",
      },
      {
        qty: "2",
        name: "Ball stud brackets",
        spec: `Stainless 90° bracket, ${F(HW2.bracket.w)} × ${F(HW2.bracket.leg)}, 10 mm ball`,
        station: "DC2_LID",
        source: MC("9512K12"),
        note: `$9.33 each. Lid ends, under the backer. Drawn with the ball ${HW2.bracket.ballDown}" below the backer; check this on the part.`,
      },
      {
        qty: "1 pr",
        name: "Hinges",
        spec: `Solid brass ball-tip butt hinges, ${F(HW2.hinge.len)} × ${F(HW2.hinge.openW)}, ${F(HW2.hinge.knuckleD)} knuckle`,
        station: "DC2_HINGE",
        source: {
          vendor: "House of Antique Hardware",
          part: "RS-08DH-CHA2517X",
          url: "https://houseofantiquehardware.com/ball-tip-cabinet-hinge-pair-212134",
        },
        note: "$30.99–$37.99 a pair. Leaves listed 1/8\" thick, likely 3/32\"; measure them before cutting the mortises.",
      },
      {
        qty: "6",
        name: "Hinge screws, lid",
        spec: "Brass flat-head wood screws, #6 × 1/2\"",
        station: "DC2_HINGE",
        note: "The hinges come with #6 × 3/4\". Use those in the box leaves only: in the lid leaves they would come out through the frame's face.",
      },
      {
        qty: "4",
        name: "Boss screws",
        spec: "Brass button head, 5/16\"-18 × 5/8\", 3/16\" hex drive",
        station: "DC2_LID",
        source: MC("97715A224"),
        note: `Pack of 5, $9.28. About ${F(bossThread)} of thread in each boss. A slotted round head comes only 1/2" long (92453A578).`,
      },
      {
        qty: "4",
        name: "Boss screw washers",
        spec: "Brass, for 5/16\" screws, 3/4\" OD",
        station: "DC2_LID",
        source: MC("92916A395"),
        note: "Pack of 50, $19.86.",
      },
      {
        qty: "6",
        name: "Backer screws",
        spec: "Brass slotted flat-head wood screws, #6 × 5/8\"",
        station: "DC2_LID",
        source: MC("92406A150"),
        note: `Pack of 100, $20.32. Through the ${F(DC02.backer.t)} backer, ${F(0.625 - DC02.backer.t)} into the frame's ledge.`,
      },
      {
        qty: "12",
        name: "Plate and bracket screws",
        spec: "Stainless pan-head wood screws, #8: six × 5/8\" for the plates, six × 3/8\" for the brackets",
        station: "DC2_GAS",
        note: "The plates screw through the felt into the side walls. The bracket screws stay inside the backer.",
      },
      {
        qty: "1 yd",
        name: "Navy wool felt",
        spec: `100% merino wool felt, ${F(DC02.felt.t)}, Navy Blue, 36" wide`,
        station: "DC2_INSIDE",
        source: { vendor: "Judith M", part: "Navy Blue 100% WoolFelt", url: "https://judithm.com/product/navy-blue-100-woolfelt/" },
        note: `The floor and four walls need about ${Math.ceil(dims2.feltArea / 10) * 10} sq in. They fit one 36" × 36" piece.`,
      },
      {
        qty: "1",
        name: "Spray adhesive",
        spec: "Rated for felt on wood",
        station: "DC2_INSIDE",
        note: "3M Super 77 is a common choice. Its page was not checked.",
      },
    ],
    caption: "Wood and felt drawn, not scanned",
    matl: "walnut",
  },
};

function DisplayStage({
  candidate,
  station,
  nonce,
  status,
  onStatus,
  onSelect,
  lidCmd,
  lidDeg,
  onLid,
  onToggleLid,
}: {
  candidate: CandidateId;
  station: string;
  nonce: number;
  status: DisplayStatus;
  onStatus: (s: DisplayStatus) => void;
  onSelect: (id: string) => void;
  lidCmd: { deg: number; nonce: number };
  lidDeg: number;
  onLid: (deg: number) => void;
  onToggleLid: () => void;
}) {
  const opening = lidCmd.deg > 0;
  return (
    <>
      <DisplayViewer
        params={params}
        tMax={tMax}
        candidate={candidate}
        stationId={station}
        stationNonce={nonce}
        lid={lidCmd}
        onStatus={onStatus}
        onLid={onLid}
      />

      <div className="pointer-events-none absolute left-2 top-2 max-w-[60%] sm:left-4 sm:top-4">
        <div className="text-[9px] font-bold uppercase tracking-[0.22em] text-[#a8c9f0]/80">{DISPLAY_STATIONS[station]?.label}</div>
        <div className="mt-1 hidden rounded border border-[#FFCB05]/50 bg-[#001c38]/85 px-2.5 py-1.5 backdrop-blur-sm sm:block">
          <div className="font-[family-name:var(--font-plaque-mono)] text-[10px] text-[#FFCB05]/80">{CANDIDATES[candidate].short}</div>
          <div className="text-[11px] font-bold uppercase tracking-wider sm:text-xs">{CANDIDATES[candidate].name}</div>
        </div>
        {candidate === "DC02" && status === "ready" && (
          <div className="pointer-events-auto mt-1.5 flex items-center gap-1.5">
            <button
              onClick={onToggleLid}
              aria-pressed={opening}
              className="flex items-center gap-1.5 rounded border border-[#FFCB05] bg-[#001c38]/85 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-[#FFCB05] backdrop-blur-sm transition hover:bg-[#FFCB05] hover:text-[#00274C]"
            >
              <svg viewBox="0 0 12 12" className="h-2.5 w-2.5" aria-hidden="true">
                <path d={opening ? "M2 4l4 4 4-4" : "M2 8l4-4 4 4"} fill="none" stroke="currentColor" strokeWidth="1.8" />
              </svg>
              {opening ? "Close lid" : "Open lid"}
            </button>
            <span className="rounded bg-[#001c38]/85 px-1.5 py-1 font-[family-name:var(--font-plaque-mono)] text-[10px] text-[#a8c9f0]">
              Lid {String(lidDeg).padStart(2, "\u2007")}°
            </span>
          </div>
        )}
      </div>

      <div className="absolute right-2 top-2 flex flex-col items-end gap-1 sm:right-4 sm:top-4">
        <div className="pointer-events-none max-w-[300px] rounded bg-[#001c38]/85 px-1.5 py-0.5 text-right text-[9px] font-bold uppercase leading-snug tracking-[0.16em] text-[#a8c9f0]/85">
          {status === "error" ? (
            "Display did not load"
          ) : status === "ready" ? (
            <>
              {CONTENT[candidate].caption}
              <span className="hidden sm:inline"> · bronze from the 3D scans</span>
            </>
          ) : (
            "Loading display…"
          )}
        </div>
        <div className="pointer-events-none hidden text-[9px] font-bold uppercase tracking-[0.2em] text-white/35 lg:block">
          Drag to orbit · Scroll to zoom · Right-drag to pan
        </div>
      </div>

      <div className="absolute bottom-2 left-2 flex gap-1.5 sm:bottom-4 sm:left-4">
        {DISPLAY_VIEWS[candidate].map(({ id, label }) => (
          <button
            key={id}
            onClick={() => onSelect(id)}
            className={`rounded border px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] transition ${
              station === id
                ? "border-[#FFCB05] bg-[#FFCB05] text-[#00274C]"
                : "border-[#a8c9f0]/35 bg-[#001c38]/80 text-white/80 hover:border-[#FFCB05]/70"
            }`}
          >
            {label}
          </button>
        ))}
        <button
          onClick={() => onSelect(station)}
          title="Fly back to this view"
          className="rounded border border-[#a8c9f0]/35 bg-[#001c38]/80 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-white/80 transition hover:border-[#FFCB05]/70"
        >
          Re-center
        </button>
      </div>

      <div className="pointer-events-none absolute bottom-4 right-4 hidden border border-[#a8c9f0]/30 bg-[#001c38]/70 font-[family-name:var(--font-plaque-mono)] text-[9px] uppercase leading-relaxed tracking-wider text-[#a8c9f0]/70 lg:block">
        <div className="border-b border-[#a8c9f0]/20 px-2 py-1 text-[#FFCB05]/80">{CANDIDATES[candidate].name}</div>
        <div className="grid grid-cols-2">
          <span className="border-r border-[#a8c9f0]/20 px-2 py-0.5">Units: in</span>
          <span className="px-2 py-0.5">Scale: NTS</span>
          <span className="border-r border-t border-[#a8c9f0]/20 px-2 py-0.5">Mat&apos;l: {CONTENT[candidate].matl}</span>
          <span className="border-t border-[#a8c9f0]/20 px-2 py-0.5">Draft</span>
        </div>
      </div>
    </>
  );
}

function HardwareList({ items, station, onSelect }: { items: HardwareItem[]; station: string; onSelect: (id: string) => void }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(hardwareText(items));
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  };
  return (
    <section>
      <PanelHeading title="Hardware list" subtitle="Candidate parts · confirm sizes before ordering" />
      <FadeIn>
        {items.map((h) => (
          <div
            key={h.name}
            onClick={() => onSelect(h.station)}
            className={`cursor-pointer border-l-2 px-4 py-2.5 transition-colors ${
              station === h.station ? "border-[#FFCB05] bg-[#00305c]" : "border-transparent hover:bg-[#002547]"
            }`}
          >
            <div className="flex items-baseline gap-3">
              <span className="w-8 flex-none font-[family-name:var(--font-plaque-mono)] text-[12px] text-[#FFCB05]">{h.qty}</span>
              <span className="min-w-0 flex-1 text-[11px] font-bold uppercase tracking-wider text-white/85">{h.name}</span>
            </div>
            <div className="pl-11">
              <p className="mt-0.5 text-[11px] leading-snug text-white/60">{h.spec}</p>
              {h.source && (
                <a
                  href={h.source.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  className="mt-0.5 inline-block font-[family-name:var(--font-plaque-mono)] text-[11px] text-[#a8c9f0] underline decoration-[#a8c9f0]/40 underline-offset-2 hover:text-white"
                >
                  {h.source.vendor} · {h.source.part} ↗
                </a>
              )}
              {h.note && <p className="mt-0.5 text-[11px] leading-snug text-white/40">{h.note}</p>}
            </div>
          </div>
        ))}
        <div className="px-4 py-3">
          <button
            onClick={copy}
            className="rounded border border-[#a8c9f0]/35 px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-white/80 transition hover:border-[#FFCB05]/70"
          >
            {copied ? "Copied" : "Copy list"}
          </button>
          <span className="ml-2 text-[10px] text-white/35">Prices as listed, December 2026. Pastes into a spreadsheet.</span>
        </div>
      </FadeIn>
    </section>
  );
}

function PanelHeading({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <div className="sticky top-0 z-10 border-b border-t border-[#a8c9f0]/15 bg-[#00274C]/95 px-4 py-2 backdrop-blur">
      <h2 className="text-xs font-bold uppercase tracking-[0.2em] text-[#FFCB05]">{title}</h2>
      <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-white/40">{subtitle}</p>
    </div>
  );
}

function DisplayPanel({ candidate, station, onSelect }: { candidate: CandidateId; station: string; onSelect: (id: string) => void }) {
  const c = CONTENT[candidate];
  const meta = CANDIDATES[candidate];
  return (
    <>
      <FadeIn className="border-b border-[#a8c9f0]/15 px-4 py-4">
        <div className="text-[10px] font-bold uppercase tracking-[0.28em] text-[#FFCB05]">{meta.name}</div>
        <div className="mt-1.5 h-px w-10 bg-[#FFCB05]/60" />
        <h2 className="mt-2 text-base font-bold uppercase tracking-[0.12em]">{c.title}</h2>
        <p className="mt-2 text-[13px] leading-relaxed text-white/75">{c.lead}</p>
        <p className="mt-2 text-[11px] leading-relaxed text-white/50">{c.note}</p>
      </FadeIn>

      <FadeIn className="grid grid-cols-3 gap-px border-b border-[#a8c9f0]/15 bg-[#a8c9f0]/10">
        {c.tiles.map(([label, value]) => (
          <div key={label} className="bg-[#001c38] px-3 py-2.5">
            <div className="text-[9px] font-bold uppercase tracking-[0.18em] text-white/45">{label}</div>
            <div className="mt-0.5 font-[family-name:var(--font-plaque-mono)] text-sm font-semibold text-[#FFCB05]">{value}</div>
          </div>
        ))}
      </FadeIn>

      <section>
        <PanelHeading title="Materials" subtitle={c.materialsSub} />
        <FadeIn className="divide-y divide-[#a8c9f0]/10">
          {c.materials.map((m) => (
            <div key={m.name} className="flex items-center gap-3 px-4 py-2.5">
              <span className="h-5 w-5 flex-none rounded-sm border border-white/15" style={{ backgroundColor: m.swatch }} />
              <div className="min-w-0">
                <div className="text-[12px] font-bold uppercase tracking-wider">{m.name}</div>
                <div className="text-[11px] text-white/50">{m.note}</div>
              </div>
            </div>
          ))}
        </FadeIn>
      </section>

      {c.cutList.map((g) => {
        const active = station === g.station;
        return (
          <section key={g.id}>
            <PanelHeading title={`Cut list · ${g.title}`} subtitle={g.subtitle} />
            <FadeIn>
              <div
                onClick={() => onSelect(g.station)}
                className={`cursor-pointer border-l-2 transition-colors ${
                  active ? "border-[#FFCB05] bg-[#00305c]" : "border-transparent hover:bg-[#002547]"
                }`}
              >
                {g.rows.map((r) => (
                  <div key={r.label} className="px-4 py-2">
                    <div className="flex items-baseline gap-3">
                      <span className="min-w-0 flex-1 truncate text-[11px] font-bold uppercase tracking-wider text-white/80">{r.label}</span>
                      <span className="flex-none font-[family-name:var(--font-plaque-mono)] text-[12px] text-[#FFCB05]">{r.value}</span>
                    </div>
                    {r.note && <p className="mt-0.5 text-[11px] leading-snug text-white/45">{r.note}</p>}
                  </div>
                ))}
              </div>
            </FadeIn>
          </section>
        );
      })}

      {c.hardware && <HardwareList items={c.hardware} station={station} onSelect={onSelect} />}

      <section>
        <PanelHeading title="Why this design" subtitle="Decisions made in review" />
        <FadeIn className="divide-y divide-[#a8c9f0]/10">
          {c.decisions.map(([title, text]) => (
            <div key={title} className="px-4 py-2.5">
              <div className="text-[11px] font-bold uppercase tracking-wider text-[#a8c9f0]">{title}</div>
              <p className="mt-0.5 text-[12px] leading-snug text-white/70">{text}</p>
            </div>
          ))}
        </FadeIn>
      </section>

      <FadeIn className="border-t border-[#a8c9f0]/15 px-4 py-5">
        <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-white/35">
          {meta.name} · Drafted {meta.drafted} · Designed with Claude
        </p>
      </FadeIn>
    </>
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
