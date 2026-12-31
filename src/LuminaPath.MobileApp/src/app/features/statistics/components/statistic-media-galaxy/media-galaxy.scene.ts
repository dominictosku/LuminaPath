import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

import { KIND_COLORS, StatisticKind } from 'src/app/media/models/backlog-item.model';
import { GalaxyCluster, GalaxyEdge, GalaxyLayout, GalaxyStar } from '../../domain/media-galaxy.layout';

export type GalaxyHoverEvent = {
  star: GalaxyStar;
  x: number;
  y: number;
};

export type GalaxySceneCallbacks = {
  onHover: (event: GalaxyHoverEvent | null) => void;
  onSelect: (star: GalaxyStar | null) => void;
};

type StarObject = {
  star: GalaxyStar;
  group: THREE.Group;
  core: THREE.Mesh;
  coreMat: THREE.MeshBasicMaterial;
  halo: THREE.Sprite;
  haloMat: THREE.SpriteMaterial;
  ring?: THREE.Mesh;
  ringMat?: THREE.MeshBasicMaterial;
  baseScale: number;
  phase: number;
};

type CameraFlight = {
  fromPos: THREE.Vector3;
  toPos: THREE.Vector3;
  fromTarget: THREE.Vector3;
  toTarget: THREE.Vector3;
  startTime: number;
  durationMs: number;
};

const DEFAULT_CAMERA_POS = new THREE.Vector3(0, 21, 34);
const DEFAULT_TARGET = new THREE.Vector3(0, 0, 0);

const ARM_ANGLES: Record<StatisticKind, number> = {
  Games: 0.25,
  Anime: Math.PI * 0.5 + 0.25,
  Movies: Math.PI + 0.25,
  Series: Math.PI * 1.5 + 0.25,
};

/**
 * Self-contained Three.js renderer for the 3D Media Galaxy.
 * Manages WebGL setup, procedural glow textures, spiral-arm nebula dust,
 * interactive media stars, constellation filaments, smooth camera fly-to,
 * raycast picking, visibility pausing, and full GPU disposal.
 */
export class MediaGalaxyScene {
  private readonly callbacks: GalaxySceneCallbacks;
  private readonly reducedMotion =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  private container: HTMLElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private controls: OrbitControls | null = null;

  private glowTexture: THREE.CanvasTexture | null = null;
  private nebulaTexture: THREE.CanvasTexture | null = null;
  private sharedSphere: THREE.SphereGeometry | null = null;
  private sharedRing: THREE.RingGeometry | null = null;

  private galaxyGroup: THREE.Group | null = null;
  private starsGroup: THREE.Group | null = null;
  private edgesGroup: THREE.Group | null = null;
  private coreRing: THREE.Mesh | null = null;
  private selectionRing: THREE.Mesh | null = null;

  private starObjects = new Map<string, StarObject>();
  private pickableMeshes: THREE.Mesh[] = [];
  private baseEdgeLines: THREE.LineSegments | null = null;
  private highlightEdgeLines: THREE.LineSegments | null = null;
  private currentEdges: GalaxyEdge[] = [];

  private activeKind: StatisticKind | null = null;
  private hoveredKey: string | null = null;
  private selectedKey: string | null = null;
  private autoRotateEnabled = !this.reducedMotion;
  private paused = false;
  private disposed = false;

  private rafId: number | null = null;
  private flight: CameraFlight | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNdc = new THREE.Vector2();
  private pointerDownPos: { x: number; y: number } | null = null;
  private readonly clock = new THREE.Clock();

  private readonly onPointerDownBound = (event: PointerEvent) => this.handlePointerDown(event);
  private readonly onPointerMoveBound = (event: PointerEvent) => this.handlePointerMove(event);
  private readonly onPointerUpBound = (event: PointerEvent) => this.handlePointerUp(event);
  private readonly onPointerLeaveBound = () => this.clearHover();
  private readonly onVisibilityChangeBound = () => this.syncLoop();

  constructor(callbacks: GalaxySceneCallbacks) {
    this.callbacks = callbacks;
  }

  /**
   * Initialize the WebGL renderer and ambient cosmos. Returns false if WebGL
   * cannot be created in this environment.
   */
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
    this.renderer.toneMappingExposure = 1.15;

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x040917, 0.0085);

    this.camera = new THREE.PerspectiveCamera(48, width / height, 0.1, 260);
    this.camera.position.copy(DEFAULT_CAMERA_POS);

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.enablePan = true;
    this.controls.minDistance = 4.5;
    this.controls.maxDistance = 68;
    this.controls.maxPolarAngle = Math.PI * 0.85;
    this.controls.autoRotate = this.autoRotateEnabled;
    this.controls.autoRotateSpeed = 0.45;
    this.controls.target.copy(DEFAULT_TARGET);
    this.controls.addEventListener('start', () => {
      this.flight = null;
    });

    this.glowTexture = createRadialTexture(128, [
      [0, 'rgba(255, 255, 255, 1)'],
      [0.2, 'rgba(255, 255, 255, 0.85)'],
      [0.48, 'rgba(255, 255, 255, 0.25)'],
      [1, 'rgba(255, 255, 255, 0)'],
    ]);
    this.nebulaTexture = createRadialTexture(128, [
      [0, 'rgba(255, 255, 255, 0.52)'],
      [0.35, 'rgba(255, 255, 255, 0.18)'],
      [0.72, 'rgba(255, 255, 255, 0.04)'],
      [1, 'rgba(255, 255, 255, 0)'],
    ]);
    this.sharedSphere = new THREE.SphereGeometry(1, 16, 16);
    this.sharedRing = new THREE.RingGeometry(1.45, 1.72, 32);

    this.galaxyGroup = new THREE.Group();
    this.starsGroup = new THREE.Group();
    this.edgesGroup = new THREE.Group();
    this.galaxyGroup.add(this.edgesGroup);
    this.galaxyGroup.add(this.starsGroup);
    this.scene.add(this.galaxyGroup);

    this.buildBackgroundStarfield();
    this.buildGalacticCore();
    this.buildSpiralNebula();
    this.buildSelectionRing();

    canvas.addEventListener('pointerdown', this.onPointerDownBound);
    canvas.addEventListener('pointermove', this.onPointerMoveBound);
    canvas.addEventListener('pointerup', this.onPointerUpBound);
    canvas.addEventListener('pointerleave', this.onPointerLeaveBound);
    document.addEventListener('visibilitychange', this.onVisibilityChangeBound);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.handleResize());
      this.resizeObserver.observe(container);
    }

    this.syncLoop();
    return true;
  }

  /** Replace the interactive media stars and constellation edges. */
  setLayout(layout: GalaxyLayout): void {
    if (!this.starsGroup || !this.edgesGroup || !this.sharedSphere || !this.glowTexture) return;

    this.clearDynamicObjects();
    this.currentEdges = layout.edges;

    for (let i = 0; i < layout.stars.length; i++) {
      const star = layout.stars[i];
      const baseColor = new THREE.Color(star.color);
      const hotCoreColor = baseColor.clone().lerp(new THREE.Color('#ffffff'), star.featured ? 0.65 : 0.45);

      const group = new THREE.Group();
      group.position.set(star.position.x, star.position.y, star.position.z);

      const coreMat = new THREE.MeshBasicMaterial({
        color: hotCoreColor,
        transparent: true,
        opacity: 0.96,
      });
      const core = new THREE.Mesh(this.sharedSphere, coreMat);
      const coreScale = star.radius * 0.56;
      core.scale.setScalar(coreScale);
      core.userData['starKey'] = star.key;
      group.add(core);

      const haloMat = new THREE.SpriteMaterial({
        map: this.glowTexture,
        color: baseColor,
        transparent: true,
        opacity: 0.55 + star.luminosity * 0.38,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const halo = new THREE.Sprite(haloMat);
      halo.scale.setScalar(star.radius * 4.4);
      group.add(halo);

      let ring: THREE.Mesh | undefined;
      let ringMat: THREE.MeshBasicMaterial | undefined;
      if (star.featured && this.sharedRing) {
        ringMat = new THREE.MeshBasicMaterial({
          color: hotCoreColor,
          transparent: true,
          opacity: 0.45,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        });
        ring = new THREE.Mesh(this.sharedRing, ringMat);
        ring.scale.setScalar(coreScale);
        ring.rotation.x = Math.PI * 0.42;
        ring.rotation.y = (i % 7) * 0.4;
        group.add(ring);
      }

      this.starsGroup.add(group);
      this.pickableMeshes.push(core);
      this.starObjects.set(star.key, {
        star,
        group,
        core,
        coreMat,
        halo,
        haloMat,
        ring,
        ringMat,
        baseScale: 1,
        phase: (i * 1.37) % (Math.PI * 2),
      });
    }

    this.buildConstellationLines(layout.edges);

    // Clear stale selection if it no longer exists in the new layout.
    if (this.selectedKey && !this.starObjects.has(this.selectedKey)) {
      this.selectedKey = null;
      this.updateSelectionRing();
    }

    this.applyVisualEmphasis();
    this.renderSingleFrame();
  }

  /** Highlight a single media kind (or null for all). */
  setActiveKind(kind: StatisticKind | null): void {
    this.activeKind = kind;
    this.applyVisualEmphasis();
    this.renderSingleFrame();
  }

  /** Select a star programmatically and smoothly fly the camera toward it. */
  focusStar(starKey: string | null): void {
    this.selectedKey = starKey && this.starObjects.has(starKey) ? starKey : null;
    this.updateSelectionRing();
    this.applyVisualEmphasis();

    if (!this.selectedKey) return;
    const obj = this.starObjects.get(this.selectedKey);
    if (!obj) return;

    const target = new THREE.Vector3(
      obj.star.position.x,
      obj.star.position.y,
      obj.star.position.z,
    );
    // Offset slightly outward from the galactic center so the star sits cleanly
    // in front of the glowing core.
    const radial = target.clone().setY(0);
    if (radial.lengthSq() < 0.01) radial.set(0, 0, 1);
    radial.normalize();
    const destination = target
      .clone()
      .addScaledVector(radial, 7.5)
      .add(new THREE.Vector3(0, 3.2, 0));

    this.flyTo(destination, target, 650);
  }

  /** Smoothly orbit the camera to frame a media cluster. */
  focusCluster(cluster: GalaxyCluster): void {
    const target = new THREE.Vector3(cluster.center.x, cluster.center.y, cluster.center.z);
    const outward = target.clone().setY(0);
    if (outward.lengthSq() < 0.01) outward.set(0, 0, 1);
    outward.normalize();
    const destination = target
      .clone()
      .addScaledVector(outward, 15.5)
      .add(new THREE.Vector3(0, 10.5, 0));
    this.flyTo(destination, target, 720);
  }

  /** Return camera to the full galaxy overview. */
  resetView(): void {
    this.selectedKey = null;
    this.updateSelectionRing();
    this.applyVisualEmphasis();
    this.flyTo(DEFAULT_CAMERA_POS.clone(), DEFAULT_TARGET.clone(), 700);
  }

  setAutoRotate(enabled: boolean): void {
    this.autoRotateEnabled = enabled && !this.reducedMotion;
    if (this.controls) {
      this.controls.autoRotate = this.autoRotateEnabled && !this.selectedKey;
    }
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
      this.canvas.removeEventListener('pointerdown', this.onPointerDownBound);
      this.canvas.removeEventListener('pointermove', this.onPointerMoveBound);
      this.canvas.removeEventListener('pointerup', this.onPointerUpBound);
      this.canvas.removeEventListener('pointerleave', this.onPointerLeaveBound);
    }
    document.removeEventListener('visibilitychange', this.onVisibilityChangeBound);

    this.clearDynamicObjects();
    this.controls?.dispose();

    this.scene?.traverse((object) => {
      if (object instanceof THREE.Mesh || object instanceof THREE.Points || object instanceof THREE.LineSegments) {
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
    this.nebulaTexture?.dispose();
    this.sharedSphere?.dispose();
    this.sharedRing?.dispose();
    this.renderer?.dispose();

    this.renderer = null;
    this.scene = null;
    this.camera = null;
    this.controls = null;
  }

  // ─── Scene Builders ────────────────────────────────────────────────────────

  private buildBackgroundStarfield(): void {
    if (!this.scene || !this.glowTexture) return;
    const count = 1500;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const palette = [
      new THREE.Color('#dbeafe'),
      new THREE.Color('#c7d2fe'),
      new THREE.Color('#bae6fd'),
      new THREE.Color('#fef3c7'),
      new THREE.Color('#e9d5ff'),
    ];

    let seed = 4219;
    const rand = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    for (let i = 0; i < count; i++) {
      const r = 58 + rand() * 82;
      const theta = rand() * Math.PI * 2;
      const phi = Math.acos(2 * rand() - 1);
      positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = r * Math.cos(phi);
      positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);

      const color = palette[Math.floor(rand() * palette.length)];
      const brightness = 0.55 + rand() * 0.45;
      colors[i * 3] = color.r * brightness;
      colors[i * 3 + 1] = color.g * brightness;
      colors[i * 3 + 2] = color.b * brightness;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const material = new THREE.PointsMaterial({
      size: 0.72,
      map: this.glowTexture,
      vertexColors: true,
      transparent: true,
      opacity: 0.78,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.scene.add(new THREE.Points(geometry, material));
  }

  private buildGalacticCore(): void {
    if (!this.galaxyGroup || !this.glowTexture || !this.nebulaTexture) return;

    const innerGlow = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.glowTexture,
        color: new THREE.Color('#e0f2fe'),
        transparent: true,
        opacity: 0.9,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    innerGlow.scale.setScalar(5.8);
    this.galaxyGroup.add(innerGlow);

    const outerMist = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.nebulaTexture,
        color: new THREE.Color('#3b82f6'),
        transparent: true,
        opacity: 0.45,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    outerMist.scale.setScalar(15);
    this.galaxyGroup.add(outerMist);

    const ringGeometry = new THREE.RingGeometry(3.4, 3.55, 64);
    const ringMaterial = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#60a5fa'),
      transparent: true,
      opacity: 0.22,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.coreRing = new THREE.Mesh(ringGeometry, ringMaterial);
    this.coreRing.rotation.x = Math.PI * 0.5;
    this.galaxyGroup.add(this.coreRing);
  }

  private buildSpiralNebula(): void {
    if (!this.galaxyGroup || !this.nebulaTexture) return;
    const kinds: StatisticKind[] = ['Games', 'Anime', 'Movies', 'Series'];
    let seed = 9001;
    const rand = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    const dustPerArm = 55;
    const positions = new Float32Array(kinds.length * dustPerArm * 3);
    const colors = new Float32Array(kinds.length * dustPerArm * 3);
    let idx = 0;

    for (const kind of kinds) {
      const baseAngle = ARM_ANGLES[kind];
      const baseColor = new THREE.Color(KIND_COLORS[kind]);

      for (let i = 0; i < dustPerArm; i++) {
        const t = i / dustPerArm;
        const radius = 3.8 + t * 23.5 + (rand() - 0.5) * 3.5;
        const angle = baseAngle + t * 1.35 + (rand() - 0.5) * (0.4 + t * 0.45);
        const y = (rand() - 0.5) * (2.5 + t * 2.2);

        positions[idx * 3] = Math.cos(angle) * radius;
        positions[idx * 3 + 1] = y;
        positions[idx * 3 + 2] = Math.sin(angle) * radius;

        const fade = (1 - t * 0.55) * (0.5 + rand() * 0.5);
        colors[idx * 3] = baseColor.r * fade;
        colors[idx * 3 + 1] = baseColor.g * fade;
        colors[idx * 3 + 2] = baseColor.b * fade;
        idx++;
      }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const material = new THREE.PointsMaterial({
      size: 4.8,
      map: this.nebulaTexture,
      vertexColors: true,
      transparent: true,
      opacity: 0.24,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.galaxyGroup.add(new THREE.Points(geometry, material));
  }

  private buildSelectionRing(): void {
    if (!this.galaxyGroup) return;
    const geometry = new THREE.RingGeometry(0.88, 1.04, 48);
    const material = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#ffffff'),
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.selectionRing = new THREE.Mesh(geometry, material);
    this.selectionRing.visible = false;
    this.galaxyGroup.add(this.selectionRing);
  }

  private buildConstellationLines(edges: readonly GalaxyEdge[]): void {
    if (!this.edgesGroup || !edges.length) return;

    const positions = new Float32Array(edges.length * 6);
    const colors = new Float32Array(edges.length * 6);
    const color = new THREE.Color();

    edges.forEach((edge, index) => {
      const offset = index * 6;
      positions[offset] = edge.from.x;
      positions[offset + 1] = edge.from.y;
      positions[offset + 2] = edge.from.z;
      positions[offset + 3] = edge.to.x;
      positions[offset + 4] = edge.to.y;
      positions[offset + 5] = edge.to.z;

      color.set(edge.color);
      colors[offset] = color.r;
      colors[offset + 1] = color.g;
      colors[offset + 2] = color.b;
      colors[offset + 3] = color.r;
      colors[offset + 4] = color.g;
      colors[offset + 5] = color.b;
    });

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const material = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.22,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.baseEdgeLines = new THREE.LineSegments(geometry, material);
    this.edgesGroup.add(this.baseEdgeLines);
  }

  private rebuildHighlightEdges(): void {
    if (!this.edgesGroup) return;
    if (this.highlightEdgeLines) {
      this.edgesGroup.remove(this.highlightEdgeLines);
      this.highlightEdgeLines.geometry.dispose();
      (this.highlightEdgeLines.material as THREE.Material).dispose();
      this.highlightEdgeLines = null;
    }

    const focusKey = this.selectedKey ?? this.hoveredKey;
    const focusKind = this.activeKind;
    const matching = this.currentEdges.filter((edge) => {
      if (focusKey) return edge.fromKey === focusKey || edge.toKey === focusKey;
      if (focusKind) return edge.kind === focusKind;
      return false;
    });

    if (!matching.length) return;

    const positions = new Float32Array(matching.length * 6);
    const colors = new Float32Array(matching.length * 6);
    const color = new THREE.Color();

    matching.forEach((edge, index) => {
      const offset = index * 6;
      positions[offset] = edge.from.x;
      positions[offset + 1] = edge.from.y;
      positions[offset + 2] = edge.from.z;
      positions[offset + 3] = edge.to.x;
      positions[offset + 4] = edge.to.y;
      positions[offset + 5] = edge.to.z;

      color.set(edge.color).lerp(new THREE.Color('#ffffff'), 0.45);
      colors[offset] = color.r;
      colors[offset + 1] = color.g;
      colors[offset + 2] = color.b;
      colors[offset + 3] = color.r;
      colors[offset + 4] = color.g;
      colors[offset + 5] = color.b;
    });

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const material = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: focusKey ? 0.68 : 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    this.highlightEdgeLines = new THREE.LineSegments(geometry, material);
    this.edgesGroup.add(this.highlightEdgeLines);
  }

  private clearDynamicObjects(): void {
    for (const obj of this.starObjects.values()) {
      this.starsGroup?.remove(obj.group);
      obj.coreMat.dispose();
      obj.haloMat.dispose();
      obj.ringMat?.dispose();
    }
    this.starObjects.clear();
    this.pickableMeshes = [];

    if (this.baseEdgeLines) {
      this.edgesGroup?.remove(this.baseEdgeLines);
      this.baseEdgeLines.geometry.dispose();
      (this.baseEdgeLines.material as THREE.Material).dispose();
      this.baseEdgeLines = null;
    }
    if (this.highlightEdgeLines) {
      this.edgesGroup?.remove(this.highlightEdgeLines);
      this.highlightEdgeLines.geometry.dispose();
      (this.highlightEdgeLines.material as THREE.Material).dispose();
      this.highlightEdgeLines = null;
    }
  }

  private applyVisualEmphasis(): void {
    const kind = this.activeKind;
    for (const [key, obj] of this.starObjects) {
      const matchesKind = !kind || obj.star.item.kind === kind;
      const isSelected = key === this.selectedKey;
      const isHovered = key === this.hoveredKey;

      obj.baseScale = isSelected ? 1.4 : isHovered ? 1.26 : matchesKind ? 1 : 0.72;
      obj.coreMat.opacity = matchesKind || isSelected ? 0.96 : 0.2;
      obj.haloMat.opacity = isSelected
        ? 1
        : isHovered
          ? 0.95
          : matchesKind
            ? 0.55 + obj.star.luminosity * 0.38
            : 0.1;
      if (obj.ringMat) {
        obj.ringMat.opacity = matchesKind || isSelected ? 0.5 : 0.08;
      }
    }

    if (this.baseEdgeLines) {
      (this.baseEdgeLines.material as THREE.LineBasicMaterial).opacity = kind ? 0.08 : 0.22;
    }
    if (this.controls) {
      this.controls.autoRotate = this.autoRotateEnabled && !this.selectedKey;
    }
    this.rebuildHighlightEdges();
  }

  private updateSelectionRing(): void {
    if (!this.selectionRing) return;
    if (!this.selectedKey) {
      this.selectionRing.visible = false;
      return;
    }
    const obj = this.starObjects.get(this.selectedKey);
    if (!obj) {
      this.selectionRing.visible = false;
      return;
    }
    this.selectionRing.visible = true;
    this.selectionRing.position.copy(obj.group.position);
    const scale = obj.star.radius * 1.45;
    this.selectionRing.scale.setScalar(scale);
    (this.selectionRing.material as THREE.MeshBasicMaterial).color.set(obj.star.color);
  }

  // ─── Interaction & Camera Flight ───────────────────────────────────────────

  private flyTo(toPos: THREE.Vector3, toTarget: THREE.Vector3, durationMs: number): void {
    if (!this.camera || !this.controls) return;
    if (this.reducedMotion) {
      this.camera.position.copy(toPos);
      this.controls.target.copy(toTarget);
      this.controls.update();
      this.renderSingleFrame();
      return;
    }
    this.flight = {
      fromPos: this.camera.position.clone(),
      toPos,
      fromTarget: this.controls.target.clone(),
      toTarget,
      startTime: performance.now(),
      durationMs,
    };
  }

  private handlePointerDown(event: PointerEvent): void {
    this.pointerDownPos = { x: event.clientX, y: event.clientY };
  }

  private handlePointerMove(event: PointerEvent): void {
    if (!this.canvas || !this.camera) return;
    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    this.pointerNdc.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;

    const hit = this.pickStar();
    const nextKey = hit?.key ?? null;
    if (nextKey !== this.hoveredKey) {
      this.hoveredKey = nextKey;
      this.canvas.style.cursor = nextKey ? 'pointer' : 'grab';
      this.applyVisualEmphasis();
    }

    if (hit) {
      this.callbacks.onHover({
        star: hit,
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
      });
    } else {
      this.callbacks.onHover(null);
    }
  }

  private handlePointerUp(event: PointerEvent): void {
    if (!this.pointerDownPos || !this.canvas) return;
    const dx = event.clientX - this.pointerDownPos.x;
    const dy = event.clientY - this.pointerDownPos.y;
    this.pointerDownPos = null;

    // Ignore drags (camera orbits).
    if (dx * dx + dy * dy > 36) return;

    const rect = this.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    this.pointerNdc.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    this.pointerNdc.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;

    const hit = this.pickStar();
    if (hit) {
      this.focusStar(hit.key);
      this.callbacks.onSelect(hit);
    } else if (this.selectedKey) {
      this.selectedKey = null;
      this.updateSelectionRing();
      this.applyVisualEmphasis();
      this.callbacks.onSelect(null);
    }
  }

  private clearHover(): void {
    if (this.hoveredKey) {
      this.hoveredKey = null;
      if (this.canvas) this.canvas.style.cursor = 'grab';
      this.applyVisualEmphasis();
    }
    this.callbacks.onHover(null);
  }

  private pickStar(): GalaxyStar | null {
    if (!this.camera || !this.pickableMeshes.length) return null;
    this.raycaster.setFromCamera(this.pointerNdc, this.camera);
    const hits = this.raycaster.intersectObjects(this.pickableMeshes, false);
    for (const hit of hits) {
      const key = hit.object.userData['starKey'] as string | undefined;
      if (!key) continue;
      const obj = this.starObjects.get(key);
      if (!obj) continue;
      if (this.activeKind && obj.star.item.kind !== this.activeKind) continue;
      return obj.star;
    }
    return null;
  }

  // ─── Render Loop & Resize ──────────────────────────────────────────────────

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

    const elapsed = this.clock.getElapsedTime();

    if (this.flight && this.camera && this.controls) {
      const raw = (performance.now() - this.flight.startTime) / this.flight.durationMs;
      const t = Math.min(1, Math.max(0, raw));
      const eased = 1 - Math.pow(1 - t, 3);
      this.camera.position.lerpVectors(this.flight.fromPos, this.flight.toPos, eased);
      this.controls.target.lerpVectors(this.flight.fromTarget, this.flight.toTarget, eased);
      if (t >= 1) this.flight = null;
    }

    if (!this.reducedMotion) {
      if (this.coreRing) {
        this.coreRing.rotation.z = elapsed * 0.14;
      }
      for (const obj of this.starObjects.values()) {
        const pulse = 1 + Math.sin(elapsed * 1.9 + obj.phase) * 0.055;
        obj.group.scale.setScalar(obj.baseScale * pulse);
        if (obj.ring) {
          obj.ring.rotation.z = elapsed * 0.55 + obj.phase;
        }
      }
      if (this.selectionRing && this.selectionRing.visible && this.camera) {
        this.selectionRing.quaternion.copy(this.camera.quaternion);
        const pulse = 1 + Math.sin(elapsed * 3.2) * 0.08;
        const selected = this.selectedKey ? this.starObjects.get(this.selectedKey) : null;
        if (selected) {
          this.selectionRing.scale.setScalar(selected.star.radius * 1.5 * pulse);
        }
      }
    } else if (this.selectionRing && this.selectionRing.visible && this.camera) {
      this.selectionRing.quaternion.copy(this.camera.quaternion);
    }

    this.controls?.update();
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
