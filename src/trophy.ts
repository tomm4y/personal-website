import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshSurfaceSampler } from 'three/addons/math/MeshSurfaceSampler.js';
import { hero } from './scroll';
import { TROPHIES, type TrophyName } from './trophies';

// if use own model in future set this to '/models/trophy.glb' will replace the built-in versions.
const MODEL_URL: string | null = null;

// Constant spin on top of the scroll-driven turn, in radians per second (0.6 ≈ one turn every 10 s).
const SPIN_SPEED = 0.6;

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

export function mountTrophy(mount: HTMLElement, initial: TrophyName): Trophy {
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  } catch {
    return { variant: () => initial, setVariant() {}, dispose() {} };
  }
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.9;
  mount.append(renderer.domElement);

  const scene = new THREE.Scene();
  const env = streakEnvironment(renderer);
  scene.environment = env.texture;
  const rim = new THREE.DirectionalLight(0x3d7bff, 3);
  rim.position.set(-2, 3, -4);
  scene.add(rim);

  const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 100);
  camera.position.set(0, 2, 10);
  camera.lookAt(0, 0, 0);

  const pivot = new THREE.Group();
  const embers = createEmbers();
  const glow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({
    map: glowTexture(), transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
  }));
  glow.renderOrder = 2;
  scene.add(pivot, embers.points, glow);

  // The model sits in the pivot with its top at y = 0 and a height of 1.
  let current = initial;
  let model: THREE.Object3D | null = null;
  let width = 0.55;
  let samples: Float32Array = new Float32Array(0);
  let disposed = false;

  const show = (obj: THREE.Object3D) => {
    if (model) {
      pivot.remove(model);
      model.traverse((o) => { if (o instanceof THREE.Mesh) o.geometry.dispose(); });
    }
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

  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const target = () => {
    const max = document.documentElement.scrollHeight - innerHeight;
    return max > 0 ? (scrollY / max) * Math.PI * 2 : 0;
  };
  let angle = target();
  let spin = 0;
  let last = 0;

  // If frames run slow (a weak GPU), render at a slightly lower resolution; fast devices stay at full sharpness.
  const maxRatio = Math.min(devicePixelRatio, 2);
  let ratio = maxRatio, slow = 0, frames = 0;
  const adapt = (dt: number) => {
    // Skip the intro (its own shader is busy), pauses and tab switches.
    if (hero.reveal < 1 || dt > 0.05 || document.hidden) return;
    frames++;
    if (dt > 1 / 45) slow++;
    if (frames < 90) return;
    if (slow > 45 && ratio > 1) {
      ratio = Math.max(1, ratio - 0.25);
      renderer.setPixelRatio(ratio);
      renderer.setSize(view.w, view.h, false);
      embers.points.material.uniforms.uPx.value = (view.h * ratio) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
    }
    frames = slow = 0;
  };

  const render = (time: number) => {
    const dt = Math.min((time - last) / 1000, 0.1);
    last = time;
    adapt(dt);
    const { w, h } = view;

    // Size: the cup fills the lower screen on wide screens; the whole trophy fits on narrow ones.
    const avail = Math.max(h - hero.top, 100);
    // Desktop: the whole trophy, as tall as the screen allows, in the right-hand column.
    const sidePx = Math.min((h - hero.top - 32) / 0.93, (w - hero.cx) * 2 * 0.9 / width) * width;
    const widthPx = hero.side ? sidePx : w < 700 ? w * 0.9 : Math.min(w * 0.72, (avail / 0.5) * width);
    const cutPx = Math.min(h - 24, hero.top + (widthPx / width) * 0.93);
    const cx = hero.side ? hero.cx : w / 2;
    const top = worldAt(cx, hero.top);
    const cut = worldAt(cx, cutPx);
    const midY = (hero.top + cutPx) / 2;
    const s = ((worldAt(w / 2 + widthPx / 2, midY).x - worldAt(w / 2, midY).x) * 2) / width;
    pivot.scale.setScalar(s);
    pivot.position.set(top.x, top.y, 0);

    const ceiling = top.y + 0.12 * s;
    burn.uSize.value = s;
    burn.uCut.value = THREE.MathUtils.lerp(cut.y, ceiling, hero.burn);
    burn.uTop.value = THREE.MathUtils.lerp(cut.y, ceiling, hero.reveal);

    if (still.matches) {
      angle = target();
      pivot.rotation.y = angle;
    } else {
      angle += (target() - angle) * (1 - Math.pow(0.92, dt * 60));
      spin += SPIN_SPEED * dt;
      pivot.rotation.y = angle + spin + Math.sin(time / 1800) * THREE.MathUtils.degToRad(4);
      burn.uTime.value = time / 1000;
      const band = 0.05 * s;
      const visible = burn.uTop.value - burn.uCut.value > band;
      if (visible) {
        const burning = hero.burn > 0 && hero.burn < 1;
        emit(burn.uCut.value, burn.uCut.value + band, dt * (burning ? 700 : 140), s);
        if (hero.reveal < 1) emit(burn.uTop.value - band, burn.uTop.value, dt * 400, s);
      }
    }
    embers.step(dt, time / 1000, s);

    const flame = hero.reveal > 0 && burn.uCut.value < ceiling ? Math.min(1, hero.reveal * 4) * (1 - hero.burn) : 0;
    glow.visible = flame > 0;
    glow.position.set(pivot.position.x, burn.uCut.value, 0);
    glow.scale.set(width * s * 1.3, 0.22 * s, 1);
    glow.material.opacity = flame * (0.75 + 0.1 * Math.sin(time / 90) * Math.sin(time / 37));

    renderer.render(scene, camera);
  };

  const resize = new ResizeObserver(() => {
    const { clientWidth: w, clientHeight: h } = mount;
    if (!w || !h) return;
    view.w = w;
    view.h = h;
    renderer.setPixelRatio(ratio);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    embers.points.material.uniforms.uPx.value = (h * renderer.getPixelRatio()) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
  });
  resize.observe(mount);

  const visibility = new IntersectionObserver(([entry]) => {
    renderer.setAnimationLoop(entry.isIntersecting ? render : null);
  });
  visibility.observe(mount);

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
      glow.geometry.dispose();
      glow.material.map?.dispose();
      glow.material.dispose();
      metal.dispose();
      gem.dispose();
      env.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}