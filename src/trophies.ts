import * as THREE from 'three';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';

// Original trophy designs built from hard-edged, faceted parts.
// trophy.ts normalises each one's size, so the units here are arbitrary.

export interface Mats { metal: THREE.Material; gem: THREE.Material }
type Pt = [number, number];

const vec = (pts: Pt[]) => pts.map(([x, y]) => new THREE.Vector2(x, y));
const poly = (pts: Pt[]) => new THREE.Shape(vec(pts));

function lathe(profile: Pt[], sides: number, mat: THREE.Material): THREE.Mesh {
  // Offset by half a side so a flat face looks at the camera.
  const geo = new THREE.LatheGeometry(vec(profile), sides, Math.PI / sides);
  return new THREE.Mesh(toCreasedNormals(geo, 0.3), mat);
}

function extrude(shape: THREE.Shape, depth: number, bevel: number, mat: THREE.Material): THREE.Mesh {
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth, bevelEnabled: true, bevelSegments: 1, bevelSize: bevel, bevelThickness: bevel, curveSegments: 5,
  });
  geo.translate(0, 0, -depth / 2);
  return new THREE.Mesh(geo, mat);
}

const facingZ = (...parts: THREE.Object3D[]) => {
  const inner = new THREE.Group();
  inner.rotation.x = Math.PI / 2;
  inner.add(...parts);
  return new THREE.Group().add(inner);
};

// Round gem in a bezel, facing +Z.
const cabochon = (r: number, m: Mats) => facingZ(
  lathe([[r * 0.95, 0], [r * 1.4, 0], [r * 1.4, r * 0.22], [r * 1.15, r * 0.36], [r * 0.95, r * 0.2]], 10, m.metal),
  lathe([[0, r * 0.62], [r * 0.55, r * 0.52], [r * 0.9, r * 0.28], [r, 0], [0, 0]], 10, m.gem),
);

// Hexagonal table-cut gem in a bezel, facing +Z.
const hexGem = (r: number, d: number, m: Mats) => facingZ(
  lathe([[r, -d * 0.2], [r * 1.25, -d * 0.2], [r * 1.25, d * 0.35], [r, d * 0.45]], 6, m.metal),
  lathe([[0, d], [r * 0.6, d], [r, d * 0.4], [r, -d * 0.2], [0, -d * 0.2]], 6, m.gem),
);

// Puts obj on the outside of a lathe body: turned by angle, out by dist, top leaning out by tilt.
function onFace(obj: THREE.Object3D, angle: number, y: number, dist: number, tilt: number): THREE.Group {
  const holder = new THREE.Group();
  holder.rotation.y = angle;
  obj.position.set(0, y, dist);
  obj.rotation.x = tilt;
  return holder.add(obj);
}

// Petal: an octagonal bowl wrapped in layered blade petals, like the real cup.
function petal(m: Mats): THREE.Group {
  const g = new THREE.Group();
  const oct = Math.cos(Math.PI / 8);
  g.add(lathe([[0, 0], [1.1, 0], [1.1, 0.14], [0.95, 0.2], [0.95, 0.46], [1.05, 0.5], [0.7, 0.62], [0.5, 0.8], [0, 0.8]], 8, m.metal));
  for (let i = 0; i < 4; i++) g.add(onFace(cabochon(0.08, m), (i * Math.PI) / 2, 0.33, 0.95 * oct, 0));
  g.add(
    lathe([[0, 0.78], [0.3, 0.78], [0.17, 1.1], [0.13, 1.5], [0, 1.5]], 8, m.metal),
    lathe([[0, 1.46], [0.2, 1.48], [0.32, 1.58], [0.2, 1.68], [0, 1.7]], 8, m.gem),
    lathe([[0, 1.66], [0.13, 1.66], [0.16, 1.85], [0.34, 1.95], [0, 2]], 8, m.metal),
    lathe([[0, 1.92], [0.35, 1.92], [0.78, 2.35], [1.02, 3.1], [1.06, 3.6], [0.96, 3.6], [0.92, 3.12], [0.68, 2.45], [0, 2.38]], 8, m.metal),
  );
  const leaf = poly([[0, -0.95], [0.36, -0.25], [0.42, 0.65], [0.2, 1.3], [0.02, 1.62], [-0.12, 1.15], [-0.32, 0.55], [-0.3, -0.25]]);
  for (let i = 0; i < 6; i++) {
    const big = extrude(leaf, 0.1, 0.04, m.metal);
    if (i % 2 === 0) {
      const gem = cabochon(0.12, m);
      gem.position.set(0.04, 0.95, 0.09);
      big.add(gem);
    }
    g.add(onFace(big, (i * Math.PI) / 3, 2.95, 1, 0.32));
    const small = extrude(leaf, 0.08, 0.035, m.metal);
    small.scale.setScalar(0.62);
    const gem = hexGem(0.16, 0.1, m);
    gem.position.set(0, 0.2, 0.07);
    small.add(gem);
    g.add(onFace(small, (i * Math.PI) / 3 + Math.PI / 6, 2.6, 1.08, 0.5));
  }
  return g;
}

export const TROPHIES = { petal };
export type TrophyName = keyof typeof TROPHIES;
