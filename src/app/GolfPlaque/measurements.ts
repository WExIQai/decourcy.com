// ─── MEASUREMENT PLAN ─────────────────────────────────────────
// Every measurement needed to CNC a tight-fit negative pocket for the back
// of the cast-bronze tee-marker plaque, ordered so the plaque is handled as
// little as possible: face-down work first, then edge readings, then front.
//
// Orientation conventions (shared with the 3D model):
//   • "Top" = the green / "13" end. "Bottom" = the tee end.
//   • "Map side" = the long edge behind the hole map (front-left).
//   • "Number side" = the long edge behind 13 / yardages (front-right).
//   • Bosses are named B1–B4 as seen lying FACE-DOWN, top away from you:
//       B1 top · number side   B2 top · map side
//       B4 bottom · number side   B3 bottom · map side

export type Tool = "tape" | "mic" | "gauge" | "square" | "straightedge" | "scale" | "look";
export type Kind = "length" | "signed" | "thread" | "count" | "weight" | "note";

export type GroupId = "outline" | "bosses" | "threads" | "back" | "edge" | "front" | "extras";

export interface Group {
  id: GroupId;
  title: string;
  subtitle: string;
}

export interface Measurement {
  id: string;
  group: GroupId;
  label: string;
  tools: Tool[];
  kind: Kind;
  how: string;
  why: string;
  optional?: boolean;
  placeholder?: string;
}

export interface DerivedDef {
  id: string;
  group: GroupId;
  label: string;
  formula: string;
  why: string;
}

export const GROUPS: Group[] = [
  { id: "outline", title: "Outline", subtitle: "Face-down · tape · sets the pocket footprint" },
  { id: "bosses", title: "Bosses", subtitle: "Face-down, green end away from you · B1–B4 as seen from the back" },
  { id: "threads", title: "Threads", subtitle: "Thread gauge · micrometer · sets the screw spec" },
  { id: "back", title: "Curve & back", subtitle: "Straightedge · paper stack · micrometer" },
  { id: "edge", title: "Edge & thickness", subtitle: "Micrometer · sets the pocket depth" },
  { id: "front", title: "Front lip & relief", subtitle: "Tape · straightedge · micrometer" },
  { id: "extras", title: "Extras", subtitle: "Optional · useful for the stand later" },
];

export const TOOL_LABEL: Record<Tool, string> = {
  tape: "Tape",
  mic: "Mic",
  gauge: "Thread gauge",
  square: "Square",
  straightedge: "Straightedge",
  scale: "Scale",
  look: "Inspect",
};

interface BossDef {
  n: 1 | 2 | 3 | 4;
  end: "top" | "bottom";
  side: "number" | "map";
}

export const BOSSES: BossDef[] = [
  { n: 1, end: "top", side: "number" },
  { n: 2, end: "top", side: "map" },
  { n: 3, end: "bottom", side: "map" },
  { n: 4, end: "bottom", side: "number" },
];

function bossMeasurements(b: BossDef): Measurement[] {
  const where = `${b.end} · ${b.side} side`;
  return [
    {
      id: `B${b.n}_END`,
      group: "bosses",
      label: `B${b.n} · ${b.end} edge → center`,
      tools: ["tape"],
      kind: "length",
      how: `Tape from the ${b.end} edge to the near side of B${b.n} (${where}), then to the far side. The average of the two is the center.`,
      why: `Places B${b.n}'s screw hole and clearance pocket along the length.`,
    },
    {
      id: `B${b.n}_SIDE`,
      group: "bosses",
      label: `B${b.n} · ${b.side}-side edge → center`,
      tools: ["tape"],
      kind: "length",
      how: `Same near-side / far-side average, measured from the long edge on the ${b.side} side.`,
      why: `Places B${b.n}'s screw hole and clearance pocket across the width.`,
    },
    {
      id: `B${b.n}_OVER`,
      group: "bosses",
      label: `B${b.n} · front face → boss tip`,
      tools: ["mic"],
      kind: "length",
      how: `Micrometer from the front face, directly opposite B${b.n}, to the boss tip. The bosses sit under the lip, so the page subtracts the edge thickness at that end to get boss height.`,
      why: "Boss height sets screw length and shows whether the plaque rocks on its bosses.",
    },
  ];
}

export const MEASUREMENTS: Measurement[] = [
  // ── OUTLINE ──
  {
    id: "W_TOP",
    group: "outline",
    label: "Width · top",
    tools: ["tape"],
    kind: "length",
    how: 'Tape across the back, 1" below the top (green) edge. Hook one long edge, read the other.',
    why: "Pocket width. Three widths expose any taper from casting shrink.",
  },
  {
    id: "W_MID",
    group: "outline",
    label: "Width · middle",
    tools: ["tape"],
    kind: "length",
    how: "Same, across the middle of the back.",
    why: "Pocket width at the center.",
  },
  {
    id: "W_BOT",
    group: "outline",
    label: "Width · bottom",
    tools: ["tape"],
    kind: "length",
    how: 'Same, 1" above the bottom (tee) edge.',
    why: "Pocket width at the tee end.",
  },
  {
    id: "L_MAP",
    group: "outline",
    label: "Length · map side",
    tools: ["tape"],
    kind: "length",
    how: 'Tape top edge to bottom edge, 1" in from the long edge behind the hole map.',
    why: "Pocket length. Three lengths expose taper.",
  },
  {
    id: "L_MID",
    group: "outline",
    label: "Length · center",
    tools: ["tape"],
    kind: "length",
    how: "Same, down the center of the back.",
    why: "Pocket length at the center.",
  },
  {
    id: "L_NUM",
    group: "outline",
    label: "Length · number side",
    tools: ["tape"],
    kind: "length",
    how: '1" in from the long edge behind the 13 and yardages.',
    why: "Pocket length on the number side.",
  },
  {
    id: "DIAG_A",
    group: "outline",
    label: "Diagonal · top-map → bottom-number",
    tools: ["tape"],
    kind: "length",
    how: "Corner to corner across the back.",
    why: "Compared with the other diagonal: unequal diagonals mean the casting is out of square.",
  },
  {
    id: "DIAG_B",
    group: "outline",
    label: "Diagonal · top-number → bottom-map",
    tools: ["tape"],
    kind: "length",
    how: "The opposite pair of corners.",
    why: "Squareness check against the first diagonal.",
  },
  {
    id: "CORNER_R",
    group: "outline",
    label: "Corner radius · smallest",
    tools: ["square", "tape"],
    kind: "length",
    how: "Hold a square tight to both edges at a corner. Measure from the square's inside corner to where the plaque first touches the blade: that distance is the radius. Check all four; record the smallest.",
    why: "A router bit leaves rounded inside corners. If the plaque's corners are tighter than the bit's radius, the pocket needs corner relief.",
  },

  // ── BOSSES ──
  {
    id: "BOSS_COUNT",
    group: "bosses",
    label: "Boss count",
    tools: ["look"],
    kind: "count",
    placeholder: "e.g. 4",
    how: "Count the threaded bosses on the back. The model assumes four, one near each corner.",
    why: "Every boss needs a clearance pocket and a screw path.",
  },
  ...BOSSES.flatMap(bossMeasurements),
  {
    id: "BOSS_D_TIP",
    group: "bosses",
    label: "Boss Ø · tip",
    tools: ["mic"],
    kind: "length",
    how: "Micrometer across the boss near its tip. Check all four; record the largest.",
    why: "Sets the clearance-pocket diameter for the bosses.",
  },
  {
    id: "BOSS_D_BASE",
    group: "bosses",
    label: "Boss Ø · base incl. fillet",
    tools: ["mic", "tape"],
    kind: "length",
    how: "Widest point where the boss blends into the plate, including any fillet or weld bead. Record the largest of the four.",
    why: "The fillet, not the boss, is what usually keeps a plaque from seating.",
  },
  {
    id: "CC_W",
    group: "bosses",
    label: "Spacing · B1 ↔ B2 (across top)",
    tools: ["tape"],
    kind: "length",
    how: "Outside-to-outside plus inside-to-inside, divided by two, gives center-to-center.",
    why: "The screw holes in the stand must hit this. Boss-to-boss beats edge references on a rough casting.",
  },
  {
    id: "CC_L",
    group: "bosses",
    label: "Spacing · B2 ↔ B3 (down map side)",
    tools: ["tape"],
    kind: "length",
    how: "Same outside / inside average, along the map side.",
    why: "Center-to-center along the length for the screw pattern.",
  },

  // ── THREADS ──
  {
    id: "THREAD",
    group: "threads",
    label: "Thread size",
    tools: ["gauge", "mic"],
    kind: "thread",
    placeholder: "e.g. 1/4-20",
    how: "Find a screw that runs in smoothly by hand (try 10-24, 10-32, 1/4-20, M5, M6). Thread-gauge its pitch and mic its major diameter. Confirm all four holes take it.",
    why: "Sets the screw spec and the clearance hole through the stand.",
  },
  {
    id: "THREAD_DEPTH",
    group: "threads",
    label: "Usable thread depth",
    tools: ["tape", "mic"],
    kind: "length",
    how: "Run that screw in by hand until it stops. Screw length minus what still sticks out. Record the shallowest of the four.",
    why: "Caps screw length. A screw that bottoms out clamps nothing.",
  },
  {
    id: "HOLE_DEPTH",
    group: "threads",
    label: "Hole depth · to bottom",
    tools: ["tape"],
    kind: "length",
    how: "Drop a drill-bit shank or stiff wire to the bottom, pinch it at the boss tip, measure. Record the shallowest.",
    why: "If the hole is deeper than the boss is tall, it runs into the plate itself.",
  },

  // ── BACK ──
  {
    id: "CURVE_L",
    group: "back",
    label: "Lengthwise curve · front dip",
    tools: ["straightedge", "mic"],
    kind: "signed",
    how: "Straightedge on the front lip, top end to bottom end. Mic the gap at the middle of the length. Positive: the front dips (concave). Negative: the front crowns and the straightedge rocks. Across the width the plaque is flat.",
    why: "If the whole plate is bent, the back curves by the same amount the other way, and a flat pocket floor carries it only at the middle or the ends.",
  },
  {
    id: "OBSTRUCT",
    group: "back",
    label: "Other back protrusions",
    tools: ["look"],
    kind: "note",
    optional: true,
    placeholder: "e.g. none / sprue stub 3\" from top, 0.04\" tall",
    how: "Sprue stubs, flash, raised foundry marks. Note where they are and how tall.",
    why: "Anything proud of the back needs its own relief in the pocket floor.",
  },

  // ── EDGE ──
  {
    id: "T_TOP",
    group: "edge",
    label: "Edge thickness · top",
    tools: ["mic"],
    kind: "length",
    how: "Anvil on the back, spindle on the lip, at the middle of the top edge.",
    why: "Sets pocket depth. Four readings show how even the casting is.",
  },
  {
    id: "T_NUM",
    group: "edge",
    label: "Edge thickness · number side",
    tools: ["mic"],
    kind: "length",
    how: "Same, at the middle of the number-side edge.",
    why: "Pocket depth along the number side.",
  },
  {
    id: "T_BOT",
    group: "edge",
    label: "Edge thickness · bottom",
    tools: ["mic"],
    kind: "length",
    how: "Same, at the middle of the bottom edge.",
    why: "Pocket depth at the tee end.",
  },
  {
    id: "T_MAP",
    group: "edge",
    label: "Edge thickness · map side",
    tools: ["mic"],
    kind: "length",
    how: "Same, at the middle of the map-side edge.",
    why: "Pocket depth along the map side.",
  },
  {
    id: "T_FIELD",
    group: "edge",
    label: "Field thickness · inside lip",
    tools: ["mic"],
    kind: "length",
    how: "Reach past the lip so the spindle lands on the flat, recessed field, clear of any relief.",
    why: "Lip depth is computed from this.",
  },
  {
    id: "DRAFT",
    group: "edge",
    label: "Side-wall draft · gap",
    tools: ["square", "mic"],
    kind: "length",
    optional: true,
    how: "Face-down. Square's stock flat on the back, blade down along a long edge. Gap between blade and edge at the front face (paper + mic).",
    why: "Cast edges often taper. Shows whether the back or the front governs the pocket outline.",
  },

  // ── FRONT ──
  {
    id: "LIP_W_SIDE",
    group: "front",
    label: "Lip width · long sides",
    tools: ["tape"],
    kind: "length",
    how: "Across the flat top of the raised border, outer edge to the inner step. Check both long sides; record the narrower.",
    why: "Any future bezel or retainer has to land on this band.",
  },
  {
    id: "LIP_W_END",
    group: "front",
    label: "Lip width · top & bottom",
    tools: ["tape"],
    kind: "length",
    how: "Same, on the top and bottom borders. Record the narrower.",
    why: "Bezel landing on the ends.",
  },
  {
    id: "LIP_CHAMFER",
    group: "front",
    label: "Lip outer bevel",
    tools: ["tape"],
    kind: "length",
    how: "Width of the bevel on the lip's outer edge, seen from the front.",
    why: "Sets how a frame edge meets the plaque face.",
  },
  {
    id: "RELIEF_GAP",
    group: "front",
    label: "Relief below lip · gap",
    tools: ["straightedge", "mic"],
    kind: "signed",
    how: "Lay a straightedge across the plaque, lip to lip, over the 13. Slide paper into the gap above the numerals and mic the paper. If the straightedge rocks on the relief instead, enter the gap at the lip as a negative number.",
    why: "Tells you whether the art sits below the lip or stands proud of it, which matters for glass or a face-down rest.",
  },

  // ── EXTRAS ──
  {
    id: "WEIGHT",
    group: "extras",
    label: "Weight",
    tools: ["scale"],
    kind: "weight",
    optional: true,
    placeholder: "e.g. 11.5 lb",
    how: "Step on a bathroom scale holding it, then without. The difference.",
    why: "Sizes wall-hanging hardware later.",
  },
];

// Values the page computes from the raw readings. Shown in place in the list.
export const DERIVED: DerivedDef[] = [
  ...BOSSES.map((b) => ({
    id: `B${b.n}_H`,
    group: "bosses" as GroupId,
    label: `B${b.n} height above back`,
    formula: `B${b.n} front→tip − edge thickness at that end`,
    why: "Boss height, without needing a depth gauge.",
  })),
  {
    id: "CURVE_R",
    group: "back",
    label: "Back radius · lengthwise",
    formula: "length² ÷ (8 × dip) + dip ÷ 2 + edge thickness",
    why: "The radius a pocket floor would follow to carry the whole back. Flat when the plate has no lengthwise curve.",
  },
  {
    id: "LIP_DEPTH",
    group: "front",
    label: "Lip depth",
    formula: "avg edge thickness − field thickness",
    why: "How far the border stands above the recessed field.",
  },
  {
    id: "RELIEF_H",
    group: "front",
    label: "Relief height above field",
    formula: "lip depth − relief gap",
    why: "Height of the raised art.",
  },
];

// Where each derived row sits in the list: directly after this measurement.
export const DERIVED_AFTER: Record<string, string> = {
  B1_H: "B1_OVER",
  B2_H: "B2_OVER",
  B3_H: "B3_OVER",
  B4_H: "B4_OVER",
  CURVE_R: "CURVE_L",
  LIP_DEPTH: "LIP_W_END",
  RELIEF_H: "RELIEF_GAP",
};

export const MEASUREMENT_BY_ID = new Map(MEASUREMENTS.map((m) => [m.id, m]));
export const DERIVED_BY_ID = new Map(DERIVED.map((d) => [d.id, d]));
