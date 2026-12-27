import * as THREE from 'three';

import { AiOrbState, AiOrbVisualTargets, resolveOrbTargets } from './ai-orb.state';

const ORB_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uAmplitude;
  uniform float uPulse;

  varying vec3 vNormal;
  varying vec3 vViewPos;
  varying float vNoise;

  // Lightweight 3D trigonometric flow field for smooth organic liquid displacement.
  float flowNoise(vec3 p, float t) {
    float n1 = sin(p.x * 2.4 + t * 1.1) * cos(p.y * 2.1 - t * 0.9) * sin(p.z * 2.3 + t * 0.7);
    float n2 = cos(p.x * 4.2 - t * 1.4) * sin(p.y * 3.8 + t * 1.2) * cos(p.z * 4.0 - t * 1.0);
    return n1 * 0.65 + n2 * 0.35;
  }

  void main() {
    float disp = flowNoise(position, uTime) * (uAmplitude + uPulse * 0.12);
    vec3 displaced = position + normal * disp;
    vec4 mvPos = modelViewMatrix * vec4(displaced, 1.0);

    vNoise = disp;
    vNormal = normalize(normalMatrix * normal);
    vViewPos = -mvPos.xyz;

    gl_Position = projectionMatrix * mvPos;
  }
`;

const ORB_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uIntensity;
  uniform float uPulse;
  uniform vec3 uColorA;
  uniform vec3 uColorB;

  varying vec3 vNormal;
  varying vec3 vViewPos;
  varying float vNoise;

  void main() {
    vec3 viewDir = normalize(vViewPos);
    vec3 normal = normalize(vNormal);

    float fresnel = pow(1.0 - max(dot(viewDir, normal), 0.0), 2.2);
    float swirl = 0.5 + 0.5 * sin(normal.x * 4.5 + normal.y * 3.6 + uTime * 1.2 + vNoise * 7.0);
    vec3 baseColor = mix(uColorA, uColorB, swirl);

    // Hot luminous inner core + crisp iridescent Fresnel rim.
    float core = pow(max(dot(viewDir, normal), 0.0), 1.6);
    vec3 coreTint = mix(baseColor, vec3(0.95, 0.98, 1.0), 0.58);
    vec3 rimTint = mix(uColorB, vec3(1.0), 0.45);

    vec3 finalColor = baseColor * 0.65 + coreTint * core * 0.65 + rimTint * fresnel * (0.95 + uPulse * 0.5);
    finalColor *= (uIntensity + uPulse * 0.25);

    float alpha = clamp(0.76 + fresnel * 0.24, 0.0, 1.0);
    gl_FragColor = vec4(finalColor, alpha);
  }
`;

/**
 * Lightweight Three.js GLSL shader orb for the LuminaPath AI assistant.
 * Smoothly interpolates speed, turbulence, glow intensity, and colors as
 * the assistant moves between idle, thinking, tool-calling, streaming, and error.
 */
export class AiOrbScene {
  private readonly reducedMotion =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  private container: HTMLElement | null = null;
  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;

  private orbMesh: THREE.Mesh | null = null;
  private orbMaterial: THREE.ShaderMaterial | null = null;
  private ringMesh: THREE.Mesh | null = null;
  private ringMaterial: THREE.MeshBasicMaterial | null = null;
  private haloSprite: THREE.Sprite | null = null;
  private haloMaterial: THREE.SpriteMaterial | null = null;
  private glowTexture: THREE.CanvasTexture | null = null;

  private target: AiOrbVisualTargets = resolveOrbTargets('idle');
  private readonly targetColorA = new THREE.Color(this.target.colorA);
  private readonly targetColorB = new THREE.Color(this.target.colorB);

  private currentSpeed = this.target.speed;
  private currentAmplitude = this.target.amplitude;
  private currentIntensity = this.target.intensity;
  private currentRingOpacity = this.target.ringOpacity;
  private currentRingSpeed = this.target.ringSpeed;
  private phaseTime = 0;
  private pulseEnergy = 0;

  private paused = false;
  private disposed = false;
  private rafId: number | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private readonly clock = new THREE.Clock();

  private readonly onVisibilityChangeBound = () => this.syncLoop();

  init(canvas: HTMLCanvasElement, container: HTMLElement): boolean {
    this.container = container;
    const width = Math.max(container.clientWidth, 40);
    const height = Math.max(container.clientHeight, 40);

    try {
      this.renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: true,
        alpha: true,
        powerPreference: 'low-power',
      });
    } catch {
      return false;
    }

    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height, false);
    this.renderer.setClearColor(0x000000, 0);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(38, width / height, 0.1, 20);
    this.camera.position.set(0, 0, 4.15);

    this.glowTexture = createHaloTexture(96);
    this.haloMaterial = new THREE.SpriteMaterial({
      map: this.glowTexture,
      color: new THREE.Color(this.target.colorA),
      transparent: true,
      opacity: 0.48,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.haloSprite = new THREE.Sprite(this.haloMaterial);
    this.haloSprite.scale.setScalar(3.2);
    this.scene.add(this.haloSprite);

    this.orbMaterial = new THREE.ShaderMaterial({
      vertexShader: ORB_VERTEX_SHADER,
      fragmentShader: ORB_FRAGMENT_SHADER,
      transparent: true,
      uniforms: {
        uTime: { value: 0 },
        uAmplitude: { value: this.currentAmplitude },
        uIntensity: { value: this.currentIntensity },
        uPulse: { value: 0 },
        uColorA: { value: this.targetColorA.clone() },
        uColorB: { value: this.targetColorB.clone() },
      },
    });
    const sphereGeometry = new THREE.IcosahedronGeometry(1, 5);
    this.orbMesh = new THREE.Mesh(sphereGeometry, this.orbMaterial);
    this.scene.add(this.orbMesh);

    const ringGeometry = new THREE.RingGeometry(1.26, 1.33, 48);
    this.ringMaterial = new THREE.MeshBasicMaterial({
      color: this.targetColorB.clone(),
      transparent: true,
      opacity: this.currentRingOpacity,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.ringMesh = new THREE.Mesh(ringGeometry, this.ringMaterial);
    this.ringMesh.rotation.x = Math.PI * 0.38;
    this.ringMesh.rotation.y = Math.PI * 0.14;
    this.scene.add(this.ringMesh);

    document.addEventListener('visibilitychange', this.onVisibilityChangeBound);
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.handleResize());
      this.resizeObserver.observe(container);
    }

    this.renderSingleFrame();
    this.syncLoop();
    return true;
  }

  setState(state: AiOrbState, accentA?: string, accentB?: string): void {
    this.target = resolveOrbTargets(state, accentA, accentB);
    this.targetColorA.set(this.target.colorA);
    this.targetColorB.set(this.target.colorB);

    if (this.reducedMotion && this.orbMaterial && this.ringMaterial && this.haloMaterial) {
      (this.orbMaterial.uniforms['uColorA'].value as THREE.Color).copy(this.targetColorA);
      (this.orbMaterial.uniforms['uColorB'].value as THREE.Color).copy(this.targetColorB);
      this.orbMaterial.uniforms['uIntensity'].value = this.target.intensity;
      this.ringMaterial.color.copy(this.targetColorB);
      this.ringMaterial.opacity = this.target.ringOpacity;
      this.haloMaterial.color.copy(this.targetColorA);
      this.renderSingleFrame();
    }
  }

  /** Trigger a brief luminous surge (e.g. on incoming text chunks or tool calls). */
  triggerPulse(strength = 0.7): void {
    if (this.reducedMotion) return;
    this.pulseEnergy = Math.min(1.2, Math.max(this.pulseEnergy, strength));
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
    document.removeEventListener('visibilitychange', this.onVisibilityChangeBound);

    this.orbMesh?.geometry.dispose();
    this.orbMaterial?.dispose();
    this.ringMesh?.geometry.dispose();
    this.ringMaterial?.dispose();
    this.haloMaterial?.dispose();
    this.glowTexture?.dispose();
    this.renderer?.dispose();

    this.renderer = null;
    this.scene = null;
    this.camera = null;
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
    const shouldRun = !this.disposed && !this.paused && !document.hidden && !this.reducedMotion;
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
    if (this.disposed || this.paused || document.hidden || this.reducedMotion) {
      this.rafId = null;
      return;
    }
    this.rafId = requestAnimationFrame(this.animate);

    const delta = Math.min(this.clock.getDelta(), 0.05);
    const blend = 1 - Math.exp(-delta * 5.2);

    this.currentSpeed += (this.target.speed - this.currentSpeed) * blend;
    this.currentAmplitude += (this.target.amplitude - this.currentAmplitude) * blend;
    this.currentIntensity += (this.target.intensity - this.currentIntensity) * blend;
    this.currentRingOpacity += (this.target.ringOpacity - this.currentRingOpacity) * blend;
    this.currentRingSpeed += (this.target.ringSpeed - this.currentRingSpeed) * blend;
    this.pulseEnergy = Math.max(0, this.pulseEnergy - delta * 2.4);
    this.phaseTime += delta * this.currentSpeed;

    if (this.orbMaterial) {
      this.orbMaterial.uniforms['uTime'].value = this.phaseTime;
      this.orbMaterial.uniforms['uAmplitude'].value = this.currentAmplitude;
      this.orbMaterial.uniforms['uIntensity'].value = this.currentIntensity;
      this.orbMaterial.uniforms['uPulse'].value = this.pulseEnergy;
      (this.orbMaterial.uniforms['uColorA'].value as THREE.Color).lerp(this.targetColorA, blend);
      (this.orbMaterial.uniforms['uColorB'].value as THREE.Color).lerp(this.targetColorB, blend);
    }

    if (this.orbMesh) {
      this.orbMesh.rotation.y += delta * 0.35 * this.currentSpeed;
      this.orbMesh.rotation.x = Math.sin(this.phaseTime * 0.45) * 0.22;
    }

    if (this.ringMesh && this.ringMaterial) {
      this.ringMesh.rotation.z += delta * this.currentRingSpeed;
      this.ringMesh.rotation.x = Math.PI * 0.38 + Math.sin(this.phaseTime * 0.6) * 0.18;
      this.ringMaterial.opacity = this.currentRingOpacity + this.pulseEnergy * 0.2;
      this.ringMaterial.color.lerp(this.targetColorB, blend);
    }

    if (this.haloSprite && this.haloMaterial) {
      this.haloMaterial.color.lerp(this.targetColorA, blend);
      this.haloMaterial.opacity = 0.42 + this.pulseEnergy * 0.28;
      const haloScale = 3.1 + Math.sin(this.phaseTime * 0.9) * 0.14 + this.pulseEnergy * 0.35;
      this.haloSprite.scale.setScalar(haloScale);
    }

    this.renderSingleFrame();
  };

  private renderSingleFrame(): void {
    if (!this.renderer || !this.scene || !this.camera) return;
    this.renderer.render(this.scene, this.camera);
  }
}

function createHaloTexture(size: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const half = size / 2;
    const gradient = ctx.createRadialGradient(half, half, 0, half, half, half);
    gradient.addColorStop(0, 'rgba(255, 255, 255, 0.92)');
    gradient.addColorStop(0.38, 'rgba(255, 255, 255, 0.32)');
    gradient.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
}
