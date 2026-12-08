// ─── FINAL READINGS (LOCKED) ──────────────────────────────────
// The hole-13 plaque as measured, December 2026, exactly as the readings were
// entered (tape fractions, mic decimals). The plaque is no longer on hand, so
// the page shows these read-only: the model, derived values and cross-checks
// all come from here.
//
// One reading was re-labeled after measuring: the old "back bow" entry (0)
// became CURVE_L, the 0.22" lengthwise dip measured on the front. It was the
// least certain reading, and it was later revised to flat (see REVISIONS).

import type { Values } from "./plaque";

export const MEASURED_ON = "December 2026";

export const LOCKED_READINGS: Values = {
  W_TOP: '12"',
  W_MID: "12",
  W_BOT: '12 1/32"',
  L_MAP: '17 13/16"',
  L_MID: '17 29/32"',
  L_NUM: '17 7/8"',
  DIAG_A: '21 7/16"',
  DIAG_B: '21 13/32"',
  CORNER_R: "0",
  BOSS_COUNT: "4",
  B1_END: "3/4",
  B1_SIDE: "3/4",
  B1_OVER: "1",
  B2_END: "3/4",
  B2_SIDE: "3/4",
  B2_OVER: "1",
  B3_END: '7/16"',
  B3_SIDE: "3/8",
  B3_OVER: "1",
  B4_END: "3/8",
  B4_SIDE: "7/8",
  B4_OVER: "1",
  BOSS_D_TIP: '9/16"',
  BOSS_D_BASE: '9/16"',
  CC_W: "10 17/32",
  CC_L: "16 3/4",
  THREAD: "5/16 - 18",
  THREAD_DEPTH: '.65"',
  HOLE_DEPTH: '.65"',
  CURVE_L: ".22",
  OBSTRUCT: "0",
  T_TOP: ".38",
  T_NUM: ".35",
  T_BOT: ".38",
  T_MAP: ".36",
  T_FIELD: ".28",
  DRAFT: "0",
  LIP_W_SIDE: ".6",
  LIP_W_END: ".6",
  LIP_CHAMFER: "0",
  RELIEF_GAP: "0",
  WEIGHT: "40",
};

// ─── REVISIONS ────────────────────────────────────────────────
// A locked reading that later evidence overturned. The entry above stays as
// entered; the page uses the revised value, shows both, and says why.

export type Revision = { value: string; reason: string; label?: string };

export const REVISIONS: Record<string, Revision> = {
  CURVE_L: {
    value: "0",
    label: "flat",
    reason:
      'Revised to flat. Two 3D scans of the plaque, one face-up and one face-down, show the back flat along its length within about 0.01". A 0.22" bend would put its middle about 0.16" off. The edge readings agree: they are thicker at the ends (.38") than at the middle of the sides (.35" and .36"), which a bent plate of even thickness would not be.',
  },
  B3_SIDE: {
    value: ".60",
    reason:
      'Revised from the scans. Both 3D scans put B3\'s center 0.60" from the map-side edge (0.602" and 0.608"). With 3/8", the bottom bosses would be 10.78" apart across; the scans put them 10.56" apart, close to the top pair (10.58").',
  },
  B4_END: {
    value: ".56",
    reason:
      'Revised from the scans. Both 3D scans put B4\'s center 0.56" from the bottom edge (0.551" and 0.562"). With 3/8", B1 and B4 would be 16.75" apart along the number side; the scans put them 16.60" apart.',
  },
};

// A computed value whose formula later evidence corrected: what it used to be, and why.
export type FormulaRevision = { was: string; reason: string };

const BOSS_HEIGHT_REVISION: FormulaRevision = {
  was: 'front→tip − field thickness (0.720")',
  reason:
    'Revised from the scans. Both 3D scans put the bosses 0.57" to 0.60" above the back. The bosses sit under the lip, where the plate is edge-thick (.38"), not field-thick (.28"). Subtracting the edge thickness gives 0.620", in line with the scans.',
};

export const FORMULA_REVISIONS: Record<string, FormulaRevision> = {
  B1_H: BOSS_HEIGHT_REVISION,
  B2_H: BOSS_HEIGHT_REVISION,
  B3_H: BOSS_HEIGHT_REVISION,
  B4_H: BOSS_HEIGHT_REVISION,
};

// What the page computes from: the locked entries with the revisions applied.
export const READINGS: Values = {
  ...LOCKED_READINGS,
  ...Object.fromEntries(Object.entries(REVISIONS).map(([id, r]) => [id, r.value])),
};
