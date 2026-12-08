// ─── BRONZE VIEW ──────────────────────────────────────────────
// The parametric solid dressed in the real casting's colours. Two textures
// are baked offline from the plaque's 3D scans as straight-on views at
// 100 px/in, front and back side by side with a small gutter:
//   golf-plaque-bronze.jpg     colour
//   golf-plaque-bronze-mr.jpg  G = roughness, B = metalness (glTF layout), half size
// Bright bronze reads as metal; the blackened field and the adhesive on the
// back read as dull paint. Every triangle takes the front or the back view
// by which way it faces, so walls pick up the colour at their edge.

import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

export const BRONZE_URL = "/scans/golf-plaque-bronze.jpg";
export const BRONZE_MR_URL = "/scans/golf-plaque-bronze-mr.jpg";

export type BronzeStatus = "idle" | "loading" | "ready" | "error";

// Atlas layout, in pixels of the colour texture (the surface texture is the
// same layout at half size). The bakes cover the measured outline exactly.
const ATLAS = { w: 2418, h: 1786, front: 0, back: 1217, nx: 1201 };

export type UVSide = "auto" | "back";

/** Write atlas UVs for a part, from its flat (unbent) geometry. "back" maps
 *  every triangle to the back view (bosses, holes); "auto" picks per triangle:
 *  faces pointing forward use the front view, faces pointing back use the
 *  back view, and walls split at half the edge thickness. */
export function writeAtlasUVs(geom: THREE.BufferGeometry, W: number, L: number, tEdge: number, side: UVSide) {
  const pos = geom.getAttribute("position") as THREE.BufferAttribute;
  const idx = geom.getIndex();
  const n = pos.count;
  const uv = new Float32Array(n * 2);
  const half = new Uint8Array(n); // 0 = front, 1 = back
  if (side === "back") {
    half.fill(1);
  } else {
    if (idx) throw new Error("writeAtlasUVs(auto) needs non-indexed geometry");
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    for (let i = 0; i + 2 < n; i += 3) {
      a.fromBufferAttribute(pos, i);
      b.fromBufferAttribute(pos, i + 1);
      c.fromBufferAttribute(pos, i + 2);
      const zc = (a.z + b.z + c.z) / 3;
      const nz = new THREE.Vector3().crossVectors(b.clone().sub(a), c.clone().sub(a)).normalize().z;
      const h = nz > 0.5 ? 0 : nz < -0.5 ? 1 : zc >= tEdge / 2 ? 0 : 1;
      half[i] = half[i + 1] = half[i + 2] = h;
    }
  }
  const eps = 0.5 / ATLAS.nx;
  for (let i = 0; i < n; i++) {
    const fx = THREE.MathUtils.clamp(pos.getX(i) / W + 0.5, eps, 1 - eps);
    const fy = THREE.MathUtils.clamp(pos.getY(i) / L + 0.5, 0, 1);
    uv[i * 2] = ((half[i] ? ATLAS.back : ATLAS.front) + fx * ATLAS.nx) / ATLAS.w;
    uv[i * 2 + 1] = fy; // texture flipY: v = 1 is the top row, the top end
  }
  geom.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
}

export interface BronzeTextures {
  map: THREE.Texture;
  mr: THREE.Texture;
}

export async function loadBronzeTextures(maxAnisotropy: number): Promise<BronzeTextures> {
  const loader = new THREE.TextureLoader();
  const [map, mr] = await Promise.all([loader.loadAsync(BRONZE_URL), loader.loadAsync(BRONZE_MR_URL)]);
  map.colorSpace = THREE.SRGBColorSpace;
  for (const t of [map, mr]) {
    t.anisotropy = maxAnisotropy;
    t.userData.mimeType = "image/jpeg"; // keep exports small
  }
  return { map, mr };
}

/** Soft studio light for the metal: a pre-filtered room environment. */
export function makeEnvironment(renderer: THREE.WebGLRenderer) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const env = pmrem.fromScene(room, 0.04).texture;
  room.dispose();
  pmrem.dispose();
  return env;
}

// Faces the section plane cuts open show their inside as a flat, solid
// colour, and the material tone-maps itself, so the blueprint lines and the
// scan around it keep their exact colours.
const CUT = "vec3(0.24, 0.17, 0.09)";
const TONE = /* glsl */ `
uniform float uExposure;
vec3 bronzeTone(vec3 color) {
  color *= uExposure;
  float x = min(color.r, min(color.g, color.b));
  float offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
  color -= offset;
  float peak = max(color.r, max(color.g, color.b));
  if (peak < 0.76) return color;
  float d = 0.24;
  float newPeak = 1.0 - d * d / (peak + d - 0.76);
  color *= newPeak / peak;
  float g = 1.0 - 1.0 / (0.15 * (peak - newPeak) + 1.0);
  return mix(color, vec3(newPeak), g);
}
`;

function finish(mat: THREE.MeshStandardMaterial, exposure: number) {
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uExposure = { value: exposure };
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${TONE}`)
      .replace(
        "#include <tonemapping_fragment>",
        `gl_FragColor.rgb = gl_FrontFacing ? bronzeTone(gl_FragColor.rgb) : ${CUT};`,
      );
  };
  mat.customProgramCacheKey = () => `bronze-${exposure}`;
  mat.toneMapped = false;
  return mat;
}

export function bronzeMaterial(tex: BronzeTextures, env: THREE.Texture, plane: THREE.Plane) {
  return finish(
    new THREE.MeshStandardMaterial({
      map: tex.map,
      metalnessMap: tex.mr,
      roughnessMap: tex.mr,
      metalness: 1,
      roughness: 1,
      envMap: env,
      envMapIntensity: 1.0,
      side: THREE.DoubleSide,
      clippingPlanes: [plane],
    }),
    0.92,
  );
}

/** Inside the tapped holes: dark, dull metal. */
export function holeMaterial(env: THREE.Texture, plane: THREE.Plane) {
  return finish(
    new THREE.MeshStandardMaterial({
      color: "#2a1d10",
      metalness: 0.6,
      roughness: 0.7,
      envMap: env,
      envMapIntensity: 0.6,
      side: THREE.DoubleSide,
      clippingPlanes: [plane],
    }),
    0.92,
  );
}
