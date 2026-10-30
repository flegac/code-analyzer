import * as THREE from 'three';

import type { GraphNode } from '../graph/graph-node';

const VERTEX_SHADER = /* glsl */ `
attribute vec3 color;
varying vec3 vColor;
varying vec2 vUv;

void main() {
  vUv = uv;
  vColor = color;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const FRAGMENT_SHADER = /* glsl */ `
varying vec2 vUv;
varying vec3 vColor;

void main() {
  vec2 coord = vUv * 2.0 - 1.0;
  float r = length(coord);
  if (r > 1.0) discard;

  // sqrt(1 - r²) fakes the curvature of a sphere
  gl_FragColor = vec4(vColor * sqrt(1.0 - r * r), 1.0);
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

/** Camera-facing disc shaded like a sphere. */
export class Billboard {
  readonly mesh: THREE.Mesh;

  constructor(node: GraphNode, cameraPosition: THREE.Vector3) {
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material());
    this.mesh.userData = { isBillboard: true };
    this.mesh.lookAt(cameraPosition);
    this.resize(node.read<number>('radius') ?? 1);
    this.colorize(node.read<string>('color') ?? '#ffffff');
  }

  resize(size: number): void {
    this.mesh.scale.set(size, size, 1);
  }

  colorize(color: string): void {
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
    scene().traverse((object) => {
      if (object.visible && object.userData['isBillboard']) object.lookAt(target);
    });
    frame = requestAnimationFrame(loop);
  };
  loop();
  return () => cancelAnimationFrame(frame);
}
