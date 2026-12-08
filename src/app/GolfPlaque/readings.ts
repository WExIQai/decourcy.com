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

export type Revision = { value: string; reason: string };

export const REVISIONS: Record<string, Revision> = {
  CURVE_L: {
    value: "0",
    reason:
      'Revised to flat. Two 3D scans of the plaque, one face-up and one face-down, show the back flat along its length within about 0.01". A 0.22" bend would put its middle about 0.16" off. The edge readings agree: they are thicker at the ends (.38") than at the middle of the sides (.35" and .36"), which a bent plate of even thickness would not be.',
  },
};

// What the page computes from: the locked entries with the revisions applied.
export const READINGS: Values = {
  ...LOCKED_READINGS,
  ...Object.fromEntries(Object.entries(REVISIONS).map(([id, r]) => [id, r.value])),
};
