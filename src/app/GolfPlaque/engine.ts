// ─── VIEWER ENGINE ────────────────────────────────────────────
// Owns the three.js scene: renderer, orbit controls, the parametric model,
// the section plane, dimension annotations and their HTML labels, the
// eased camera flights between measurement stations, the bronze dress for
// the model (bronze.ts), the optional scan cloud that can stand in for it,
// and the 3D downloads (exporter.ts).

import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { CSS2DObject, CSS2DRenderer } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import { bronzeMaterial, holeMaterial, loadBronzeTextures, makeEnvironment, type BronzeStatus, type BronzeTextures } from "./bronze";
import type { ExportKind } from "./exporter";
import { buildPlaque, COLORS, type PlaqueModel } from "./model";
import { bendPoint, type PlaqueParams } from "./plaque";
import { loadScanGeometry, scanMaterial, SCAN_URL, type ScanStatus } from "./scan";
import { getStation, type Annot, type Clip, type Station, type V3 } from "./stations";

export type ViewMode = "model" | "bronze" | "scan";

export interface LabelInfo {
  tag: string;
  value: string | null;
}

const FLIGHT_MS = 1150;
const REAIM_MS = 520;

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const v3 = (a: V3) => new THREE.Vector3(a[0], a[1], a[2]);

interface Flight {
  start: number;
  dur: number;
  fromTarget: THREE.Vector3;
  toTarget: THREE.Vector3;
  fromSph: THREE.Spherical;
  toSph: THREE.Spherical;
  fromClip: { n: THREE.Vector3; c: number };
  toClip: { n: THREE.Vector3; c: number };
}

export class Engine {
  private host: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private labelRenderer: CSS2DRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private plane = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 100);
  private model: PlaqueModel | null = null;
  private annots = new THREE.Group();
  private annotDisposables: { dispose: () => void }[] = [];
  private annotMats: { mat: THREE.Material & { opacity: number }; base: number }[] = [];
  private labelEls = new Map<string, HTMLElement[]>();
  // Dimension labels slide off their line, perpendicular to it on screen.
  private dimLabels: { el: HTMLElement; a: THREE.Vector3; b: THREE.Vector3 }[] = [];
  private tagGroup = new THREE.Group();
  private params: PlaqueParams | null = null;
  private stationId = "VIEW_3D";
  private station: Station | null = null;
  private labels: Record<string, LabelInfo> = {};
  private flight: Flight | null = null;
  private fade = 1;
  private fadeStart = 0;
  private dirty = true;
  private raf = 0;
  private ro: ResizeObserver;
  private hatchScale: number;
  private scan: THREE.Points | null = null;
  private viewMode: ViewMode = "model";
  private scanStatus: ScanStatus = "idle";
  private scanAbort: AbortController | null = null;
  onScanStatus: ((s: ScanStatus) => void) | null = null;
  private bronze: { tex: BronzeTextures; env: THREE.Texture; mats: Map<string, THREE.MeshStandardMaterial> } | null = null;
  private bronzeStatus: BronzeStatus = "idle";
  private bronzeLoad: Promise<void> | null = null;
  private highlights = new Set<string>();
  private keyLight = new THREE.DirectionalLight(0xfff1dc, 1.3);
  private disposed = false;
  onBronzeStatus: ((s: BronzeStatus) => void) | null = null;

  constructor(host: HTMLElement) {
    this.host = host;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.hatchScale = dpr;

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(dpr);
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.localClippingEnabled = true;
    this.renderer.domElement.style.display = "block";
    this.renderer.domElement.style.touchAction = "none";
    host.appendChild(this.renderer.domElement);

    this.labelRenderer = new CSS2DRenderer();
    const ld = this.labelRenderer.domElement;
    ld.style.position = "absolute";
    ld.style.inset = "0";
    ld.style.pointerEvents = "none";
    host.appendChild(ld);

    this.camera = new THREE.PerspectiveCamera(32, 1, 0.01, 600);
    this.camera.position.set(14, 9, 28);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.09;
    this.controls.minDistance = 0.3;
    this.controls.maxDistance = 120;
    this.controls.zoomSpeed = 0.9;
    this.controls.addEventListener("change", () => (this.dirty = true));
    // Grabbing the model mid-flight lands the section plane and hands over control.
    this.controls.addEventListener("start", () => {
      if (!this.flight) return;
      this.plane.normal.copy(this.flight.toClip.n);
      this.plane.constant = this.flight.toClip.c;
      this.flight = null;
      this.fade = 1;
      for (const { mat, base } of this.annotMats) mat.opacity = base;
      for (const els of this.labelEls.values()) for (const el of els) el.style.opacity = "1";
    });

    this.scene.add(this.annots, this.tagGroup);
    // A key light that rides with the camera, up and to the left; only the
    // bronze material uses lights.
    this.keyLight.position.set(-0.7, 1, 0.5);
    this.keyLight.target.position.set(0, 0, -2);
    this.camera.add(this.keyLight, this.keyLight.target);
    this.scene.add(this.camera);

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(host);
    this.resize();

    this.raf = requestAnimationFrame(this.loop);
  }

  // ─── PUBLIC API ─────────────────────────────────────────────

  setParams(p: PlaqueParams) {
    const first = !this.params;
    this.params = p;
    if (this.model) {
      this.scene.remove(this.model.group);
      this.model.dispose();
    }
    this.model = buildPlaque(p, this.plane, this.hatchScale);
    this.scene.add(this.model.group);
    this.applyViewMode();
    this.buildTags();
    this.goTo(this.stationId, first ? 0 : REAIM_MS, false);
  }

  setStation(id: string) {
    this.stationId = id;
    if (this.params) this.goTo(id, FLIGHT_MS, true);
  }

  // Model, bronze or scan. Bronze textures and the scan load the first time
  // they are asked for; the blueprint model stays up until they arrive.
  setViewMode(mode: ViewMode) {
    this.viewMode = mode;
    if (mode === "scan" && !this.scan && this.scanStatus !== "loading") void this.loadScan();
    if (mode === "bronze") void this.ensureBronze().catch(() => {});
    this.applyViewMode();
  }

  /** The bronze-dressed solid as a GLB or USDZ file. */
  async exportModel(kind: ExportKind): Promise<Blob> {
    await this.ensureBronze();
    if (!this.model || !this.bronze) throw new Error("model not ready");
    const { exportPlaque } = await import("./exporter");
    const meshes = [...this.model.parts.values()].map((p) => ({ key: p.key, geometry: p.mesh.geometry }));
    return exportPlaque(meshes, this.bronze.tex, kind);
  }

  setLabels(labels: Record<string, LabelInfo>) {
    this.labels = labels;
    for (const [id, els] of this.labelEls) {
      for (const el of els) this.fillLabel(el, id);
    }
    this.dirty = true;
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    if (this.bronze) {
      for (const m of this.bronze.mats.values()) m.dispose();
      this.bronze.tex.map.dispose();
      this.bronze.tex.mr.dispose();
      this.bronze.env.dispose();
    }
    this.scanAbort?.abort();
    if (this.scan) {
      this.scan.geometry.dispose();
      (this.scan.material as THREE.Material).dispose();
    }
    this.ro.disconnect();
    this.controls.dispose();
    this.clearAnnots();
    this.clearTags();
    this.model?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.labelRenderer.domElement.remove();
  }

  // ─── SCAN ───────────────────────────────────────────────────

  private setScanStatus(s: ScanStatus) {
    this.scanStatus = s;
    this.onScanStatus?.(s);
  }

  private async loadScan() {
    this.setScanStatus("loading");
    this.scanAbort = new AbortController();
    try {
      const geom = await loadScanGeometry(SCAN_URL, this.scanAbort.signal);
      this.scan = new THREE.Points(geom, scanMaterial(this.plane, 1.6 * this.hatchScale));
      this.scan.frustumCulled = false;
      this.scene.add(this.scan);
      this.setScanStatus("ready");
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
      this.setScanStatus("error");
    }
    this.applyViewMode();
  }

  // ─── BRONZE ─────────────────────────────────────────────────

  private setBronzeStatus(s: BronzeStatus) {
    this.bronzeStatus = s;
    this.onBronzeStatus?.(s);
  }

  private ensureBronze() {
    if (!this.bronzeLoad || this.bronzeStatus === "error") {
      this.setBronzeStatus("loading");
      this.bronzeLoad = loadBronzeTextures(this.renderer.capabilities.getMaxAnisotropy()).then(
        (tex) => {
          if (this.disposed) {
            tex.map.dispose();
            tex.mr.dispose();
            return;
          }
          this.bronze = { tex, env: makeEnvironment(this.renderer), mats: new Map() };
          this.setBronzeStatus("ready");
          this.applyViewMode();
        },
        (e) => {
          this.setBronzeStatus("error");
          throw e;
        },
      );
    }
    return this.bronzeLoad;
  }

  private bronzeMat(key: string) {
    const b = this.bronze!;
    const shared = key.startsWith("hole") ? "hole" : key;
    let m = b.mats.get(shared);
    if (!m) {
      m = shared === "hole" ? holeMaterial(b.env, this.plane) : bronzeMaterial(b.tex, b.env, this.plane);
      b.mats.set(shared, m);
    }
    return m;
  }

  private applyViewMode() {
    const showScan = this.viewMode === "scan" && !!this.scan;
    const showBronze = this.viewMode === "bronze" && !!this.bronze;
    if (this.model) {
      this.model.group.visible = !showScan;
      for (const part of this.model.parts.values()) {
        part.mesh.material = showBronze ? this.bronzeMat(part.key) : part.mat;
        part.edges.visible = !showBronze;
      }
      for (const h of this.model.helixes.values()) h.line.visible = !showBronze;
    }
    if (this.scan) this.scan.visible = showScan;
    this.paintBronzeHighlights();
    this.dirty = true;
  }

  // Bronze parts under a measurement glow faintly maize, like the blueprint.
  private paintBronzeHighlights() {
    if (!this.bronze) return;
    for (const [key, m] of this.bronze.mats) {
      const hi = key !== "hole" && this.highlights.has(key);
      m.emissive.set(COLORS.maize);
      m.emissiveIntensity = hi ? 0.14 : 0;
    }
  }

  // ─── CAMERA FLIGHTS ─────────────────────────────────────────

  private fitDistance(span: number) {
    const vfov = THREE.MathUtils.degToRad(this.camera.fov);
    const hfov = 2 * Math.atan(Math.tan(vfov / 2) * this.camera.aspect);
    const fov = Math.min(vfov, hfov);
    return (span / 2 / Math.tan(fov / 2)) * 1.08;
  }

  private clipTarget(clip: Clip | undefined): { n: THREE.Vector3; c: number } {
    const P = this.params!;
    if (!clip) {
      // Inactive: keep the current normal, push the plane past the model.
      const n = this.plane.normal.clone();
      return { n, c: this.farConstant(n, P) };
    }
    const axis = clip.axis === "x" ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    const n = axis.multiplyScalar(clip.keep);
    return { n, c: -clip.keep * clip.at };
  }

  private farConstant(n: THREE.Vector3, P: PlaqueParams) {
    return Math.abs(n.x) * (P.W / 2) + Math.abs(n.y) * (P.L / 2) + 4;
  }

  private goTo(id: string, dur: number, refade: boolean) {
    const P = this.params!;
    const st = getStation(id, P);
    this.station = st;

    const dir = v3(st.dir).normalize();
    const dist = this.fitDistance(st.span);
    const toTarget = v3(st.target);
    const toSph = new THREE.Spherical().setFromVector3(dir.multiplyScalar(dist));
    toSph.phi = THREE.MathUtils.clamp(toSph.phi, 0.04, Math.PI - 0.04);

    const fromTarget = this.controls.target.clone();
    const fromSph = new THREE.Spherical().setFromVector3(this.camera.position.clone().sub(fromTarget));
    // Shortest way around.
    let dTheta = toSph.theta - fromSph.theta;
    while (dTheta > Math.PI) dTheta -= Math.PI * 2;
    while (dTheta < -Math.PI) dTheta += Math.PI * 2;
    toSph.theta = fromSph.theta + dTheta;

    const fromClip = { n: this.plane.normal.clone(), c: this.plane.constant };
    const toClip = this.clipTarget(st.clip);

    if (refade || dur === 0) {
      this.fade = dur === 0 ? 1 : 0;
      this.fadeStart = performance.now() + dur * 0.55;
    }
    this.setHighlights(st.highlight ?? []);
    this.tagGroup.visible = !!st.tags;
    this.buildAnnots(st);

    if (dur === 0) {
      this.controls.target.copy(toTarget);
      this.camera.position.copy(new THREE.Vector3().setFromSpherical(toSph).add(toTarget));
      this.plane.normal.copy(toClip.n);
      this.plane.constant = toClip.c;
      this.flight = null;
      this.controls.update();
      this.dirty = true;
      return;
    }
    // Drain any leftover orbit momentum so it can't nudge the camera after landing.
    this.controls.enableDamping = false;
    this.controls.update();
    this.controls.enableDamping = true;
    this.flight = { start: performance.now(), dur, fromTarget, toTarget, fromSph, toSph, fromClip, toClip };
  }

  private stepFlight(now: number) {
    const f = this.flight!;
    const t = Math.min(1, (now - f.start) / f.dur);
    const e = ease(t);

    const target = f.fromTarget.clone().lerp(f.toTarget, e);
    const sph = new THREE.Spherical(
      Math.exp(THREE.MathUtils.lerp(Math.log(f.fromSph.radius), Math.log(f.toSph.radius), e)),
      THREE.MathUtils.lerp(f.fromSph.phi, f.toSph.phi, e),
      THREE.MathUtils.lerp(f.fromSph.theta, f.toSph.theta, e),
    );
    this.controls.target.copy(target);
    this.camera.position.copy(new THREE.Vector3().setFromSpherical(sph).add(target));
    this.camera.lookAt(target);

    // Section plane: slide out along the old normal, then in along the new one.
    const P = this.params!;
    const same = f.fromClip.n.distanceTo(f.toClip.n) < 1e-6;
    if (same) {
      this.plane.normal.copy(f.toClip.n);
      this.plane.constant = THREE.MathUtils.lerp(f.fromClip.c, f.toClip.c, e);
    } else if (t < 0.5) {
      this.plane.normal.copy(f.fromClip.n);
      this.plane.constant = THREE.MathUtils.lerp(f.fromClip.c, this.farConstant(f.fromClip.n, P), ease(t * 2));
    } else {
      this.plane.normal.copy(f.toClip.n);
      this.plane.constant = THREE.MathUtils.lerp(this.farConstant(f.toClip.n, P), f.toClip.c, ease((t - 0.5) * 2));
    }

    if (t >= 1) this.flight = null;
  }

  // ─── HIGHLIGHTS & TAGS ──────────────────────────────────────

  private setHighlights(keys: string[]) {
    if (!this.model) return;
    const on = new Set(keys);
    this.highlights = on;
    this.paintBronzeHighlights();
    for (const [key, part] of this.model.parts) {
      const boss = key.startsWith("hole") ? `boss${key.slice(4)}` : key;
      const hi = on.has(key) || on.has(boss);
      part.mat.uniforms.uHi.value = hi ? 1 : 0;
      part.edgeMat.color.set(hi ? COLORS.maize : COLORS.edge);
      part.edgeMat.opacity = hi ? 0.95 : 0.85;
    }
    for (const [key, h] of this.model.helixes) {
      const hi = on.has(key);
      h.mat.color.set(hi ? COLORS.maize : COLORS.edge);
      h.mat.opacity = hi ? 1 : 0.5;
    }
  }

  private clearTags() {
    for (const child of [...this.tagGroup.children]) {
      if (child instanceof CSS2DObject) child.element.remove();
      this.tagGroup.remove(child);
    }
  }

  private buildTags() {
    this.clearTags();
    const P = this.params!;
    for (const b of P.bosses) {
      const el = document.createElement("div");
      el.textContent = `B${b.n}`;
      Object.assign(el.style, {
        font: "700 10px/1 var(--font-plaque-mono), ui-monospace, monospace",
        color: "#00274C",
        background: COLORS.maize,
        borderRadius: "999px",
        padding: "3px 6px",
        letterSpacing: "0.04em",
        boxShadow: "0 0 0 2px rgba(0,39,76,0.85)",
      } satisfies Partial<CSSStyleDeclaration>);
      const obj = new CSS2DObject(el);
      obj.position.set(...bendPoint(P, b.x, b.y, -b.h - 0.28));
      this.tagGroup.add(obj);
    }
  }

  // ─── ANNOTATIONS ────────────────────────────────────────────

  private clearAnnots() {
    for (const child of [...this.annots.children]) {
      child.traverse((o) => {
        if (o instanceof CSS2DObject) o.element.remove();
      });
      this.annots.remove(child);
    }
    this.annotDisposables.forEach((d) => d.dispose());
    this.annotDisposables = [];
    this.annotMats = [];
    this.labelEls.clear();
    this.dimLabels = [];
  }

  private mat(color: string, opacity: number) {
    const m = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: opacity * this.fade,
      depthTest: false,
      depthWrite: false,
    });
    this.annotDisposables.push(m);
    this.annotMats.push({ mat: m, base: opacity });
    return m;
  }

  private rod(a: THREE.Vector3, b: THREE.Vector3, radius: number, m: THREE.Material) {
    const d = b.clone().sub(a);
    const len = d.length();
    if (len < 1e-6) return;
    const g = new THREE.CylinderGeometry(radius, radius, len, 8, 1, true);
    this.annotDisposables.push(g);
    const mesh = new THREE.Mesh(g, m);
    mesh.position.copy(a).addScaledVector(d, 0.5);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
    mesh.renderOrder = 10;
    this.annots.add(mesh);
  }

  private arrow(tip: THREE.Vector3, dir: THREE.Vector3, len: number, radius: number, m: THREE.Material) {
    const g = new THREE.ConeGeometry(radius, len, 14);
    this.annotDisposables.push(g);
    const mesh = new THREE.Mesh(g, m);
    const d = dir.clone().normalize();
    mesh.position.copy(tip).addScaledVector(d, -len / 2);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d);
    mesh.renderOrder = 11;
    this.annots.add(mesh);
  }

  private label(id: string, at: THREE.Vector3, muted: boolean, line?: [THREE.Vector3, THREE.Vector3]) {
    const wrap = document.createElement("div");
    const el = document.createElement("div");
    el.dataset.muted = muted ? "1" : "0";
    this.fillLabel(el, id);
    wrap.appendChild(el);
    if (line) this.dimLabels.push({ el, a: line[0], b: line[1] });
    const obj = new CSS2DObject(wrap);
    obj.position.copy(at);
    this.annots.add(obj);
    const list = this.labelEls.get(id) ?? [];
    list.push(el);
    this.labelEls.set(id, list);
  }

  private fillLabel(el: HTMLElement, id: string) {
    const info = this.labels[id];
    const muted = el.dataset.muted === "1";
    const accent = muted ? "#a8c9f0" : COLORS.maize;
    Object.assign(el.style, {
      font: "600 11px/1.25 var(--font-plaque-mono), ui-monospace, monospace",
      color: accent,
      background: "rgba(0, 22, 44, 0.9)",
      border: `1px solid ${muted ? "rgba(168,201,240,0.45)" : "rgba(255,203,5,0.75)"}`,
      borderRadius: "3px",
      padding: "3px 7px",
      whiteSpace: "nowrap",
      letterSpacing: "0.03em",
      opacity: String(this.fade),
    } satisfies Partial<CSSStyleDeclaration>);
    el.replaceChildren();
    const tag = document.createElement("span");
    tag.textContent = info?.tag ?? id;
    tag.style.opacity = "0.7";
    tag.style.marginRight = "6px";
    const val = document.createElement("span");
    val.textContent = info?.value ?? "— — —";
    val.style.color = info?.value ? accent : "rgba(255,255,255,0.45)";
    el.append(tag, val);
  }

  private buildAnnots(st: Station) {
    this.clearAnnots();
    const s = st.span;
    const thick = s * 0.0019;
    const thin = s * 0.0011;
    const arrowLen = s * 0.024;
    const arrowR = s * 0.0075;

    for (const a of st.annots) this.buildAnnot(a, s, thick, thin, arrowLen, arrowR);
    this.dirty = true;
  }

  private buildAnnot(a: Annot, s: number, thick: number, thin: number, arrowLen: number, arrowR: number) {
    switch (a.kind) {
      case "linear": {
        const color = a.muted ? COLORS.edge : COLORS.maize;
        const main = this.mat(color, a.muted ? 0.7 : 1);
        const ext = this.mat(color, a.muted ? 0.45 : 0.65);
        const A = v3(a.a);
        const B = v3(a.b);
        const off = a.offset ? v3(a.offset) : new THREE.Vector3();
        const pa = A.clone().add(off);
        const pb = B.clone().add(off);
        if (off.lengthSq() > 1e-8) {
          const od = off.clone().normalize();
          const gap = Math.min(s * 0.012, off.length() * 0.2);
          this.rod(A.clone().addScaledVector(od, gap), pa.clone().addScaledVector(od, s * 0.02), thin, ext);
          this.rod(B.clone().addScaledVector(od, gap), pb.clone().addScaledVector(od, s * 0.02), thin, ext);
        }
        const d = pb.clone().sub(pa);
        const len = d.length();
        const al = Math.min(arrowLen, len * 0.32);
        this.rod(pa, pb, a.muted ? thin : thick, main);
        if (len > 1e-6) {
          this.arrow(pa, d.clone().negate(), al, Math.min(arrowR, al * 0.32), main);
          this.arrow(pb, d, al, Math.min(arrowR, al * 0.32), main);
        }
        this.label(a.id, pa.clone().lerp(pb, 0.5), !!a.muted, [pa, pb]);
        break;
      }
      case "radius": {
        const main = this.mat(COLORS.maize, 1);
        const C = v3(a.center);
        const pts: THREE.Vector3[] = [];
        for (let i = 0; i <= 32; i++) {
          const t = a.a0 + ((a.a1 - a.a0) * i) / 32;
          pts.push(new THREE.Vector3(C.x + Math.cos(t) * a.r, C.y + Math.sin(t) * a.r, C.z));
        }
        const tube = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 48, thick * 1.6, 6, false);
        this.annotDisposables.push(tube);
        const tm = new THREE.Mesh(tube, main);
        tm.renderOrder = 10;
        this.annots.add(tm);
        const mid = (a.a0 + a.a1) / 2;
        const u = new THREE.Vector3(Math.cos(mid), Math.sin(mid), 0);
        const onArc = C.clone().addScaledVector(u, a.r);
        const out = onArc.clone().addScaledVector(u, s * 0.16);
        this.rod(C, out, thin, main);
        this.arrow(onArc, u.clone().negate(), arrowLen * 0.8, arrowR * 0.8, main);
        this.label(a.id, out.clone().addScaledVector(u, s * 0.06), false);
        break;
      }
      case "point": {
        const main = this.mat(COLORS.maize, 1);
        const at = v3(a.at);
        const dot = new THREE.SphereGeometry(s * 0.008, 12, 8);
        this.annotDisposables.push(dot);
        const dm = new THREE.Mesh(dot, main);
        dm.position.copy(at);
        dm.renderOrder = 11;
        this.annots.add(dm);
        const lead = a.lead ? v3(a.lead).multiplyScalar(s / 3) : new THREE.Vector3();
        const end = at.clone().add(lead);
        if (a.lead) this.rod(at, end, thin, main);
        this.label(a.id, end, false);
        break;
      }
      case "center": {
        const m = this.mat(COLORS.maize, 0.85);
        const C = v3(a.at);
        this.rod(C.clone().add(new THREE.Vector3(-a.r, 0, 0)), C.clone().add(new THREE.Vector3(a.r, 0, 0)), thin, m);
        this.rod(C.clone().add(new THREE.Vector3(0, -a.r, 0)), C.clone().add(new THREE.Vector3(0, a.r, 0)), thin, m);
        break;
      }
      case "guide": {
        const m = this.mat(COLORS.edge, 0.85);
        for (let i = 0; i < a.pts.length - 1; i++) this.rod(v3(a.pts[i]), v3(a.pts[i + 1]), thin * 1.2, m);
        break;
      }
      case "bar": {
        const min = v3(a.min);
        const max = v3(a.max);
        const size = max.clone().sub(min);
        const g = new THREE.BoxGeometry(size.x, size.y, size.z);
        this.annotDisposables.push(g);
        const m = new THREE.MeshBasicMaterial({
          color: "#cfe0f5",
          transparent: true,
          opacity: 0.22 * this.fade,
          depthWrite: false,
        });
        this.annotDisposables.push(m);
        this.annotMats.push({ mat: m, base: 0.22 });
        const mesh = new THREE.Mesh(g, m);
        mesh.position.copy(min).add(max).multiplyScalar(0.5);
        mesh.rotation.x = a.tilt ?? 0;
        mesh.renderOrder = 5;
        const eg = new THREE.EdgesGeometry(g);
        const em = new THREE.LineBasicMaterial({ color: "#e6f0ff", transparent: true, opacity: 0.9 * this.fade });
        this.annotDisposables.push(eg, em);
        this.annotMats.push({ mat: em, base: 0.9 });
        const edges = new THREE.LineSegments(eg, em);
        edges.position.copy(mesh.position);
        edges.rotation.x = mesh.rotation.x;
        this.annots.add(mesh, edges);
        break;
      }
    }
  }

  // ─── LOOP ───────────────────────────────────────────────────

  private placeDimLabels() {
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    const pa = new THREE.Vector3();
    const pb = new THREE.Vector3();
    for (const { el, a, b } of this.dimLabels) {
      pa.copy(a).project(this.camera);
      pb.copy(b).project(this.camera);
      let dx = ((pb.x - pa.x) * w) / 2;
      let dy = (-(pb.y - pa.y) * h) / 2;
      const len = Math.hypot(dx, dy);
      if (len < 1e-3) {
        dx = 1;
        dy = 0;
      } else {
        dx /= len;
        dy /= len;
      }
      // Perpendicular, preferring up, then right.
      let nx = -dy;
      let ny = dx;
      if (ny > 0.05 || (Math.abs(ny) <= 0.05 && nx < 0)) {
        nx = -nx;
        ny = -ny;
      }
      const dist = (Math.abs(nx) * el.offsetWidth) / 2 + (Math.abs(ny) * el.offsetHeight) / 2 + 5;
      el.style.transform = `translate(${(nx * dist).toFixed(1)}px, ${(ny * dist).toFixed(1)}px)`;
    }
  }

  private resize() {
    const w = this.host.clientWidth;
    const h = this.host.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, true);
    this.labelRenderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.dirty = true;
  }

  private loop = (now: number) => {
    this.raf = requestAnimationFrame(this.loop);
    if (this.flight) {
      this.stepFlight(now);
      this.dirty = true;
    } else if (this.controls.update()) {
      this.dirty = true;
    }

    if (this.fade < 1 && now >= this.fadeStart) {
      this.fade = Math.min(1, (now - this.fadeStart) / 380);
      for (const { mat, base } of this.annotMats) mat.opacity = base * this.fade;
      for (const els of this.labelEls.values()) for (const el of els) el.style.opacity = String(this.fade);
      this.dirty = true;
    }

    if (this.dirty) {
      this.dirty = false;
      this.renderer.render(this.scene, this.camera);
      this.placeDimLabels();
      this.labelRenderer.render(this.scene, this.camera);
    }
  };
}
