import * as THREE from 'three';

import {
  JOURNEY_PATH_LENGTH,
  sampleJourneyPath,
  sampleJourneyTangent,
} from '../../domain/journey-timeline.builder';
import { JourneyPathData, PositionedMilestone } from '../../models/journey.model';

export type JourneyHoverEvent = {
  milestone: PositionedMilestone;
  x: number;
  y: number;
};

export type JourneySceneCallbacks = {
  onHover: (event: JourneyHoverEvent | null) => void;
  onSelect: (milestone: PositionedMilestone | null) => void;
  onProgressChange: (progress: number) => void;
};

type BeaconObject = {
  milestone: PositionedMilestone;
  group: THREE.Group;
  core: THREE.Mesh;
  coreMat: THREE.MeshBasicMaterial;
  halo: THREE.Sprite;
  haloMat: THREE.SpriteMaterial;
  ring?: THREE.Mesh;
  ringMat?: THREE.MeshBasicMaterial;
  tether: THREE.Line;
  tetherMat: THREE.LineBasicMaterial;
  baseScale: number;
  baseY: number;
  phase: number;
};

type MoteParticle = {
  t: number;
  speed: number;
  lateral: number;
  height: number;
};

const RIBBON_SEGMENTS = 180;
const RIBBON_HALF_WIDTH = 1.45;
const MOTE_COUNT = 260;

/**
 * Self-contained Three.js renderer for the LuminaPath Living Timeline.
 * Renders a luminous winding ribbon through a starry void, a "Today" portal
 * separating past milestones from the future horizon, flowing light motes,
 * and interactive raycast-pickable milestone beacons.
 */
export class JourneyPathScene {
  private readonly callbacks: JourneySceneCallbacks;
  private readonly reducedMotion =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  private container: HTMLElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;

  private glowTexture: THREE.CanvasTexture | null = null;
  private sharedSphere: THREE.SphereGeometry | null = null;
  private sharedCrystal: THREE.OctahedronGeometry | null = null;
  private sharedRing: THREE.RingGeometry | null = null;

  private dynamicGroup: THREE.Group | null = null;
  private ribbonMesh: THREE.Mesh | null = null;
  private ribbonRails: THREE.Line[] = [];
  private nowPortalGroup: THREE.Group | null = null;
  private nowPortalRing: THREE.Mesh | null = null;
  private selectionRing: THREE.Mesh | null = null;

  private motesPoints: THREE.Points | null = null;
  private motesData: MoteParticle[] = [];
  private motePositions: Float32Array | null = null;

  private beacons = new Map<string, BeaconObject>();
  private pickableMeshes: THREE.Mesh[] = [];

  private currentProgress = 0.5;
  private targetProgress = 0.5;
  private lastReportedProgress = 0.5;
  private yawOffset = 0;
  private targetYawOffset = 0;

  private hoveredId: string | null = null;
  private selectedId: string | null = null;
  private autoGlide = false;
  private paused = false;
  private disposed = false;

  private rafId: number | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNdc = new THREE.Vector2();
  private readonly clock = new THREE.Clock();
  private readonly lookAtCurrent = new THREE.Vector3(0, 1.5, -20);
  private readonly lookAtTarget = new THREE.Vector3(0, 1.5, -20);

  private pointerDown: { x: number; y: number; lastX: number; lastY: number } | null = null;
  private pointerDragged = false;

  private readonly onWheelBound = (event: WheelEvent) => this.handleWheel(event);
  private readonly onPointerDownBound = (event: PointerEvent) => this.handlePointerDown(event);
  private readonly onPointerMoveBound = (event: PointerEvent) => this.handlePointerMove(event);
  private readonly onPointerUpBound = (event: PointerEvent) => this.handlePointerUp(event);
  private readonly onPointerLeaveBound = () => this.handlePointerLeave();
  private readonly onVisibilityChangeBound = () => this.syncLoop();

  constructor(callbacks: JourneySceneCallbacks) {
    this.callbacks = callbacks;
  }

  init(canvas: HTMLCanvasElement, container: HTMLElement): boolean {
    this.canvas = canvas;
    this.container = container;

    const width = Math.max(container.clientWidth, 320);
    const height = Math.max(container.clientHeight, 320);

    try {
      this.renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance',
      });
    } catch {
      return false;
    }

    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height, false);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.18;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x040818, 0.0155);

    this.camera = new THREE.PerspectiveCamera(56, width / height, 0.1, 220);

    this.glowTexture = createRadialTexture(128, [
      [0, 'rgba(255, 255, 255, 1)'],
      [0.22, 'rgba(255, 255, 255, 0.82)'],
      [0.52, 'rgba(255, 255, 255, 0.22)'],
      [1, 'rgba(255, 255, 255, 0)'],
    ]);
    this.sharedSphere = new THREE.SphereGeometry(1, 16, 16);
    this.sharedCrystal = new THREE.OctahedronGeometry(1.15, 0);
    this.sharedRing = new THREE.RingGeometry(1.45, 1.7, 32);

    this.dynamicGroup = new THREE.Group();
    this.scene.add(this.dynamicGroup);

    this.buildStarfield();
    this.buildHorizonGlow();
    this.buildFlowingMotes();
    this.buildSelectionRing();

    canvas.addEventListener('wheel', this.onWheelBound, { passive: false });
    canvas.addEventListener('pointerdown', this.onPointerDownBound);
    canvas.addEventListener('pointermove', this.onPointerMoveBound);
    canvas.addEventListener('pointerup', this.onPointerUpBound);
    canvas.addEventListener('pointerleave', this.onPointerLeaveBound);
    document.addEventListener('visibilitychange', this.onVisibilityChangeBound);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.handleResize());
      this.resizeObserver.observe(container);
    }

    this.updateCameraImmediate(this.currentProgress);
    this.syncLoop();
    return true;
  }

  /** Rebuild the luminous ribbon coloring, Today portal, and milestone beacons. */
  setPathData(data: JourneyPathData, jumpToNow = false): void {
    if (!this.dynamicGroup || !this.glowTexture || !this.sharedSphere || !this.sharedCrystal) return;

    this.clearDynamicPath();
    this.buildLuminousRibbon(data.nowT);
    this.buildNowPortal(data.nowT);
    this.buildMilestones(data.milestones);

    if (jumpToNow) {
      this.currentProgress = Math.max(0, data.nowT - 0.055);
      this.targetProgress = this.currentProgress;
      this.lastReportedProgress = this.currentProgress;
      this.updateCameraImmediate(this.currentProgress);
      this.callbacks.onProgressChange(this.currentProgress);
    }

    if (this.selectedId && !this.beacons.has(this.selectedId)) {
      this.selectedId = null;
      this.updateSelectionRing();
    }

    this.applyEmphasis();
    this.renderSingleFrame();
  }

  /** Smoothly glide the camera to a normalized position t in [0, 1]. */
  setProgress(t: number, immediate = false): void {
    const clamped = Math.max(0, Math.min(1, t));
    this.targetProgress = clamped;
    if (immediate || this.reducedMotion) {
      this.currentProgress = clamped;
      this.updateCameraImmediate(clamped);
      this.renderSingleFrame();
    }
  }

  /** Focus a specific milestone beacon and glide camera cleanly in front of it. */
  focusMilestone(id: string | null): void {
    this.selectedId = id && this.beacons.has(id) ? id : null;
    this.updateSelectionRing();
    this.applyEmphasis();

    if (!this.selectedId) return;
    const beacon = this.beacons.get(this.selectedId);
    if (!beacon) return;

    this.autoGlide = false;
    this.targetProgress = Math.max(0, beacon.milestone.t - 0.048);
    if (this.reducedMotion) {
      this.currentProgress = this.targetProgress;
      this.updateCameraImmediate(this.currentProgress);
      this.renderSingleFrame();
    }
  }

  setAutoGlide(enabled: boolean): void {
    this.autoGlide = enabled && !this.reducedMotion;
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    this.syncLoop();
  }

  dispose(): void {
    this.disposed = true;
    this.stopLoop();
    this.resizeObserver?.disconnect();
    this.resizeObserver = null;

    if (this.canvas) {
      this.canvas.removeEventListener('wheel', this.onWheelBound);
      this.canvas.removeEventListener('pointerdown', this.onPointerDownBound);
      this.canvas.removeEventListener('pointermove', this.onPointerMoveBound);
      this.canvas.removeEventListener('pointerup', this.onPointerUpBound);
      this.canvas.removeEventListener('pointerleave', this.onPointerLeaveBound);
    }
    document.removeEventListener('visibilitychange', this.onVisibilityChangeBound);

    this.clearDynamicPath();
    this.scene?.traverse((object) => {
      if (object instanceof THREE.Mesh || object instanceof THREE.Points || object instanceof THREE.Line) {
        object.geometry?.dispose();
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        for (const material of materials) {
          material?.dispose();
        }
      } else if (object instanceof THREE.Sprite) {
        object.material?.dispose();
      }
    });

    this.glowTexture?.dispose();
    this.sharedSphere?.dispose();
    this.sharedCrystal?.dispose();
    this.sharedRing?.dispose();
    this.renderer?.dispose();

    this.renderer = null;
    this.scene = null;
    this.camera = null;
  }

  // ─── Builders ──────────────────────────────────────────────────────────────

  private buildStarfield(): void {
    if (!this.scene || !this.glowTexture) return;
    const count = 1900;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const palette = [
      new THREE.Color('#e0f2fe'),
      new THREE.Color('#c7d2fe'),
      new THREE.Color('#fef3c7'),
      new THREE.Color('#ddd6fe'),
      new THREE.Color('#bae6fd'),
    ];

    let seed = 7331;
    const rand = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    for (let i = 0; i < count; i++) {
      positions[i * 3] = (rand() - 0.5) * 140;
      positions[i * 3 + 1] = -14 + rand() * 64;
      positions[i * 3 + 2] = 20 - rand() * (JOURNEY_PATH_LENGTH + 90);

      const c = palette[Math.floor(rand() * palette.length)];
      const bright = 0.5 + rand() * 0.5;
      colors[i * 3] = c.r * bright;
      colors[i * 3 + 1] = c.g * bright;
      colors[i * 3 + 2] = c.b * bright;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const material = new THREE.PointsMaterial({
      size: 0.78,
      map: this.glowTexture,
      vertexColors: true,
      transparent: true,
      opacity: 0.85,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.scene.add(new THREE.Points(geometry, material));
  }

  private buildHorizonGlow(): void {
    if (!this.scene || !this.glowTexture) return;
    const end = sampleJourneyPath(1);

    const sun = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.glowTexture,
        color: new THREE.Color('#f59e0b'),
        transparent: true,
        opacity: 0.36,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    sun.position.set(end.x, end.y + 7, end.z - 22);
    sun.scale.set(42, 26, 1);
    this.scene.add(sun);

    const halo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.glowTexture,
        color: new THREE.Color('#818cf8'),
        transparent: true,
        opacity: 0.25,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    halo.position.set(end.x, end.y + 11, end.z - 26);
    halo.scale.set(66, 38, 1);
    this.scene.add(halo);
  }

  private buildFlowingMotes(): void {
    if (!this.scene || !this.glowTexture) return;
    let seed = 1337;
    const rand = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    const positions = new Float32Array(MOTE_COUNT * 3);
    const colors = new Float32Array(MOTE_COUNT * 3);
    const color = new THREE.Color();

    this.motesData = [];
    for (let i = 0; i < MOTE_COUNT; i++) {
      const t = rand();
      const lateral = (rand() - 0.5) * 5.2;
      const height = 0.25 + rand() * 3.1;
      const speed = 0.008 + rand() * 0.016;
      this.motesData.push({ t, speed, lateral, height });

      const pt = sampleJourneyPath(t);
      positions[i * 3] = pt.x + lateral;
      positions[i * 3 + 1] = pt.y + height;
      positions[i * 3 + 2] = pt.z;

      color.set(t < 0.5 ? '#60a5fa' : '#fbbf24').lerp(new THREE.Color('#ffffff'), 0.35);
      colors[i * 3] = color.r;
      colors[i * 3 + 1] = color.g;
      colors[i * 3 + 2] = color.b;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    this.motePositions = positions;

    const material = new THREE.PointsMaterial({
      size: 0.42,
      map: this.glowTexture,
      vertexColors: true,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.motesPoints = new THREE.Points(geometry, material);
    this.scene.add(this.motesPoints);
  }

  private buildSelectionRing(): void {
    if (!this.scene) return;
    const geometry = new THREE.RingGeometry(0.92, 1.08, 48);
    const material = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#ffffff'),
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.selectionRing = new THREE.Mesh(geometry, material);
    this.selectionRing.visible = false;
    this.scene.add(this.selectionRing);
  }

  private buildLuminousRibbon(nowT: number): void {
    if (!this.dynamicGroup) return;

    const vertexCount = (RIBBON_SEGMENTS + 1) * 2;
    const positions = new Float32Array(vertexCount * 3);
    const colors = new Float32Array(vertexCount * 3);
    const indices: number[] = [];

    const leftRailPts: THREE.Vector3[] = [];
    const rightRailPts: THREE.Vector3[] = [];

    const pastColor = new THREE.Color('#3b82f6');
    const nowColor = new THREE.Color('#38bdf8');
    const futureColor = new THREE.Color('#f59e0b');
    const tempColor = new THREE.Color();

    for (let i = 0; i <= RIBBON_SEGMENTS; i++) {
      const t = i / RIBBON_SEGMENTS;
      const p = sampleJourneyPath(t);
      const tan = sampleJourneyTangent(t);

      const nx = -tan.z;
      const nz = tan.x;
      const nLen = Math.sqrt(nx * nx + nz * nz) || 1;
      const rx = (nx / nLen) * RIBBON_HALF_WIDTH;
      const rz = (nz / nLen) * RIBBON_HALF_WIDTH;

      const lx = p.x - rx;
      const lz = p.z - rz;
      const rxx = p.x + rx;
      const rzz = p.z + rz;

      leftRailPts.push(new THREE.Vector3(lx, p.y + 0.04, lz));
      rightRailPts.push(new THREE.Vector3(rxx, p.y + 0.04, rzz));

      const base = i * 6;
      positions[base] = lx;
      positions[base + 1] = p.y;
      positions[base + 2] = lz;
      positions[base + 3] = rxx;
      positions[base + 4] = p.y;
      positions[base + 5] = rzz;

      if (t <= nowT) {
        const local = nowT > 0 ? t / nowT : 0;
        tempColor.copy(pastColor).lerp(nowColor, local);
      } else {
        const local = nowT < 1 ? (t - nowT) / (1 - nowT) : 1;
        tempColor.copy(nowColor).lerp(futureColor, local);
      }

      colors[base] = tempColor.r;
      colors[base + 1] = tempColor.g;
      colors[base + 2] = tempColor.b;
      colors[base + 3] = tempColor.r;
      colors[base + 4] = tempColor.g;
      colors[base + 5] = tempColor.b;

      if (i < RIBBON_SEGMENTS) {
        const v0 = i * 2;
        const v1 = v0 + 1;
        const v2 = v0 + 2;
        const v3 = v0 + 3;
        indices.push(v0, v1, v2, v1, v3, v2);
      }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geometry.setIndex(indices);

    const material = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.28,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.ribbonMesh = new THREE.Mesh(geometry, material);
    this.dynamicGroup.add(this.ribbonMesh);

    const railMat = new THREE.LineBasicMaterial({
      color: new THREE.Color('#93c5fd'),
      transparent: true,
      opacity: 0.55,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const leftLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints(leftRailPts), railMat);
    const rightLine = new THREE.Line(new THREE.BufferGeometry().setFromPoints(rightRailPts), railMat.clone());
    this.ribbonRails = [leftLine, rightLine];
    this.dynamicGroup.add(leftLine, rightLine);
  }

  private buildNowPortal(nowT: number): void {
    if (!this.dynamicGroup || !this.glowTexture) return;
    const p = sampleJourneyPath(nowT);
    const tan = sampleJourneyTangent(nowT);

    const group = new THREE.Group();
    group.position.set(p.x, p.y + 1.65, p.z);
    group.lookAt(p.x + tan.x, p.y + 1.65 + tan.y, p.z + tan.z);

    const ring = new THREE.Mesh(
      new THREE.RingGeometry(1.85, 2.05, 64),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color('#7dd3fc'),
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    group.add(ring);

    const glow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.glowTexture,
        color: new THREE.Color('#38bdf8'),
        transparent: true,
        opacity: 0.45,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    glow.scale.setScalar(6.5);
    group.add(glow);

    this.nowPortalGroup = group;
    this.nowPortalRing = ring;
    this.dynamicGroup.add(group);
  }

  private buildMilestones(milestones: readonly PositionedMilestone[]): void {
    if (!this.dynamicGroup || !this.sharedSphere || !this.sharedCrystal || !this.glowTexture) return;

    milestones.forEach((milestone, index) => {
      const baseColor = new THREE.Color(milestone.color);
      const hotColor = baseColor.clone().lerp(new THREE.Color('#ffffff'), milestone.featured ? 0.58 : 0.4);

      const group = new THREE.Group();
      group.position.set(milestone.position.x, milestone.position.y, milestone.position.z);

      const geometry = milestone.category === 'achievement' || milestone.category === 'release'
        ? this.sharedCrystal!
        : this.sharedSphere!;
      const coreMat = new THREE.MeshBasicMaterial({
        color: hotColor,
        transparent: true,
        opacity: 0.96,
      });
      const core = new THREE.Mesh(geometry, coreMat);
      core.scale.setScalar(milestone.radius * 0.62);
      core.userData['milestoneId'] = milestone.id;
      group.add(core);

      const haloMat = new THREE.SpriteMaterial({
        map: this.glowTexture!,
        color: baseColor,
        transparent: true,
        opacity: milestone.featured ? 0.9 : 0.7,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const halo = new THREE.Sprite(haloMat);
      halo.scale.setScalar(milestone.radius * 5.2);
      group.add(halo);

      let ring: THREE.Mesh | undefined;
      let ringMat: THREE.MeshBasicMaterial | undefined;
      if (milestone.featured && this.sharedRing) {
        ringMat = new THREE.MeshBasicMaterial({
          color: hotColor,
          transparent: true,
          opacity: 0.48,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        ring = new THREE.Mesh(this.sharedRing, ringMat);
        ring.scale.setScalar(milestone.radius * 0.62);
        ring.rotation.x = Math.PI * 0.45;
        group.add(ring);
      }

      const tetherPts = [
        new THREE.Vector3(milestone.anchor.x, milestone.anchor.y + 0.05, milestone.anchor.z),
        new THREE.Vector3(milestone.position.x, milestone.position.y, milestone.position.z),
      ];
      const tetherMat = new THREE.LineBasicMaterial({
        color: baseColor,
        transparent: true,
        opacity: 0.34,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const tether = new THREE.Line(new THREE.BufferGeometry().setFromPoints(tetherPts), tetherMat);

      this.dynamicGroup!.add(tether, group);
      this.pickableMeshes.push(core);
      this.beacons.set(milestone.id, {
        milestone,
        group,
        core,
        coreMat,
        halo,
        haloMat,
        ring,
        ringMat,
        tether,
        tetherMat,
        baseScale: 1,
        baseY: milestone.position.y,
        phase: (index * 1.19) % (Math.PI * 2),
      });
    });
  }

  private clearDynamicPath(): void {
    for (const beacon of this.beacons.values()) {
      this.dynamicGroup?.remove(beacon.group, beacon.tether);
      beacon.coreMat.dispose();
      beacon.haloMat.dispose();
      beacon.ringMat?.dispose();
      beacon.tether.geometry.dispose();
      beacon.tetherMat.dispose();
    }
    this.beacons.clear();
    this.pickableMeshes = [];

    if (this.ribbonMesh) {
      this.dynamicGroup?.remove(this.ribbonMesh);
      this.ribbonMesh.geometry.dispose();
      (this.ribbonMesh.material as THREE.Material).dispose();
      this.ribbonMesh = null;
    }
    for (const rail of this.ribbonRails) {
      this.dynamicGroup?.remove(rail);
      rail.geometry.dispose();
      (rail.material as THREE.Material).dispose();
    }
    this.ribbonRails = [];

    if (this.nowPortalGroup) {
      this.dynamicGroup?.remove(this.nowPortalGroup);
      this.nowPortalGroup.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          child.geometry.dispose();
          (child.material as THREE.Material).dispose();
        } else if (child instanceof THREE.Sprite) {
          child.material.dispose();
        }
      });
      this.nowPortalGroup = null;
      this.nowPortalRing = null;
    }
  }

  private applyEmphasis(): void {
    for (const [id, beacon] of this.beacons) {
      const isSelected = id === this.selectedId;
      const isHovered = id === this.hoveredId;
      beacon.baseScale = isSelected ? 1.4 : isHovered ? 1.24 : 1;
      beacon.tetherMat.opacity = isSelected ? 0.85 : isHovered ? 0.65 : 0.34;
    }
  }

  private updateSelectionRing(): void {
    if (!this.selectionRing) return;
    if (!this.selectedId) {
      this.selectionRing.visible = false;
      return;
    }
    const beacon = this.beacons.get(this.selectedId);
    if (!beacon) {
      this.selectionRing.visible = false;
      return;
    }
    this.selectionRing.visible = true;
    this.selectionRing.position.copy(beacon.group.position);
    this.selectionRing.scale.setScalar(beacon.milestone.radius * 1.4);
    (this.selectionRing.material as THREE.MeshBasicMaterial).color.set(beacon.milestone.color);
  }

  // ─── Interaction ───────────────────────────────────────────────────────────

  private handleWheel(event: WheelEvent): void {
    event.preventDefault();
    this.autoGlide = false;
    const delta = event.deltaY * 0.00042;
    this.targetProgress = Math.max(0, Math.min(1, this.targetProgress + delta));
  }

  private handlePointerDown(event: PointerEvent): void {
    this.pointerDown = {
      x: event.clientX,
      y: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
    };
    this.pointerDragged = false;
  }

  private handlePointerMove(event: PointerEvent): void {
    if (!this.canvas || !this.camera) return;

    if (this.pointerDown) {
      const dx = event.clientX - this.pointerDown.lastX;
      const dy = event.clientY - this.pointerDown.lastY;
      this.pointerDown.lastX = event.clientX;
      this.pointerDown.lastY = event.clientY;

      const totalDx = event.clientX - this.pointerDown.x;
      const totalDy = event.clientY - this.pointerDown.y;
      if (totalDx * totalDx + totalDy * totalDy > 36) {
        this.pointerDragged = true;
        this.autoGlide = false;
      }

      if (this.pointerDragged) {
        // Vertical drag glides along the path; horizontal drag adds gentle look-around parallax.
        this.targetProgress = Math.max(0, Math.min(1, this.targetProgress - dy * 0.0014));
        this.targetYawOffset = Math.max(-0.5, Math.min(0.5, this.targetYawOffset - dx * 0.0022));
        this.callbacks.onHover(null);
        return;
      }
    }

    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    this.pointerNdc.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;

    const hit = this.pickBeacon();
    const nextId = hit?.id ?? null;
    if (nextId !== this.hoveredId) {
      this.hoveredId = nextId;
      this.canvas.style.cursor = nextId ? 'pointer' : 'grab';
      this.applyEmphasis();
    }

    if (hit) {
      this.callbacks.onHover({
        milestone: hit,
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
      });
    } else {
      this.callbacks.onHover(null);
    }
  }

  private handlePointerUp(event: PointerEvent): void {
    const wasDrag = this.pointerDragged;
    this.pointerDown = null;
    this.pointerDragged = false;
    this.targetYawOffset = 0;

    if (wasDrag || !this.canvas) return;

    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    this.pointerNdc.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;

    const hit = this.pickBeacon();
    if (hit) {
      this.focusMilestone(hit.id);
      this.callbacks.onSelect(hit);
    } else if (this.selectedId) {
      this.selectedId = null;
      this.updateSelectionRing();
      this.applyEmphasis();
      this.callbacks.onSelect(null);
    }
  }

  private handlePointerLeave(): void {
    this.pointerDown = null;
    this.pointerDragged = false;
    this.targetYawOffset = 0;
    if (this.hoveredId) {
      this.hoveredId = null;
      if (this.canvas) this.canvas.style.cursor = 'grab';
      this.applyEmphasis();
    }
    this.callbacks.onHover(null);
  }

  private pickBeacon(): PositionedMilestone | null {
    if (!this.camera || !this.pickableMeshes.length) return null;
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const hits = this.raycaster.intersectObjects(this.pickableMeshes, false);
    for (const hit of hits) {
      const id = hit.object.userData['milestoneId'] as string | undefined;
      if (!id) continue;
      const beacon = this.beacons.get(id);
      if (beacon) return beacon.milestone;
    }
    return null;
  }

  // ─── Camera & Animation Loop ───────────────────────────────────────────────

  private updateCameraImmediate(progress: number): void {
    if (!this.camera) return;
    const pos = sampleJourneyPath(progress);
    const ahead = sampleJourneyPath(Math.min(1, progress + 0.085));
    this.camera.position.set(pos.x, pos.y + 3.2, pos.z + 5.6);
    this.lookAtCurrent.set(ahead.x, ahead.y + 1.5, ahead.z);
    this.lookAtTarget.copy(this.lookAtCurrent);
    this.camera.lookAt(this.lookAtCurrent);
  }

  private handleResize(): void {
    if (!this.container || !this.renderer || !this.camera) return;
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
    this.renderSingleFrame();
  }

  private syncLoop(): void {
    const shouldRun = !this.disposed && !this.paused && !document.hidden;
    if (shouldRun && this.rafId === null) {
      this.clock.getDelta();
      this.animate();
    } else if (!shouldRun) {
      this.stopLoop();
    }
  }

  private stopLoop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private animate = (): void => {
    if (this.disposed || this.paused || document.hidden) {
      this.rafId = null;
      return;
    }
    this.rafId = requestAnimationFrame(this.animate);

    const delta = Math.min(this.clock.getDelta(), 0.05);
    const elapsed = this.clock.getElapsedTime();

    if (this.autoGlide && !this.selectedId) {
      this.targetProgress += delta * 0.015;
      if (this.targetProgress >= 0.99) {
        this.targetProgress = 0.99;
        this.autoGlide = false;
      }
    }

    // Smooth camera progress easing
    const progressLerp = this.reducedMotion ? 1 : 1 - Math.exp(-delta * 6.5);
    this.currentProgress += (this.targetProgress - this.currentProgress) * progressLerp;
    this.yawOffset += (this.targetYawOffset - this.yawOffset) * (1 - Math.exp(-delta * 7));

    if (Math.abs(this.currentProgress - this.lastReportedProgress) > 0.002) {
      this.lastReportedProgress = this.currentProgress;
      this.callbacks.onProgressChange(this.currentProgress);
    }

    if (this.camera) {
      const pos = sampleJourneyPath(this.currentProgress);
      const ahead = sampleJourneyPath(Math.min(1, this.currentProgress + 0.085));
      this.camera.position.set(pos.x, pos.y + 3.2, pos.z + 5.6);

      const selectedBeacon = this.selectedId ? this.beacons.get(this.selectedId) : null;
      if (selectedBeacon) {
        this.lookAtTarget.set(
          selectedBeacon.group.position.x,
          selectedBeacon.group.position.y,
          selectedBeacon.group.position.z,
        );
      } else {
        this.lookAtTarget.set(
          ahead.x + Math.sin(this.yawOffset) * 9,
          ahead.y + 1.5,
          ahead.z,
        );
      }

      const lookLerp = this.reducedMotion ? 1 : 1 - Math.exp(-delta * 6);
      this.lookAtCurrent.lerp(this.lookAtTarget, lookLerp);
      this.camera.lookAt(this.lookAtCurrent);
    }

    // Animate flowing light motes along the path
    if (!this.reducedMotion && this.motesPoints && this.motePositions) {
      for (let i = 0; i < this.motesData.length; i++) {
        const mote = this.motesData[i];
        mote.t = (mote.t + delta * mote.speed) % 1;
        const pt = sampleJourneyPath(mote.t);
        this.motePositions[i * 3] = pt.x + mote.lateral;
        this.motePositions[i * 3 + 1] = pt.y + mote.height + Math.sin(elapsed * 2 + i) * 0.12;
        this.motePositions[i * 3 + 2] = pt.z;
      }
      this.motesPoints.geometry.attributes['position'].needsUpdate = true;
    }

    // Animate beacons & Today portal
    if (!this.reducedMotion) {
      if (this.nowPortalRing) {
        this.nowPortalRing.rotation.z = elapsed * 0.35;
      }
      for (const beacon of this.beacons.values()) {
        const bob = Math.sin(elapsed * 1.8 + beacon.phase) * 0.16;
        beacon.group.position.y = beacon.baseY + bob;
        beacon.group.scale.setScalar(beacon.baseScale);
        beacon.core.rotation.y = elapsed * 0.65 + beacon.phase;
        if (beacon.ring) {
          beacon.ring.rotation.z = elapsed * 0.6 + beacon.phase;
        }
      }
    }

    if (this.selectionRing && this.selectionRing.visible && this.camera) {
      const selected = this.selectedId ? this.beacons.get(this.selectedId) : null;
      if (selected) {
        this.selectionRing.position.copy(selected.group.position);
      }
      this.selectionRing.quaternion.copy(this.camera.quaternion);
    }

    this.renderSingleFrame();
  };

  private renderSingleFrame(): void {
    if (!this.renderer || !this.scene || !this.camera) return;
    this.renderer.render(this.scene, this.camera);
  }
}

function createRadialTexture(
  size: number,
  stops: ReadonlyArray<[number, string]>,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const half = size / 2;
    const gradient = ctx.createRadialGradient(half, half, 0, half, half, half);
    for (const [offset, color] of stops) {
      gradient.addColorStop(offset, color);
    }
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
}
