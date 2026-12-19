import * as THREE from 'three';
import { nameLayout } from './scroll';

// Opening: the wordmark comes out of the dark huge, as bevelled black chrome (like vid1), pans across under a
// sweeping light, pulls back into place, then turns white and fades into the page's own heading in the same spot.
const INTRO_SECONDS = 2.9; // everything before the fade; a 0.45 s fade follows
const PAN = [0.15, 1.7]; // seconds: start and end of the pan across
const PULL = [1.7, 2.45]; // seconds: start and end of the pull back
const FADE_MS = 450;

const clamp = (v: number) => Math.min(1, Math.max(0, v));
const range = (t: number, [a, b]: number[]) => clamp((t - a) / (b - a));
const ease = (t: number) => t * t * (3 - 2 * t);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

const FRAGMENT = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D uMask, uBlur;
  uniform vec2 uTexel, uRes, uPos, uSize;
  uniform float uScale, uTime, uK;
  void main() {
    // Screen px to the wordmark's own coordinates, through the current pan and zoom.
    vec2 p = vec2(vUv.x, 1.0 - vUv.y) * uRes;
    vec2 local = (p - uPos) / uScale / uSize;
    vec2 uv = vec2(local.x, 1.0 - local.y);
    // Every texture read happens before any early return: a read inside a branch gets a garbage mipmap level
    // where the branch splits, which drew a thin grey line along the wordmark's box.
    float inside = step(0.0, local.x) * step(local.x, 1.0) * step(0.0, local.y) * step(local.y, 1.0);
    float m = texture2D(uMask, uv).r * inside;
    // The blurred letters are a height map: their slope gives the bevel's normal.
    float hl = texture2D(uBlur, uv - vec2(uTexel.x, 0.0)).r, hr = texture2D(uBlur, uv + vec2(uTexel.x, 0.0)).r;
    float hd = texture2D(uBlur, uv - vec2(0.0, uTexel.y)).r, hu = texture2D(uBlur, uv + vec2(0.0, uTexel.y)).r;
    if (m < 0.01) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
    vec3 n = normalize(vec3((hl - hr) * uK, (hd - hu) * uK, 1.0));
    float edge = length(n.xy);

    // Two sweeps of light across the screen: left to right during the pan, back during the pull.
    float aspect = uRes.x / uRes.y;
    float x = vUv.x * aspect + n.x * 0.45;
    float a = x - mix(-0.5, aspect + 0.5, smoothstep(0.1, 1.6, uTime));
    float b = x - mix(aspect + 0.5, -0.5, smoothstep(1.6, 2.5, uTime));
    float streak = exp(-a * a / 0.003) + exp(-b * b / 0.003) * step(1.6, uTime);
    float wide = exp(-a * a / 0.06) + exp(-b * b / 0.06) * step(1.6, uTime);
    float key = pow(max(dot(n, normalize(vec3(-0.5, 0.6, 0.6))), 0.0), 20.0);

    vec3 col = vec3(0.02, 0.024, 0.03) + vec3(0.08, 0.09, 0.11) * edge;
    col += vec3(0.95, 0.97, 1.0) * (streak * (0.25 + 2.2 * edge) + wide * 0.18 * (0.3 + edge));
    col += vec3(0.6, 0.75, 1.0) * key * 0.7 * smoothstep(0.6, 1.2, uTime);
    col *= smoothstep(0.0, 0.45, uTime);
    col = mix(col, vec3(1.0), smoothstep(2.35, 2.85, uTime)); // ends as the page's white heading
    gl_FragColor = vec4(col * smoothstep(0.0, 0.5, m), 1.0);
  }`;

// Draws the heading's letters and emblem white on black, in the heading's own (unscaled) coordinates, k px per unit.
function drawWordmark(lockup: HTMLElement, k: number): HTMLCanvasElement {
  const box = lockup.getBoundingClientRect();
  const fit = box.width / lockup.offsetWidth;
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(lockup.offsetWidth * k);
  canvas.height = Math.ceil(lockup.offsetHeight * k);
  const c = canvas.getContext('2d')!;
  c.fillStyle = '#000';
  c.fillRect(0, 0, canvas.width, canvas.height);
  c.fillStyle = '#fff';
  for (const el of lockup.children) {
    const r = el.getBoundingClientRect();
    const x = ((r.left - box.left) / fit) * k, y = ((r.top - box.top) / fit) * k;
    const w = (r.width / fit) * k, h = (r.height / fit) * k;
    if (el instanceof SVGElement) {
      const d = el.querySelector('path')?.getAttribute('d');
      if (!d) continue;
      c.setTransform(w / 100, 0, 0, h / 120, x, y);
      c.fill(new Path2D(d), 'evenodd');
      c.setTransform(1, 0, 0, 1, 0, 0);
    } else {
      c.font = `700 ${400 * k}px Antonio, sans-serif`;
      const text = el.textContent ?? '';
      const m = c.measureText(text);
      c.fillText(text, x, y + (h - (m.fontBoundingBoxAscent + m.fontBoundingBoxDescent)) / 2 + m.fontBoundingBoxAscent);
    }
  }
  return canvas;
}

// onFade runs as the loader starts to fade, so what comes next can begin under it.
export function playIntro(lockup: HTMLElement, onFade?: () => void): Promise<void> {
  const root = document.documentElement;
  const loader = document.getElementById('loader');
  if (!loader) return Promise.resolve();
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const home = location.pathname === '/';
  if (home) {
    history.scrollRestoration = 'manual'; // a refresh starts at the top, with the intro
    scrollTo(0, 0);
  }
  root.classList.add('loading');

  const fade = () => new Promise<void>((resolve) => {
    onFade?.();
    loader.style.transition = `opacity ${FADE_MS}ms`;
    loader.style.opacity = '0';
    setTimeout(() => {
      loader.remove();
      root.classList.remove('loading');
      resolve();
    }, FADE_MS);
  });
  const fontsReady = Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 2500))]);
  const nextFrame = () => new Promise((r) => requestAnimationFrame(r));

  return fontsReady.then(nextFrame).then(nextFrame).then(() => {
    if (still || !home) return fade();
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: false });
    } catch {
      return fade();
    }
    const vw = document.documentElement.clientWidth, vh = innerHeight, dpr = Math.min(devicePixelRatio, 1.5);
    renderer.setPixelRatio(dpr);
    renderer.setSize(innerWidth, vh, false);
    loader.append(renderer.domElement);

    // The same moves as the page's heading: huge and centred, pan across, then pull back to where it sits.
    const end = nameLayout(false); // where the one-line name lands (desktop splits it into two lines afterwards)
    const w = lockup.offsetWidth, h = lockup.offsetHeight;
    const big = (vh * 0.86) / h;
    const fit = end.scale;
    const top = end.y;

    // Drawn sharp enough for the biggest zoom, within texture limits.
    const k = Math.min(big * dpr, renderer.capabilities.maxTextureSize / w, 4096 / w);
    const mask = drawWordmark(lockup, k);
    const bevel = 400 * 0.035 * k;
    const blur = document.createElement('canvas');
    blur.width = mask.width;
    blur.height = mask.height;
    const bc = blur.getContext('2d')!;
    bc.filter = `blur(${bevel}px)`;
    bc.drawImage(mask, 0, 0);
    const maskTex = new THREE.CanvasTexture(mask);
    const blurTex = new THREE.CanvasTexture(blur);

    const material = new THREE.ShaderMaterial({
      uniforms: {
        uMask: { value: maskTex }, uBlur: { value: blurTex }, uTime: { value: 0 }, uK: { value: bevel * 0.55 },
        uTexel: { value: new THREE.Vector2(1.5 / mask.width, 1.5 / mask.height) },
        uRes: { value: new THREE.Vector2(innerWidth, vh) }, uSize: { value: new THREE.Vector2(w, h) },
        uPos: { value: new THREE.Vector2() }, uScale: { value: 1 },
      },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: FRAGMENT,
      depthTest: false,
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
    const scene = new THREE.Scene().add(quad);
    const camera = new THREE.Camera();

    return new Promise<void>((resolve) => {
      const start = performance.now();
      let skipped = false;
      const skip = () => { skipped = true; };
      // Scrolling or a key skips to the end; clicks and taps don't.
      const inputs = ['wheel', 'touchmove', 'keydown'] as const;
      inputs.forEach((type) => addEventListener(type, skip, { passive: true }));
      renderer.setAnimationLoop((now) => {
        const t = skipped ? INTRO_SECONDS : (now - start) / 1000;
        const pan = ease(range(t, PAN));
        const pull = ease(range(t, PULL));
        const u = material.uniforms;
        u.uTime.value = t;
        u.uScale.value = big * Math.pow(fit / big, pull);
        u.uPos.value.set(mix(mix(24, Math.min(24, vw - w * big - 24), pan), end.x, pull), mix((vh - h * big) / 2, top, pull));
        renderer.render(scene, camera);
        if (t < INTRO_SECONDS) return;
        renderer.setAnimationLoop(null);
        inputs.forEach((type) => removeEventListener(type, skip));
        fade().then(() => {
          maskTex.dispose();
          blurTex.dispose();
          quad.geometry.dispose();
          material.dispose();
          renderer.dispose();
          resolve();
        });
      });
    });
  });
}
