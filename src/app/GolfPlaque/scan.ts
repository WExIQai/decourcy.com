// ─── SCAN CLOUD ───────────────────────────────────────────────
// Two phone scans of the plaque (face-up and face-down), cleaned of the box
// they sat on, sized to the measured length and width, and stacked at the
// measured edge thickness into the model's frame (inches; back face z = 0,
// +x number side, +y top end, +z front). Drawn as points in blueprint tones:
// brightness from the scan, color from the page palette, never a photo.
//
// File (little-endian): "GPS1", uint32 n, float32 min[3], float32 max[3],
// uint16 xyz[n*3] quantised to that box, uint8 brightness[n].

import * as THREE from "three";

export const SCAN_URL = "/scans/golf-plaque.bin";

export type ScanStatus = "idle" | "loading" | "ready" | "error";

const DARK = new THREE.Color("#0c2c52");
const LIGHT = new THREE.Color("#dcecff");

export async function loadScanGeometry(url: string, signal?: AbortSignal): Promise<THREE.BufferGeometry> {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`scan: HTTP ${res.status}`);
  const buf = await res.arrayBuffer();
  const dv = new DataView(buf);
  const magic = String.fromCharCode(...new Uint8Array(buf, 0, 4));
  if (magic !== "GPS1") throw new Error("scan: unknown file");
  const n = dv.getUint32(4, true);
  if (buf.byteLength < 32 + n * 7) throw new Error("scan: file is short");
  const lo = [8, 12, 16].map((o) => dv.getFloat32(o, true));
  const hi = [20, 24, 28].map((o) => dv.getFloat32(o, true));
  const q = new Uint16Array(buf, 32, n * 3);
  const lum = new Uint8Array(buf, 32 + n * 6, n);

  const pos = new Float32Array(n * 3);
  const col = new Float32Array(n * 3);
  const c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++) pos[i * 3 + k] = lo[k] + (q[i * 3 + k] / 65535) * (hi[k] - lo[k]);
    c.copy(DARK).lerp(LIGHT, Math.pow(lum[i] / 255, 1.25));
    col[i * 3] = c.r;
    col[i * 3 + 1] = c.g;
    col[i * 3 + 2] = c.b;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  g.computeBoundingSphere();
  return g;
}

// Round points sized in inches, never smaller than minPx on screen, cut by
// the same section plane as the model.
export function scanMaterial(plane: THREE.Plane, minPx: number): THREE.PointsMaterial {
  const cv = document.createElement("canvas");
  cv.width = cv.height = 32;
  const ctx = cv.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.beginPath();
  ctx.arc(16, 16, 15, 0, Math.PI * 2);
  ctx.fill();
  const disc = new THREE.CanvasTexture(cv);

  const m = new THREE.PointsMaterial({
    size: 0.04,
    sizeAttenuation: true,
    vertexColors: true,
    map: disc,
    alphaTest: 0.5,
    clippingPlanes: [plane],
  });
  m.onBeforeCompile = (shader) => {
    shader.uniforms.minPx = { value: minPx };
    shader.vertexShader = shader.vertexShader
      .replace("uniform float scale;", "uniform float scale;\nuniform float minPx;")
      .replace("#include <fog_vertex>", "#include <fog_vertex>\n\tgl_PointSize = max( gl_PointSize, minPx );");
  };
  const dispose = m.dispose.bind(m);
  m.dispose = () => {
    disc.dispose();
    dispose();
  };
  return m;
}
