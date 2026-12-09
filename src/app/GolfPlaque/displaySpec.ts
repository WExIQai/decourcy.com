// ─── DISPLAY · DESIGN CANDIDATES · SPEC ───────────────────────
// The desk display for the plaque, in inches, computed from the locked
// readings: a mitered walnut frame holds the plaque flush with its face and
// sits at 20° on a mitered walnut box, which stands on a flared walnut base
// with a dark cork pad. A maize maple block M fills the front of the box and
// maize maple splines key its corners. Plain math with no three.js, so the
// page can show the cut list before the 3D view loads; display.ts builds the
// model from the same numbers.
//
// World frame: desk at y = 0, the box's front face at z = 0, front toward +z.

import type { PlaqueParams } from "./plaque";

export const DC01 = {
  name: "Design Candidate 01",
  short: "DC-01",
  drafted: "December 2026",
  frame: {
    faceLips: 3, // face width, in plaque lip widths (rule of thirds)
    depth: 0.75, // frame thickness
    gap: 1 / 32, // reveal between the plaque edge and the frame, each side
    ledge: 3 / 8, // how far the rabbet ledge reaches under the plaque edge
    bossClear: 1 / 16, // clearance around each boss where the ledge is notched
    miterGap: 0.006, // hairline drawn at each miter
    chamferW: 0.5, // outer chamfer, across the face
    chamferDeg: 30, // outer chamfer angle from the face
  },
  box: {
    slopeDeg: 20, // frame angle from the desk
    reveal: 6.5, // front panel height under the frame
    panel: 0.75, // panel thickness
    overhang: 1, // frame past the box on every side, measured along the frame
    mHeight: 3.5, // block M height
  },
  splines: { leg: 0.5, t: 0.125, start: 0.6, pitch: 1.5, topClear: 0.4 },
  base: { height: 0.75, over: 1, ringIn: 1.25, chamferW: 0.5, chamferDeg: 30 },
  cork: { t: 0.125, inset: 0.125 },
} as const;

/** Block M width for a height of 1. */
export const M_ASPECT = 1.36;

const rad = (d: number) => (d * Math.PI) / 180;

/** Keys at one box corner whose panel edge is h tall: one pitch apart from the bottom, so they line up across each side. */
export function splineCount(h: number) {
  const s = DC01.splines;
  return Math.floor((h - s.start - s.t - s.topClear) / s.pitch) + 1;
}

export type V3 = [number, number, number];

export interface DisplayDims {
  face: number;
  frameOuter: [number, number];
  opening: [number, number];
  stock: number;
  rabbetW: number;
  rabbetD: number;
  chamferD: number;
  notchR: number;
  boxW: number;
  boxD: number;
  frontH: number;
  frontIn: number;
  backH: number;
  backIn: number;
  baseOuter: [number, number];
  ringW: number;
  cork: [number, number];
  mW: number;
  mH: number;
  mCenter: number;
  splines: { front: number; back: number; total: number; topEnd: number };
  /** Desk to the bottom of the box (cork + base). */
  lift: number;
  /** Desk to the frame at the back of the box. */
  boxBack: number;
  overallW: number;
  overallD: number;
  overallH: number;
  /** Where the plaque frame sits: tilt and offset that carry plaque coordinates (x, y up the plaque, z out of its face) to the world. */
  seat: { tilt: number; offset: V3 };
  frameCenter: V3;
}

/** tMax: the thickest plaque edge reading, which sets the rabbet depth. */
export function displayDims(P: PlaqueParams, tMax: number): DisplayDims {
  const f = DC01.frame;
  const b = DC01.box;
  const s = DC01.splines;
  const base = DC01.base;
  const c = DC01.cork;

  const face = f.faceLips * P.lipSide;
  const Xi = P.W / 2 + f.gap;
  const Yi = P.L / 2 + f.gap;
  const Xo = Xi + face;
  const Yo = Yi + face;
  const chamferD = f.chamferW * Math.tan(rad(f.chamferDeg));
  const slope = rad(b.slopeDeg);
  const tan = Math.tan(slope);

  const boxW = 2 * Xo - 2 * b.overhang;
  const boxD = (2 * Yo - 2 * b.overhang) * Math.cos(slope);
  const backH = b.reveal + boxD * tan;
  const lift = c.t + base.height;
  const nFront = splineCount(b.reveal);
  const nBack = splineCount(backH);

  // Tilt the plaque frame to the slope, then seat it so the box front meets
  // the frame's back face one overhang up from the frame's lower edge.
  const tilt = -(Math.PI / 2 - slope);
  const ca = Math.cos(tilt);
  const sa = Math.sin(tilt);
  const rot = (y: number, z: number): [number, number] => [y * ca - z * sa, y * sa + z * ca];
  const zF = P.tEdge;
  const zB = P.tEdge - f.depth;
  const seat = rot(-Yo + b.overhang, zB);
  const off: [number, number] = [lift + b.reveal - seat[0], -seat[1]];
  const at = (y: number, z: number) => {
    const r = rot(y, z);
    return [r[0] + off[0], r[1] + off[1]];
  };
  const topEdge = [at(Yo - f.chamferW, zF), at(Yo, zF - chamferD), at(Yo, zB)];
  const lowEdge = [at(-Yo + f.chamferW, zF), at(-Yo, zF - chamferD), at(-Yo, zB)];
  const front = Math.max(base.over, ...lowEdge.map((p) => p[1]));
  const back = Math.min(-boxD - base.over, ...topEdge.map((p) => p[1]));
  const mid = at(0, (zF + zB) / 2);

  return {
    face,
    frameOuter: [2 * Xo, 2 * Yo],
    opening: [2 * Xi, 2 * Yi],
    stock: face + f.gap + f.ledge,
    rabbetW: f.gap + f.ledge,
    rabbetD: tMax,
    chamferD,
    notchR: P.dBase / 2 + f.bossClear,
    boxW,
    boxD,
    frontH: b.reveal,
    frontIn: b.reveal + b.panel * tan,
    backH,
    backIn: backH - b.panel * tan,
    baseOuter: [boxW + 2 * base.over, boxD + 2 * base.over],
    ringW: base.over + base.ringIn,
    cork: [boxW + 2 * base.over - 2 * c.inset, boxD + 2 * base.over - 2 * c.inset],
    mW: b.mHeight * M_ASPECT,
    mH: b.mHeight,
    mCenter: b.reveal / 2,
    splines: { front: nFront, back: nBack, total: 2 * nFront + 2 * nBack, topEnd: s.start + (nBack - 1) * s.pitch + s.t },
    lift,
    boxBack: lift + backH,
    overallW: Math.max(2 * Xo, boxW + 2 * base.over),
    overallD: front - back,
    overallH: Math.max(...topEdge.map((p) => p[0])),
    seat: { tilt, offset: [0, off[0], off[1]] },
    frameCenter: [0, mid[0], mid[1]],
  };
}

/** Inches to the nearest 1/64, reduced: 15 43/64". */
export function fmtFrac(v: number, den = 64): string {
  const sign = v < 0 ? "−" : "";
  const a = Math.abs(v);
  let whole = Math.floor(a);
  let n = Math.round((a - whole) * den);
  if (n === den) {
    whole += 1;
    n = 0;
  }
  let d = den;
  while (n && n % 2 === 0) {
    n /= 2;
    d /= 2;
  }
  const s = n === 0 ? `${whole}` : whole === 0 ? `${n}/${d}` : `${whole} ${n}/${d}`;
  return `${sign}${s}"`;
}

// ─── DESIGN CANDIDATE 02 ──────────────────────────────────────
// DC-01 with the frame and plaque as a lid, hinged at the back over a box
// lined with navy felt. A walnut backer on the frame's back, counterbored over
// the plaque's bosses and screwed into them, keeps the plaque in its frame
// when the lid opens. Two gas
// springs lift the lid; their full stretch stops it at 60°. A lid that opened
// past vertical tipped the whole display backward under a light push, so the
// stop stays well short of vertical.

/** The hardware DC-02 is drawn and fitted to: candidate parts at their listed sizes, in inches (checked on the
 *  vendors' pages, December 2026). */
export const DC02_PARTS = {
  // McMaster-Carr 4175T602: 316 stainless, 20 lbf. Lengths are between its end faces; a 9424K62 ball socket on
  // each M6 end adds 0.71" to the ball centre.
  spring: {
    body: 13.74, // extended, end face to end face
    bodyClosed: 8.23,
    socketReach: 0.71,
    extended: 13.74 + 2 * 0.71, // ball centre to ball centre
    compressed: 8.23 + 2 * 0.71,
    lbf: 20, // extended force; the size also comes in 15 and 30 lbf
    lbfClosed: 27,
    tubeD: 0.75,
    rodD: 0.31,
    socketD: 0.5, // socket housing across
    neckD: 0.39,
    seal: 0.45, // rod still showing at full compression (estimate)
  },
  // McMaster-Carr 9512K11: a triangular stainless plate with a 10 mm ball stud, for the box's side walls
  plate: { ballD: 10 / 25.4, height: 0.645, w: 2.25, h: 1.45, t: 0.08, ballUp: 1.0 },
  // McMaster-Carr 9512K12: a 90° stainless bracket with a 10 mm ball stud, under the backer
  bracket: { w: 2, leg: 1.5, upright: 1.09, t: 0.11, ballOut: 0.645, ballDown: 1.04 },
  // House of Antique Hardware RS-08DH-CHA2517X: solid brass ball-tip butt hinges, 2 1/2" × 1 3/4" open
  hinge: { len: 2.5, openW: 1.75, knuckleD: 5 / 16, leafT: 3 / 32, knuckles: 5, tip: 5 / 16, screws: 3 },
  screws: {
    flatHeadD: 0.279, // #6 brass flat head, McMaster 92406A150
    buttonD: 0.547, // 5/16"-18 brass button head, McMaster 97715A224
    buttonH: 0.166,
    washerD: 0.75, // McMaster 92916A395
    washerT: 0.062,
    panD: 0.31, // #8 stainless pan head, for the stud plates and brackets
  },
};

const PARTS = DC02_PARTS;

export const DC02 = {
  name: "Design Candidate 02",
  short: "DC-02",
  drafted: "December 2026",
  lid: {
    openDeg: 60, // the stop: the springs' full stretch
    // hinge axis behind the back panel's outer face, on the frame's back plane: the knuckle clears the panel by 1/64"
    hingeBack: PARTS.hinge.knuckleD / 2 + 1 / 64,
    hingeIn: 2.25, // hinge centre in from each side of the box
  },
  // Backer: walnut on the frame's back face. Clearances to the felt with the lid closed, at the tightest corner.
  backer: { t: 3 / 8, side: 1 / 8, front: 0.14, back: 0.1 },
  felt: { t: 1 / 16, drop: 1 / 8, floorUp: 1 / 2, floorPanel: 1 / 4 },
  // Gas spring ball centres, solved so the spring is just short of bottoming with the lid closed and fully
  // stretched at the stop.
  gas: {
    up: 2, // box end: above the box bottom
    back: 7.375, // box end: behind the box's front face
    lid: 6.1875, // lid end: along the lid from the hinge axis
    drop: PARTS.bracket.ballDown, // lid end: below the backer
    inset: PARTS.plate.height, // spring centre line in from the side felt
  },
} as const;

export type CandidateId = "DC01" | "DC02";

export const CANDIDATES: Record<CandidateId, { name: string; short: string; drafted: string }> = {
  DC01: { name: DC01.name, short: DC01.short, drafted: DC01.drafted },
  DC02: { name: DC02.name, short: DC02.short, drafted: DC02.drafted },
};

export interface Dc02Dims {
  /** Hinge axis in the world (x = 0). */
  axis: V3;
  /** The hinge axis in plaque coordinates (y), on the frame's back plane. */
  axisY: number;
  /** The frame's back face, plaque coordinates (z). */
  zBack: number;
  hingeX: number;
  backer: { halfW: number; yFront: number; yBack: number; size: [number, number]; lap: number };
  /** How far the boss tips stand past the frame's back face, and the backer's counterbore over each. */
  bossProud: number;
  counterbore: { d: number; depth: number };
  floor: [number, number];
  /** The side felt's face, from the centre line. */
  wallX: number;
  inside: { w: number; l: number; frontDepth: number; backDepth: number };
  /** Felt to cut: floor and four walls, square inches. */
  feltArea: number;
  /** Stud to stud: closed, at the design stop, and how far the spring is from bottoming when closed. stopDeg: where it is fully stretched. */
  gas: { x: number; box: [number, number]; lid: [number, number]; closed: number; open: number; stroke: number; margin: number; stopDeg: number };
  /** With the lid at the stop: frame top above the desk, and how far the lid reaches past the base's back edge. */
  open: { top: number; behind: number };
}

/** A point in plaque coordinates (y up the plaque, z out of its face) to the world (y, z), with the lid lifted deg. */
export function lidPoint(d: DisplayDims, axis: V3, y: number, z: number, deg: number): [number, number] {
  const ca = Math.cos(d.seat.tilt);
  const sa = Math.sin(d.seat.tilt);
  const Y = y * ca - z * sa + d.seat.offset[1] - axis[1];
  const Z = y * sa + z * ca + d.seat.offset[2] - axis[2];
  const a = -rad(deg);
  return [Y * Math.cos(a) - Z * Math.sin(a) + axis[1], Y * Math.sin(a) + Z * Math.cos(a) + axis[2]];
}

/** The lift at which the stud-to-stud length reaches L (the spring fully stretched). */
function stopAt(len: (deg: number) => number, L: number) {
  let lo = 0;
  let hi = 120;
  for (let i = 0; i < 50; i++) {
    const m = (lo + hi) / 2;
    if (len(m) < L) lo = m;
    else hi = m;
  }
  return lo;
}

export function dc02Dims(P: PlaqueParams, d: DisplayDims): Dc02Dims {
  const f = DC01.frame;
  const b = DC01.box;
  const L = DC02.lid;
  const ft = DC02.felt.t;
  const slope = rad(b.slopeDeg);
  const tan = Math.tan(slope);
  const cos = Math.cos(slope);
  const Yo = d.frameOuter[1] / 2;
  const zF = P.tEdge;
  const zB = P.tEdge - f.depth;
  const top = (z: number) => d.lift + b.reveal - z * tan; // the slope plane at depth z (z ≤ 0)

  const zA = -d.boxD - L.hingeBack;
  const axis: V3 = [0, top(zA), zA];
  const yBoxFront = -Yo + b.overhang; // the box front, in plaque coordinates
  const axisY = Yo - b.overhang + L.hingeBack / cos;

  const wallX = d.boxW / 2 - b.panel - ft;
  const inFace = b.panel + ft;
  const bk = DC02.backer;
  const halfW = wallX - bk.side;
  const yFront = yBoxFront + (inFace + bk.front) / cos;
  const yBack = yBoxFront + (d.boxD - inFace - bk.back - bk.t * Math.sin(slope)) / cos;
  const bossProud = Math.max(0, zB + Math.max(...P.bosses.map((x) => x.h)));

  const g = DC02.gas;
  const gx = wallX - g.inset;
  const box: [number, number] = [d.lift + g.up, -g.back];
  const lid: [number, number] = [axisY - g.lid, zB - bk.t - g.drop];
  const len = (deg: number) => {
    const [y, z] = lidPoint(d, axis, lid[0], lid[1], deg);
    return Math.hypot(y - box[0], z - box[1]);
  };

  const edge: [number, number][] = [];
  for (const s of [1, -1]) edge.push([s * (Yo - f.chamferW), zF], [s * Yo, zF - f.chamferW * Math.tan(rad(f.chamferDeg))], [s * Yo, zB]);
  const open = edge.map(([y, z]) => lidPoint(d, axis, y, z, L.openDeg));

  return {
    axis,
    axisY,
    zBack: zB,
    hingeX: d.boxW / 2 - L.hingeIn,
    backer: { halfW, yFront, yBack, size: [2 * halfW, yBack - yFront], lap: halfW - (P.W / 2 - f.ledge) },
    bossProud,
    counterbore: { d: P.dBase + 2 * f.bossClear, depth: bossProud + 1 / 32 },
    floor: [d.boxW - 2 * b.panel, d.boxD - 2 * b.panel],
    feltArea: (() => {
      const fl = DC02.felt;
      const xi = d.boxW - 2 * b.panel;
      const li = d.boxD - 2 * b.panel;
      const h = (z: number) => b.reveal - z * tan - fl.drop - fl.floorUp; // wall height at depth z
      const hf = h(-b.panel);
      const hb = h(-d.boxD + b.panel);
      return xi * li + xi * hf + xi * hb + 2 * li * ((hf + hb) / 2);
    })(),
    wallX,
    inside: {
      w: 2 * wallX,
      l: d.boxD - 2 * inFace,
      frontDepth: b.reveal + inFace * tan - DC02.felt.floorUp,
      backDepth: b.reveal + (d.boxD - inFace) * tan - DC02.felt.floorUp,
    },
    gas: {
      x: gx,
      box,
      lid,
      closed: len(0),
      open: len(L.openDeg),
      stroke: len(L.openDeg) - len(0),
      margin: len(0) - PARTS.spring.compressed,
      stopDeg: stopAt(len, PARTS.spring.extended),
    },
    open: {
      top: Math.max(...open.map((p) => p[0])),
      behind: Math.max(0, -Math.min(...open.map((p) => p[1])) - d.boxD - DC01.base.over),
    },
  };
}

// ─── CAMERA STATIONS ──────────────────────────────────────────

export type DisplayPart = "plaque" | "frame" | "box" | "splines" | "inlay" | "base" | "cork" | "backer" | "hardware" | "felt" | "gas";

export interface DisplayStation {
  label: string;
  elev: number; // degrees above the target
  az: number; // degrees, + = camera to the right of the front
  span: number; // inches that must fit the view
  target: (d: DisplayDims) => V3;
  highlight: DisplayPart[];
  /** DC-02: lid lift for this view, degrees (closed when left out). */
  lid?: number;
}

// The middle of the whole piece, desk to frame top, front to back.
const center = (d: DisplayDims): V3 => [0, d.overallH / 2, -d.boxD / 2];

/** The view buttons under each candidate's 3D view. */
export const DISPLAY_VIEWS: Record<CandidateId, { id: string; label: string }[]> = {
  DC01: [
    { id: "DC_3D", label: "3D" },
    { id: "DC_FRONT", label: "Front" },
    { id: "DC_SIDE", label: "Side" },
    { id: "DC_REAR", label: "Rear" },
  ],
  DC02: [
    { id: "DC_3D", label: "Closed" },
    { id: "DC2_OPEN", label: "Open" },
    { id: "DC2_SIDE", label: "Side" },
    { id: "DC_REAR", label: "Rear" },
  ],
};

const open = DC02.lid.openDeg;

export const DISPLAY_STATIONS: Record<string, DisplayStation> = {
  DC_3D: { label: "3D view", elev: 22, az: -35, span: 33, target: center, highlight: [] },
  DC_FRONT: { label: "Front view · seated", elev: 20, az: 0, span: 27, target: center, highlight: [] },
  DC_SIDE: { label: "Side view", elev: 6, az: -90, span: 29, target: center, highlight: [] },
  DC_REAR: { label: "Rear view", elev: 26, az: 150, span: 30, target: center, highlight: [] },
  DC_FRAME: { label: "Frame", elev: 52, az: -18, span: 30, target: (d) => d.frameCenter, highlight: ["frame"] },
  DC_BOX: { label: "Box", elev: 14, az: -40, span: 28, target: center, highlight: ["box", "splines"] },
  DC_BASE: {
    label: "Base and cork",
    elev: 12,
    az: -38,
    span: 18,
    target: (d) => [-d.baseOuter[0] / 2 + 3.5, d.lift + 1.4, -2],
    highlight: ["base", "cork"],
  },
  DC_INLAY: {
    label: "Block M",
    elev: 10,
    az: -14,
    span: 16,
    target: (d) => [0, d.lift + d.mCenter, 0],
    highlight: ["inlay"],
  },
  DC2_OPEN: { label: "Open at the stop", elev: 22, az: -34, span: 36, target: (d) => [0, d.lift + 11.5, -d.boxD / 2], highlight: [], lid: open },
  DC2_SIDE: { label: "Side view · open", elev: 4, az: -90, span: 33, target: (d) => [0, d.lift + 12.5, -d.boxD / 2], highlight: [], lid: open },
  DC2_HINGE: {
    label: "Hinges · open",
    elev: 6,
    az: 16,
    span: 7,
    target: (d) => {
      const hb = DC02.lid.hingeBack;
      return [-(d.boxW / 2 - DC02.lid.hingeIn), d.boxBack + hb * Math.tan(rad(DC01.box.slopeDeg)), -d.boxD - hb];
    },
    highlight: ["hardware"],
    lid: open,
  },
  DC2_LID: {
    label: "Lid underside",
    elev: 6,
    az: -14,
    span: 21,
    target: (d) => [0, d.lift + 17.6, -d.boxD + 4.8],
    highlight: ["backer", "hardware"],
    lid: open,
  },
  DC2_GAS: {
    label: "Gas spring",
    elev: 22,
    az: -42,
    span: 18.5,
    target: (d) => [d.boxW / 2 - 1.46, d.lift + 9.07, -d.boxD + 8.23], // the right spring's middle at the stop
    highlight: ["gas"],
    lid: open,
  },
  DC2_INSIDE: { label: "Felt box", elev: 52, az: -8, span: 25, target: (d) => [0, d.lift + 5, -d.boxD / 2 + 0.5], highlight: ["felt"], lid: open },
};
