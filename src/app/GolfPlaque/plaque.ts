// ─── PARSING, DERIVED VALUES, MODEL PARAMETERS ────────────────
// Raw readings come in as text (tape fractions, mic decimals, mm). This file
// turns them into inches, computes the derived values and cross-checks, and
// produces the parameter set the 3D model is built from. Any reading left
// blank falls back to the rough sizing (12" × 18" × 1" overall).

import { BOSSES, MEASUREMENTS } from "./measurements";

export type Values = Record<string, string>;

// ─── PARSERS ──────────────────────────────────────────────────

const UNIT_RE = /\s*(mm|cm|in|inch|inches|"|”|'')?\s*$/i;

/** Parses 11 15/16, 11-15/16, 15/16, 11.9375, .502, 302 mm, 30.2cm, -0.02 → inches. */
export function parseLength(raw: string | undefined, allowNegative = false): number | null {
  if (!raw) return null;
  let s = raw.trim().toLowerCase().replace(/,/g, ".");
  if (!s) return null;
  const unitMatch = s.match(UNIT_RE);
  const unit = unitMatch?.[1] ?? "";
  s = s.replace(UNIT_RE, "").trim();
  let sign = 1;
  if (s.startsWith("-") || s.startsWith("−")) {
    sign = -1;
    s = s.slice(1).trim();
  }
  let value: number | null = null;
  let m: RegExpMatchArray | null;
  if ((m = s.match(/^(\d+)\s*[\s-]\s*(\d+)\s*\/\s*(\d+)$/))) {
    const den = Number(m[3]);
    if (den > 0) value = Number(m[1]) + Number(m[2]) / den;
  } else if ((m = s.match(/^(\d+)\s*\/\s*(\d+)$/))) {
    const den = Number(m[2]);
    if (den > 0) value = Number(m[1]) / den;
  } else if (/^(\d+\.?\d*|\.\d+)$/.test(s)) {
    value = Number(s);
  }
  if (value === null || !Number.isFinite(value)) return null;
  if (unit === "mm") value /= 25.4;
  else if (unit === "cm") value /= 2.54;
  value *= sign;
  if (value < 0 && !allowNegative) return null;
  return value;
}

export interface ThreadSpec {
  major: number; // inches
  pitch: number; // inches per thread
  label: string;
}

const METRIC_COARSE: Record<string, number> = {
  "3": 0.5,
  "4": 0.7,
  "5": 0.8,
  "6": 1.0,
  "8": 1.25,
  "10": 1.5,
  "12": 1.75,
};

/** Parses 1/4-20, #10-24, 10-32 UNF, 5/16-18, M6, M6x1.0 → major Ø and pitch. */
export function parseThread(raw: string | undefined): ThreadSpec | null {
  if (!raw) return null;
  const s = raw.trim().toLowerCase().replace(/\s+/g, " ");
  let m = s.match(/^m\s*(\d+(?:\.\d+)?)\s*(?:[x×]\s*(\d+(?:\.\d+)?))?/);
  if (m) {
    const d = Number(m[1]);
    const p = m[2] ? Number(m[2]) : METRIC_COARSE[m[1]];
    if (!d || !p) return null;
    return { major: d / 25.4, pitch: p / 25.4, label: `M${m[1]} × ${p}` };
  }
  m = s.match(/^(#?)\s*(\d+\/\d+|\d*\.\d+|\d+)\s*[-x× ]\s*(\d+)\s*(unc|unf|unef)?/);
  if (m) {
    const size = m[2];
    let major: number;
    if (size.includes("/")) {
      const [n, d] = size.split("/").map(Number);
      major = n / d;
    } else if (size.includes(".")) {
      major = Number(size);
    } else {
      const n = Number(size);
      if (n > 12) return null;
      major = 0.06 + 0.013 * n; // ASME numbered sizes: #10 = 0.190"
    }
    const tpi = Number(m[3]);
    if (!major || !tpi) return null;
    const series = m[4] ? ` ${m[4].toUpperCase()}` : "";
    const name = size.includes("/") || size.includes(".") ? size : `#${size}`;
    return { major, pitch: 1 / tpi, label: `${name}-${tpi}${series}` };
  }
  return null;
}

export function parseWeight(raw: string | undefined): number | null {
  if (!raw) return null;
  const m = raw.trim().toLowerCase().match(/^(\d+(?:\.\d+)?)\s*(lb|lbs|#|oz|kg|g)?$/);
  if (!m) return null;
  const v = Number(m[1]);
  switch (m[2]) {
    case "oz":
      return v / 16;
    case "kg":
      return v * 2.20462;
    case "g":
      return v / 453.592;
    default:
      return v;
  }
}

export function parseCount(raw: string | undefined): number | null {
  if (!raw) return null;
  const m = raw.trim().match(/^(\d+)$/);
  return m ? Number(m[1]) : null;
}

// ─── FORMATTING ───────────────────────────────────────────────

export const fmtIn = (v: number, digits = 3) => `${v.toFixed(digits)}"`;
export const fmtMM = (v: number) => `${(v * 25.4).toFixed(2)} mm`;
export const fmtSigned = (v: number) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(3)}"`;

/** Short human-readable reading for a measurement (inches) or null if blank/invalid. */
export function displayValue(id: string, raw: string | undefined): string | null {
  const m = MEASUREMENTS.find((x) => x.id === id);
  if (!m || !raw?.trim()) return null;
  switch (m.kind) {
    case "length": {
      const v = parseLength(raw);
      return v === null ? null : fmtIn(v);
    }
    case "signed": {
      const v = parseLength(raw, true);
      return v === null ? null : fmtSigned(v);
    }
    case "thread":
      return parseThread(raw)?.label ?? null;
    case "count": {
      const v = parseCount(raw);
      return v === null ? null : String(v);
    }
    case "weight": {
      const v = parseWeight(raw);
      return v === null ? null : `${v.toFixed(1)} lb`;
    }
    case "note":
      return raw.trim();
  }
}

export function isValid(id: string, raw: string | undefined): boolean {
  return displayValue(id, raw) !== null;
}

// ─── MODEL PARAMETERS ─────────────────────────────────────────

export interface BossParams {
  n: number;
  x: number; // plaque coords, origin at center, +x = number side (front view right)
  y: number; // +y = top (green end)
  h: number; // height above the back face
}

export interface PlaqueParams {
  W: number;
  L: number;
  r: number; // outer corner radius
  tEdge: number; // back → top of lip
  tField: number; // back → recessed field
  relief: number; // relief height above field
  lipSide: number; // flat-top width, long sides
  lipEnd: number; // flat-top width, top/bottom
  chamfer: number; // lip outer bevel
  bosses: BossParams[];
  dTip: number;
  dBase: number;
  holeR: number; // drawn hole radius
  pitch: number;
  threadDepth: number;
  holeDepth: number;
  curveL: number; // front dip at mid-length (+ = front concave, back bulges); 0 = flat
  reliefCut: [number, number]; // where the relief section crosses the stem of the "1" in 13
}

// ─── LENGTHWISE BEND ──────────────────────────────────────────
// The casting is bent along its length: the front dips curveL at mid-length
// while the ends stay put. The model is built flat (back face at z = 0) and
// every point is then carried onto the bent plate along the local normal, so
// thickness is kept and the bosses lean with the curve. Geometry, camera
// stations and boss tags all go through this one function.

export type Point3 = [number, number, number];

export function bendPoint(P: PlaqueParams, x: number, y: number, z: number): Point3 {
  const k = P.curveL;
  if (!k) return [x, y, z];
  const hl = P.L / 2;
  const u = y / hl;
  const d = -k * (1 - u * u); // back-face offset at this y
  const slope = (2 * k * y) / (hl * hl); // d'(y)
  const inv = 1 / Math.sqrt(1 + slope * slope);
  return [x, y - z * slope * inv, d + z * inv];
}

/** Lean of the local normal from vertical at y, in radians (+ = tips toward the nearer end). */
export function bendLean(P: PlaqueParams, y: number): number {
  const hl = P.L / 2;
  return Math.atan((2 * P.curveL * Math.abs(y)) / (hl * hl));
}

export const NOMINAL = {
  W: 12,
  L: 18,
  r: 0.06,
  tEdge: 0.5,
  lipDepth: 0.125,
  relief: 0.09,
  lip: 0.5,
  chamfer: 0.05,
  bossInset: 1,
  bossH: 0.5,
  dTip: 0.5,
  dBaseExtra: 0.14,
  thread: { major: 0.25, pitch: 0.05, label: "1/4-20" } as ThreadSpec,
  threadDepth: 0.36,
  holeDepth: 0.42,
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/** A solid part of the "1" stem in 13, in inches at the measured size, from the
 *  traced relief (relief.json): the relief section cuts lengthwise here. */
export const RELIEF_CUT: [number, number] = [1.976, 5.49];
const RELIEF_TRACED_SIZE: [number, number] = [12.0104, 17.8646];

export interface Derivation {
  num: Record<string, number | null>; // parsed inches for every length/signed reading
  derived: Record<string, number | null>;
  thread: ThreadSpec | null;
  params: PlaqueParams;
  checks: Check[];
}

export interface Check {
  id: string;
  label: string;
  status: "ok" | "warn" | "info" | "pending";
  value: string | null;
  note: string;
}

export function derive(values: Values): Derivation {
  const num: Record<string, number | null> = {};
  for (const m of MEASUREMENTS) {
    if (m.kind === "length") num[m.id] = parseLength(values[m.id]);
    else if (m.kind === "signed") num[m.id] = parseLength(values[m.id], true);
  }
  const pick = (...ids: string[]) => ids.map((id) => num[id]).filter((v): v is number => v !== null);

  const widths = pick("W_TOP", "W_MID", "W_BOT");
  const lengths = pick("L_MAP", "L_MID", "L_NUM");
  const thick = pick("T_TOP", "T_NUM", "T_BOT", "T_MAP");
  const tField = num.T_FIELD;
  const thread = parseThread(values.THREAD);

  // ── derived values ──
  const derived: Record<string, number | null> = {};
  const avgT = mean(thick);
  // The bosses sit under the lip, so the plate opposite them is edge-thick:
  // boss height is front→tip less the edge thickness at that end.
  for (const b of BOSSES) {
    const over = num[`B${b.n}_OVER`];
    const tAt = num[b.end === "top" ? "T_TOP" : "T_BOT"] ?? avgT;
    derived[`B${b.n}_H`] = over !== null && tAt !== null ? over - tAt : null;
  }
  derived.LIP_DEPTH = avgT !== null && tField !== null ? avgT - tField : null;
  derived.RELIEF_H =
    derived.LIP_DEPTH !== null && num.RELIEF_GAP !== null ? derived.LIP_DEPTH - num.RELIEF_GAP : null;

  // ── model parameters (measured where available, nominal otherwise) ──
  const W = clamp(mean(widths) ?? NOMINAL.W, 4, 36);
  const L = clamp(mean(lengths) ?? NOMINAL.L, 4, 48);
  const r = clamp(num.CORNER_R ?? NOMINAL.r, 0, Math.min(W, L) * 0.2);
  const tEdge = clamp(avgT ?? NOMINAL.tEdge, 0.08, 3);
  const tF = clamp(tField ?? tEdge - NOMINAL.lipDepth, tEdge * 0.3, tEdge - 0.01);
  const lipDepth = tEdge - tF;
  const lipSide = clamp(num.LIP_W_SIDE ?? NOMINAL.lip, 0.05, W * 0.2);
  const lipEnd = clamp(num.LIP_W_END ?? NOMINAL.lip, 0.05, L * 0.2);
  const chamfer = clamp(num.LIP_CHAMFER ?? NOMINAL.chamfer, 0, Math.min(lipDepth * 0.9, lipSide * 0.45, lipEnd * 0.45));
  const relief = clamp(
    num.RELIEF_GAP !== null ? lipDepth - num.RELIEF_GAP : Math.min(NOMINAL.relief, lipDepth * 0.75),
    0.01,
    1,
  );

  const bosses: BossParams[] = BOSSES.map((b) => {
    const end = clamp(num[`B${b.n}_END`] ?? NOMINAL.bossInset, 0.1, L / 2);
    const side = clamp(num[`B${b.n}_SIDE`] ?? NOMINAL.bossInset, 0.1, W / 2);
    const h = clamp(derived[`B${b.n}_H`] ?? NOMINAL.bossH, 0.05, 3);
    const sx = b.side === "number" ? 1 : -1;
    const sy = b.end === "top" ? 1 : -1;
    return { n: b.n, x: sx * (W / 2 - side), y: sy * (L / 2 - end), h };
  });

  const dTip = clamp(num.BOSS_D_TIP ?? NOMINAL.dTip, 0.1, 2);
  const dBase = Math.max(dTip, clamp(num.BOSS_D_BASE ?? dTip + NOMINAL.dBaseExtra, 0.1, 3));
  const t = thread ?? NOMINAL.thread;
  const holeR = Math.min(t.major * 0.42, (dTip / 2) * 0.8);
  const maxH = Math.max(...bosses.map((b) => b.h));
  const holeDepth = clamp(num.HOLE_DEPTH ?? NOMINAL.holeDepth, 0.05, maxH + tF * 0.8);
  const threadDepth = clamp(num.THREAD_DEPTH ?? Math.min(NOMINAL.threadDepth, holeDepth), 0.02, holeDepth);

  const params: PlaqueParams = {
    W,
    L,
    r,
    tEdge,
    tField: tF,
    relief,
    lipSide,
    lipEnd,
    chamfer,
    bosses,
    dTip,
    dBase,
    holeR,
    pitch: t.pitch,
    threadDepth,
    holeDepth,
    curveL: clamp(num.CURVE_L ?? 0, -L * 0.06, L * 0.06),
    reliefCut: [(RELIEF_CUT[0] * W) / RELIEF_TRACED_SIZE[0], (RELIEF_CUT[1] * L) / RELIEF_TRACED_SIZE[1]],
  };

  // Back radius from the front dip (sagitta over the length), moved out to the
  // back face: outward of the front when the front is concave, inward if it crowns.
  const dip = num.CURVE_L;
  if (dip !== null && Math.abs(dip) > 0.002) {
    const a = Math.abs(dip);
    const rFront = (L * L) / (8 * a) + a / 2;
    derived.CURVE_R = rFront + Math.sign(dip) * tEdge;
  } else {
    derived.CURVE_R = null;
  }

  return { num, derived, thread, params, checks: crossChecks(values, num, derived, thread, params) };
}

// ─── CROSS-CHECKS ─────────────────────────────────────────────
// Measurement QA: do the readings agree with each other?

function crossChecks(
  values: Values,
  num: Record<string, number | null>,
  derived: Record<string, number | null>,
  thread: ThreadSpec | null,
  P: PlaqueParams,
): Check[] {
  const checks: Check[] = [];
  const have = (...xs: (number | null)[]) => xs.every((x) => x !== null);
  const list = (...ids: string[]) => ids.map((id) => num[id]).filter((v): v is number => v !== null);

  const spread = (
    id: string,
    label: string,
    ids: string[],
    tol: number,
    okNote: string,
    warnNote: string,
    [big, small] = ["Widest", "narrowest"],
  ) => {
    const xs = list(...ids);
    if (xs.length < 2) {
      checks.push({ id, label, status: "pending", value: null, note: `Needs two or more of ${ids.join(", ")}` });
      return;
    }
    const s = Math.max(...xs) - Math.min(...xs);
    checks.push({
      id,
      label,
      status: s <= tol ? "ok" : "warn",
      value: fmtIn(s),
      note: s <= tol ? okNote : `${warnNote} ${big} ${fmtIn(Math.max(...xs))}, ${small} ${fmtIn(Math.min(...xs))}.`,
    });
  };

  spread("taper_w", "Width taper", ["W_TOP", "W_MID", "W_BOT"], 1 / 32, "Widths agree within 1/32\".", "Widths differ.");
  spread("taper_l", "Length taper", ["L_MAP", "L_MID", "L_NUM"], 1 / 32, "Lengths agree within 1/32\".", "Lengths differ.", [
    "Longest",
    "shortest",
  ]);

  if (have(num.DIAG_A, num.DIAG_B)) {
    const d = Math.abs(num.DIAG_A! - num.DIAG_B!);
    checks.push({
      id: "square",
      label: "Out of square",
      status: d <= 1 / 16 ? "ok" : "warn",
      value: fmtIn(d),
      note: d <= 1 / 16 ? "Diagonals agree within 1/16\"." : "Diagonals differ; the casting is a slight parallelogram.",
    });
  } else {
    checks.push({ id: "square", label: "Out of square", status: "pending", value: null, note: "Needs DIAG_A and DIAG_B" });
  }

  if (num.CURVE_L !== null) {
    const k = num.CURVE_L;
    const a = Math.abs(k);
    if (a <= 1 / 32) {
      checks.push({ id: "curve", label: "Lengthwise curve", status: "ok", value: fmtIn(a), note: "Flat within 1/32\" along the length." });
    } else {
      const lean = Math.max(...P.bosses.map((b) => Math.abs(bendLean(P, b.y)))) * (180 / Math.PI);
      const r = derived.CURVE_R;
      const radius = r !== null ? ` (${(r / 12).toFixed(1)} ft radius)` : "";
      checks.push({
        id: "curve",
        label: "Lengthwise curve",
        status: "warn",
        value: `${fmtIn(a)} ${k > 0 ? "dip" : "crown"}`,
        note:
          k > 0
            ? `The front dips and the back bulges ${fmtIn(a)}. On a flat floor the plaque rests on the middle of its back with both ends ${fmtIn(a)} up, so a tight pocket floor has to follow the back's curve${radius}. The end bosses lean about ${lean.toFixed(1)}° outward with it.`
            : `The front crowns and the back is hollow by ${fmtIn(a)}. On a flat floor the plaque rests on its ends with the middle ${fmtIn(a)} up, so a tight pocket floor has to follow the back's curve${radius}. The end bosses lean about ${lean.toFixed(1)}° inward with it.`,
      });
    }
  } else {
    checks.push({ id: "curve", label: "Lengthwise curve", status: "pending", value: null, note: "Needs CURVE_L" });
  }

  spread(
    "thick",
    "Edge thickness spread",
    ["T_TOP", "T_NUM", "T_BOT", "T_MAP"],
    0.01,
    "Edges agree within 0.010\".",
    "The casting is uneven.",
    ["Thickest", "thinnest"],
  );

  const hs = BOSSES.map((b) => derived[`B${b.n}_H`]).filter((v): v is number => v !== null);
  if (hs.length >= 2) {
    const s = Math.max(...hs) - Math.min(...hs);
    checks.push({
      id: "rock",
      label: "Boss height spread",
      status: s <= 0.005 ? "ok" : "warn",
      value: fmtIn(s),
      note:
        s <= 0.005
          ? "Boss tips are coplanar within 0.005\"."
          : "Boss tips aren't coplanar: the plaque rocks if it bears on them.",
    });
  } else {
    checks.push({ id: "rock", label: "Boss height spread", status: "pending", value: null, note: "Needs two boss heights (B#_OVER + T_FIELD)" });
  }

  // Edge readings place the boss bases. A lengthwise bend tilts the end bosses,
  // so their tips sit farther apart (bulging back) or closer (hollow back).
  const pattern = (
    id: string,
    label: string,
    cc: number | null,
    span: number | null,
    a: number | null,
    b: number | null,
    pair: [number, number] | null,
    needs: string,
  ) => {
    if (!have(cc, span, a, b)) {
      checks.push({ id, label, status: "pending", value: null, note: `Needs ${needs}` });
      return;
    }
    const implied = span! - a! - b!;
    const splay = pair
      ? pair.reduce((sum, n) => {
          const boss = P.bosses[n - 1];
          return sum + boss.h * Math.sin(bendLean(P, boss.y));
        }, 0)
      : 0;
    const useTip = Math.abs(splay) > 0.004;
    const tip = implied + splay;
    const dBase = cc! - implied;
    const d = useTip ? cc! - tip : dBase;
    const ok = Math.abs(dBase) <= 1 / 32 || Math.abs(d) <= 1 / 32;
    checks.push({
      id,
      label,
      status: ok ? "ok" : "warn",
      value: fmtSigned(d),
      note: `${
        useTip
          ? `Edge readings put the boss bases ${fmtIn(implied)} apart; the curve splays the tips to ${fmtIn(tip)}.`
          : `Edge readings imply ${fmtIn(implied)} center-to-center.`
      } Measured ${fmtIn(cc!)}.${ok ? "" : " Trust the boss-to-boss reading for the screw pattern."}`,
    });
  };
  pattern("pat_w", "Boss pattern · across", num.CC_W, num.W_TOP, num.B1_SIDE, num.B2_SIDE, null, "CC_W, W_TOP, B1_SIDE, B2_SIDE");
  pattern("pat_l", "Boss pattern · along", num.CC_L, num.L_MAP, num.B2_END, num.B3_END, [2, 3], "CC_L, L_MAP, B2_END, B3_END");

  if (num.HOLE_DEPTH !== null && hs.length) {
    const minH = Math.min(...hs);
    const into = num.HOLE_DEPTH - minH;
    checks.push({
      id: "hole",
      label: "Hole vs. boss height",
      status: into > 0 ? "warn" : "ok",
      value: into > 0 ? `${fmtIn(into)} into plate` : `${fmtIn(-into)} margin`,
      note: into > 0 ? "The hole runs past the boss into the plate." : "The hole stays inside the boss.",
    });
  } else {
    checks.push({ id: "hole", label: "Hole vs. boss height", status: "pending", value: null, note: "Needs HOLE_DEPTH and a boss height" });
  }

  if (thread && num.THREAD_DEPTH !== null) {
    const k = num.THREAD_DEPTH / thread.major;
    checks.push({
      id: "engage",
      label: "Thread available",
      status: "info",
      value: `${k.toFixed(1)}× Ø`,
      note: `${fmtIn(num.THREAD_DEPTH)} of ${thread.label} thread, ${Math.floor(num.THREAD_DEPTH / thread.pitch)} full turns.`,
    });
  } else {
    checks.push({ id: "engage", label: "Thread available", status: "pending", value: null, note: "Needs THREAD and THREAD_DEPTH" });
  }

  if (num.RELIEF_GAP !== null) {
    const g = num.RELIEF_GAP;
    checks.push({
      id: "relief",
      label: "Relief vs. lip",
      status: g < 0 ? "warn" : "ok",
      value: g === 0 ? "flush" : fmtIn(Math.abs(g)),
      note: g > 0 ? "The art sits below the lip." : g < 0 ? "The art stands proud of the lip." : "The art is flush with the lip.",
    });
  } else {
    checks.push({ id: "relief", label: "Relief vs. lip", status: "pending", value: null, note: "Needs RELIEF_GAP" });
  }

  const thick = list("T_TOP", "T_NUM", "T_BOT", "T_MAP");
  if (thick.length && hs.length) {
    // What the bend adds: compare the bent model's front-to-tip depth with the flat one.
    const hw = P.W / 2;
    const hl = P.L / 2;
    const front = [-hl, 0, hl].flatMap((y) => [-hw, 0, hw].map((x) => bendPoint(P, x, y, P.tEdge)[2]));
    const low = [
      ...P.bosses.map((b) => bendPoint(P, b.x, b.y, -b.h)[2]),
      ...[-hl, 0, hl].map((y) => bendPoint(P, 0, y, 0)[2]),
    ];
    const extra = Math.max(0, Math.max(...front) - Math.min(...low) - (P.tEdge + Math.max(...P.bosses.map((b) => b.h))));
    const env = Math.max(...thick) + Math.max(...hs) + extra;
    checks.push({
      id: "envelope",
      label: "Overall depth incl. bosses",
      status: "info",
      value: fmtIn(env),
      note: extra > 0.001 ? `Thickest edge plus tallest boss, plus ${fmtIn(extra)} from the curve.` : "Thickest edge plus tallest boss.",
    });
  } else {
    checks.push({ id: "envelope", label: "Overall depth incl. bosses", status: "pending", value: null, note: "Needs an edge thickness and a boss height" });
  }

  const count = parseCount(values.BOSS_COUNT);
  if (count !== null && count !== 4) {
    checks.push({
      id: "count",
      label: "Boss layout",
      status: "warn",
      value: `${count} bosses`,
      note: "The model shows four corner bosses. The layout needs updating to match.",
    });
  }

  return checks;
}
