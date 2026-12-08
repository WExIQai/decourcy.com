// ─── CAMERA STATIONS ──────────────────────────────────────────
// For every measurement: where the camera goes, what (if anything) gets
// sectioned away, and which dimension annotations appear. All positions are
// computed from the live model parameters, so the views follow the geometry
// as real readings replace the nominal ones.
//
// World frame (inches): origin at the plaque's center on the BACK face.
//   +x → number side   +y → top (green end)   +z → out of the front face
//   Back face at z = 0, recessed field at z = tField, lip top at z = tEdge,
//   bosses extend toward −z.
// Stations are laid out on the flat plate, then carried onto the bent one
// with the same bendPoint the model uses, so every dimension stays on its
// feature. Straightedges are the exception: they stay straight.

import { bendPoint, type PlaqueParams } from "./plaque";

export type V3 = [number, number, number];

export interface LinearDim {
  kind: "linear";
  id: string;
  a: V3;
  b: V3;
  offset?: V3;
  muted?: boolean;
}
export interface RadiusDim {
  kind: "radius";
  id: string;
  center: V3;
  r: number;
  a0: number; // arc start angle (rad, XY plane)
  a1: number;
}
export interface PointLabel {
  kind: "point";
  id: string;
  at: V3;
  lead?: V3; // label placed at at + lead, with a leader line
}
export interface CenterMark {
  kind: "center";
  at: V3;
  r: number;
}
export interface Guide {
  kind: "guide";
  pts: V3[];
}
export interface Bar {
  kind: "bar";
  min: V3;
  max: V3;
  tilt?: number; // rotation about x through the bar's center (rad)
  rigid?: boolean; // already placed on the bent plate: don't bend it
}
export type Annot = LinearDim | RadiusDim | PointLabel | CenterMark | Guide | Bar;

export interface Clip {
  axis: "x" | "y";
  at: number;
  keep: 1 | -1; // +1 keeps coord ≥ at, −1 keeps coord ≤ at
}

export type Face = "front" | "back" | "section" | "3d";

export interface Station {
  target: V3;
  dir: V3; // from target toward the camera
  span: number; // world size that should fit the view
  face: Face;
  clip?: Clip;
  annots: Annot[];
  highlight?: string[];
  tags?: boolean;
  bent?: boolean; // laid out on the bent plate already
}

const EPS = 0.012;

export const VIEW_IDS = ["VIEW_3D", "VIEW_FRONT", "VIEW_BACK"] as const;

export function getStation(id: string, P: PlaqueParams): Station {
  const st = flatStation(id, P);
  if (!P.curveL || st.bent) return st;
  const B = (p: V3): V3 => bendPoint(P, p[0], p[1], p[2]);
  const hl = P.L / 2;
  return {
    ...st,
    target: B(st.target),
    annots: st.annots.map((a): Annot => {
      switch (a.kind) {
        case "linear":
          return { ...a, a: B(a.a), b: B(a.b) };
        case "radius":
          return { ...a, center: B(a.center) };
        case "point":
        case "center":
          return { ...a, at: B(a.at) };
        case "guide":
          return { ...a, pts: a.pts.map(B) };
        case "bar": {
          if (a.rigid) return a;
          // Move the bar with its center and tip it to the local slope.
          const c: V3 = [(a.min[0] + a.max[0]) / 2, (a.min[1] + a.max[1]) / 2, (a.min[2] + a.max[2]) / 2];
          const bc = B(c);
          const dz: V3 = [bc[0] - c[0], bc[1] - c[1], bc[2] - c[2]];
          const shift = (p: V3): V3 => [p[0] + dz[0], p[1] + dz[1], p[2] + dz[2]];
          return { ...a, min: shift(a.min), max: shift(a.max), tilt: Math.atan((2 * P.curveL * c[1]) / (hl * hl)) };
        }
      }
    }),
  };
}

function flatStation(id: string, P: PlaqueParams): Station {
  const hw = P.W / 2;
  const hl = P.L / 2;
  const tE = P.tEdge;
  const tF = P.tField;
  const c = P.chamfer;
  const rTip = P.dTip / 2;
  const rBase = P.dBase / 2;

  const overviewBack = (tags: boolean, highlight?: string[]): Station => ({
    target: [0, 0, -0.2],
    dir: [-0.22, 0.26, -1],
    span: P.L * 1.06,
    face: "back",
    annots: [],
    tags,
    highlight,
  });

  // Edge-thickness section through the middle of an edge.
  const edgeSection = (which: "top" | "bottom" | "number" | "map", dimId: string): Station => {
    if (which === "top" || which === "bottom") {
      const s = which === "top" ? 1 : -1;
      return {
        target: [0, s * (hl - 0.55), tE / 2],
        dir: [1, s * 0.2, 0.35],
        span: 2.4,
        face: "section",
        clip: { axis: "x", at: 0, keep: -1 },
        annots: [{ kind: "linear", id: dimId, a: [0, s * hl, 0], b: [0, s * hl, tE], offset: [0, s * 0.45, 0] }],
      };
    }
    const s = which === "number" ? 1 : -1;
    return {
      target: [s * (hw - 0.55), 0, tE / 2],
      dir: [s * 0.6, 1, 0.5],
      span: 2.4,
      face: "section",
      clip: { axis: "y", at: 0, keep: -1 },
      annots: [{ kind: "linear", id: dimId, a: [s * hw, 0, 0], b: [s * hw, 0, tE], offset: [s * 0.45, 0, 0] }],
    };
  };

  const bossOf = (n: number) => P.bosses[n - 1];

  // Boss section: cut through the boss center, looking in from its own side.
  const bossSection = (n: number, primary: "over" | "h"): Station => {
    const b = bossOf(n);
    const sx = Math.sign(b.x) || 1;
    const sy = Math.sign(b.y) || 1;
    return {
      target: [b.x, b.y, (tF - b.h) / 2],
      dir: [sx, 0.25, -0.45],
      span: Math.max(1.9, (tF + b.h) * 2.6),
      face: "section",
      clip: { axis: "x", at: b.x, keep: sx > 0 ? -1 : 1 },
      annots: [
        {
          kind: "linear",
          id: `B${n}_OVER`,
          a: [b.x, b.y + sy * rTip, -b.h],
          b: [b.x, b.y + sy * rTip, tF],
          offset: [0, sy * 0.45, 0],
          muted: primary !== "over",
        },
        {
          kind: "linear",
          id: `B${n}_H`,
          a: [b.x, b.y - sy * rTip, -b.h],
          b: [b.x, b.y - sy * rTip, 0],
          offset: [0, -sy * 0.4, 0],
          muted: primary !== "h",
        },
      ],
      highlight: [`boss${n}`],
      tags: true,
    };
  };

  // Boss position on the back: edge → center along the length or across.
  const bossPosition = (n: number, axis: "end" | "side"): Station => {
    const b = bossOf(n);
    const sx = Math.sign(b.x) || 1;
    const sy = Math.sign(b.y) || 1;
    const z = -EPS;
    if (axis === "end") {
      const edgeY = sy * hl;
      return {
        target: [b.x, (edgeY + b.y) / 2, -b.h / 2],
        dir: [sx * 0.12, sy * 0.3, -1],
        span: Math.max(2.6, Math.abs(edgeY - b.y) * 2.6),
        face: "back",
        annots: [
          { kind: "linear", id: `B${n}_END`, a: [b.x, edgeY, z], b: [b.x, b.y, z] },
          { kind: "center", at: [b.x, b.y, -b.h - EPS], r: rTip + 0.12 },
        ],
        highlight: [`boss${n}`],
        tags: true,
      };
    }
    const edgeX = sx * hw;
    return {
      target: [(edgeX + b.x) / 2, b.y, -b.h / 2],
      dir: [sx * 0.3, sy * 0.12, -1],
      span: Math.max(2.6, Math.abs(edgeX - b.x) * 2.6),
      face: "back",
      annots: [
        { kind: "linear", id: `B${n}_SIDE`, a: [edgeX, b.y, z], b: [b.x, b.y, z] },
        { kind: "center", at: [b.x, b.y, -b.h - EPS], r: rTip + 0.12 },
      ],
      highlight: [`boss${n}`],
      tags: true,
    };
  };

  const holeSection = (primary: "thread" | "hole"): Station => {
    const b = bossOf(1);
    const sx = Math.sign(b.x) || 1;
    const sy = Math.sign(b.y) || 1;
    const off = rTip - P.holeR + 0.35;
    return {
      target: [b.x, b.y, -b.h + P.holeDepth / 2],
      dir: [sx, 0.22, -0.3],
      span: Math.max(1.4, P.holeDepth * 3, b.h * 2.4),
      face: "section",
      clip: { axis: "x", at: b.x, keep: sx > 0 ? -1 : 1 },
      annots: [
        {
          kind: "linear",
          id: "THREAD_DEPTH",
          a: [b.x, b.y + sy * P.holeR, -b.h],
          b: [b.x, b.y + sy * P.holeR, -b.h + P.threadDepth],
          offset: [0, sy * off, 0],
          muted: primary !== "thread",
        },
        {
          kind: "linear",
          id: "HOLE_DEPTH",
          a: [b.x, b.y - sy * P.holeR, -b.h],
          b: [b.x, b.y - sy * P.holeR, Math.min(-b.h + P.holeDepth, 0)],
          offset: [0, -sy * off, 0],
          muted: primary !== "hole",
        },
      ],
      highlight: ["thread1"],
      tags: true,
    };
  };

  // Relief: section lengthwise down the stem of the "1" in 13 (Geist metrics
  // put the stem 0.71" left of the numeral's center at a 2" cap height), with
  // a straightedge laid lip to lip along the length.
  const [x13, y13] = P.textCenter13;
  const xc = x13 - 0.71;
  const reliefSection = (primary: "gap" | "h"): Station => ({
    target: [xc, y13 + 0.2, tE],
    dir: [1, -0.22, 0.42],
    span: 3.2,
    face: "section",
    clip: { axis: "x", at: xc, keep: -1 },
    annots: [
      { kind: "bar", min: [xc - 0.01, y13 + 0.2 - 1.7, tE], max: [xc + 0.07, y13 + 0.2 + 1.7, tE + 0.3] },
      {
        kind: "linear",
        id: "RELIEF_GAP",
        a: [xc + 0.02, y13 + 0.45, tF + P.relief],
        b: [xc + 0.02, y13 + 0.45, tE],
        muted: primary !== "gap",
      },
      {
        kind: "linear",
        id: "RELIEF_H",
        a: [xc + 0.02, y13 - 0.45, tF],
        b: [xc + 0.02, y13 - 0.45, tF + P.relief],
        muted: primary !== "h",
      },
    ],
    highlight: ["relief"],
  });

  switch (id) {
    // ── free views ──
    case "VIEW_FRONT":
      return { target: [0, 0, tE], dir: [0, 0, 1], span: P.L * 1.06, face: "front", annots: [] };
    case "VIEW_BACK":
      return { target: [0, 0, -0.2], dir: [0, 0, -1], span: P.L * 1.06, face: "back", annots: [], tags: true };

    // ── outline ──
    case "W_TOP":
    case "W_MID":
    case "W_BOT": {
      const y = id === "W_TOP" ? hl - 1 : id === "W_BOT" ? -hl + 1 : 0;
      const tilt = id === "W_TOP" ? 0.28 : id === "W_BOT" ? -0.28 : 0.05;
      return {
        target: [0, y, 0],
        dir: [0.1, tilt, -1],
        span: P.W * 1.22,
        face: "back",
        annots: [{ kind: "linear", id, a: [-hw, y, -EPS], b: [hw, y, -EPS] }],
      };
    }
    case "L_MAP":
    case "L_MID":
    case "L_NUM": {
      const x = id === "L_MAP" ? -hw + 1 : id === "L_NUM" ? hw - 1 : 0;
      const tilt = id === "L_MAP" ? -0.25 : id === "L_NUM" ? 0.25 : 0.05;
      return {
        target: [x, 0, 0],
        dir: [tilt, 0.08, -1],
        span: P.L * 1.12,
        face: "back",
        annots: [{ kind: "linear", id, a: [x, -hl, -EPS], b: [x, hl, -EPS] }],
      };
    }
    case "DIAG_A":
    case "DIAG_B": {
      const s = id === "DIAG_A" ? 1 : -1;
      return {
        target: [0, 0, 0],
        dir: [0.08, 0.16, -1],
        span: P.L * 1.12,
        face: "back",
        annots: [
          { kind: "linear", id, a: [-s * hw, hl, -EPS], b: [s * hw, -hl, -EPS] },
          {
            kind: "linear",
            id: id === "DIAG_A" ? "DIAG_B" : "DIAG_A",
            a: [s * hw, hl, -EPS * 2],
            b: [-s * hw, -hl, -EPS * 2],
            muted: true,
          },
        ],
      };
    }
    case "CORNER_R": {
      const r = Math.max(P.r, 0.002);
      const cx = -hw + r;
      const cy = hl - r;
      const leg = Math.max(0.8, r * 4);
      return {
        target: [-hw + 0.3, hl - 0.3, 0],
        dir: [-0.12, 0.15, -1],
        span: Math.max(1.7, r * 6),
        face: "back",
        annots: [
          {
            kind: "guide",
            pts: [
              [-hw, hl - leg, -EPS],
              [-hw, hl, -EPS],
              [-hw + leg, hl, -EPS],
            ],
          },
          { kind: "radius", id, center: [cx, cy, -EPS], r, a0: Math.PI / 2, a1: Math.PI },
        ],
      };
    }

    // ── bosses ──
    case "BOSS_COUNT":
      return overviewBack(true, ["boss1", "boss2", "boss3", "boss4"]);
    case "B1_END":
    case "B2_END":
    case "B3_END":
    case "B4_END":
      return bossPosition(Number(id[1]), "end");
    case "B1_SIDE":
    case "B2_SIDE":
    case "B3_SIDE":
    case "B4_SIDE":
      return bossPosition(Number(id[1]), "side");
    case "B1_OVER":
    case "B2_OVER":
    case "B3_OVER":
    case "B4_OVER":
      return bossSection(Number(id[1]), "over");
    case "B1_H":
    case "B2_H":
    case "B3_H":
    case "B4_H":
      return bossSection(Number(id[1]), "h");
    case "BOSS_D_TIP": {
      const b = bossOf(1);
      return {
        target: [b.x, b.y, -b.h],
        dir: [0.32, 0.36, -1],
        span: 1.5,
        face: "back",
        annots: [{ kind: "linear", id, a: [b.x - rTip, b.y, -b.h - EPS], b: [b.x + rTip, b.y, -b.h - EPS] }],
        highlight: ["boss1"],
        tags: true,
      };
    }
    case "BOSS_D_BASE": {
      const b = bossOf(1);
      return {
        target: [b.x, b.y, -b.h * 0.35],
        dir: [0.6, 0.55, -0.55],
        span: Math.max(1.8, P.dBase * 2.6),
        face: "back",
        annots: [
          { kind: "linear", id, a: [b.x - rBase, b.y, -EPS], b: [b.x + rBase, b.y, -EPS] },
          {
            kind: "linear",
            id: "BOSS_D_TIP",
            a: [b.x - rTip, b.y, -b.h - EPS],
            b: [b.x + rTip, b.y, -b.h - EPS],
            muted: true,
          },
        ],
        highlight: ["boss1"],
        tags: true,
      };
    }
    case "CC_W":
    case "CC_L": {
      const [p, q] = id === "CC_W" ? [bossOf(1), bossOf(2)] : [bossOf(2), bossOf(3)];
      const z = -(p.h + q.h) / 2 - EPS;
      const len = Math.hypot(p.x - q.x, p.y - q.y);
      return {
        target: [(p.x + q.x) / 2, (p.y + q.y) / 2, z / 2],
        dir: id === "CC_W" ? [0, 0.35, -1] : [-0.35, 0.08, -1],
        span: len * 1.22,
        face: "back",
        annots: [
          { kind: "linear", id, a: [p.x, p.y, z], b: [q.x, q.y, z] },
          { kind: "center", at: [p.x, p.y, -p.h - EPS], r: rTip + 0.15 },
          { kind: "center", at: [q.x, q.y, -q.h - EPS], r: rTip + 0.15 },
        ],
        highlight: id === "CC_W" ? ["boss1", "boss2"] : ["boss2", "boss3"],
        tags: true,
      };
    }

    // ── threads ──
    case "THREAD": {
      const b = bossOf(1);
      return {
        target: [b.x, b.y, -b.h],
        dir: [0.38, 0.42, -1],
        span: Math.max(1.3, P.dBase * 2.4),
        face: "back",
        annots: [{ kind: "point", id, at: [b.x + P.holeR * 0.7, b.y + P.holeR * 0.7, -b.h], lead: [0.28, 0.22, -0.05] }],
        highlight: ["thread1"],
        tags: true,
      };
    }
    case "THREAD_DEPTH":
      return holeSection("thread");
    case "HOLE_DEPTH":
      return holeSection("hole");

    // ── curve & back ──
    // Section down the number-side lip with a straightedge on it, end to end.
    // Laid out directly on the bent plate: the straightedge stays straight.
    case "CURVE_L":
    case "CURVE_R": {
      const xL = hw - c - P.lipSide / 2;
      const top = bendPoint(P, xL, hl, tE);
      const bot = bendPoint(P, xL, -hl, tE);
      const mid = bendPoint(P, xL, 0, tE);
      const dips = P.curveL >= 0;
      const z0 = dips ? Math.max(top[2], bot[2]) : mid[2];
      const at = dips ? mid : top;
      const annots: Annot[] = [
        { kind: "bar", rigid: true, min: [xL - 0.05, -hl - 0.7, z0], max: [xL + 0.05, hl + 0.7, z0 + 0.32] },
      ];
      if (Math.abs(z0 - at[2]) > 0.003) {
        annots.push({ kind: "linear", id: "CURVE_L", a: at, b: [at[0], at[1], z0], muted: id !== "CURVE_L" });
      } else if (id === "CURVE_L") {
        annots.push({ kind: "point", id, at: mid, lead: [0, 0.6, 0.8] });
      }
      if (id === "CURVE_R") {
        annots.push({ kind: "point", id, at: bendPoint(P, xL, 0, 0), lead: [0, 0.6, -0.9] });
      }
      return {
        target: bendPoint(P, xL, 0, tE / 2),
        dir: [1, 0.02, 0.04],
        span: P.L * 1.08,
        face: "section",
        clip: { axis: "x", at: xL, keep: -1 },
        annots,
        highlight: ["lip"],
        bent: true,
      };
    }
    case "OBSTRUCT":
      return { ...overviewBack(false), dir: [0.18, 0.22, -1], annots: [{ kind: "point", id, at: [0, 0, 0], lead: [0, 1.2, -0.6] }] };

    // ── edge & thickness ──
    case "T_TOP":
      return edgeSection("top", id);
    case "T_BOT":
      return edgeSection("bottom", id);
    case "T_NUM":
      return edgeSection("number", id);
    case "T_MAP":
      return edgeSection("map", id);
    case "T_FIELD": {
      const yF = hl - P.lipEnd - 2 * c - 0.35;
      const st = edgeSection("top", "T_TOP");
      return {
        ...st,
        target: [0, yF + 0.2, tF / 2],
        dir: [1, 0.15, 0.4],
        span: 2.6,
        annots: [
          { ...(st.annots[0] as LinearDim), muted: true },
          { kind: "linear", id, a: [0, yF, 0], b: [0, yF, tF], offset: [0, -0.4, 0] },
        ],
      };
    }
    case "DRAFT":
      return {
        target: [hw - 0.15, 0, tE / 2],
        dir: [0.7, 1, 0.35],
        span: 1.5,
        face: "section",
        clip: { axis: "y", at: 0, keep: -1 },
        annots: [
          {
            kind: "guide",
            pts: [
              [hw - 0.9, 0, -EPS],
              [hw + EPS, 0, -EPS],
              [hw + EPS, 0, tE + 0.3],
            ],
          },
          { kind: "point", id, at: [hw, 0, tE], lead: [0.35, 0, 0.25] },
        ],
      };

    // ── front ──
    case "LIP_W_SIDE":
      return {
        target: [hw - c - P.lipSide / 2, 0, tE],
        dir: [0.3, 0.12, 1],
        span: Math.max(2, P.lipSide * 3.4),
        face: "front",
        annots: [{ kind: "linear", id, a: [hw - c - P.lipSide, 0, tE + EPS], b: [hw - c, 0, tE + EPS] }],
        highlight: ["lip"],
      };
    case "LIP_W_END":
      return {
        target: [0, hl - c - P.lipEnd / 2, tE],
        dir: [0.12, 0.3, 1],
        span: Math.max(2, P.lipEnd * 3.4),
        face: "front",
        annots: [{ kind: "linear", id, a: [0, hl - c - P.lipEnd, tE + EPS], b: [0, hl - c, tE + EPS] }],
        highlight: ["lip"],
      };
    case "LIP_DEPTH": {
      const yi = hl - P.lipEnd - 2 * c;
      return {
        target: [0, yi + 0.1, tF + (tE - tF) / 2],
        dir: [1, 0.15, 0.45],
        span: Math.max(1.5, P.lipEnd * 2.6),
        face: "section",
        clip: { axis: "x", at: 0, keep: -1 },
        annots: [{ kind: "linear", id, a: [0, yi, tF], b: [0, yi, tE], offset: [0, -0.35, 0] }],
        highlight: ["lip"],
      };
    }
    case "LIP_CHAMFER": {
      const cc = Math.max(c, 0.01);
      return {
        target: [0, hl - cc, tE - cc / 2],
        dir: [1, 0.25, 0.5],
        span: Math.max(0.9, cc * 9),
        face: "section",
        clip: { axis: "x", at: 0, keep: -1 },
        annots: [{ kind: "linear", id, a: [0, hl - cc, tE], b: [0, hl, tE], offset: [0, 0, 0.22] }],
        highlight: ["lip"],
      };
    }
    case "RELIEF_GAP":
      return reliefSection("gap");
    case "RELIEF_H":
      return reliefSection("h");

    // ── extras / default ──
    case "WEIGHT":
      return { target: [0, 0, tE / 2], dir: [0.7, 0.32, 0.9], span: P.L * 1.02, face: "3d", annots: [] };
    case "VIEW_3D":
    default:
      return { target: [0, 0, tE / 2], dir: [0.55, 0.3, 1], span: P.L * 1.04, face: "3d", annots: [] };
  }
}
