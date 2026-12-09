// ─── DISPLAY VIEWER · DESIGN CANDIDATES ───────────────────────
// Builds the desk display (displaySpec.ts) around the plaque and shows it in
// its own three.js view: the plaque in its Bronze dress, the walnut frame,
// box and flared base, the maize maple block M and splines, and the cork
// pad, on a shadow over the page's blueprint grid. Design Candidate 02 adds
// the hinged lid: a walnut backer and brass hinges, navy felt inside the box,
// and two gas springs that stretch as the lid lifts to its 60° stop. Wood
// grain, dye and felt colors are drawn (textures in /display and on a
// canvas), not scanned. Textures load on first use; nothing shows until they
// arrive.
//
// World frame: desk at y = 0, the box's front face at z = 0, front toward +z.

import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { bronzeMaterial, holeMaterial, loadBronzeTextures, makeEnvironment } from "./bronze";
import { buildPlaque, COLORS, type PlaqueModel } from "./model";
import type { PlaqueParams } from "./plaque";
import {
  DC01,
  DC02,
  DC02_PARTS,
  DISPLAY_STATIONS,
  dc02Dims,
  displayDims,
  splineCount,
  type CandidateId,
  type Dc02Dims,
  type DisplayDims,
  type DisplayPart,
} from "./displaySpec";

export type DisplayStatus = "idle" | "loading" | "ready" | "error";

type V2 = [number, number];

const TEX = {
  walnut: "/display/walnut.jpg",
  walnutRough: "/display/walnut-rough.jpg",
  walnutBump: "/display/walnut-bump.jpg",
  maple: "/display/maple-maize.jpg",
  mapleRough: "/display/maple-rough.jpg",
  cork: "/display/cork-dark.jpg",
};

const FLIGHT_MS = 1150;
const LID_MS = 1900; // a damped gas-spring lid takes about two seconds
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

// ─── GEOMETRY HELPERS ─────────────────────────────────────────

/** A convex solid between two matching outlines of 3D points, wound outward. */
function prism3(B: THREE.Vector3[], T: THREE.Vector3[]) {
  const n = B.length;
  const centre = [...B, ...T].reduce((acc, v) => acc.add(v), new THREE.Vector3()).divideScalar(2 * n);
  const tris: THREE.Vector3[][] = [];
  for (let i = 1; i + 1 < n; i++) tris.push([T[0], T[i], T[i + 1]], [B[0], B[i + 1], B[i]]);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    tris.push([B[i], B[j], T[j]], [B[i], T[j], T[i]]);
  }
  const pos: number[] = [];
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  for (const t of tris) {
    const nrm = e1.subVectors(t[1], t[0]).cross(e2.subVectors(t[2], t[0]));
    if (nrm.lengthSq() < 1e-12) continue;
    const mid = t[0].clone().add(t[1]).add(t[2]).divideScalar(3).sub(centre);
    const o = nrm.dot(mid) < 0 ? [t[0], t[2], t[1]] : t;
    for (const v of o) pos.push(v.x, v.y, v.z);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  return g;
}

/** A convex slab between two outlines in plan (bottom at z0, top at z1). */
function prism(bottom: V2[], top: V2[], z0: number, z1: number) {
  return prism3(
    bottom.map(([x, y]) => new THREE.Vector3(x, y, z0)),
    top.map(([x, y]) => new THREE.Vector3(x, y, z1)),
  );
}

function extrude(poly: V2[], z0: number, z1: number) {
  const shape = new THREE.Shape(poly.map(([x, y]) => new THREE.Vector2(x, y)));
  const g = new THREE.ExtrudeGeometry(shape, { depth: z1 - z0, bevelEnabled: false, curveSegments: 1 });
  g.translate(0, 0, z0);
  return g;
}

function densify(poly: V2[], step: number): { p: V2; orig: boolean }[] {
  const out: { p: V2; orig: boolean }[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
    for (let k = 0; k < n; k++) out.push({ p: [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n], orig: k === 0 });
  }
  return out;
}

/** The piece outline minus the boss circles: covered boundary points move radially onto each circle. */
function notch(poly: V2[], circles: { c: V2; r: number }[]): V2[] {
  if (!circles.length) return poly;
  const pts = densify(poly, 0.01);
  const hit = pts.map(({ p }) => {
    for (const { c, r } of circles) {
      const dx = p[0] - c[0];
      const dy = p[1] - c[1];
      const d = Math.hypot(dx, dy);
      if (d < r) {
        p[0] = c[0] + (dx / d) * r;
        p[1] = c[1] + (dy / d) * r;
        return true;
      }
    }
    return false;
  });
  const keep: V2[] = [];
  for (let i = 0; i < pts.length; i++) {
    const near = hit[i] || hit[(i + 1) % pts.length] || hit[(i - 1 + pts.length) % pts.length];
    if (pts[i].orig || near) keep.push(pts[i].p);
  }
  return keep;
}

/** Grain along each frame piece, in plan coordinates. The wood textures span 32" × 8". */
function planUVs(g: THREE.BufferGeometry, along: "x" | "y", ou: number, ov: number, zFront: number) {
  const pos = g.getAttribute("position") as THREE.BufferAttribute;
  const uv = new Float32Array(pos.count * 2);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (let i = 0; i + 2 < pos.count; i += 3) {
    a.fromBufferAttribute(pos, i);
    b.fromBufferAttribute(pos, i + 1);
    c.fromBufferAttribute(pos, i + 2);
    n.crossVectors(b.clone().sub(a), c.clone().sub(a)).normalize();
    const nA = along === "x" ? n.x : n.y;
    const nC = along === "x" ? n.y : n.x;
    for (let k = 0; k < 3; k++) {
      const p = [a, b, c][k];
      const A = along === "x" ? p.x : p.y;
      const C = along === "x" ? p.y : p.x;
      let u: number;
      let v: number;
      if (Math.abs(n.z) > 0.5) {
        u = A;
        v = C;
      } else if (Math.abs(nA) < 0.5) {
        u = A;
        v = C + Math.sign(nC) * (zFront - p.z);
      } else {
        u = C;
        v = p.z;
      }
      uv[(i + k) * 2] = (u + ou) / 32;
      uv[(i + k) * 2 + 1] = (v + ov) / 8;
    }
  }
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
}

/** Grain along a world axis A: long faces run u along A; end faces show v up. Textures span su × sv inches. */
function axisUVs(g: THREE.BufferGeometry, A: THREE.Vector3, ou: number, ov: number, su: number, sv: number) {
  const pos = g.getAttribute("position") as THREE.BufferAttribute;
  const uv = new Float32Array(pos.count * 2);
  const v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const n = new THREE.Vector3();
  const B = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i + 2 < pos.count; i += 3) {
    for (let k = 0; k < 3; k++) v[k].fromBufferAttribute(pos, i + k);
    n.crossVectors(v[1].clone().sub(v[0]), v[2].clone().sub(v[0])).normalize();
    const end = Math.abs(n.dot(A)) > 0.5;
    if (!end) B.crossVectors(n, A).normalize();
    else B.crossVectors(n, up).normalize();
    for (let k = 0; k < 3; k++) {
      const p = v[k];
      uv[(i + k) * 2] = ((end ? p.dot(B) : p.dot(A)) + ou) / su;
      uv[(i + k) * 2 + 1] = ((end ? p.y : p.dot(B)) + ov) / sv;
    }
  }
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
}

/** A block M, height 1, centred on the origin. */
function blockM(): THREE.Shape {
  const pts: V2[] = [
    [0, 0], [0.5, 0], [0.5, 0.18], [0.4, 0.18], [0.4, 0.56], [0.68, 0.16], [0.96, 0.56], [0.96, 0.18], [0.86, 0.18],
    [0.86, 0], [1.36, 0], [1.36, 0.18], [1.26, 0.18], [1.26, 0.82], [1.36, 0.82], [1.36, 1], [0.98, 1], [0.68, 0.58],
    [0.38, 1], [0, 1], [0, 0.82], [0.1, 0.82], [0.1, 0.18], [0, 0.18],
  ];
  return new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x - 0.68, y - 0.5)));
}

// ─── PARTS ────────────────────────────────────────────────────

type Mats = Record<DisplayPart, THREE.MeshStandardMaterial>;

function addMesh(group: THREE.Group, g: THREE.BufferGeometry, mat: THREE.Material, part: DisplayPart, cast = true) {
  g.computeVertexNormals();
  const mesh = new THREE.Mesh(g, mat);
  mesh.castShadow = cast;
  mesh.receiveShadow = true;
  mesh.name = part;
  group.add(mesh);
}

/** The mitered frame in plaque coordinates: a front layer whose inner edge holds the plaque edge (the rabbet),
 *  a back ledge the plaque rests on, notched around the bosses, and the outer chamfer on top. */
function buildFrame(P: PlaqueParams, mat: THREE.Material) {
  const f = DC01.frame;
  const group = new THREE.Group();
  const face = f.faceLips * P.lipSide;
  const Xi = P.W / 2 + f.gap;
  const Yi = P.L / 2 + f.gap;
  const Xo = Xi + face;
  const Yo = Yi + face;
  const Xb = P.W / 2 - f.ledge;
  const Yb = P.L / 2 - f.ledge;
  const zF = P.tEdge; // flush with the plaque's lip
  const zB = P.tEdge - f.depth;
  const circles = P.bosses.map((b) => ({ c: [b.x, b.y] as V2, r: P.dBase / 2 + f.bossClear }));
  const m = f.miterGap;
  const cw = f.chamferW;
  const cd = Math.min(cw * Math.tan(THREE.MathUtils.degToRad(f.chamferDeg)), zF - 0.01);
  const pieces: { along: "x" | "y"; off: V2; poly: (xi: number, yi: number, xo?: number, yo?: number) => V2[] }[] = [
    { along: "x", off: [1.3, 0.4], poly: (xi, yi, xo = Xo, yo = Yo) => [[-xo + m, yo], [-xi + m, yi], [xi - m, yi], [xo - m, yo]] },
    { along: "x", off: [7.7, 3.1], poly: (xi, yi, xo = Xo, yo = Yo) => [[xo - m, -yo], [xi - m, -yi], [-xi + m, -yi], [-xo + m, -yo]] },
    { along: "y", off: [11.9, 1.9], poly: (xi, yi, xo = Xo, yo = Yo) => [[xo, yo], [xi, yi], [xi, -yi], [xo, -yo]] },
    { along: "y", off: [3.2, 5.2], poly: (xi, yi, xo = Xo, yo = Yo) => [[-xo, -yo], [-xi, -yi], [-xi, yi], [-xo, yo]] },
  ];
  for (const pc of pieces) {
    const front = pc.poly(Xi, Yi);
    const geoms = [
      extrude(front, 0, zF - cd),
      extrude(notch(pc.poly(Xb, Yb), circles), zB, 0),
      prism(front, pc.poly(Xi, Yi, Xo - cw, Yo - cw), zF - cd, zF),
    ];
    for (const g of geoms) {
      planUVs(g, pc.along, pc.off[0], pc.off[1], zF);
      addMesh(group, g, mat, "frame");
    }
  }
  return group;
}

/** The flared base: a mitered ring past the box with the frame's chamfer on its top edge. Built in plan, turned upright. */
function buildBase(d: DisplayDims, mat: THREE.Material) {
  const s = DC01.base;
  const group = new THREE.Group();
  const Xo = d.baseOuter[0] / 2;
  const Yo = d.baseOuter[1] / 2;
  const Xi = d.boxW / 2 - s.ringIn;
  const Yi = d.boxD / 2 - s.ringIn;
  const cd = Math.min(s.chamferW * Math.tan(THREE.MathUtils.degToRad(s.chamferDeg)), s.height - 0.05);
  const m = 0.004;
  const pieces: { along: "x" | "y"; off: V2; poly: (xo: number, yo: number) => V2[] }[] = [
    { along: "x", off: [5.3, 2.2], poly: (xo, yo) => [[-xo + m, yo], [-Xi + m, Yi], [Xi - m, Yi], [xo - m, yo]] },
    { along: "x", off: [17.1, 6.3], poly: (xo, yo) => [[xo - m, -yo], [Xi - m, -Yi], [-Xi + m, -Yi], [-xo + m, -yo]] },
    { along: "y", off: [2.9, 4.4], poly: (xo, yo) => [[xo, yo], [Xi, Yi], [Xi, -Yi], [xo, -yo]] },
    { along: "y", off: [24.5, 0.9], poly: (xo, yo) => [[-xo, -yo], [-Xi, -Yi], [-Xi, Yi], [-xo, yo]] },
  ];
  for (const pc of pieces) {
    const full = pc.poly(Xo, Yo);
    for (const g of [extrude(full, 0, s.height - cd), prism(full, pc.poly(Xo - s.chamferW, Yo - s.chamferW), s.height - cd, s.height)]) {
      planUVs(g, pc.along, pc.off[0], pc.off[1], s.height);
      addMesh(group, g, mat, "base");
    }
  }
  group.rotation.x = -Math.PI / 2; // plan +y → world −z, extrusion → world up
  group.position.set(0, DC01.cork.t, -d.boxD / 2);
  return group;
}

/** The box: four mitered panels whose tops follow the slope, splines across the corners, the block M
 *  inlaid in the front, standing on the flared base and the cork pad. */
function buildBox(d: DisplayDims, mats: Mats) {
  const b = DC01.box;
  const group = new THREE.Group();
  const tan = Math.tan(THREE.MathUtils.degToRad(b.slopeDeg));
  const y0 = d.lift;
  const top = (z: number) => y0 + b.reveal - z * tan;
  const hw = d.boxW / 2;
  const D = d.boxD;
  const t = b.panel;
  const m = 0.004;
  const panels: { A: THREE.Vector3; off: V2; foot: V2[] }[] = [
    { A: new THREE.Vector3(1, 0, 0), off: [4.1, 1.3], foot: [[-hw + m, 0], [hw - m, 0], [hw - t, -t], [-hw + t, -t]] },
    { A: new THREE.Vector3(1, 0, 0), off: [13.6, 5.5], foot: [[hw - m, -D], [-hw + m, -D], [-hw + t, -D + t], [hw - t, -D + t]] },
    { A: new THREE.Vector3(0, 0, 1), off: [9.2, 2.4], foot: [[-hw, -D], [-hw, 0], [-hw + t, -t], [-hw + t, -D + t]] },
    { A: new THREE.Vector3(0, 0, 1), off: [21.7, 6.6], foot: [[hw, 0], [hw, -D], [hw - t, -D + t], [hw - t, -t]] },
  ];
  for (const pn of panels) {
    const g = prism3(
      pn.foot.map(([x, z]) => new THREE.Vector3(x, y0, z)),
      pn.foot.map(([x, z]) => new THREE.Vector3(x, top(z), z)),
    );
    axisUVs(g, pn.A, pn.off[0], pn.off[1], 32, 8);
    addMesh(group, g, mats.box, "box");
  }

  // Splines: thin triangular keys across each vertical miter, one pitch apart from the bottom.
  const s = DC01.splines;
  const eps = 0.002;
  const corners: { c: V2; sx: number; sz: number }[] = [
    { c: [-hw, 0], sx: 1, sz: -1 },
    { c: [hw, 0], sx: -1, sz: -1 },
    { c: [hw, -D], sx: -1, sz: 1 },
    { c: [-hw, -D], sx: 1, sz: 1 },
  ];
  for (const { c, sx, sz } of corners) {
    const tri: V2[] = [
      [c[0] - sx * eps, c[1] - sz * eps],
      [c[0] + sx * s.leg, c[1] - sz * eps],
      [c[0] - sx * eps, c[1] + sz * s.leg],
    ];
    const n = splineCount(top(c[1]) - y0);
    for (let i = 0; i < n; i++) {
      const yk = y0 + s.start + s.pitch * i;
      const g = prism3(
        tri.map(([x, z]) => new THREE.Vector3(x, yk, z)),
        tri.map(([x, z]) => new THREE.Vector3(x, yk + s.t, z)),
      );
      axisUVs(g, new THREE.Vector3(1, 0, 0), 1.1 + i, 0.3, 8, 4);
      addMesh(group, g, mats.splines, "splines", false);
    }
  }

  // Block M, inlaid flush in the middle of the front reveal.
  const mg = new THREE.ExtrudeGeometry(blockM(), { depth: 0.06, bevelEnabled: false, curveSegments: 1 });
  mg.scale(b.mHeight, b.mHeight, 1);
  mg.translate(0, y0 + d.mCenter, -0.06 + 0.003);
  axisUVs(mg, new THREE.Vector3(1, 0, 0), 0.7, 0.4, 8, 4);
  addMesh(group, mg, mats.inlay, "inlay", false);

  group.add(buildBase(d, mats.base));

  // Cork pad under the base, set in from its edge so it reads as a shadow line.
  const ci = DC01.cork.inset;
  const x0 = d.baseOuter[0] / 2 - ci;
  const zf = DC01.base.over - ci;
  const zb = -D - DC01.base.over + ci;
  const foot: V2[] = [[-x0, zf], [x0, zf], [x0, zb], [-x0, zb]];
  const cg = prism3(
    foot.map(([x, z]) => new THREE.Vector3(x, 0, z)),
    foot.map(([x, z]) => new THREE.Vector3(x, DC01.cork.t, z)),
  );
  axisUVs(cg, new THREE.Vector3(1, 0, 0), 0.3, 0.2, 4, 4);
  addMesh(group, cg, mats.cork, "cork", false);
  return group;
}

// ─── DESIGN CANDIDATE 02 PARTS ────────────────────────────────

/** A small seeded random source, so the drawn felt looks the same on every visit. */
function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Navy wool felt, drawn: fine fibre noise around Michigan Blue with short light strokes. */
function feltTexture() {
  const rnd = seeded(13);
  const c = document.createElement("canvas");
  c.width = c.height = 512;
  const g = c.getContext("2d")!;
  const img = g.createImageData(512, 512);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (rnd() - 0.5) * 16;
    img.data[i] = 6 + n * 0.3;
    img.data[i + 1] = 21 + n * 0.55;
    img.data[i + 2] = 46 + n * 0.8;
    img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  g.globalAlpha = 0.07;
  g.strokeStyle = "#8aa6d0";
  for (let k = 0; k < 2200; k++) {
    const x = rnd() * 512;
    const y = rnd() * 512;
    const a = rnd() * Math.PI * 2;
    const l = 2 + rnd() * 7;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
    g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

/** Navy felt on the box's four inner faces, stopping short of the top edge, and a felt-covered floor. World coordinates. */
function buildInterior(d: DisplayDims, mat: THREE.Material, wood: THREE.Material) {
  const g = new THREE.Group();
  const b = DC01.box;
  const fl = DC02.felt;
  const tan = Math.tan(THREE.MathUtils.degToRad(b.slopeDeg));
  const top = (z: number) => d.lift + b.reveal - z * tan;
  const xi = d.boxW / 2 - b.panel;
  const zf = -b.panel;
  const zb = -d.boxD + b.panel;
  const yf = d.lift + fl.floorUp;
  const ft = fl.t;
  const walls: V2[][] = [
    [[-xi, zf - ft], [xi, zf - ft], [xi, zf], [-xi, zf]],
    [[-xi, zb], [xi, zb], [xi, zb + ft], [-xi, zb + ft]],
    [[-xi, zb + ft], [-xi + ft, zb + ft], [-xi + ft, zf - ft], [-xi, zf - ft]],
    [[xi - ft, zb + ft], [xi, zb + ft], [xi, zf - ft], [xi - ft, zf - ft]],
  ];
  for (const w of walls) {
    const geo = prism3(
      w.map(([x, z]) => new THREE.Vector3(x, yf, z)),
      w.map(([x, z]) => new THREE.Vector3(x, top(z) - fl.drop, z)),
    );
    axisUVs(geo, new THREE.Vector3(1, 0, 0), 0.4, 0.7, 3, 3);
    addMesh(g, geo, mat, "felt", false);
  }
  const floor: V2[] = [[-xi, zb], [xi, zb], [xi, zf], [-xi, zf]];
  const fg = prism3(
    floor.map(([x, z]) => new THREE.Vector3(x, yf - ft, z)),
    floor.map(([x, z]) => new THREE.Vector3(x, yf, z)),
  );
  axisUVs(fg, new THREE.Vector3(1, 0, 0), 0.2, 0.9, 3, 3);
  addMesh(g, fg, mat, "felt", false);
  // the walnut floor panel under the felt
  const pg = prism3(
    floor.map(([x, z]) => new THREE.Vector3(x, yf - ft - fl.floorPanel, z)),
    floor.map(([x, z]) => new THREE.Vector3(x, yf - ft, z)),
  );
  axisUVs(pg, new THREE.Vector3(1, 0, 0), 5.1, 2.3, 32, 8);
  addMesh(g, pg, wood, "box", false);
  return g;
}

const HW = DC02_PARTS;

/** A screw head facing +z at the origin. flat: a countersunk #6, flush, slotted. button: a 5/16" button head on a
 *  washer, hex socket. pan: a #8 pan head, Phillips. */
function screwHead(kind: "flat" | "button" | "pan", metal: THREE.Material, dark: THREE.Material, turn: number) {
  const g = new THREE.Group();
  const add = (geo: THREE.BufferGeometry, m: THREE.Material) => addMesh(g, geo, m, "hardware", false);
  const S = HW.screws;
  const disc = (r0: number, r1: number, z0: number, z1: number, seg = 32) => {
    const c = new THREE.CylinderGeometry(r1, r0, z1 - z0, seg);
    c.rotateX(Math.PI / 2);
    c.translate(0, 0, (z0 + z1) / 2);
    return c;
  };
  const dome = (r: number, h: number, z: number) => {
    const d = new THREE.SphereGeometry(r, 32, 10, 0, Math.PI * 2, 0, Math.PI / 2);
    d.scale(1, h / r, 1);
    d.rotateX(Math.PI / 2);
    d.translate(0, 0, z);
    return d;
  };
  const bar = (w: number, l: number, z: number, a: number) => {
    const b = new THREE.BoxGeometry(l, w, 0.012);
    b.rotateZ(a);
    b.translate(0, 0, z);
    return b.toNonIndexed();
  };
  if (kind === "flat") {
    const r = S.flatHeadD / 2;
    add(disc(r, r, 0, 0.006), metal);
    add(bar(r * 0.16, 2 * r * 0.92, 0.002, turn), dark);
  } else if (kind === "button") {
    add(disc(S.washerD / 2, S.washerD / 2, 0, S.washerT), metal);
    const r = S.buttonD / 2;
    add(disc(r, r * 0.98, S.washerT, S.washerT + 0.03), metal);
    add(dome(r * 0.98, S.buttonH - 0.03, S.washerT + 0.03), metal);
    const hex = new THREE.CylinderGeometry(0.108, 0.108, 0.02, 6);
    hex.rotateX(Math.PI / 2);
    hex.rotateZ(turn);
    hex.translate(0, 0, S.washerT + S.buttonH - 0.004);
    add(hex.toNonIndexed(), dark);
  } else {
    const r = S.panD / 2;
    add(disc(r, r * 0.95, 0, 0.05), metal);
    add(dome(r * 0.95, 0.06, 0.05), metal);
    add(bar(0.03, r * 1.1, 0.105, turn), dark);
    add(bar(0.03, r * 1.1, 0.105, turn + Math.PI / 2), dark);
  }
  return g;
}

/** Place an object built facing +z at p, facing along n. */
function placeFacing(o: THREE.Object3D, p: THREE.Vector3, n: THREE.Vector3) {
  o.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n.clone().normalize());
  o.position.copy(p);
  return o;
}

/** Place an object at p with its own x, y and z axes along the given (orthonormal) directions. */
function placeBasis(o: THREE.Object3D, p: THREE.Vector3, x: THREE.Vector3, y: THREE.Vector3, z: THREE.Vector3) {
  o.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
  o.position.copy(p);
  return o;
}

/** Brass butt hinges, world coordinates: knuckles on the axis behind the back panel with ball finials, and the box
 *  leaves mortised flush into the back panel's top edge with their slotted screws. */
function buildHinges(d: DisplayDims, d2: Dc02Dims, brass: THREE.Material, slot: THREE.Material) {
  const g = new THREE.Group();
  const H = HW.hinge;
  const kr = H.knuckleD / 2;
  const slope = THREE.MathUtils.degToRad(DC01.box.slopeDeg);
  const u = new THREE.Vector3(0, -Math.sin(slope), Math.cos(slope)); // along the panel top, toward the front
  const n = new THREE.Vector3(0, Math.cos(slope), Math.sin(slope)); // out of the panel top
  const A = new THREE.Vector3(...d2.axis);
  const at = (x: number, a: number, b: number) => A.clone().addScaledVector(u, a).addScaledVector(n, b).setX(x);
  for (const sx of [-1, 1]) {
    const xc = sx * d2.hingeX;
    const seg = H.len / H.knuckles;
    for (let k = 0; k < H.knuckles; k++) {
      const c = new THREE.CylinderGeometry(kr, kr, seg - 0.012, 28);
      c.rotateZ(Math.PI / 2);
      c.translate(xc - H.len / 2 + seg * (k + 0.5), A.y, A.z);
      addMesh(g, c, brass, "hardware");
    }
    // ball tips: a short neck and a ball, together the listed tip length past each end
    const neckL = 0.05;
    const ballD = H.tip - neckL;
    for (const e of [-1, 1]) {
      const neck = new THREE.CylinderGeometry(kr * 0.55, kr * 0.55, neckL + 0.01, 20);
      neck.rotateZ(Math.PI / 2);
      neck.translate(xc + e * (H.len / 2 + neckL / 2), A.y, A.z);
      addMesh(g, neck, brass, "hardware");
      const ball = new THREE.SphereGeometry(ballD / 2, 24, 16);
      ball.translate(xc + e * (H.len / 2 + neckL + ballD / 2), A.y, A.z);
      addMesh(g, ball, brass, "hardware");
    }
    const x0 = xc - H.len / 2;
    const x1 = xc + H.len / 2;
    const a0 = kr * 0.6;
    const a1 = H.openW / 2;
    const B = [at(x0, a0, -H.leafT), at(x1, a0, -H.leafT), at(x1, a1, -H.leafT), at(x0, a1, -H.leafT)];
    const T = [at(x0, a0, 0.002), at(x1, a0, 0.002), at(x1, a1, 0.002), at(x0, a1, 0.002)];
    addMesh(g, prism3(B, T), brass, "hardware", false);
    for (let i = 0; i < H.screws; i++) {
      const x = x0 + (H.len * (i + 0.5)) / H.screws;
      g.add(placeFacing(screwHead("flat", brass, slot, 0.4 + i), at(x, (kr + a1) / 2 + 0.03, 0.002), n));
    }
  }
  return g;
}

/** A 10 mm ball stud standing h off a mounting face at the origin, facing +z: hex base, neck and ball. */
function ballStud(mat: THREE.Material, h: number, base: number) {
  const g = new THREE.Group();
  const hex = new THREE.CylinderGeometry(0.22, 0.22, 0.12, 6);
  hex.rotateX(Math.PI / 2);
  hex.translate(0, 0, base + 0.06);
  addMesh(g, hex.toNonIndexed(), mat, "gas");
  const neck = new THREE.CylinderGeometry(0.12, 0.12, h - base - 0.12, 16);
  neck.rotateX(Math.PI / 2);
  neck.translate(0, 0, base + 0.12 + (h - base - 0.12) / 2);
  addMesh(g, neck, mat, "gas");
  const ball = new THREE.SphereGeometry(HW.plate.ballD / 2, 24, 16);
  ball.translate(0, 0, h);
  addMesh(g, ball, mat, "gas");
  return g;
}

/** McMaster 9512K11: a triangular stainless plate, base down, its ball stud 1" up from the base. Built with the
 *  mounting face at z = 0 and the ball's foot at the origin. */
function studPlate(mat: THREE.Material, dark: THREE.Material) {
  const g = new THREE.Group();
  const T = HW.plate;
  const y0 = -T.ballUp;
  const tri: V2[] = [[-T.w / 2, y0], [T.w / 2, y0], [0, y0 + T.h]];
  addMesh(g, prism(tri, tri, 0, T.t), mat, "gas");
  g.add(ballStud(mat, T.height, T.t));
  for (const [x, y] of [[-0.75, y0 + 0.25], [0.75, y0 + 0.25], [0, y0 + 0.5]] as V2[]) {
    const head = screwHead("pan", mat, dark, x + y);
    head.position.set(x, y, T.t);
    g.add(head);
  }
  return g;
}

/** McMaster 9512K12: a 90° stainless bracket. Built in its own frame, +z away from the part it is screwed to: the
 *  mounting leg on z = 0 reaching along −x from the bend, the stud leg standing along +z with its outer face at
 *  x = 0, and the ball stud out along +x. */
function studBracket(mat: THREE.Material, dark: THREE.Material) {
  const g = new THREE.Group();
  const B = HW.bracket;
  const hw = B.w / 2;
  const mount: V2[] = [[-B.upright, -hw], [0, -hw], [0, hw], [-B.upright, hw]];
  addMesh(g, prism(mount, mount, 0, B.t), mat, "gas");
  const leg: V2[] = [[-B.t, -hw], [0, -hw], [0, hw], [-B.t, hw]];
  addMesh(g, prism(leg, leg, B.t, B.leg), mat, "gas");
  const stud = ballStud(mat, B.ballOut, 0);
  placeBasis(stud, new THREE.Vector3(0, 0, B.ballDown), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(1, 0, 0));
  g.add(stud);
  for (const [x, y] of [[-0.32, -0.75], [-0.32, 0.75], [-0.69, 0]] as V2[]) {
    const head = screwHead("pan", mat, dark, x * 3 + y);
    head.position.set(x, y, B.t);
    g.add(head);
  }
  return g;
}

/** On the lid, in plaque coordinates: the walnut backer (counterbored over the boss tips) with its brass screws,
 *  the hinges' lid leaves mortised into the frame's back, and the gas springs' L brackets with their ball studs. */
function buildLidParts(P: PlaqueParams, d2: Dc02Dims, mats: Mats, slot: THREE.Material) {
  const g = new THREE.Group();
  const zB = d2.zBack;
  const t = DC02.backer.t;
  const { halfW: bx, yFront, yBack } = d2.backer;
  const f: V2[] = [[-bx, yFront], [bx, yFront], [bx, yBack], [-bx, yBack]];
  const bg = prism(f, f, zB - t, zB);
  planUVs(bg, "y", 3.3, 1.7, zB);
  addMesh(g, bg, mats.backer, "backer");
  const down = new THREE.Vector3(0, 0, -1);
  // brass button-head machine screws on washers through the backer into each threaded boss
  P.bosses.forEach((b, i) => g.add(placeFacing(screwHead("button", mats.hardware, slot, 0.7 * i), new THREE.Vector3(b.x, b.y, zB - t), down)));
  // flat-head wood screws along the sides into the frame's ledge
  const lx = (bx + P.W / 2 - DC01.frame.ledge) / 2;
  let k = 0;
  for (const y of [-5.5, 0, 5.5])
    for (const sx of [-1, 1]) g.add(placeFacing(screwHead("flat", mats.hardware, slot, 0.5 * k++), new THREE.Vector3(sx * lx, y, zB - t), down));
  // the hinges' lid leaves, mortised flush into the frame's back face
  const H = HW.hinge;
  const kr = H.knuckleD / 2;
  for (const sx of [-1, 1]) {
    const xc = sx * d2.hingeX;
    const leaf: V2[] = [[xc - H.len / 2, d2.axisY - H.openW / 2], [xc + H.len / 2, d2.axisY - H.openW / 2], [xc + H.len / 2, d2.axisY - kr * 0.6], [xc - H.len / 2, d2.axisY - kr * 0.6]];
    addMesh(g, prism(leaf, leaf, zB - 0.002, zB + H.leafT), mats.hardware, "hardware", false);
    for (let i = 0; i < H.screws; i++) {
      const x = xc - H.len / 2 + (H.len * (i + 0.5)) / H.screws;
      g.add(placeFacing(screwHead("flat", mats.hardware, slot, 1.1 + i), new THREE.Vector3(x, d2.axisY - (kr + H.openW / 2) / 2 - 0.03, zB - 0.002), down));
    }
  }
  // gas spring brackets under the backer, the stud leg inboard of the spring and its ball out on the spring's line
  for (const sx of [-1, 1]) {
    const xw = sx * (d2.gas.x - HW.bracket.ballOut);
    const bracket = studBracket(mats.gas, slot);
    placeBasis(bracket, new THREE.Vector3(xw, d2.gas.lid[0], zB - t), new THREE.Vector3(sx, 0, 0), new THREE.Vector3(0, -sx, 0), new THREE.Vector3(0, 0, -1));
    g.add(bracket);
  }
  return g;
}

/** The gas springs' box ends: a stud plate screwed through the felt to each side wall, base down. World coordinates. */
function buildGasBox(d2: Dc02Dims, mat: THREE.Material, dark: THREE.Material) {
  const g = new THREE.Group();
  const [y, z] = d2.gas.box;
  for (const sx of [-1, 1]) {
    const plate = studPlate(mat, dark);
    placeBasis(plate, new THREE.Vector3(sx * d2.wallX, y, z), new THREE.Vector3(0, 0, sx), new THREE.Vector3(0, 1, 0), new THREE.Vector3(-sx, 0, 0));
    g.add(plate);
  }
  return g;
}

interface Strut {
  body: THREE.Group; // hangs from the lid's ball stud, rod down
  rod: THREE.Group; // rises from the box's ball stud
  box: THREE.Vector3; // world
  lid: THREE.Vector3; // plaque coordinates
}

/** One gas spring as two telescoping halves along +y, so a lid angle only turns them: the tube with its ball
 *  socket, and the rod with its ball socket, long enough to stay in the tube at full stretch. */
function buildStrut(steel: THREE.Material, chrome: THREE.Material) {
  const SP = HW.spring;
  const reach = SP.socketReach;
  const tubeLen = SP.bodyClosed - SP.seal;
  const rodLen = SP.body - tubeLen + 0.3;
  const seg = (grp: THREE.Group, r0: number, r1: number, y0: number, y1: number, mat: THREE.Material) => {
    const c = new THREE.CylinderGeometry(r1, r0, y1 - y0, 32);
    c.translate(0, (y0 + y1) / 2, 0);
    addMesh(grp, c, mat, "gas");
  };
  // McMaster 9424K62: a ball housing round the ball, a neck, and the threaded face 0.71" from the ball's centre
  const socket = (grp: THREE.Group) => {
    const housing = new THREE.SphereGeometry(SP.socketD / 2, 24, 16);
    housing.scale(1, 1.15, 1);
    addMesh(grp, housing, steel, "gas");
    seg(grp, SP.neckD / 2, SP.neckD / 2, SP.socketD / 2 - 0.05, reach, steel);
  };
  const body = new THREE.Group();
  socket(body);
  seg(body, SP.tubeD / 2 - 0.06, SP.tubeD / 2, reach, reach + 0.06, steel);
  seg(body, SP.tubeD / 2, SP.tubeD / 2, reach + 0.06, reach + tubeLen - 0.06, steel);
  seg(body, SP.tubeD / 2, SP.tubeD / 2 - 0.08, reach + tubeLen - 0.06, reach + tubeLen, steel);
  const rod = new THREE.Group();
  socket(rod);
  seg(rod, SP.rodD / 2 + 0.03, SP.rodD / 2, reach, reach + 0.08, steel);
  seg(rod, SP.rodD / 2, SP.rodD / 2, reach + 0.08, reach + rodLen, chrome);
  return { body, rod };
}

// ─── ENGINE ───────────────────────────────────────────────────

interface Flight {
  start: number;
  fromTarget: THREE.Vector3;
  toTarget: THREE.Vector3;
  fromSph: THREE.Spherical;
  toSph: THREE.Spherical;
}

export class DisplayEngine {
  private host: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(30, 1, 0.5, 900);
  private controls: OrbitControls;
  private env: THREE.Texture;
  private root = new THREE.Group();
  private plaque: PlaqueModel | null = null;
  private mats: Mats;
  private textures: THREE.Texture[] = [];
  private dims: DisplayDims | null = null;
  private stationId = "DC_3D";
  private flight: Flight | null = null;
  private dirty = true;
  private raf = 0;
  private ro: ResizeObserver;
  private disposed = false;
  private loading: Promise<void> | null = null;
  private key = new THREE.DirectionalLight(0xfff3e2, 1.3);
  private noClip = new THREE.Plane(new THREE.Vector3(0, 0, 1), 1000);
  private chrome = new THREE.MeshStandardMaterial({ color: 0xe8eaee, metalness: 1, roughness: 0.1, envMapIntensity: 1 });
  private slot = new THREE.MeshStandardMaterial({ color: 0x1c140c, metalness: 0.2, roughness: 0.8 }); // screw slots
  private candidate: CandidateId = "DC02";
  private lid: THREE.Group | null = null; // DC-02: turns the plaque and frame about the hinge axis
  private lidContent: THREE.Group | null = null;
  private struts: Strut[] = [];
  private lidAngle = 0;
  private lidAnim: { start: number; from: number; to: number; ms: number } | null = null;
  private lidShown = -1;
  /** DC-02: the lid's lift in whole degrees, each time it changes. */
  onLid: ((deg: number) => void) | null = null;
  onStatus: ((s: DisplayStatus) => void) | null = null;

  constructor(host: HTMLElement) {
    this.host = host;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const r = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    r.setPixelRatio(dpr);
    r.setClearColor(0x000000, 0);
    r.toneMapping = THREE.NeutralToneMapping; // the bronze tone-maps itself the same way
    r.toneMappingExposure = 0.92;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.domElement.style.display = "block";
    r.domElement.style.touchAction = "none";
    host.appendChild(r.domElement);
    this.renderer = r;

    this.env = makeEnvironment(r);
    this.scene.environment = this.env;
    this.scene.environmentIntensity = 0.55;
    this.scene.environmentRotation.set(0, -Math.PI / 2, 0);

    const wood = () =>
      new THREE.MeshPhysicalMaterial({ roughness: 1, metalness: 0, clearcoat: 0.3, clearcoatRoughness: 0.42, envMapIntensity: 0.8, bumpScale: 0.8 });
    const walnut = wood();
    const maple = wood();
    this.mats = {
      plaque: new THREE.MeshStandardMaterial(), // replaced by the bronze once its textures load
      frame: walnut,
      box: walnut.clone(),
      base: walnut.clone(),
      inlay: maple,
      splines: maple.clone(),
      cork: new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0, envMapIntensity: 0.5 }),
      backer: walnut.clone(),
      hardware: new THREE.MeshStandardMaterial({ color: 0xc49a5e, metalness: 1, roughness: 0.34, envMapIntensity: 0.9 }), // brass
      felt: new THREE.MeshPhysicalMaterial({
        roughness: 1,
        metalness: 0,
        sheen: 0.8,
        sheenRoughness: 0.6,
        sheenColor: new THREE.Color(0x203a66),
        envMapIntensity: 0.35,
      }),
      gas: new THREE.MeshStandardMaterial({ color: 0xc4c8ce, metalness: 1, roughness: 0.32, envMapIntensity: 0.9 }), // stainless
    };

    this.controls = new OrbitControls(this.camera, r.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.09;
    this.controls.minDistance = 6;
    this.controls.maxDistance = 160;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.03; // stay above the desk
    this.controls.zoomSpeed = 0.9;
    this.controls.addEventListener("change", () => (this.dirty = true));
    this.controls.addEventListener("start", () => (this.flight = null));

    // A key light fixed in the room, up and to the front left, and a soft fill.
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(2048, 2048);
    const sc = this.key.shadow.camera;
    sc.left = sc.bottom = -24;
    sc.right = sc.top = 24;
    sc.near = 1;
    sc.far = 160;
    this.key.shadow.bias = -0.0004;
    this.key.shadow.normalBias = 0.01;
    this.scene.add(this.key, this.key.target, new THREE.HemisphereLight(0xf4efe6, 0x5a4a3a, 0.25));

    // The desk is the page's blueprint grid: only the display's shadow is drawn on it.
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(240, 240), new THREE.ShadowMaterial({ color: 0x000a18, opacity: 0.38 }));
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    ground.name = "ground";
    this.scene.add(ground);

    this.root.visible = false;
    this.scene.add(this.root);

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.resize();
    this.raf = requestAnimationFrame(this.loop);
  }

  // ─── PUBLIC API ─────────────────────────────────────────────

  /** tMax: the thickest plaque edge reading (the rabbet depth). */
  setParams(P: PlaqueParams, tMax: number, candidate: CandidateId) {
    const first = !this.dims;
    if (candidate !== this.candidate) this.lidAngle = 0;
    this.candidate = candidate;
    this.clearModel();
    const d = displayDims(P, tMax);
    this.dims = d;

    const plaque = buildPlaque(P, this.noClip, 1);
    plaque.group.traverse((o) => {
      if (o instanceof THREE.LineSegments || o instanceof THREE.Line) o.visible = false;
      if (o instanceof THREE.Mesh) o.castShadow = o.receiveShadow = true;
    });
    for (const h of plaque.helixes.values()) h.line.visible = false;
    this.plaque = plaque;

    // Plaque and frame share the plaque's coordinates, tilted to the slope and seated on the box. In DC-02 they
    // ride in a lid group whose origin is the hinge axis.
    const display = new THREE.Group();
    display.add(plaque.group, buildFrame(P, this.mats.frame));
    display.rotation.x = d.seat.tilt;
    const lid = new THREE.Group();
    if (candidate === "DC02") {
      const d2 = dc02Dims(P, d);
      lid.position.set(...d2.axis);
      display.position.set(d.seat.offset[0] - d2.axis[0], d.seat.offset[1] - d2.axis[1], d.seat.offset[2] - d2.axis[2]);
      display.add(buildLidParts(P, d2, this.mats, this.slot));
      this.root.add(buildHinges(d, d2, this.mats.hardware, this.slot), buildInterior(d, this.mats.felt, this.mats.box), buildGasBox(d2, this.mats.gas, this.slot));
      this.struts = [-1, 1].map((sx) => {
        const { body, rod } = buildStrut(this.mats.gas, this.chrome);
        this.root.add(body, rod);
        return {
          body,
          rod,
          box: new THREE.Vector3(sx * d2.gas.x, d2.gas.box[0], d2.gas.box[1]),
          lid: new THREE.Vector3(sx * d2.gas.x, d2.gas.lid[0], d2.gas.lid[1]),
        };
      });
    } else {
      display.position.set(...d.seat.offset);
    }
    lid.add(display);
    this.lid = lid;
    this.lidContent = display;
    this.root.add(lid, buildBox(d, this.mats));
    this.setLidAngle(this.lidAngle);
    if (this.mats.plaque.map) this.dressPlaque();

    // The key light as in the design renders: up, left and in front of the box's middle.
    const c: [number, number, number] = [0, (d.lift + DC01.box.reveal + d.boxBack) / 2 + 1, -d.boxD / 2];
    this.key.position.set(c[0] - 30, c[1] + 48, c[2] + 34);
    this.key.target.position.set(...c);

    void this.load();
    this.goTo(this.stationId, first ? 0 : FLIGHT_MS);
  }

  setStation(id: string) {
    this.stationId = id;
    if (this.dims) this.goTo(id, FLIGHT_MS);
  }

  /** DC-02: swing the lid to deg (0 closed) where the camera is, at a gas spring's pace. */
  setLid(deg: number) {
    if (this.candidate !== "DC02" || !this.lid) return;
    this.lidAnim = deg === this.lidAngle ? null : { start: performance.now(), from: this.lidAngle, to: deg, ms: LID_MS };
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.controls.dispose();
    this.clearModel();
    for (const m of new Set(Object.values(this.mats))) m.dispose();
    this.chrome.dispose();
    this.slot.dispose();
    this.holeMat?.dispose();
    for (const t of this.textures) t.dispose();
    this.env.dispose();
    this.scene.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        o.geometry.dispose();
        (o.material as THREE.Material).dispose();
      }
    });
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  // ─── LOADING ────────────────────────────────────────────────

  private setStatus(s: DisplayStatus) {
    this.onStatus?.(s);
  }

  private load() {
    if (this.loading) return this.loading;
    this.setStatus("loading");
    const loader = new THREE.TextureLoader();
    const aniso = this.renderer.capabilities.getMaxAnisotropy();
    const tex = async (url: string, srgb: boolean) => {
      const t = await loader.loadAsync(url);
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = aniso;
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      this.textures.push(t);
      return t;
    };
    this.loading = Promise.all([
      loadBronzeTextures(aniso),
      tex(TEX.walnut, true),
      tex(TEX.walnutRough, false),
      tex(TEX.walnutBump, false),
      tex(TEX.maple, true),
      tex(TEX.mapleRough, false),
      tex(TEX.cork, true),
    ]).then(
      ([bronze, walnut, walnutRough, walnutBump, maple, mapleRough, cork]) => {
        this.textures.push(bronze.map, bronze.mr);
        if (this.disposed) {
          for (const t of this.textures) t.dispose();
          return;
        }
        for (const m of [this.mats.frame, this.mats.box, this.mats.base, this.mats.backer]) {
          Object.assign(m, { map: walnut, roughnessMap: walnutRough, bumpMap: walnutBump });
          m.needsUpdate = true;
        }
        for (const m of [this.mats.inlay, this.mats.splines]) {
          Object.assign(m, { map: maple, roughnessMap: mapleRough });
          m.needsUpdate = true;
        }
        this.mats.cork.map = cork;
        this.mats.cork.needsUpdate = true;
        const felt = feltTexture();
        this.textures.push(felt);
        this.mats.felt.map = felt;
        this.mats.felt.needsUpdate = true;
        // The bronze as in the Bronze view, toned down for a lived-in room rather than a studio.
        const b = bronzeMaterial(bronze, this.env, this.noClip);
        b.envMapIntensity = 0.65;
        b.envMapRotation.set(0, -Math.PI / 2, 0);
        this.mats.plaque.dispose();
        this.mats.plaque = b;
        this.dressPlaque();
        this.paintHighlights();
        this.root.visible = true;
        this.dirty = true;
        this.setStatus("ready");
      },
      () => {
        this.loading = null;
        this.setStatus("error");
      },
    );
    return this.loading;
  }

  private holeMat: THREE.MeshStandardMaterial | null = null;

  private dressPlaque() {
    if (!this.plaque) return;
    if (!this.holeMat) {
      this.holeMat = holeMaterial(this.env, this.noClip);
      this.holeMat.envMapIntensity = 0.35;
      this.holeMat.envMapRotation.set(0, -Math.PI / 2, 0);
    }
    for (const [k, part] of this.plaque.parts) part.mesh.material = k.startsWith("hole") ? this.holeMat : this.mats.plaque;
  }

  private clearModel() {
    for (const child of [...this.root.children]) {
      child.traverse((o) => {
        if (o instanceof THREE.Mesh) o.geometry.dispose();
      });
      this.root.remove(child);
    }
    this.plaque?.dispose();
    this.plaque = null;
    this.lid = null;
    this.lidContent = null;
    this.struts = [];
    this.lidAnim = null;
  }

  // ─── LID (DC-02) ────────────────────────────────────────────

  /** Lift the lid deg from closed and swing each gas spring's two halves to meet across its ball studs. */
  private setLidAngle(deg: number) {
    this.lidAngle = deg;
    if (!this.lid || !this.lidContent) return;
    this.lid.rotation.x = -THREE.MathUtils.degToRad(deg);
    this.lid.updateMatrixWorld(true);
    const shown = Math.round(deg);
    if (shown !== this.lidShown) {
      this.lidShown = shown;
      this.onLid?.(shown);
    }
    const up = new THREE.Vector3(0, 1, 0);
    for (const s of this.struts) {
      const pl = this.lidContent.localToWorld(s.lid.clone());
      const dir = s.box.clone().sub(pl).normalize();
      s.body.position.copy(pl);
      s.body.quaternion.setFromUnitVectors(up, dir);
      s.rod.position.copy(s.box);
      s.rod.quaternion.setFromUnitVectors(up, dir.negate());
    }
    this.dirty = true;
  }

  // ─── HIGHLIGHTS ─────────────────────────────────────────────

  private highlights = new Set<DisplayPart>();

  private paintHighlights() {
    const all = [...(Object.entries(this.mats) as [DisplayPart, THREE.MeshStandardMaterial][]), ["gas", this.chrome] as [DisplayPart, THREE.MeshStandardMaterial]];
    for (const [part, m] of all) {
      const on = this.highlights.has(part);
      m.emissive.set(COLORS.maize);
      // maize over navy felt reads olive, so the felt takes only a trace
      m.emissiveIntensity = on ? (part === "plaque" ? 0.14 : part === "felt" ? 0.015 : 0.06) : 0;
    }
    this.dirty = true;
  }

  // ─── CAMERA ─────────────────────────────────────────────────

  private fitDistance(span: number) {
    const vfov = THREE.MathUtils.degToRad(this.camera.fov);
    const hfov = 2 * Math.atan(Math.tan(vfov / 2) * this.camera.aspect);
    return (span / 2 / Math.tan(Math.min(vfov, hfov) / 2)) * 1.08;
  }

  private goTo(id: string, dur: number) {
    const st = DISPLAY_STATIONS[id] ?? DISPLAY_STATIONS.DC_3D;
    const d = this.dims!;
    this.highlights = new Set(st.highlight);
    this.paintHighlights();
    const lidTo = this.candidate === "DC02" ? (st.lid ?? 0) : 0;
    if (dur === 0) {
      this.lidAnim = null;
      this.setLidAngle(lidTo);
    } else if (lidTo !== this.lidAngle) {
      this.lidAnim = { start: performance.now(), from: this.lidAngle, to: lidTo, ms: FLIGHT_MS };
    } else {
      this.lidAnim = null;
    }

    const e = THREE.MathUtils.degToRad(st.elev);
    const a = THREE.MathUtils.degToRad(st.az);
    const dir = new THREE.Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e));
    const toTarget = new THREE.Vector3(...st.target(d));
    const toSph = new THREE.Spherical().setFromVector3(dir.multiplyScalar(this.fitDistance(st.span)));
    const fromTarget = this.controls.target.clone();
    const fromSph = new THREE.Spherical().setFromVector3(this.camera.position.clone().sub(fromTarget));
    let dTheta = toSph.theta - fromSph.theta;
    while (dTheta > Math.PI) dTheta -= Math.PI * 2;
    while (dTheta < -Math.PI) dTheta += Math.PI * 2;
    toSph.theta = fromSph.theta + dTheta;

    if (dur === 0 || fromSph.radius < 1e-6) {
      this.controls.target.copy(toTarget);
      this.camera.position.setFromSpherical(toSph).add(toTarget);
      this.flight = null;
      this.controls.update();
      this.dirty = true;
      return;
    }
    this.controls.enableDamping = false;
    this.controls.update();
    this.controls.enableDamping = true;
    this.flight = { start: performance.now(), fromTarget, toTarget, fromSph, toSph };
  }

  private stepFlight(now: number) {
    const f = this.flight!;
    const t = Math.min(1, (now - f.start) / FLIGHT_MS);
    const e = ease(t);
    const target = f.fromTarget.clone().lerp(f.toTarget, e);
    const sph = new THREE.Spherical(
      Math.exp(THREE.MathUtils.lerp(Math.log(f.fromSph.radius), Math.log(f.toSph.radius), e)),
      THREE.MathUtils.lerp(f.fromSph.phi, f.toSph.phi, e),
      THREE.MathUtils.lerp(f.fromSph.theta, f.toSph.theta, e),
    );
    this.controls.target.copy(target);
    this.camera.position.setFromSpherical(sph).add(target);
    this.camera.lookAt(target);
    if (t >= 1) this.flight = null;
  }

  // ─── LOOP ───────────────────────────────────────────────────

  private resize() {
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, true);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.dirty = true;
  }

  private loop = (now: number) => {
    this.raf = requestAnimationFrame(this.loop);
    if (this.lidAnim) {
      const a = this.lidAnim;
      const t = Math.min(1, (now - a.start) / a.ms);
      this.setLidAngle(THREE.MathUtils.lerp(a.from, a.to, ease(t)));
      if (t >= 1) this.lidAnim = null;
    }
    if (this.flight) {
      this.stepFlight(now);
      this.dirty = true;
    } else if (this.controls.update()) {
      this.dirty = true;
    }
    if (this.dirty) {
      this.dirty = false;
      this.renderer.render(this.scene, this.camera);
    }
  };
}
