import * as THREE from 'three';

import type { GraphNode } from '../../graph/model/graph-node';
import { NODE_SHAPES, type NodeShape } from '../../views/model/node-style';

const VERTEX_SHADER = /* glsl */ `
attribute vec3 color;
attribute float shape;
varying vec3 vColor;
varying vec2 vUv;
varying float vShape;

void main() {
  vUv = uv;
  vColor = color;
  vShape = shape;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const FRAGMENT_SHADER = /* glsl */ `
varying vec2 vUv;
varying vec3 vColor;
varying float vShape;

// shape ids follow NODE_SHAPES: 0 sphere, 1 square, 2 diamond, 3 triangle, 4 hexagon, 5 ring
void main() {
  vec2 p = vUv * 2.0 - 1.0;
  float r = length(p);
  float edge = 1.0;

  if (vShape < 0.5) {
    if (r > 1.0) discard;
    // sqrt(1 - r²) fakes the curvature of a sphere
    gl_FragColor = vec4(vColor * sqrt(1.0 - r * r), 1.0);
    return;
  } else if (vShape < 1.5) {
    edge = max(abs(p.x), abs(p.y)) / 0.85;
  } else if (vShape < 2.5) {
    edge = (abs(p.x) + abs(p.y)) / 1.0;
  } else if (vShape < 3.5) {
    if (p.y < -0.8 || p.y > 0.9) discard;
    edge = max(abs(p.x) / (0.95 * (0.9 - p.y) / 1.7), (-p.y) / 0.8);
  } else if (vShape < 4.5) {
    vec2 q = abs(p);
    edge = max(q.x * 0.8660254 + q.y * 0.5, q.y) / 0.9;
  } else {
    if (r > 1.0 || r < 0.62) discard;
    gl_FragColor = vec4(vColor * (0.75 + 0.25 * (1.0 - abs(r - 0.81) / 0.19)), 1.0);
    return;
  }

  if (edge > 1.0) discard;
  gl_FragColor = vec4(vColor * (0.65 + 0.35 * (1.0 - edge)), 1.0);
}
`;

const VERTICES_PER_QUAD = 4;
let sharedMaterial: THREE.ShaderMaterial | undefined;

const material = () =>
  (sharedMaterial ??= new THREE.ShaderMaterial({
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    transparent: true,
    depthTest: true,
    depthWrite: true,
  }));

/** Camera-facing sprite: a sphere-like disc, or one of the flat shapes of {@link NODE_SHAPES}. */
export class Billboard {
  readonly mesh: THREE.Mesh;
  /** The colour last given, which giving again changes nothing. */
  private color: string | null = null;

  constructor(node: GraphNode, cameraPosition: THREE.Vector3) {
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material());
    this.mesh.userData = { isBillboard: true };
    this.mesh.lookAt(cameraPosition);
    this.resize(node.read<number>('radius') ?? 1);
    this.colorize(node.read<string>('color') ?? '#ffffff');
    this.setShape(node.read<NodeShape>('shape') ?? 'sphere');
  }

  setShape(shape: NodeShape): void {
    const ids = new Float32Array(VERTICES_PER_QUAD).fill(Math.max(0, NODE_SHAPES.indexOf(shape)));
    this.mesh.geometry.setAttribute('shape', new THREE.BufferAttribute(ids, 1));
  }

  resize(size: number): void {
    this.mesh.scale.set(size, size, 1);
  }

  colorize(color: string): void {
    if (color === this.color) return;
    this.color = color;
    const { r, g, b } = new THREE.Color(color);
    const colors = new Float32Array(VERTICES_PER_QUAD * 3);
    for (let i = 0; i < VERTICES_PER_QUAD; i++) colors.set([r, g, b], i * 3);
    this.mesh.geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  }
}

/** Keeps every visible billboard facing the camera; returns a function stopping the loop. */
export function startBillboardOrientation(
  scene: () => THREE.Object3D,
  cameraPosition: () => THREE.Vector3,
): () => void {
  let frame = 0;
  const loop = () => {
    const target = cameraPosition();
    scene().traverseVisible((object) => {
      if (object.userData['isBillboard']) object.lookAt(target);
    });
    frame = requestAnimationFrame(loop);
  };
  loop();
  return () => cancelAnimationFrame(frame);
}
