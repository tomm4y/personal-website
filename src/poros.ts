import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { burst, disposePixelFx } from './pixelfx';

// poro model; if it fails to load, no poros are shown. MODEL_YAW turns it if it faces the wrong way.
// Clips are matched to moves by name (below) and crossfaded moves without a clip are done procedurally.
const MODEL_URL = '/models/poro.glb';
const MODEL_YAW = 0;
const MODEL_BRIGHTNESS = 2.4; // 1 = the texture as it is; higher is brighter
const CLIP_NAMES: Record<string, RegExp> = { idle: /^idle1$/i, hop: /^jump$/i, spin: /^spin$/i, wiggle: /^wiggle$/i, eat: /^eat$/i };
// Clips mixed in at random while resting, alongside the hop, spin and wiggle.
const RANDOM_CLIPS = /^(poro_idle[234]\.anm|float|happylick|jump)$/i;

// Size after each snack; the snack after the last step pops it (4 clicks).
const STEPS = [1, 1.2, 1.4, 1.6];
const FLIGHT = 0.2; // seconds for the snack to reach the mouth
const CHOMP = 0.36; // whole eat move, including the flight
const SWELL = 0.3;
const RESPAWN = 3;
const CHAT_LINES = [
  'click and feed me lots',
  'need yum yums',
  'ima big belly',
  'will wiggle for food',
];
const CHAT_DURATION = 3;
const firstChatDelay = () => 1 + Math.random() * 0.7;
const chatDelay = () => 1.5 + Math.random() * 4;
const ENTER = 0.65; // seconds a poro takes to fly in from the side of the screen
// A poro on a section title waits for the title's cut-in (see .kinetic in style.css), then hops on this many seconds later.
const TITLE_DELAY = 0.25;
const MINI_LIFE = 1.2;
const BODY_Y = 0.93; // body centre above the feet, in body radii
const LOOK_RANGE = 320; // px: the cursor has to be this close to be watched
// A resting poro is drawn into its own canvas inside its perch (.poro-view), so it scrolls with the page exactly instead
// of being redrawn a frame behind on the full-screen layer. The box, in multiples of the poro's base size: width, room
// above its feet (hops, growing) and below them (squash).
const BOX_W = 3.2;
const BOX_UP = 3.6;
const BOX_DOWN = 0.4;

type State = 'idle' | 'chomp' | 'swell' | 'gone' | 'enter' | 'wait';
type Mood = 'idle' | 'hop' | 'spin' | 'wiggle' | 'eat' | 'clip';
const MOOD_LENGTH: Record<Mood, number> = { idle: 0, hop: 0.75, spin: 1, wiggle: 0.9, eat: CHOMP, clip: 0 };

interface Poro {
  btn: HTMLButtonElement;
  view: HTMLCanvasElement; // its own canvas in the page, used while it's resting
  ctx: CanvasRenderingContext2D;
  drawn: boolean;
  at: THREE.Vector2; // where its feet are this frame, in viewport px
  size: number;
  title?: HTMLElement; // the section title it sits on, if any
  obj: THREE.Object3D;
  mouth?: THREE.Object3D;
  eyes: THREE.Object3D[];
  mixer?: THREE.AnimationMixer;
  actions: Partial<Record<Mood, THREE.AnimationAction>>;
  extras: THREE.AnimationAction[]; // the random pool
  clip?: THREE.AnimationAction; // the one playing when mood is 'clip'
  snack: THREE.Mesh;
  snackFrom: THREE.Vector2;
  near: boolean;
  state: State;
  t: number;
  feeds: number;
  queued: number;
  bubble: HTMLSpanElement;
  firstChatAt?: number;
  chatUntil?: number;
  chatWait?: number;
  grow: { from: number; to: number; t: number };
  mood: Mood;
  moodT: number;
  nextMood: number;
  speed: number; // each poro moves at its own pace
  phase: number;
  squash: number; // seconds since the last bounce started
  blink: number; // time of the next blink
  look: THREE.Vector2;
  from: THREE.Vector2; // where an entrance starts, in viewport px
}

interface Mini { obj: THREE.Object3D; x: number; y: number; vx: number; vy: number; spin: THREE.Vector3; size: number }
interface MiniBurst { minis: Mini[]; mats: { mat: THREE.Material; opacity: number }[]; t: number }
interface Puff { sprite: THREE.Sprite; life: number; vx: number; vy: number; size: number }

const { lerp, clamp } = THREE.MathUtils;
const backOut = (t: number) => 1 + 2.70158 * (t - 1) ** 3 + 1.70158 * (t - 1) ** 2;
const inOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);

// The snack: a glossy cinnamon roll with a swirl on top, about a quarter of the poro's size.
function buildSnack(): { geo: THREE.BufferGeometry; mat: THREE.MeshPhysicalMaterial } {
  const R = 0.25;
  const geo = new THREE.LatheGeometry(
    [[0, -0.06], [0.17, -0.066], [0.235, -0.045], [R, -0.005], [0.24, 0.035], [0.2, 0.062], [0.1, 0.072], [0, 0.074]].map(([x, y]) => new THREE.Vector2(x, y)),
    40,
  );
  // Planar UVs from above, so the swirl lands on the top face.
  const pos = geo.getAttribute('position');
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i) / (2 * R) + 0.5, pos.getZ(i) / (2 * R) + 0.5);
  geo.computeVertexNormals();

  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const c = canvas.getContext('2d')!;
  c.fillStyle = '#c8843a';
  c.fillRect(0, 0, size, size);
  c.strokeStyle = '#6b3a1a';
  c.lineWidth = 9;
  c.lineCap = 'round';
  c.beginPath();
  for (let a = 0; a < Math.PI * 10; a += 0.05) {
    const r = 4 + a * 3.9;
    c.lineTo(size / 2 + Math.cos(a) * r, size / 2 + Math.sin(a) * r);
  }
  c.stroke();
  const edge = c.createRadialGradient(size / 2, size / 2, size * 0.3, size / 2, size / 2, size / 2);
  edge.addColorStop(0, 'rgba(70, 35, 12, 0)');
  edge.addColorStop(1, 'rgba(70, 35, 12, 0.7)');
  c.fillStyle = edge;
  c.fillRect(0, 0, size, size);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return { geo, mat: new THREE.MeshPhysicalMaterial({ map, roughness: 0.4, clearcoat: 0.6, clearcoatRoughness: 0.25 }) };
}

function puffTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const c = canvas.getContext('2d')!;
  const g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255, 255, 255, 1)');
  g.addColorStop(1, 'rgba(255, 255, 255, 0)');
  c.fillStyle = g;
  c.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(canvas);
}

// Scales a loaded model to a height of 2, standing on y = 0.
function normalise(obj: THREE.Object3D): THREE.Object3D {
  const box = new THREE.Box3().setFromObject(obj);
  const size = box.getSize(new THREE.Vector3());
  const k = 2 / size.y;
  const wrap = new THREE.Group().add(obj);
  wrap.scale.setScalar(k);
  wrap.position.set(-(box.min.x + size.x / 2) * k, -box.min.y * k, -(box.min.z + size.z / 2) * k);
  return wrap;
}

// Every data-perch-always spot, plus one random spot from the rest of each group.
function pickPerches(): HTMLElement[] {
  const always: HTMLElement[] = [];
  const groups = new Map<string, HTMLElement[]>();
  for (const el of document.querySelectorAll<HTMLElement>('[data-perch]')) {
    if (el.hasAttribute('data-perch-always')) always.push(el);
    else groups.set(el.dataset.perch!, [...(groups.get(el.dataset.perch!) ?? []), el]);
  }
  return [...always, ...[...groups.values()].map((list) => list[Math.floor(Math.random() * list.length)])];
}

export function mountPoros(): () => void {
  const perches = pickPerches();
  if (!perches.length) return () => {};
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  } catch {
    return () => {};
  }
  const canvas = renderer.domElement;
  canvas.className = 'fx-layer';
  canvas.setAttribute('aria-hidden', 'true');
  renderer.setPixelRatio(devicePixelRatio);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  document.body.append(canvas);

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const room = new RoomEnvironment();
  const env = pmrem.fromScene(room, 0.04);
  pmrem.dispose();
  room.dispose();
  scene.environment = env.texture;
  const key = new THREE.DirectionalLight(0xffffff, 1.4);
  key.position.set(-1, 2, 3);
  scene.add(key);

  // Camera in viewport px: x to the right, y negated, so a screen point (x, y) sits at (x, -y).
  const camera = new THREE.OrthographicCamera(0, 1, 0, -1, -2000, 2000);
  camera.position.z = 1000;
  const view = { w: 1, h: 1 };
  // Frames one resting poro for its own canvas. Only the poros are on layer 1, so snacks, steam and pops stay on the
  // full-screen layer.
  const local = new THREE.OrthographicCamera(0, 1, 0, -1, -2000, 2000);
  local.position.z = 1000;
  local.layers.set(1);
  key.layers.enable(1);
  const buffer = new THREE.Vector2();

  const still = matchMedia('(prefers-reduced-motion: reduce)');
  let template: THREE.Object3D = new THREE.Group(); // replaced by the model once it loads
  let clips: THREE.AnimationClip[] = [];
  const snack = buildSnack();
  const puffMap = puffTexture();
  const puffs: Puff[] = Array.from({ length: 24 }, () => {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: puffMap, transparent: true, depthWrite: false, opacity: 0 }));
    sprite.visible = false;
    scene.add(sprite);
    return { sprite, life: 0, vx: 0, vy: 0, size: 1 };
  });
  let nextPuff = 0;
  const bursts: MiniBurst[] = [];
  const pointer = new THREE.Vector2(-1e4, -1e4);
  const lookAt = new THREE.Vector2();
  let running = false;
  let disposed = false;
  let ready = false; // hide the poros (and ignore clicks) until the model has loaded
  let last = 0;

  const actionOf = (p: Poro) => (p.mood === 'clip' ? p.clip : p.actions[p.mood]);
  const moodLength = (p: Poro) => actionOf(p)?.getClip().duration ?? MOOD_LENGTH[p.mood];
  const setMood = (p: Poro, mood: Mood, clip?: THREE.AnimationAction) => {
    const prev = actionOf(p) ?? p.actions.idle;
    p.mood = mood;
    p.clip = clip;
    p.moodT = 0;
    const next = actionOf(p) ?? p.actions.idle;
    if (!next) return;
    if (next === prev) {
      if (mood !== 'idle') next.reset().play(); // fed again mid-bite: start the clip over
      return;
    }
    next.reset().fadeIn(0.15).play();
    prev?.fadeOut(0.15);
  };

  const dress = (p: Poro) => {
    scene.remove(p.obj);
    p.mixer?.stopAllAction();
    p.obj = cloneSkinned(template);
    p.mouth = p.obj.getObjectByName('mouth') ?? p.obj.getObjectByName('Tongue1');
    p.eyes = [];
    p.obj.traverse((o) => { if (o.name === 'eye') p.eyes.push(o); });
    p.actions = {};
    p.extras = [];
    p.mixer = clips.length ? new THREE.AnimationMixer(p.obj) : undefined;
    if (p.mixer) {
      for (const clip of clips.filter((c) => RANDOM_CLIPS.test(c.name))) {
        const action = p.mixer.clipAction(clip);
        action.setLoop(THREE.LoopOnce, 1);
        action.clampWhenFinished = true;
        p.extras.push(action);
      }
      for (const mood of Object.keys(MOOD_LENGTH) as Mood[]) {
        const clip = CLIP_NAMES[mood] && clips.find((c) => CLIP_NAMES[mood].test(c.name));
        if (!clip) continue;
        const action = p.mixer.clipAction(clip);
        if (mood !== 'idle') {
          action.setLoop(THREE.LoopOnce, 1);
          action.clampWhenFinished = true;
        }
        p.actions[mood] = action;
      }
      p.actions.idle ??= p.mixer.clipAction(clips[0]);
      p.actions.idle.play();
      p.mixer.timeScale = p.speed;
    }
    p.mood = 'idle';
    p.obj.traverse((o) => o.layers.enable(1));
    scene.add(p.obj);
  };

  const feed = (p: Poro) => {
    if (!ready || p.feeds + p.queued >= STEPS.length) return;
    if (p.state === 'chomp') {
      p.queued++;
      return;
    }
    if (p.state !== 'idle') return;
    p.feeds++;
    p.state = 'chomp';
    p.t = 0;
    p.snackFrom.set(Math.random() < 0.5 ? -1 : 1, 0);
    setMood(p, 'eat');
    p.btn.setAttribute('aria-label', p.feeds < STEPS.length ? `Feed the fluffball (fed ${p.feeds} times)` : 'The fluffball is about to pop');
    wake();
  };

  const pop = (p: Poro, x: number, y: number, px: number) => {
    p.state = 'gone';
    p.t = 0;
    p.btn.disabled = true;
    const cy = y - BODY_Y * px;
    burst(x, cy, { hearts: 28, sparkles: 22, speed: 520 });
    if (still.matches) return;
    // Minis share the template's geometry; each burst gets one set of materials to fade.
    const mats = new Map<THREE.Material, THREE.Material>();
    const fade = (m: THREE.Material) => {
      let copy = mats.get(m);
      if (!copy) {
        copy = m.clone();
        copy.transparent = true;
        mats.set(m, copy);
      }
      return copy;
    };
    const minis: Mini[] = [];
    for (let i = 8 + Math.floor(Math.random() * 5); i > 0; i--) {
      const body = cloneSkinned(template);
      body.position.y = -BODY_Y; // tumble around the middle, not the feet
      body.traverse((o) => {
        if (o instanceof THREE.Mesh) o.material = Array.isArray(o.material) ? o.material.map(fade) : fade(o.material);
      });
      const obj = new THREE.Group().add(body);
      const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.6;
      const speed = 260 + Math.random() * 380;
      minis.push({
        obj, x: x + Math.cos(a) * px * 0.4, y: cy + Math.sin(a) * px * 0.4, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed,
        spin: new THREE.Vector3((Math.random() - 0.5) * 16, (Math.random() - 0.5) * 12, (Math.random() - 0.5) * 16), size: px * 0.25,
      });
      scene.add(obj);
    }
    bursts.push({ minis, mats: [...mats.values()].map((mat) => ({ mat, opacity: mat.opacity })), t: 0 });
  };

  const poros: Poro[] = perches.map((perch) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'poro-hit';
    btn.setAttribute('aria-label', 'Feed the fluffball');
    const [lo, hi] = (perch.dataset.perchX ?? '0.2-0.8').split('-').map(Number);
    btn.style.left = `${(lo + Math.random() * (hi - lo)) * 100}%`;
    const bubble = document.createElement('span');
    bubble.className = 'poro-bubble';
    bubble.hidden = true;
    btn.append(bubble);
    const view = document.createElement('canvas');
    view.className = 'poro-view';
    view.setAttribute('aria-hidden', 'true');
    perch.append(view, btn);
    const bun = new THREE.Mesh(snack.geo, snack.mat);
    bun.visible = false;
    scene.add(bun);
    const p: Poro = {
      btn, view, ctx: view.getContext('2d')!, drawn: false, at: new THREE.Vector2(), size: 0, obj: new THREE.Group(), eyes: [], actions: {}, extras: [], snack: bun, snackFrom: new THREE.Vector2(), near: false, state: 'idle', t: 0, feeds: 0, queued: 0, bubble,
      grow: { from: 1, to: 1, t: 1 }, mood: 'idle', moodT: 0, nextMood: 1 + Math.random() * 3, speed: 0.8 + Math.random() * 0.45,
      phase: Math.random() * 6, squash: 9, blink: 0, look: new THREE.Vector2(), from: new THREE.Vector2(),
    };
    if (perch.classList.contains('kinetic')) {
      p.title = perch;
      p.state = 'wait';
      btn.disabled = true;
    }
    dress(p);
    btn.addEventListener('click', () => feed(p));
    return p;
  });

  const speakers = new Set<Poro>();
  let lastLine = '';

  const frame = (time: number) => {
    const dt = Math.min((time - last) / 1000, 0.05);
    last = time;
    const now = time / 1000;
    const calm = still.matches;
    let busy = bursts.length > 0 || puffs.some((f) => f.life > 0);

    for (const p of poros) {
      p.t += dt;
      p.squash += dt;
      p.moodT += dt * p.speed;
      p.mixer?.update(dt);
      const rect = p.btn.getBoundingClientRect();
      const size = p.btn.offsetWidth;
      let x = rect.left + rect.width / 2;
      let y = rect.bottom;
      p.grow.t = Math.min(1, p.grow.t + dt / 0.3);
      let scale = lerp(p.grow.from, p.grow.to, calm ? 1 : backOut(p.grow.t));
      let shake = p.feeds >= 2 ? (p.feeds - 1) * 0.06 : 0; // nervous from the second snack on
      let open = 0;

      // Title poros: hidden until the title has cut in, and hidden again (fed or not) once it resets.
      if (p.title) {
        const shown = p.title.classList.contains('is-in');
        if (!shown && p.state !== 'wait') {
          p.state = 'wait';
          p.feeds = 0;
          p.queued = 0;
          p.grow = { from: 1, to: 1, t: 1 };
          scale = 1;
          shake = 0;
          p.snack.visible = false;
          p.btn.disabled = true;
          p.btn.setAttribute('aria-label', 'Feed the fluffball');
          setMood(p, 'idle');
        }
        if (p.state === 'wait') {
          if (!shown) p.t = 0;
          else if (p.t >= (calm ? 0 : TITLE_DELAY)) {
            p.state = calm ? 'idle' : 'enter';
            p.from.set(x < view.w / 2 ? -size : view.w + size, y - view.h * 0.3);
            p.t = 0;
            p.btn.disabled = false;
          }
        }
      }

      if (p.state === 'chomp') {
        const px = (size / 2) * scale;
        const mouthY = y - (BODY_Y - 0.14) * px;
        if (p.t < FLIGHT) {
          // The bun arcs in from the side, spinning on its axis, trailing a little steam.
          const k = p.t / FLIGHT;
          const sx = x + p.snackFrom.x * px * 2.6, sy = mouthY - px * 2.2;
          p.snack.visible = true;
          p.snack.position.set(lerp(sx, x, k), -(lerp(sy, mouthY, k * k) - Math.sin(Math.PI * k) * px * 0.6), px * 1.3);
          p.snack.scale.setScalar(px * (1 - 0.25 * k));
          p.snack.rotation.set(0.55, now * 14, 0.2 * p.snackFrom.x);
          open = Math.min(1, k * 1.5);
          if (!calm && Math.random() < dt * 40) {
            const f = puffs[nextPuff];
            nextPuff = (nextPuff + 1) % puffs.length;
            f.sprite.position.copy(p.snack.position);
            f.life = 1;
            f.vx = (Math.random() - 0.5) * 30;
            f.vy = 40 + Math.random() * 30;
            f.size = px * 0.18;
          }
        } else if (p.snack.visible) {
          p.snack.visible = false;
          p.squash = 0;
          if (p.feeds < STEPS.length) p.grow = { from: scale, to: STEPS[p.feeds], t: 0 };
        }
        if (p.t >= CHOMP) {
          p.t = 0;
          if (p.feeds >= STEPS.length) p.state = 'swell';
          else {
            p.state = 'idle';
            if (p.queued > 0) {
              p.queued--;
              feed(p);
            } else if (!p.actions.eat) setMood(p, 'hop'); // a happy hop after each snack; an Eat clip just plays out
          }
        }
      }
      if (p.state === 'swell') {
        const k = Math.min(1, p.t / SWELL);
        scale = STEPS[STEPS.length - 1] * (1 + 0.22 * k * k);
        shake = 0.1 + 0.15 * k;
        if (k >= 1) pop(p, x, y, (size / 2) * scale);
      }
      if (p.state === 'gone') {
        busy = true;
        if (p.t >= RESPAWN) {
          p.feeds = 0;
          p.queued = 0;
          p.grow = { from: 1, to: 1, t: 1 };
          scale = 1;
          shake = 0;
          p.btn.disabled = false;
          p.btn.setAttribute('aria-label', 'Feed the fluffball');
          dress(p);
          const onScreen = rect.bottom > 0 && rect.top < view.h;
          p.state = onScreen && !calm ? 'enter' : 'idle';
          p.from.set(x < view.w / 2 ? -size : view.w + size, y - view.h * 0.3);
          p.t = 0;
        }
      }
      let roll = 0;
      if (p.state === 'enter') {
        const k = Math.min(1, p.t / ENTER);
        roll = (1 - k) * 0.8 * Math.sign(p.from.x - x);
        x = lerp(p.from.x, x, k);
        y = lerp(p.from.y, y, k) - Math.sin(Math.PI * k) * 180;
        if (k >= 1) {
          p.state = 'idle';
          p.squash = 0;
        }
      }

      // Reserve a still pose for the first greeting on each appearance.
      const inView = ready && p.near && rect.top >= 80 && y <= view.h;
      const greet = inView && p.state === 'idle' && !p.btn.disabled && !p.feeds;
      if (!greet) {
        p.firstChatAt = undefined;
      } else if (p.firstChatAt === undefined) {
        if (p.mood !== 'idle') setMood(p, 'idle');
        p.firstChatAt = now + firstChatDelay();
        p.nextMood = p.firstChatAt + CHAT_DURATION;
      }

      // Random moves while resting, each poro on its own clock.
      if (p.state === 'idle' && !calm) {
        if (p.mood === 'idle' && (inView || p.feeds) && now > p.nextMood) {
          if (p.extras.length && Math.random() < 0.65) setMood(p, 'clip', p.extras[Math.floor(Math.random() * p.extras.length)]);
          else setMood(p, (['hop', 'spin', 'wiggle'] as Mood[])[Math.floor(Math.random() * 3)]);
        } else if (p.mood !== 'idle' && p.moodT >= moodLength(p)) {
          setMood(p, 'idle');
          p.nextMood = now + (2 + Math.random() * 4) / p.speed;
        }
      }

      // Procedural pose, skipped for a move the model has its own clip for.
      let lift = 0, dx = 0, sy = 1, sx = 1, turn = 0, tilt = 0;
      if (!calm) {
        lift = 0.04 + Math.sin(now * 1.6 * p.speed + p.phase) * 0.035; // float and bob
        tilt = Math.sin(now * 0.9 * p.speed + p.phase) * 0.03;
        const k = clamp(p.moodT / (moodLength(p) || 1), 0, 1);
        if (!actionOf(p)) {
          if (p.mood === 'hop') {
            if (k < 0.2) { sy = 1 - 0.2 * (k / 0.2); sx = 1 + 0.12 * (k / 0.2); }
            else if (k < 0.8) { const a = (k - 0.2) / 0.6; lift += Math.sin(Math.PI * a) * 0.9; sy = 1 + 0.12 * Math.abs(Math.cos(Math.PI * a)); sx = 1 - 0.06 * Math.abs(Math.cos(Math.PI * a)); }
            else { const a = Math.sin(Math.PI * (k - 0.8) / 0.2); sy = 1 - 0.18 * a; sx = 1 + 0.1 * a; }
          } else if (p.mood === 'spin') {
            turn = Math.PI * 2 * inOut(k);
            lift += Math.sin(Math.PI * k) * 0.25;
            sy = 1 + 0.05 * Math.sin(Math.PI * 2 * k);
          } else if (p.mood === 'wiggle') {
            const w = Math.sin(k * Math.PI * 6) * (1 - k);
            tilt += w * 0.2;
            dx = w * 0.08;
          }
        }
      }

      const px = (size / 2) * scale;
      const bounce = Math.exp(-p.squash * 7) * Math.cos(p.squash * 24);
      sy *= 1 - 0.2 * bounce;
      sx *= 1 + 0.12 * bounce;
      const jitter = calm ? 0 : shake;
      // Look: turn toward the cursor when it comes near.
      const near = clamp(1 - Math.hypot(pointer.x - x, pointer.y - (y - px)) / LOOK_RANGE, 0, 1);
      lookAt.set(clamp((pointer.x - x) / 300, -0.6, 0.6) * near, clamp((pointer.y - (y - px)) / 400, -0.3, 0.35) * near);
      p.look.lerp(lookAt, 1 - Math.pow(0.88, dt * 60));
      p.obj.position.set(x + (dx + Math.sin(now * 53) * jitter * 0.15) * px, -(y - lift * px), 0);
      p.obj.scale.set(px * sx, px * sy, px * sx);
      p.obj.rotation.set(p.look.y, p.look.x + turn, roll + tilt + jitter * Math.sin(now * 40) * (0.6 + 0.4 * Math.sin(now * 13)));

      if (p.mouth?.name === 'mouth') {
        const base = (p.mouth.userData.y ??= p.mouth.scale.y) as number;
        p.mouth.scale.y = base * (1 + 2.6 * open);
      } else if (p.mouth) {
        p.mouth.scale.multiplyScalar(1 - 0.85 * open); // tongue slurps in for the bite (the clip resets it each frame)
      }
      if (now > p.blink + 0.12) p.blink = now + (2.5 + Math.random() * 3.5) / p.speed;
      for (const eye of p.eyes) eye.scale.y = now > p.blink ? 0.12 : 1;

      p.obj.visible = ready && p.state !== 'gone' && p.state !== 'wait' && (p.near || p.state === 'enter');
      p.at.set(x, y);
      p.size = size;
      const canChat = greet && p.mood === 'idle';
      if (speakers.has(p) && (!canChat || now >= (p.chatUntil ?? 0))) {
        speakers.delete(p);
        p.bubble.hidden = true;
      }

      // First greetings have independent deadlines. Later lines take turns.
      const firstDue = canChat && p.firstChatAt !== undefined && now >= p.firstChatAt;
      if (!canChat || speakers.size || p.firstChatAt !== Infinity) {
        p.chatWait = undefined;
      } else {
        p.chatWait = (p.chatWait ?? chatDelay()) - dt;
      }
      if (firstDue || (p.chatWait !== undefined && p.chatWait <= 0)) {
        speakers.add(p);
        p.firstChatAt = Infinity;
        p.chatUntil = now + CHAT_DURATION;
        p.chatWait = undefined;
        const choices = CHAT_LINES.filter(line => line !== lastLine);
        lastLine = choices[Math.floor(Math.random() * choices.length)];
        p.bubble.textContent = lastLine;
        p.bubble.hidden = false;
      }
      if (speakers.has(p)) {
        const margin = p.bubble.offsetWidth / 2 + 10;
        const shift = Math.round(clamp(x, margin, view.w - margin) - x);
        p.bubble.style.setProperty('--shift', `${shift}px`);
      }
      p.btn.style.setProperty('--s', scale.toFixed(3));
      if (p.near || (p.state !== 'idle' && p.state !== 'wait')) busy = true;
    }

    for (const f of puffs) {
      if (f.life <= 0) { f.sprite.visible = false; continue; }
      f.life = Math.max(0, f.life - dt / 0.5);
      f.sprite.visible = true;
      f.sprite.position.x += f.vx * dt;
      f.sprite.position.y += f.vy * dt;
      f.sprite.scale.setScalar(f.size * (2 - f.life));
      f.sprite.material.opacity = 0.35 * f.life;
    }

    for (let b = bursts.length - 1; b >= 0; b--) {
      const group = bursts[b];
      group.t += dt;
      const k = Math.min(1, group.t / MINI_LIFE);
      for (const { mat, opacity } of group.mats) mat.opacity = opacity * (1 - k * k);
      const shrink = k < 0.45 ? 1 : 1 - (k - 0.45) / 0.55;
      for (const m of group.minis) {
        m.vy += 1500 * dt;
        m.x += m.vx * dt;
        m.y += m.vy * dt;
        m.obj.rotation.x += m.spin.x * dt;
        m.obj.rotation.y += m.spin.y * dt;
        m.obj.rotation.z += m.spin.z * dt;
        m.obj.position.set(m.x, -m.y, 100);
        m.obj.scale.setScalar(Math.max(m.size * shrink, 0.001));
      }
      if (k >= 1) {
        group.minis.forEach((m) => scene.remove(m.obj));
        group.mats.forEach(({ mat }) => mat.dispose());
        bursts.splice(b, 1);
      }
    }

    // Resting poros into their own canvases (each rendered in the corner of this one, then copied out), then the
    // full-screen layer with whatever is flying.
    const ratio = renderer.getPixelRatio();
    renderer.getDrawingBufferSize(buffer);
    const resting = poros.filter((p) => p.obj.visible && p.state !== 'enter');
    resting.forEach((p) => { p.obj.visible = false; });
    renderer.setScissorTest(true);
    for (const p of poros) {
      const w = 2 * Math.ceil((p.size * BOX_W) / 2);
      const up = Math.ceil(p.size * BOX_UP);
      const h = up + Math.ceil(p.size * BOX_DOWN);
      const cw = Math.round(w * ratio), ch = Math.round(h * ratio);
      if (!resting.includes(p) || cw > buffer.x || ch > buffer.y) {
        if (resting.includes(p)) p.obj.visible = true; // too big for this screen: stays on the full-screen layer
        if (p.drawn) {
          p.ctx.clearRect(0, 0, p.view.width, p.view.height);
          p.drawn = false;
        }
        continue;
      }
      if (p.view.width !== cw || p.view.height !== ch) {
        p.view.width = cw;
        p.view.height = ch;
        p.view.style.width = `${w}px`;
        p.view.style.height = `${h}px`;
      }
      // Its feet sit at the bottom centre of its button (the button's transform scales around that point).
      const left = `${p.btn.offsetLeft - w / 2}px`, top = `${p.btn.offsetTop + p.btn.offsetHeight - up}px`;
      if (p.view.style.left !== left) p.view.style.left = left;
      if (p.view.style.top !== top) p.view.style.top = top;
      local.left = p.at.x - w / 2;
      local.right = p.at.x + w / 2;
      local.top = -(p.at.y - up);
      local.bottom = -(p.at.y - up + h);
      local.updateProjectionMatrix();
      p.obj.visible = true;
      renderer.setViewport(0, 0, w, h);
      renderer.setScissor(0, 0, w, h);
      renderer.render(scene, local);
      p.obj.visible = false;
      p.ctx.clearRect(0, 0, cw, ch);
      p.ctx.drawImage(canvas, 0, buffer.y - ch, cw, ch, 0, 0, cw, ch);
      p.drawn = true;
    }
    renderer.setScissorTest(false);
    renderer.setViewport(0, 0, view.w, view.h);
    renderer.render(scene, camera);
    resting.forEach((p) => { p.obj.visible = true; });
    if (!busy) {
      running = false;
      renderer.setAnimationLoop(null);
    }
  };

  function wake() {
    if (running || disposed) return;
    running = true;
    last = performance.now();
    renderer.setAnimationLoop(frame);
  }

  const resize = () => {
    view.w = canvas.clientWidth;
    view.h = canvas.clientHeight;
    renderer.setPixelRatio(devicePixelRatio); // browser zoom changes it
    renderer.setSize(view.w, view.h, false);
    camera.right = view.w;
    camera.bottom = -view.h;
    camera.updateProjectionMatrix();
    wake();
  };
  const onMove = (e: PointerEvent) => pointer.set(e.clientX, e.clientY);
  addEventListener('resize', resize);
  addEventListener('pointermove', onMove, { passive: true });
  resize();

  const io = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      const p = poros.find((q) => q.btn === entry.target);
      if (p) p.near = entry.isIntersecting;
    }
    wake();
  }, { rootMargin: '200px 0px' });
  poros.forEach((p) => io.observe(p.btn));

  new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).load(
    MODEL_URL,
    (gltf) => {
      if (disposed) return;
      gltf.scene.rotation.y = MODEL_YAW;
      gltf.scene.traverse((o) => {
        // Unlit materials keep the texture's own colours; tone mapping would grey them.
        if (o instanceof THREE.Mesh) ([] as THREE.Material[]).concat(o.material).forEach((m) => { if (m instanceof THREE.MeshBasicMaterial) m.toneMapped = false;
          if ('color' in m && m.color instanceof THREE.Color) m.color.multiplyScalar(MODEL_BRIGHTNESS);
        });
      });
      template = normalise(gltf.scene);
      clips = gltf.animations;
      ready = true;
      poros.forEach(dress);
      wake();
    },
    undefined,
    (err) => {
      // No model, no poros: take them (and their click targets) off the page.
      console.warn('Poro model failed to load; poros are hidden.', err);
      stop();
    },
  );

  const stop = () => {
    if (disposed) return;
    disposed = true;
    renderer.setAnimationLoop(null);
    io.disconnect();
    removeEventListener('resize', resize);
    removeEventListener('pointermove', onMove);
    poros.forEach((p) => { p.mixer?.stopAllAction(); p.btn.remove(); p.view.remove(); });
    bursts.forEach((g) => g.mats.forEach(({ mat }) => mat.dispose()));
    const owned = new Set<{ dispose(): void }>([snack.geo, snack.mat, snack.mat.map!, puffMap, env]);
    puffs.forEach((f) => owned.add(f.sprite.material));
    template.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      owned.add(o.geometry);
      ([] as THREE.Material[]).concat(o.material).forEach((m) => owned.add(m));
    });
    owned.forEach((d) => d.dispose());
    renderer.dispose();
    canvas.remove();
    disposePixelFx();
  };
  return stop;
}
