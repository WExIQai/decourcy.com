// ─── PARAMETRIC PLAQUE MODEL ──────────────────────────────────
// Builds the blueprint solid from PlaqueParams: back plate, raised lip with
// its outer bevel, relief art (hole map, numerals, medallion) traced from the
// front 3D scan, and four threaded bosses with their holes and thread helixes. Coordinates follow
// stations.ts: back face at z = 0, front toward +z, bosses toward −z.
// Everything is built flat, then bent along the length when the casting has
// a measured curve (see bendPoint in plaque.ts).

import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { TessellateModifier } from "three/examples/jsm/modifiers/TessellateModifier.js";
import { writeAtlasUVs, type UVSide } from "./bronze";
import { bendPoint, type PlaqueParams } from "./plaque";
import RELIEF from "./relief.json";

export const COLORS = {
  plate: "#0c3560",
  lip: "#114577",
  relief: "#16568f",
  boss: "#104070",
  hole: "#061a30",
  edge: "#a8c9f0",
  hatchA: "#6f9fd6",
  hatchB: "#0a2747",
  maize: "#FFCB05",
};

// ─── MATERIAL ─────────────────────────────────────────────────
// Flat "blueprint solid" shading with a camera-fixed key light. Back faces
// render as diagonal hatching, so anything cut by the section plane reads
// as a filled, hatched cross-section.

const VERT = /* glsl */ `
#include <common>
#include <clipping_planes_pars_vertex>
varying vec3 vN;
varying vec3 vView;
void main() {
  #include <begin_vertex>
  #include <project_vertex>
  #include <clipping_planes_vertex>
  vN = normalize(normalMatrix * normal);
  vView = -mvPosition.xyz;
}
`;

const FRAG = /* glsl */ `
#include <common>
#include <clipping_planes_pars_fragment>
uniform vec3 uColor;
uniform vec3 uHiColor;
uniform float uHi;
uniform vec3 uHatchA;
uniform vec3 uHatchB;
uniform float uHatchScale;
varying vec3 vN;
varying vec3 vView;
void main() {
  #include <clipping_planes_fragment>
  vec3 col;
  if (!gl_FrontFacing) {
    float s = mod(gl_FragCoord.x + gl_FragCoord.y, 9.0 * uHatchScale);
    col = s < 1.4 * uHatchScale ? uHatchA : uHatchB;
    col = mix(col, uHiColor * 0.55, uHi * 0.25);
  } else {
    vec3 n = normalize(vN);
    vec3 v = normalize(vView);
    vec3 l = normalize(vec3(0.35, 0.55, 0.75));
    float d = max(dot(n, l), 0.0);
    float rim = pow(1.0 - max(dot(n, v), 0.0), 2.0);
    vec3 base = mix(uColor, uHiColor * 0.8, uHi * 0.3);
    col = base * (0.5 + 0.65 * d) + rim * 0.1 * vec3(0.55, 0.72, 1.0);
  }
  gl_FragColor = vec4(col, 1.0);
  #include <colorspace_fragment>
}
`;

export function makeSolidMaterial(color: string, plane: THREE.Plane, hatchScale: number) {
  return new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    side: THREE.DoubleSide,
    clipping: true,
    clippingPlanes: [plane],
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uHiColor: { value: new THREE.Color(COLORS.maize) },
      uHi: { value: 0 },
      uHatchA: { value: new THREE.Color(COLORS.hatchA) },
      uHatchB: { value: new THREE.Color(COLORS.hatchB) },
      uHatchScale: { value: hatchScale },
    },
  });
}

// ─── 2D HELPERS ───────────────────────────────────────────────

function roundedRect(path: THREE.Path, x0: number, y0: number, x1: number, y1: number, r: number) {
  r = Math.min(r, (x1 - x0) / 2, (y1 - y0) / 2);
  if (r < 1e-3) {
    path.moveTo(x0, y0);
    path.lineTo(x1, y0);
    path.lineTo(x1, y1);
    path.lineTo(x0, y1);
    path.lineTo(x0, y0);
    return path;
  }
  path.moveTo(x0 + r, y0);
  path.lineTo(x1 - r, y0);
  path.absarc(x1 - r, y0 + r, r, -Math.PI / 2, 0, false);
  path.lineTo(x1, y1 - r);
  path.absarc(x1 - r, y1 - r, r, 0, Math.PI / 2, false);
  path.lineTo(x0 + r, y1);
  path.absarc(x0 + r, y1 - r, r, Math.PI / 2, Math.PI, false);
  path.lineTo(x0, y0 + r);
  path.absarc(x0 + r, y0 + r, r, Math.PI, Math.PI * 1.5, false);
  return path;
}

/** A traced outline (flat x,y pairs in thousandths of an inch) as a shape with holes. */
type Traced = { o: number[]; h: number[][] };
function tracedShape(t: Traced, sx: number, sy: number) {
  const pts = (a: number[]) => {
    const v: THREE.Vector2[] = [];
    for (let i = 0; i < a.length; i += 2) v.push(new THREE.Vector2(a[i] * sx, a[i + 1] * sy));
    return v;
  };
  const s = new THREE.Shape(pts(t.o));
  for (const h of t.h) s.holes.push(new THREE.Path(pts(h)));
  return s;
}

// ─── BENDING ──────────────────────────────────────────────────
// Large flat faces are a couple of triangles each, which can't follow a curve,
// so plate, lip and relief are split into short triangles before bending.
// Edges come from the flat geometry (so the split doesn't draw new lines),
// cut into short segments, and bent the same way. Normals keep their flat
// values: the steepest lean is under 3°, too little to show in the shading.

const MAX_EDGE = 0.6; // inches: the chord sag at this length is well under 0.001"

function bendGeometry(geom: THREE.BufferGeometry, P: PlaqueParams) {
  const pos = geom.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const [x, y, z] = bendPoint(P, pos.getX(i), pos.getY(i), pos.getZ(i));
    pos.setXYZ(i, x, y, z);
  }
  pos.needsUpdate = true;
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
}

function splitSegments(lines: THREE.BufferGeometry, maxLen: number) {
  const src = lines.getAttribute("position") as THREE.BufferAttribute;
  const out: number[] = [];
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const p = new THREE.Vector3();
  const q = new THREE.Vector3();
  for (let i = 0; i < src.count; i += 2) {
    a.fromBufferAttribute(src, i);
    b.fromBufferAttribute(src, i + 1);
    const n = Math.max(1, Math.ceil(a.distanceTo(b) / maxLen));
    for (let j = 0; j < n; j++) {
      p.lerpVectors(a, b, j / n);
      q.lerpVectors(a, b, (j + 1) / n);
      out.push(p.x, p.y, p.z, q.x, q.y, q.z);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(out, 3));
  return g;
}

// ─── BUILD ────────────────────────────────────────────────────

export interface Part {
  key: string;
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  edges: THREE.LineSegments;
  edgeMat: THREE.LineBasicMaterial;
}

export interface PlaqueModel {
  group: THREE.Group;
  parts: Map<string, Part>;
  helixes: Map<string, { line: THREE.Line; mat: THREE.LineBasicMaterial }>;
  dispose: () => void;
}

export function buildPlaque(P: PlaqueParams, plane: THREE.Plane, hatchScale: number): PlaqueModel {
  const group = new THREE.Group();
  const parts = new Map<string, Part>();
  const helixes = new Map<string, { line: THREE.Line; mat: THREE.LineBasicMaterial }>();
  const disposables: { dispose: () => void }[] = [];

  const hw = P.W / 2;
  const hl = P.L / 2;
  const tF = P.tField;
  const tE = P.tEdge;
  const c = P.chamfer;
  const bent = Math.abs(P.curveL) > 1e-4;
  const tess = new TessellateModifier(MAX_EDGE, 16);

  // dense: a part with large flat faces that needs splitting before it can bend.
  // uvSide: which baked view of the casting the bronze texture takes (bronze.ts).
  const addPart = (key: string, flat: THREE.BufferGeometry, color: string, edgeAngle = 28, dense = false, uvSide: UVSide = "auto") => {
    const mat = makeSolidMaterial(color, plane, hatchScale);
    writeAtlasUVs(flat, P.W, P.L, tE, uvSide);
    let geom = flat;
    let edgeGeom: THREE.BufferGeometry = new THREE.EdgesGeometry(flat, edgeAngle);
    if (bent) {
      if (dense) {
        geom = tess.modify(flat);
        flat.dispose();
      }
      bendGeometry(geom, P);
      const split = splitSegments(edgeGeom, MAX_EDGE);
      edgeGeom.dispose();
      edgeGeom = split;
      bendGeometry(edgeGeom, P);
    }
    const mesh = new THREE.Mesh(geom, mat);
    const edgeMat = new THREE.LineBasicMaterial({
      color: COLORS.edge,
      transparent: true,
      opacity: 0.85,
      clippingPlanes: [plane],
    });
    const edges = new THREE.LineSegments(edgeGeom, edgeMat);
    group.add(mesh, edges);
    parts.set(key, { key, mesh, mat, edges, edgeMat });
    disposables.push(geom, mat, edgeGeom, edgeMat);
  };

  // ── plate: back face → recessed field ──
  const outline = roundedRect(new THREE.Shape(), -hw, -hl, hw, hl, P.r) as THREE.Shape;
  const plate = new THREE.ExtrudeGeometry(outline, { depth: tF, bevelEnabled: false, curveSegments: 10 });
  addPart("plate", plate, COLORS.plate, 28, true);

  // ── lip: raised border, chamfered on both top edges ──
  // Flat top width = lip width; the base is one chamfer wider on each side.
  const lipShape = roundedRect(new THREE.Shape(), -hw, -hl, hw, hl, P.r) as THREE.Shape;
  const inX = hw - P.lipSide - 2 * c;
  const inY = hl - P.lipEnd - 2 * c;
  lipShape.holes.push(roundedRect(new THREE.Path(), -inX, -inY, inX, inY, 0.04));
  const lipH = tE - tF;
  const bevel = c > 0.002;
  const lip = new THREE.ExtrudeGeometry(lipShape, {
    depth: bevel ? Math.max(lipH - c, 0.001) : lipH,
    bevelEnabled: bevel,
    bevelThickness: c,
    bevelSize: c,
    bevelOffset: -c,
    bevelSegments: 1,
    curveSegments: 10,
  });
  lip.translate(0, 0, tF);
  addPart("lip", lip, COLORS.lip, 28, true);

  // ── relief art, traced from the front 3D scan (relief.json) ──
  // Every element stands straight off the field at the full relief height.
  // The tracing is in inches at the measured size; it scales with the size.
  const sx = P.W / RELIEF.size[0] / 1000;
  const sy = P.L / RELIEF.size[1] / 1000;
  const reliefGeoms = RELIEF.glyphs.map(
    (t) => new THREE.ExtrudeGeometry(tracedShape(t, sx, sy), { depth: P.relief + 0.002, bevelEnabled: false }),
  );

  const normalized = reliefGeoms.map((g) => {
    const ng = g.index ? g.toNonIndexed() : g;
    for (const name of Object.keys(ng.attributes)) {
      if (!["position", "normal", "uv"].includes(name)) ng.deleteAttribute(name);
    }
    ng.clearGroups();
    return ng;
  });
  const relief = mergeGeometries(normalized, false)!;
  // Sink the relief a hair so its underside hides inside the plate.
  relief.translate(0, 0, tF - 0.002);
  reliefGeoms.forEach((g) => g.dispose());
  addPart("relief", relief, COLORS.relief, 35, true);

  // ── bosses: lathe-turned, with tapped holes and thread helixes ──
  const rTip = P.dTip / 2;
  const rBase = P.dBase / 2;
  const holeR = P.holeR;
  for (const b of P.bosses) {
    const h = b.h;
    const f = Math.min(rBase - rTip, h * 0.45);
    const outer: THREE.Vector2[] = [new THREE.Vector2(holeR, -h), new THREE.Vector2(rTip, -h)];
    if (f > 0.004) {
      outer.push(new THREE.Vector2(rTip, -f));
      for (let i = 1; i <= 8; i++) {
        const t = (i / 8) * (Math.PI / 2);
        outer.push(new THREE.Vector2(rBase - (rBase - rTip) * Math.cos(t), -f + f * Math.sin(t)));
      }
    } else {
      outer.push(new THREE.Vector2(rTip, 0));
    }
    outer.push(new THREE.Vector2(outer[outer.length - 1].x, 0.004));
    const bossGeom = new THREE.LatheGeometry(outer, 56);
    bossGeom.rotateX(Math.PI / 2);
    bossGeom.translate(b.x, b.y, 0);
    addPart(`boss${b.n}`, bossGeom, COLORS.boss, 30, false, "back");

    const zBottom = -h + P.holeDepth;
    const inner: THREE.Vector2[] =
      zBottom < 0
        ? [new THREE.Vector2(0.0001, zBottom), new THREE.Vector2(holeR, zBottom), new THREE.Vector2(holeR, -h)]
        : [new THREE.Vector2(holeR, 0.004), new THREE.Vector2(holeR, -h)];
    const holeGeom = new THREE.LatheGeometry(inner, 40);
    holeGeom.rotateX(Math.PI / 2);
    holeGeom.translate(b.x, b.y, 0);
    addPart(`hole${b.n}`, holeGeom, COLORS.hole, 30, false, "back");

    // Thread: a helix on the hole wall over the usable thread depth.
    const depth = Math.min(P.threadDepth, h + 0.0);
    const turns = depth / P.pitch;
    const steps = Math.max(24, Math.ceil(turns * 32));
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= steps; i++) {
      const t = (i / steps) * turns;
      const a = t * Math.PI * 2;
      pts.push(new THREE.Vector3(...bendPoint(P, b.x + Math.cos(a) * holeR * 0.985, b.y + Math.sin(a) * holeR * 0.985, -h + t * P.pitch)));
    }
    const hg = new THREE.BufferGeometry().setFromPoints(pts);
    const hm = new THREE.LineBasicMaterial({ color: COLORS.edge, transparent: true, opacity: 0.55, clippingPlanes: [plane] });
    const line = new THREE.Line(hg, hm);
    group.add(line);
    helixes.set(`thread${b.n}`, { line, mat: hm });
    disposables.push(hg, hm);
  }

  return {
    group,
    parts,
    helixes,
    dispose: () => disposables.forEach((d) => d.dispose()),
  };
}
