import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshSurfaceSampler } from 'three/addons/math/MeshSurfaceSampler.js';
import { hero } from './scroll';
import { TROPHIES, type TrophyName } from './trophies';

// if use own model in future set this to '/models/trophy.glb' will replace the built-in versions.
const MODEL_URL: string | null = null;

// Constant spin on top of the scroll-driven turn, in radians per second (0.6 ≈ one turn every 10 s).
const SPIN_SPEED = 0.6;

// The trophy's run down the page (desktop). After burning away in the hero it comes back at the same size, blurred
// behind the text, in each section marked data-trophy in index.html, with that section's animation:
//   "assemble" (About):      burns in from the bottom up while its pieces swing in and lock together.
//   "explode"  (Projects):   moves to the middle and comes apart into an exploded view, every piece flung straight out.
//   "orbit"    (Experience): in the middle, its cup shrinks away and its petals fly out into a flower facing you,
//                            turning slowly.
//   "reform"   (Let's Chat): its pieces lift up out of a fire line, lock together, flare, then it keeps glowing.
// Positions are shares of the screen height from the top. A section takes over once its top passes enterAt and keeps
// it, scrolling back up, until its top drops below backAt (or its bottom rises past LEAVE_AT). Between sections the
// trophy goes back to whole and changes in place where it can, playing the next animation as it glides over (About,
// Experience, Projects; into Let's Chat it skips the rise and just locks and flares); otherwise it burns away over LEAVE_SECONDS and the next one starts
// fresh. It never shows over the hero.
// seconds is how long each animation plays; blur is in px (0 = sharp).
type StopStyle = 'assemble' | 'explode' | 'orbit' | 'reform';
const STOPS: Record<StopStyle, { seconds: number; enterAt: number; backAt: number; blur: number; middle?: boolean }> = {
  assemble: { seconds: 1.1, enterAt: 0.15, backAt: 0.3, blur: 8 }, // enterAt waits for the video band to leave the screen
  explode: { seconds: 0.9, enterAt: 0.45, backAt: 0.6, blur: 8, middle: true },
  orbit: { seconds: 1.2, enterAt: 0.45, backAt: 0.6, blur: 8, middle: true },
  reform: { seconds: 1.8, enterAt: 0.8, backAt: 0.95, blur: 8 },
};
const STYLES = Object.keys(STOPS) as StopStyle[];
// How much of the bottom-up burn-in plays before the animation starts ("reform" has no burn-in).
const POSE_AFTER: Record<StopStyle, number> = { assemble: 0.1, explode: 0.35, orbit: 0.45, reform: 0 };
const REVEAL_SECONDS: Record<StopStyle, number> = { assemble: 0.6, explode: 1.4, orbit: 1.4, reform: 1.4 }; // the bottom-up burn-in
const EXPLODE_OUT = 2.2; // Projects' exploded view (see "apart" in collectParts)
const EXPLODE_UP = 0.4;
const LEAVE_AT = 0.3;
const LEAVE_SECONDS = 0.4;
const OFFSCREEN = 0.22; // share of the trophy's width allowed off the right edge, to keep it clear of the text
const BLUR_DIM = 0.55; // brightness at 8px of blur (less blur dims it less), so the text on top stays easy to read
const FLARE_SECONDS = 1.4; // the flare once the pieces lock together ("assemble" gets a smaller, shorter one)
const STAGGER = 0.3; // pieces set off up to this share of the animation late, so they don't all move as one
// Experience's flower: a circle facing you around the middle of the screen. ORBIT_R is the big petals' ring (to their
// middles) as a share of the screen height; smaller pieces sit on smaller rings inside it, down to ORBIT_INNER of it.
// ORBIT_SPEED is radians per second, plus ORBIT_SCROLL radians per px you scroll.
const ORBIT_R = 0.36;
const ORBIT_INNER = 0.4;
const ORBIT_PETAL = 0.6; // petal size in the flower (they're over half the trophy's height at full size)
const ORBIT_SPEED = 0.25;
const ORBIT_SCROLL = 0.0015;
const ease = (t: number) => t * t * (3 - 2 * t);
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

export const TROPHY_NAMES = Object.keys(TROPHIES) as TrophyName[];
const isGem = (name: string) => /gem|jewel|crystal/i.test(name);

// Both edges of the visible band (uCut below, uTop above) burn away in blue fire.
const burn = { uCut: { value: 0 }, uTop: { value: 0 }, uTime: { value: 0 }, uSize: { value: 1 } };
const BURN_GLSL = /* glsl */ `
uniform float uCut; uniform float uTop; uniform float uTime; uniform float uSize;
varying vec3 vBurnPos;
float bHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float bNoise(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(bHash(i), bHash(i + vec3(1, 0, 0)), f.x), mix(bHash(i + vec3(0, 1, 0)), bHash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(bHash(i + vec3(0, 0, 1)), bHash(i + vec3(1, 0, 1)), f.x), mix(bHash(i + vec3(0, 1, 1)), bHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}`;

function burnable<T extends THREE.Material>(material: T): T {
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, burn);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vBurnPos;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvBurnPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\n${BURN_GLSL}`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
        vec3 bp = vBurnPos / uSize;
        float bn = bNoise(bp * 9.0 - vec3(0.0, uTime * 1.5, 0.0)) * 0.6 + bNoise(bp * 24.0 - vec3(0.0, uTime * 3.0, 0.0)) * 0.4;
        float edge = min(vBurnPos.y - uCut, uTop - vBurnPos.y) / uSize - bn * 0.09;
        if (edge < 0.0) discard;
        float fire = 1.0 - smoothstep(0.0, 0.035, edge);`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        totalEmissiveRadiance += mix(vec3(0.05, 0.25, 1.0), vec3(0.7, 0.9, 1.0), fire * fire) * fire * 9.0;`);
  };
  return material;
}

const metal = burnable(new THREE.MeshStandardMaterial({ color: 0xd2dbe8, metalness: 1, roughness: 0.16, side: THREE.DoubleSide }));
const gem = burnable(new THREE.MeshPhysicalMaterial({
  color: 0x1846ff, roughness: 0.05, transmission: 0.6, thickness: 0.5, ior: 1.75,
  emissive: 0x0a3cff, emissiveIntensity: 0.6, side: THREE.DoubleSide,
}));

function streakEnvironment(renderer: THREE.WebGLRenderer): THREE.WebGLRenderTarget {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x010206);
  const strip = (w: number, h: number, color: number, power: number, x: number, y: number, z: number) => {
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), side: THREE.DoubleSide }),
    );
    mesh.position.set(x, y, z);
    mesh.lookAt(0, 0, 0);
    scene.add(mesh);
  };
  strip(1.1, 14, 0xeef4ff, 14, -5, 0, 4);
  strip(0.8, 14, 0xeef4ff, 10, 6, 0, 1.5);
  strip(0.4, 10, 0x7dd3fc, 6, 0, 2, -6);
  strip(12, 3, 0x0a3cff, 3, 0, -6, 2);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromScene(scene);
  pmrem.dispose();
  scene.traverse((o) => {
    if (o instanceof THREE.Mesh) { o.geometry.dispose(); o.material.dispose(); }
  });
  return target;
}

// Points spread over the model's surface, sorted by height, so embers can rise from the burning edge.
function sampleSurface(root: THREE.Object3D, count: number): Float32Array {
  const parts: { mesh: THREE.Mesh; sampler: MeshSurfaceSampler; area: number }[] = [];
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const sampler = new MeshSurfaceSampler(o).build();
    const area = (sampler.distribution?.at(-1) ?? 0) * Math.cbrt(Math.abs(o.matrixWorld.determinant())) ** 2;
    parts.push({ mesh: o, sampler, area });
  });
  const total = parts.reduce((sum, p) => sum + p.area, 0) || 1;
  const pts: THREE.Vector3[] = [];
  for (const { mesh, sampler, area } of parts) {
    for (let i = Math.round((count * area) / total); i > 0; i--) {
      const v = new THREE.Vector3();
      sampler.sample(v);
      pts.push(v.applyMatrix4(mesh.matrixWorld));
    }
  }
  pts.sort((a, b) => a.y - b.y);
  return Float32Array.from(pts.flatMap((v) => [v.x, v.y, v.z]));
}

const EMBERS = 900;
function createEmbers() {
  const pos = new Float32Array(EMBERS * 3);
  const vel = new Float32Array(EMBERS * 3);
  const life = new Float32Array(EMBERS);
  const span = new Float32Array(EMBERS);
  const size = new Float32Array(EMBERS);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aLife', new THREE.BufferAttribute(life, 1).setUsage(THREE.DynamicDrawUsage));
  geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1).setUsage(THREE.DynamicDrawUsage));
  const material = new THREE.ShaderMaterial({
    uniforms: { uPx: { value: 1 } },
    vertexShader: /* glsl */ `
      attribute float aLife; attribute float aSize; uniform float uPx; varying float vLife;
      void main() {
        vLife = aLife;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = aSize * uPx / -mv.z * (0.4 + 0.6 * aLife);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying float vLife;
      void main() {
        float a = smoothstep(1.0, 0.0, length(gl_PointCoord - 0.5) * 2.0);
        a *= a * vLife;
        gl_FragColor = vec4(mix(vec3(0.05, 0.25, 1.0), vec3(0.8, 0.94, 1.0), vLife * vLife) * a, a);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, premultipliedAlpha: true,
  });
  const points = new THREE.Points(geo, material);
  points.frustumCulled = false;
  let next = 0;
  return {
    points,
    spawn(x: number, y: number, z: number, s: number) {
      const i = next;
      next = (next + 1) % EMBERS;
      pos.set([x, y, z], i * 3);
      vel.set([(Math.random() - 0.5) * 0.12 * s + x * 0.15, (0.12 + Math.random() * 0.3) * s, (Math.random() - 0.5) * 0.12 * s + z * 0.15], i * 3);
      span[i] = 0.6 + Math.random() * 0.9;
      life[i] = 1;
      size[i] = (0.008 + Math.random() * 0.022) * s;
    },
    step(dt: number, time: number, s: number) {
      for (let i = 0; i < EMBERS; i++) {
        if (life[i] <= 0) continue;
        life[i] = Math.max(0, life[i] - dt / span[i]);
        vel[i * 3] += Math.sin(time * 3 + i * 1.7) * 0.25 * s * dt;
        for (let k = 0; k < 3; k++) pos[i * 3 + k] += vel[i * 3 + k] * dt;
      }
      for (const name of ['position', 'aLife', 'aSize']) geo.attributes[name].needsUpdate = true;
    },
    // Moves every live ember up by dy (world units): the canvas is fixed, so this keeps them scrolling with the page.
    shift(dy: number) {
      for (let i = 0; i < EMBERS; i++) if (life[i] > 0) pos[i * 3 + 1] += dy;
    },
    dispose() { geo.dispose(); material.dispose(); },
  };
}

function glowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(190, 225, 255, 1)');
  g.addColorStop(0.3, 'rgba(60, 120, 255, 0.7)');
  g.addColorStop(1, 'rgba(0, 40, 255, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export interface Trophy {
  variant(): TrophyName;
  setVariant(name: TrophyName): void;
  dispose(): void;
}

// One piece of the model (a top-level child) and how it moves in each animation.
interface Part {
  obj: THREE.Object3D; pos: THREE.Vector3; rot: THREE.Euler; quat: THREE.Quaternion; scale: THREE.Vector3; delay: number;
  scatter: THREE.Vector3; rise: THREE.Vector3; spin: THREE.Vector3; apart: THREE.Vector3;
  petal: boolean; cup: boolean; height: number; phase: number; ring: number; tip: THREE.Vector3;
}

function collectParts(obj: THREE.Object3D): Part[] {
  obj.updateMatrixWorld(true);
  const all = new THREE.Box3().setFromObject(obj);
  const size = all.getSize(new THREE.Vector3());
  const mid = all.getCenter(new THREE.Vector3());
  const parts = obj.children.map((child) => {
    const box = new THREE.Box3().setFromObject(child);
    const center = box.getCenter(new THREE.Vector3());
    const c = center.clone().sub(mid);
    const r = Math.hypot(c.x, c.z);
    const onAxis = r < size.x * 0.12;
    const a = Math.random() * Math.PI * 2;
    const rx = onAxis ? Math.cos(a) : c.x / r, rz = onAxis ? Math.sin(a) : c.z / r;
    const out = size.x * (onAxis ? 0.1 : 0.6 + Math.random() * 0.6);
    const drop = -size.y * (onAxis ? 0.12 : Math.random() * 0.15);
    return {
      obj: child, pos: child.position.clone(), rot: child.rotation.clone(), quat: child.quaternion.clone(),
      scale: child.scale.clone(), delay: Math.random() * STAGGER,
      // "assemble": side pieces swing in from around it at about their own height, middle ones slide up from a little
      // lower. Nothing comes from above, so it reads bottom-up like the burn.
      scatter: new THREE.Vector3(rx * out, drop, rz * out),
      // "reform": a full trophy height down, so every piece starts below the fire line.
      rise: new THREE.Vector3(rx * size.x * 0.15, -size.y * (1 + Math.random() * 0.3), rz * size.x * 0.15),
      spin: new THREE.Vector3((Math.random() - 0.5) * 1.2, 0, (Math.random() - 0.5) * 1.2),
      // "explode": straight out from the middle, side pieces sideways (EXPLODE_OUT) and everything spread up and down
      // (EXPLODE_UP), as multiples of how far each piece already sits from the middle.
      apart: new THREE.Vector3(onAxis ? 0 : c.x * EXPLODE_OUT, c.y * EXPLODE_UP, onAxis ? 0 : c.z * EXPLODE_OUT),
      // "orbit": side pieces (the petals) only, evenly spaced by where they sit around the trophy, bigger ones further
      // out. tip is the piece's middle in its own space: its holder's origin sits on the trophy's axis.
      petal: !onAxis, cup: false, height: c.y, phase: Math.atan2(c.z, c.x), ring: box.getSize(new THREE.Vector3()).length(),
      tip: child.worldToLocal(center.clone()),
    };
  });
  const biggest = Math.max(1e-6, ...parts.filter((part) => part.petal).map((part) => part.ring));
  // The cup: the highest piece on the axis. "orbit" hides it so the petals read as a flower.
  const middle = parts.filter((part) => !part.petal).sort((a, b) => b.height - a.height);
  if (middle[0]) middle[0].cup = true;
  for (const part of parts) part.ring = ORBIT_INNER + (1 - ORBIT_INNER) * (part.ring / biggest);
  return parts;
}

export function mountTrophy(mount: HTMLElement, initial: TrophyName): Trophy {
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  } catch {
    return { variant: () => initial, setVariant() {}, dispose() {} };
  }
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.9;
  // The mount is fixed over the whole screen (style.css) so the trophy can follow you down the page; the stage it
  // sits in still sets its stacking, so the name stays on top in the hero and later content paints over it.
  mount.append(renderer.domElement);
  const stage = mount.parentElement ?? mount;

  const scene = new THREE.Scene();
  const env = streakEnvironment(renderer);
  scene.environment = env.texture;
  const rim = new THREE.DirectionalLight(0x3d7bff, 3);
  rim.position.set(-2, 3, -4);
  scene.add(rim);

  const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 100);
  camera.position.set(0, 2, 10);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();

  const pivot = new THREE.Group();
  const embers = createEmbers();
  const glowMap = glowTexture();
  const makeGlow = () => {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({
      map: glowMap, transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
    }));
    mesh.renderOrder = 2;
    return mesh;
  };
  const glow = makeGlow(); // the fire line it stands in
  const fx = makeGlow(); // a burn line sweeping up, or the flare
  scene.add(pivot, embers.points, glow, fx);

  // The model sits in the pivot with its top at y = 0 and a height of 1.
  let current = initial;
  let model: THREE.Object3D | null = null;
  let width = 0.55;
  let samples: Float32Array = new Float32Array(0);
  let parts: Part[] = [];
  let disposed = false;

  const show = (obj: THREE.Object3D) => {
    if (model) {
      pivot.remove(model);
      model.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose(); });
    }
    parts = collectParts(obj);
    posed = -1;
    const box = new THREE.Box3().setFromObject(obj);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const k = 1 / size.y;
    const wrap = new THREE.Group().add(obj);
    wrap.scale.setScalar(k);
    wrap.position.set(-center.x * k, -box.max.y * k, -center.z * k);
    wrap.updateMatrixWorld(true);
    width = size.x * k;
    samples = sampleSurface(wrap, 4000);
    model = wrap;
    pivot.add(wrap);
  };

  // Puts every piece where it is at point p (0 = start, 1 = end) of a style's animation. "explode" and "orbit" keep
  // moving while held, so they're set every frame.
  let posed = -1;
  let posedStyle: StopStyle = 'assemble';
  const orbit = { c: new THREE.Vector3(), r: 0, turn: 0 };
  const camRight = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);
  const camUp = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
  const q = new THREE.Vector3();
  const tipNow = new THREE.Vector3();
  const face = new THREE.Quaternion();
  const twist = new THREE.Quaternion();
  const parentTurn = new THREE.Quaternion();
  const zAxis = new THREE.Vector3(0, 0, 1);
  const yAxis = new THREE.Vector3(0, 1, 0);
  const pose = (style: StopStyle, p: number, time: number) => {
    const moving = style === 'explode' || style === 'orbit';
    if (!moving && p === posed && style === posedStyle) return;
    posed = p;
    posedStyle = style;
    for (const part of parts) {
      const { obj } = part;
      const e = ease(clamp01((p - part.delay) / (1 - STAGGER)));
      obj.visible = true;
      if (style === 'assemble' || style === 'reform') {
        const off = 1 - e;
        const turn = style === 'assemble' ? 0.6 : 0.4;
        obj.scale.copy(part.scale);
        obj.position.copy(part.pos).addScaledVector(style === 'assemble' ? part.scatter : part.rise, off);
        obj.rotation.set(part.rot.x + part.spin.x * off * turn, part.rot.y, part.rot.z + part.spin.z * off * turn);
      } else if (style === 'explode') {
        // All together, then breathing a little while held apart.
        obj.scale.copy(part.scale);
        obj.position.copy(part.pos).addScaledVector(part.apart, ease(p) * (1 + 0.06 * Math.sin(time / 800)));
        obj.rotation.copy(part.rot);
      } else if (part.cup) {
        // Shrinks away around its own middle as the petals open.
        const k = 1 - e;
        obj.visible = k > 0.001;
        obj.rotation.copy(part.rot);
        obj.scale.copy(part.scale).multiplyScalar(Math.max(k, 0.001));
        obj.position.copy(part.pos).addScaledVector(tipNow.copy(part.tip).multiply(part.scale).applyQuaternion(part.quat), 1 - k);
      } else if (!part.petal || e === 0) {
        obj.scale.copy(part.scale);
        obj.position.copy(part.pos);
        obj.rotation.copy(part.rot);
      } else if (obj.parent) {
        // A petal: flat to the screen and pointing out from the middle like a flower, with a slight flutter. Worked
        // out in world space, so it doesn't turn with the trophy, then taken into its parent's space.
        const a = part.phase + orbit.turn;
        const r = orbit.r * part.ring;
        face.copy(camera.quaternion)
          .multiply(twist.setFromAxisAngle(zAxis, a - Math.PI / 2))
          .multiply(twist.setFromAxisAngle(yAxis, Math.sin(time / 900 + part.phase * 3) * 0.25));
        face.premultiply(obj.parent.getWorldQuaternion(parentTurn).invert());
        obj.quaternion.slerpQuaternions(part.quat, face, e);
        obj.scale.copy(part.scale).multiplyScalar(1 + (ORBIT_PETAL - 1) * e);
        q.copy(orbit.c).addScaledVector(camRight, Math.cos(a) * r).addScaledVector(camUp, Math.sin(a) * r);
        obj.parent.worldToLocal(q);
        q.sub(tipNow.copy(part.tip).multiply(obj.scale).applyQuaternion(obj.quaternion));
        obj.position.lerpVectors(part.pos, q, e);
      }
    }
  };

  const setVariant = (name: TrophyName) => {
    current = name;
    if (!MODEL_URL) show(TROPHIES[name]({ metal, gem }));
  };

  if (MODEL_URL) {
    new GLTFLoader().load(
      MODEL_URL,
      (gltf) => {
        if (disposed) return;
        gltf.scene.traverse((o) => {
          if (!(o instanceof THREE.Mesh)) return;
          const list: THREE.Material[] = Array.isArray(o.material) ? o.material : [o.material];
          const next = list.map((m) => (isGem(m.name) || isGem(o.name) ? gem : metal));
          o.material = Array.isArray(o.material) ? next : next[0];
        });
        show(gltf.scene);
      },
      undefined,
      (err) => { console.warn('Trophy model failed to load, using a built-in one.', err); if (!disposed) show(TROPHIES[current]({ metal, gem })); },
    );
  } else {
    setVariant(initial);
  }
  renderer.compileAsync(scene, camera).catch(() => {});

  // Screen px to the z = 0 plane in world space.
  const view = { w: 1, h: 1 };
  const ray = new THREE.Vector3();
  const worldAt = (px: number, py: number) => {
    ray.set((px / view.w) * 2 - 1, 1 - (py / view.h) * 2, 0.5).unproject(camera).sub(camera.position);
    const t = -camera.position.z / ray.z;
    return { x: camera.position.x + ray.x * t, y: camera.position.y + ray.y * t };
  };

  // Spawns embers from surface points between two heights (world space).
  const emit = (lo: number, hi: number, count: number, s: number) => {
    const n = samples.length / 3;
    const find = (y: number) => {
      let a = 0, b = n;
      while (a < b) { const m = (a + b) >> 1; if (samples[m * 3 + 1] < y) a = m + 1; else b = m; }
      return a;
    };
    const from = find((lo - pivot.position.y) / pivot.scale.y);
    const to = find((hi - pivot.position.y) / pivot.scale.y);
    if (to <= from) return;
    const cos = Math.cos(pivot.rotation.y), sin = Math.sin(pivot.rotation.y);
    for (let c = Math.floor(count + Math.random()); c > 0; c--) {
      const i = (from + Math.floor(Math.random() * (to - from))) * 3;
      const x = samples[i], y = samples[i + 1], z = samples[i + 2];
      embers.spawn(pivot.position.x + (x * cos + z * sin) * s, pivot.position.y + y * s, (z * cos - x * sin) * s, s);
    }
  };

  // Fits the trophy (top at topPx, heightPx tall, centred on cx; screen px) and returns its world scale.
  const place = (cx: number, topPx: number, heightPx: number, midY = topPx + heightPx / 2) => {
    const top = worldAt(cx, topPx);
    const s = ((worldAt(view.w / 2 + (heightPx * width) / 2, midY).x - worldAt(view.w / 2, midY).x) * 2) / width;
    pivot.scale.setScalar(s);
    pivot.position.set(top.x, top.y, 0);
    return s;
  };

  type Stop = { el: HTMLElement; style: StopStyle };
  const stops: Stop[] = [...document.querySelectorAll<HTMLElement>('[data-trophy]')].map((el) => {
    const style = el.dataset.trophy as StopStyle;
    return { el, style: STYLES.includes(style) ? style : 'assemble' };
  });

  // The trophy after the hero: one section's at a time. reveal is its bottom-up burn-in (1 = done), pose how far its
  // animation has played, away how far it has burned out (1 = gone), cx where it is across the screen (px).
  const cur = { stop: null as Stop | null, reveal: 0, pose: 0, away: 0, cx: 0, since: 0, locked: false, lockedAt: -Infinity };
  const begin = (st: Stop, cx: number, time: number) => {
    Object.assign(cur, { stop: st, reveal: st.style === 'reform' ? 1 : 0, pose: 0, away: 0, cx, since: time, locked: false });
  };
  // "explode" and "orbit" start from the whole trophy and can play backwards to it; "assemble" and "reform" end whole.
  const startsWhole = (style: StopStyle) => style === 'explode' || style === 'orbit';
  // Whether the trophy can change from what's showing into the next section's animation without burning away.
  const canMorph = () => {
    const from = cur.stop;
    if (!from || cur.away > 0 || cur.reveal < 1) return false;
    return startsWhole(from.style) || cur.pose >= 1;
  };

  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const target = () => {
    const max = document.documentElement.scrollHeight - innerHeight;
    return max > 0 ? (scrollY / max) * Math.PI * 2 : 0;
  };
  let angle = target();
  let spin = 0;
  let last = 0;
  let lastStageTop = NaN;
  let blur = 0;
  let filter = '';

  // Always full sharpness at the screen's own pixel ratio (phones included); no dropping resolution on slow frames.
  // Read again on every resize: browser zoom changes it (zoomed out to 33% it's a third), and a stale one renders
  // the canvas far bigger than the screen can show.

  const render = (time: number) => {
    const dt = Math.min((time - last) / 1000, 0.1);
    last = time;
    const { w, h } = view;
    const calm = still.matches;

    if (calm) {
      angle = target();
      pivot.rotation.y = angle;
    } else {
      angle += (target() - angle) * (1 - Math.pow(0.92, dt * 60));
      spin += SPIN_SPEED * dt;
      pivot.rotation.y = angle + spin + Math.sin(time / 1800) * THREE.MathUtils.degToRad(4);
      burn.uTime.value = time / 1000;
    }

    // Where the hero ends on screen (its bottom edge; at or above 0 once it has scrolled away).
    const heroEdge = stage.getBoundingClientRect().bottom;
    // The trophy's size and height after the hero: the hero's own. On the side it sits just right of the text column.
    const H = Math.min((h - hero.top - 32) / 0.93, (w - hero.cx) * 2 * 0.9 / width);
    const W = H * width;
    const textRight = (stops[0]?.el.getBoundingClientRect().right ?? w) - 24; // .wrap's side padding
    const sideCx = Math.min(textRight + 24 + W / 2, w - W / 2 + OFFSCREEN * W);
    const spot = (st: Stop) => (STOPS[st.style].middle ? w / 2 : sideCx);
    const glide = (to: number) => {
      cur.cx = calm || Math.abs(to - cur.cx) < 2 ? to : cur.cx + (to - cur.cx) * (1 - Math.pow(0.85, dt * 60));
    };

    // Which section wants the trophy: the last one reached (the current one holds on until backAt).
    let want: Stop | null = null;
    if (hero.side && hero.burn >= 1 && heroEdge <= 0) {
      const atEnd = scrollY >= document.documentElement.scrollHeight - innerHeight - 2;
      for (let i = 0; i < stops.length; i++) {
        const st = stops[i];
        const r = st.el.getBoundingClientRect();
        const line = (st === cur.stop ? STOPS[st.style].backAt : STOPS[st.style].enterAt) * h;
        if ((r.top < line || (atEnd && i === stops.length - 1)) && r.bottom > LEAVE_AT * h) want = st;
      }
    }

    if (hero.burn < 1 || !hero.side) {
      cur.stop = null; // the hero has it: every section starts fresh on the way down
    } else if (!cur.stop) {
      if (want) begin(want, spot(want), time);
    } else if (cur.stop === want) {
      // Staying: un-burn if it had started to leave, burn in, play, and glide into place while it does.
      const { style } = cur.stop;
      cur.away = calm ? 0 : Math.max(0, cur.away - dt / LEAVE_SECONDS);
      glide(spot(cur.stop));
      cur.reveal = calm ? 1 : Math.min(1, cur.reveal + dt / REVEAL_SECONDS[style]);
      if (calm) cur.pose = 1;
      else if (cur.reveal >= POSE_AFTER[style]) cur.pose = Math.min(1, cur.pose + dt / STOPS[style].seconds);
    } else if (want && canMorph()) {
      // Change in place: play back to the whole trophy, then hand over (the next one glides over as it plays).
      const { style } = cur.stop;
      // Into "reform": glide over while the pieces fly back together, so they lock as it lands.
      if (want.style === 'reform') glide(spot(want));
      if (startsWhole(style) && cur.pose > 0 && !calm) cur.pose = Math.max(0, cur.pose - dt / (STOPS[style].seconds * 0.6));
      else {
        cur.stop = want;
        cur.pose = startsWhole(want.style) ? 0 : 1; // back to "assemble": shown whole, no replay
        // "reform" skips its rise (it's whole already) but still gets its lock: the flare and burst of embers.
        cur.locked = want.style !== 'reform' || calm;
      }
    } else {
      // Burn away, then the next one starts fresh.
      cur.away = calm ? 1 : Math.min(1, cur.away + dt / LEAVE_SECONDS);
      if (cur.away >= 1) {
        cur.stop = null;
        if (want) begin(want, spot(want), time);
      }
    }

    const inHero = hero.burn < 1;
    pivot.visible = inHero || cur.stop !== null;
    glow.visible = fx.visible = false;
    let blurTo = 0;

    if (inHero) {
      // The hero, as before, but in screen px: the stage scrolls away at the end while the canvas stays put.
      const stageTop = stage.getBoundingClientRect().top;
      // Embers float in world space: once the stage scrolls, move them with it.
      if (!Number.isNaN(lastStageTop) && stageTop !== lastStageTop) {
        embers.shift((lastStageTop - stageTop) * (worldAt(w / 2, h / 2).y - worldAt(w / 2, h / 2 + 1).y));
      }
      lastStageTop = stageTop;
      const avail = Math.max(h - hero.top, 100);
      // Desktop: the whole trophy, as tall as the screen allows, in the right-hand column.
      const sidePx = Math.min((h - hero.top - 32) / 0.93, (w - hero.cx) * 2 * 0.9 / width) * width;
      const widthPx = hero.side ? sidePx : w < 700 ? w * 0.9 : Math.min(w * 0.72, (avail / 0.5) * width);
      const cutPx = stageTop + Math.min(h - 24, hero.top + (widthPx / width) * 0.93);
      const cx = hero.side ? hero.cx : w / 2;
      const s = place(cx, stageTop + hero.top, widthPx / width, (stageTop + hero.top + cutPx) / 2);
      const cut = worldAt(cx, cutPx);
      pose('assemble', 1, time);

      const ceiling = pivot.position.y + 0.12 * s;
      burn.uSize.value = s;
      burn.uCut.value = THREE.MathUtils.lerp(cut.y, ceiling, hero.burn);
      burn.uTop.value = THREE.MathUtils.lerp(cut.y, ceiling, hero.reveal);

      if (!calm) {
        const band = 0.05 * s;
        if (burn.uTop.value - burn.uCut.value > band) {
          const burning = hero.burn > 0 && hero.burn < 1;
          emit(burn.uCut.value, burn.uCut.value + band, dt * (burning ? 700 : 140), s);
          if (hero.reveal < 1) emit(burn.uTop.value - band, burn.uTop.value, dt * 400, s);
        }
      }
      const flame = hero.reveal > 0 && burn.uCut.value < ceiling ? Math.min(1, hero.reveal * 4) * (1 - hero.burn) : 0;
      glow.visible = flame > 0;
      glow.position.set(pivot.position.x, burn.uCut.value, 0);
      glow.scale.set(width * s * 1.3, 0.22 * s, 1);
      glow.material.opacity = flame * (0.75 + 0.1 * Math.sin(time / 90) * Math.sin(time / 37));
    } else {
      lastStageTop = NaN;
    }

    if (!inHero && cur.stop) {
      const { style } = cur.stop;
      const reform = style === 'reform';
      const away = ease(cur.away);
      const cutPx = Math.min(h - 24, hero.top + H * 0.93);
      const s = place(cur.cx, hero.top, H, (hero.top + cutPx) / 2);
      const cutY = worldAt(cur.cx, cutPx).y;
      const topY = worldAt(cur.cx, -0.1 * h).y;
      const ceiling = pivot.position.y + 0.12 * s;

      if (style === 'orbit') {
        const c = worldAt(w / 2, h / 2);
        orbit.c.set(c.x, c.y, 0);
        orbit.r = (worldAt(w / 2 + ORBIT_R * h, h / 2).x - c.x);
        orbit.turn = calm ? 0 : time / 1000 * ORBIT_SPEED + scrollY * ORBIT_SCROLL;
        pivot.updateMatrixWorld(true);
      }
      pose(style, cur.pose, calm ? 0 : time);

      // Burns in from the bottom up to its top, then nothing above is cut (petals fly up there); burns out bottom-up.
      burn.uSize.value = s;
      burn.uTop.value = cur.reveal < 1 ? THREE.MathUtils.lerp(cutY, ceiling, ease(cur.reveal)) : topY;
      burn.uCut.value = THREE.MathUtils.lerp(cutY, topY, away);
      // Scrolling back up: cut it off along the hero's bottom edge so it never shows over the hero.
      if (heroEdge > 0) burn.uTop.value = Math.min(burn.uTop.value, worldAt(cur.cx, heroEdge).y);
      const rising = reform && cur.pose < 1;

      if (!calm) {
        const band = 0.05 * s;
        if (burn.uTop.value - burn.uCut.value > band) {
          emit(burn.uCut.value, burn.uCut.value + band, dt * (cur.away > 0 ? 700 : rising ? 500 : 140), s);
        }
        if (cur.reveal < 1) emit(burn.uTop.value - band, burn.uTop.value, dt * 400, s);
        if ((style === 'assemble' || reform) && cur.pose >= 1 && !cur.locked) {
          cur.locked = true;
          cur.lockedAt = time;
          emit(cutY, ceiling, reform ? 260 : 90, s);
        }
        if (reform && cur.pose >= 1 && cur.away === 0) emit(cutY, ceiling, dt * 30, s); // keeps glowing at the end
        // Orbiting petals leave a trail of embers.
        if (style === 'orbit' && cur.pose > 0 && cur.away === 0) {
          pivot.updateMatrixWorld(true);
          for (const part of parts) {
            if (!part.petal || Math.random() > dt * 3) continue;
            part.obj.localToWorld(q.copy(part.tip));
            embers.spawn(q.x, q.y, q.z, s);
          }
        }
      }

      // The fire line it stands in, as in the hero; hotter while "reform" pieces rise through it.
      const flicker = 0.75 + 0.1 * Math.sin(time / 90) * Math.sin(time / 37);
      const flame = Math.min(1, (time - cur.since) / 250) * (1 - away) * (rising ? 1 : flicker);
      glow.visible = flame > 0 && burn.uCut.value < Math.min(ceiling, burn.uTop.value);
      glow.position.set(pivot.position.x, burn.uCut.value, 0);
      glow.scale.set(width * s * 1.3, 0.22 * s, 1);
      glow.material.opacity = flame;

      const flare = cur.locked ? 1 - (time - cur.lockedAt) / (FLARE_SECONDS * (reform ? 1000 : 600)) : 0;
      if (flare > 0) {
        fx.visible = true;
        fx.position.set(pivot.position.x, pivot.position.y - 0.5 * s, 0);
        fx.scale.set(width * s * (reform ? 3.2 : 2.2), (reform ? 1.1 : 0.8) * s, 1);
        fx.material.opacity = flare * flare * (reform ? 1 : 0.5);
      } else if (cur.reveal < 1) {
        fx.visible = true;
        fx.position.set(pivot.position.x, burn.uTop.value, 0);
        fx.scale.set(width * s * 1.3, 0.22 * s, 1);
        fx.material.opacity = Math.sin(Math.PI * cur.reveal) * 0.8;
      }

      blurTo = STOPS[style].blur;
    }

    // Sharp in the hero, blurred (and a little darker) behind the sections.
    blur = calm ? blurTo : blur + (blurTo - blur) * (1 - Math.pow(0.88, dt * 60));
    const dim = 1 - (1 - BLUR_DIM) * Math.min(1, blur / 8);
    const nextFilter = blur > 0.1 ? `blur(${blur.toFixed(1)}px) brightness(${dim.toFixed(2)})` : '';
    if (nextFilter !== filter) renderer.domElement.style.filter = filter = nextFilter;

    embers.step(dt, time / 1000, pivot.scale.x);
    renderer.render(scene, camera);
  };

  const resize = new ResizeObserver(() => {
    const { clientWidth: w, clientHeight: h } = mount;
    if (!w || !h) return;
    view.w = w;
    view.h = h;
    renderer.setPixelRatio(devicePixelRatio);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    embers.points.material.uniforms.uPx.value = (h * renderer.getPixelRatio()) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
  });
  resize.observe(mount);

  // Render only while the hero or a trophy section is near the screen; clear the canvas when stopping so nothing freezes on it.
  const near = new Set<Element>();
  const visibility = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) near.add(entry.target);
      else near.delete(entry.target);
    }
    if (near.size) {
      renderer.setAnimationLoop(render);
    } else {
      renderer.setAnimationLoop(null);
      renderer.clear();
    }
  }, { rootMargin: '50% 0px' });
  visibility.observe(stage);
  stops.forEach((st) => visibility.observe(st.el));

  return {
    variant: () => current,
    setVariant,
    dispose() {
      disposed = true;
      renderer.setAnimationLoop(null);
      resize.disconnect();
      visibility.disconnect();
      model?.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose(); });
      embers.dispose();
      for (const g of [glow, fx]) { g.geometry.dispose(); g.material.dispose(); }
      glowMap.dispose();
      metal.dispose();
      gem.dispose();
      env.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
