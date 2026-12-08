// ─── 3D DOWNLOADS ─────────────────────────────────────────────
// Writes the bronze-dressed solid as a file for design tools: GLB (glTF,
// opened by Blender, PowerPoint and most 3D tools) or USDZ (Keynote, Pages
// and iPhone/iPad Quick Look). Real size in metres, top end up, front
// facing +Z. Loaded only when someone asks for a download.

import * as THREE from "three";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import { USDZExporter } from "three/examples/jsm/exporters/USDZExporter.js";
import { mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { BronzeTextures } from "./bronze";

export type ExportKind = "glb" | "usdz";

/** A lean copy for the file: the relief's undersides (buried in the plate)
 *  are dropped and shared corners merged, which roughly halves the size. */
function lean(key: string, src: THREE.BufferGeometry) {
  let g = src.index ? src.toNonIndexed() : src.clone();
  if (key === "relief") {
    const pos = g.getAttribute("position");
    const keep: number[] = [];
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    for (let i = 0; i + 2 < pos.count; i += 3) {
      a.fromBufferAttribute(pos, i);
      b.fromBufferAttribute(pos, i + 1);
      c.fromBufferAttribute(pos, i + 2);
      if (b.sub(a).cross(c.sub(a)).normalize().z > -0.5) keep.push(i, i + 1, i + 2);
    }
    const out = new THREE.BufferGeometry();
    for (const name of Object.keys(g.attributes)) {
      const at = g.getAttribute(name);
      const arr = new Float32Array(keep.length * at.itemSize);
      keep.forEach((v, j) => {
        for (let k = 0; k < at.itemSize; k++) arr[j * at.itemSize + k] = at.array[v * at.itemSize + k];
      });
      out.setAttribute(name, new THREE.BufferAttribute(arr, at.itemSize));
    }
    g.dispose();
    g = out;
  }
  const merged = mergeVertices(g, 1e-5);
  g.dispose();
  return merged;
}

export async function exportPlaque(meshes: { key: string; geometry: THREE.BufferGeometry }[], tex: BronzeTextures, kind: ExportKind) {
  const bronze = new THREE.MeshStandardMaterial({
    name: "Cast bronze (from 3D scans)",
    map: tex.map,
    metalnessMap: tex.mr,
    roughnessMap: tex.mr,
    metalness: 1,
    roughness: 1,
  });
  const hole = new THREE.MeshStandardMaterial({ name: "Tapped hole", color: "#2a1d10", metalness: 0.6, roughness: 0.7 });
  const root = new THREE.Group();
  root.name = "Golf plaque - tee marker, hole 13";
  root.scale.setScalar(0.0254); // inches → metres
  const geoms: THREE.BufferGeometry[] = [];
  for (const m of meshes) {
    const g = lean(m.key, m.geometry);
    geoms.push(g);
    const mesh = new THREE.Mesh(g, m.key.startsWith("hole") ? hole : bronze);
    mesh.name = m.key;
    root.add(mesh);
  }
  const scene = new THREE.Scene();
  scene.add(root);
  scene.updateMatrixWorld(true);
  try {
    if (kind === "glb") {
      const out = await new GLTFExporter().parseAsync(scene, { binary: true });
      return new Blob([out as ArrayBuffer], { type: "model/gltf-binary" });
    }
    const out = await new USDZExporter().parseAsync(scene, { maxTextureSize: 2048 });
    return new Blob([out as Uint8Array<ArrayBuffer>], { type: "model/vnd.usdz+zip" });
  } finally {
    geoms.forEach((g) => g.dispose());
    bronze.dispose();
    hole.dispose();
  }
}
