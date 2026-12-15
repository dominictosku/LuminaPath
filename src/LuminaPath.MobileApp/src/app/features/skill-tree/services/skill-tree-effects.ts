import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  Group,
  Line,
  Mesh,
  NormalBlending,
  PlaneGeometry,
  Points,
  ShaderMaterial,
  Vector3,
} from 'three';
import type { SkillTreeBranch } from '../models/skill-tree.model';
import type { BeaconData } from './skill-tree-scene.types';
import {
  BEACON_FRAGMENT,
  BEACON_VERTEX,
  NEBULA_FRAGMENT,
  NEBULA_VERTEX,
  OUTLINE_FRAGMENT,
  OUTLINE_VERTEX,
  STARFIELD_FRAGMENT,
  STARFIELD_VERTEX,
  VEIL_FRAGMENT,
  VEIL_VERTEX,
} from './skill-tree-scene.shaders';

export function buildStarfield(pixelRatio: number) {
  const N = 4000;
  const geo = new BufferGeometry();
  const pos = new Float32Array(N * 3);
  const col = new Float32Array(N * 3);
  const sizes = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    pos[i * 3] = (Math.random() - 0.5) * 600;
    pos[i * 3 + 1] = (Math.random() - 0.3) * 200;
    pos[i * 3 + 2] = (Math.random() - 0.5) * 200 - 30;
    const tint = Math.random();
    if (tint < 0.85) {
      col[i * 3] = 0.85 + Math.random() * 0.15;
      col[i * 3 + 1] = 0.88 + Math.random() * 0.12;
      col[i * 3 + 2] = 1.0;
    } else if (tint < 0.95) {
      col[i * 3] = 1.0; col[i * 3 + 1] = 0.85; col[i * 3 + 2] = 0.65;
    } else {
      col[i * 3] = 0.7; col[i * 3 + 1] = 0.78; col[i * 3 + 2] = 1.0;
    }
    sizes[i] = Math.random() * 1.6 + 0.2;
  }
  geo.setAttribute('position', new BufferAttribute(pos, 3));
  geo.setAttribute('color', new BufferAttribute(col, 3));
  geo.setAttribute('aSize', new BufferAttribute(sizes, 1));

  const mat = new ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uPixelRatio: { value: pixelRatio } },
    vertexShader: STARFIELD_VERTEX,
    fragmentShader: STARFIELD_FRAGMENT,
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
  });
  return new Points(geo, mat);
}

export function buildNebula(branches: SkillTreeBranch[], spacing: number): Group {
  const group = new Group();
  branches.forEach((branch, i) => {
    const color = new Color().setHSL(branch.hue / 360, 0.55, 0.32);
    const planeGeo = new PlaneGeometry(80, 60);
    const mat = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      uniforms: { uColor: { value: color }, uTime: { value: 0 } },
      vertexShader: NEBULA_VERTEX,
      fragmentShader: NEBULA_FRAGMENT,
    });
    const mesh = new Mesh(planeGeo, mat);
    mesh.position.set(i * spacing, 5, -34);
    mesh.userData['shaderMat'] = mat;
    group.add(mesh);
  });
  return group;
}

export function buildVeil(at: Vector3, dimColor: Color, isCapstone: boolean, time: { value: number }): Mesh<BufferGeometry, ShaderMaterial> {
  const size = isCapstone ? 3.0 : 2.0;
  const geo = new PlaneGeometry(size, size);
  const mat = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: NormalBlending,
    uniforms: {
      uTime: time,
      uColor: { value: dimColor.clone().multiplyScalar(0.55) },
      uOpacity: { value: 0.6 },
    },
    vertexShader: VEIL_VERTEX,
    fragmentShader: VEIL_FRAGMENT,
  });
  const veil = new Mesh(geo, mat);
  veil.position.copy(at);
  veil.position.z -= 0.35;
  veil.renderOrder = 0;
  return veil;
}

export function buildBeacon(at: Vector3, baseColor: Color, texture: CanvasTexture, pixelRatio: number): { beacon: Points<BufferGeometry, ShaderMaterial>; beaconData: BeaconData } {
  const N = 5;
  const positions = new Float32Array(N * 3);
  const alphas = new Float32Array(N);
  const sizes = new Float32Array(N);
  const phases = new Float32Array(N);
  const radii = new Float32Array(N);
  const heightOffsets = new Float32Array(N);
  const speeds = new Float32Array(N);
  const angles = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    phases[i] = Math.random();
    radii[i] = 0.65 + Math.random() * 0.55;
    heightOffsets[i] = (Math.random() - 0.5) * 0.5;
    speeds[i] = 0.32 + Math.random() * 0.22;
    angles[i] = Math.random() * Math.PI * 2;
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(positions, 3));
  geo.setAttribute('aAlpha', new BufferAttribute(alphas, 1));
  geo.setAttribute('aSize', new BufferAttribute(sizes, 1));
  const mat = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    uniforms: {
      uColor: { value: baseColor.clone() },
      uTexture: { value: texture },
      uPixelRatio: { value: pixelRatio },
    },
    vertexShader: BEACON_VERTEX,
    fragmentShader: BEACON_FRAGMENT,
  });
  const beacon = new Points(geo, mat);
  beacon.position.copy(at);
  beacon.visible = false;
  beacon.frustumCulled = false;
  beacon.renderOrder = 2;
  return { beacon, beaconData: { phases, radii, heightOffsets, speeds, angles } };
}

export function buildOutline(baseColor: Color, time: { value: number }): Line<BufferGeometry, ShaderMaterial> {
  const samples = 64;
  const positions = new Float32Array(samples * 3);
  const progress = new Float32Array(samples);
  for (let i = 0; i < samples; i++) progress[i] = i / (samples - 1);
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(positions, 3));
  geo.setAttribute('aProgress', new BufferAttribute(progress, 1));
  geo.setDrawRange(0, 0);

  const mat = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    uniforms: {
      uTime: time,
      uColor: { value: baseColor.clone().lerp(new Color(0xffffff), 0.4) },
      uOpacity: { value: 0.55 },
    },
    vertexShader: OUTLINE_VERTEX,
    fragmentShader: OUTLINE_FRAGMENT,
  });
  const line = new Line(geo, mat);
  line.frustumCulled = false;
  line.renderOrder = 1;
  return line;
}
