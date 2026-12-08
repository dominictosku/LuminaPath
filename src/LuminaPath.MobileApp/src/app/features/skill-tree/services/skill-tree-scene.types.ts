import {
  BufferGeometry,
  Group,
  Line,
  Mesh,
  MeshBasicMaterial,
  Points,
  ShaderMaterial,
  Sprite,
  SpriteMaterial,
} from 'three';
import { SkillTreeBranch, SkillTreeNode, SkillTreeNodeStatus, SkillTreePickedNode } from '../models/skill-tree.model';

export type BeaconData = {
  phases: Float32Array;
  radii: Float32Array;
  heightOffsets: Float32Array;
  speeds: Float32Array;
  angles: Float32Array;
};

export type NodeMeshes = {
  core: Mesh<BufferGeometry, MeshBasicMaterial>;
  glow: Sprite;
  ring: Mesh<BufferGeometry, MeshBasicMaterial>;
  veil?: Mesh<BufferGeometry, ShaderMaterial>;
  beacon?: Points<BufferGeometry, ShaderMaterial>;
  beaconData?: BeaconData;
  node: SkillTreeNode;
  status?: SkillTreeNodeStatus;
};

export type ConstellationLine = Line<BufferGeometry, ShaderMaterial>;

export type Constellation = {
  branch: SkillTreeBranch;
  group: Group;
  nodeMeshes: Map<string, NodeMeshes>;
  lineMeshes: ConstellationLine[];
  outline?: Line<BufferGeometry, ShaderMaterial>;
};

export type SceneListeners = {
  hover: ((picked: SkillTreePickedNode | null) => void)[];
  click: ((picked: SkillTreePickedNode) => void)[];
  whoosh: (() => void)[];
  hoverSound: (() => void)[];
};

export type SpriteWithMaterial = Sprite & { material: SpriteMaterial };
