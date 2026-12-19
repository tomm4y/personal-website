// (USE IN FUTURE)
import * as THREE from 'three';
const PERIOD = 5; // seconds from one sweep to the next
const SWEEP = 1.6; // seconds a sweep takes to cross
const FIRST_SWEEP = 0.7; // seconds after mounting before the first sweep (lands as the details fade in)
const ORBIT = 8; // seconds for the key light to circle once
const BEVEL = 0.035; // bevel width, in em of the details' font size
const GLOW = 0.7; // strength of the blue glow round the letters (0 turns it off)
const GLOW_SIZE = 0.22; // how far the glow spreads, in em
const PAD = 0.3; // em of room round the text for the glow

export const FRAGMENT = /* glsl */ `
  varying vec2 vUv;
  uniform sampler2D uMask, uBlur, uHalo;
  uniform vec2 uTexel, uEm;
  uniform float uK, uAngle, uSweep, uGlow;
  void main() {
    float m = texture2D(uMask, vUv).r;
    // The blurred letters are a height map: their slope gives the bevel's normal (y points up).
    float hl = texture2D(uBlur, vUv - vec2(uTexel.x, 0.0)).r, hr = texture2D(uBlur, vUv + vec2(uTexel.x, 0.0)).r;
    float hd = texture2D(uBlur, vUv - vec2(0.0, uTexel.y)).r, hu = texture2D(uBlur, vUv + vec2(0.0, uTexel.y)).r;
    float halo = texture2D(uHalo, vUv).r;
    vec3 n = normalize(vec3((hl - hr) * uK, (hd - hu) * uK, 1.0));
    float edge = length(n.xy);
    vec2 p = vec2(vUv.x * uEm.x, (1.0 - vUv.y) * uEm.y); // em from the top left

    // A key light circling slowly, and a soft light from above that keeps the upper bevels brighter.
    vec3 L = normalize(vec3(cos(uAngle) * 0.8, sin(uAngle) * 0.5 + 0.35, 0.55));
    float key = pow(max(dot(n, normalize(L + vec3(0.0, 0.0, 1.0))), 0.0), 28.0);
    float soft = max(dot(n, normalize(vec3(-0.2, 0.9, 0.4))), 0.0);

    // The sweep: a slanted band of light, nudged by the bevels so it bends round them.
    float s = mix(-1.5, uEm.x + uEm.y * 0.35 + 1.5, uSweep);
    float a = p.x + p.y * 0.35 - s + n.x * 0.5;
    float streak = exp(-a * a / 0.015), wide = exp(-a * a / 0.5);

    vec3 col = vec3(0.018, 0.02, 0.026) + vec3(0.07, 0.075, 0.09) * edge;
    col += vec3(0.75, 0.8, 0.9) * soft * edge * 0.55;
    col += vec3(0.9, 0.94, 1.0) * key * 1.1;
    col += vec3(0.95, 0.97, 1.0) * (streak * (0.3 + 2.2 * edge) + wide * 0.14 * (0.3 + edge));
    float ink = smoothstep(0.0, 0.5, m);
    float g = min(1.0, halo * (1.0 - ink) * uGlow * (0.25 + 0.75 * wide));
    gl_FragColor = vec4(col * ink + vec3(0.25, 0.45, 1.0) * g, ink + g); // premultiplied
  }`;

export function mountMetal(meta: HTMLElement): () => void {
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ alpha: true, antialias: false });
  } catch {
    return () => {}; // no WebGL: the text stays plain white
  }
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const canvas = renderer.domElement;
  canvas.className = 'metal-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  renderer.setClearColor(0x000000, 0);
  meta.append(canvas);
  meta.classList.add('metal');

  const material = new THREE.ShaderMaterial({
    uniforms: {
      uMask: { value: null }, uBlur: { value: null }, uHalo: { value: null },
      uTexel: { value: new THREE.Vector2() }, uEm: { value: new THREE.Vector2() },
      uK: { value: 1 }, uAngle: { value: 0.6 }, uSweep: { value: 1 }, uGlow: { value: GLOW },
    },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: FRAGMENT,
    blending: THREE.NoBlending,
    depthTest: false,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  const scene = new THREE.Scene().add(quad);
  const camera = new THREE.Camera();
  let textures: THREE.CanvasTexture[] = [];

  // Draws the details' text white on black at the canvas's resolution, plus two blurred copies: a tight one for the
  // bevel and a wide one for the glow. Runs again whenever the details change size.
  const draw = () => {
    const fs = parseFloat(getComputedStyle(meta).fontSize);
    const pad = PAD * fs;
    const dpr = Math.min(devicePixelRatio, 2);
    const w = meta.clientWidth + pad * 2, h = meta.clientHeight + pad * 2;
    Object.assign(canvas.style, { left: `${-pad}px`, top: `${-pad}px`, width: `${w}px`, height: `${h}px` });
    renderer.setPixelRatio(dpr);
    renderer.setSize(w, h, false);
    const box = canvas.getBoundingClientRect();

    const mask = document.createElement('canvas');
    mask.width = Math.round(w * dpr);
    mask.height = Math.round(h * dpr);
    const c = mask.getContext('2d')!;
    c.fillStyle = '#000';
    c.fillRect(0, 0, mask.width, mask.height);
    c.fillStyle = '#fff';
    c.font = `700 ${fs * dpr}px Antonio, sans-serif`;
    c.letterSpacing = `${(parseFloat(getComputedStyle(meta).letterSpacing) || 0) * dpr}px`;
    for (const el of meta.querySelectorAll('span')) {
      const r = el.getBoundingClientRect();
      const t = c.measureText(el.textContent ?? '');
      const lineH = r.height * dpr, ascent = t.fontBoundingBoxAscent, descent = t.fontBoundingBoxDescent;
      c.fillText(el.textContent ?? '', (r.left - box.left) * dpr, (r.top - box.top) * dpr + (lineH - ascent - descent) / 2 + ascent);
    }
    const blurred = (radius: number) => {
      const out = document.createElement('canvas');
      out.width = mask.width;
      out.height = mask.height;
      const bc = out.getContext('2d')!;
      bc.filter = `blur(${radius}px)`;
      bc.drawImage(mask, 0, 0);
      return out;
    };
    const bevel = BEVEL * fs * dpr;
    textures.forEach((tex) => tex.dispose());
    textures = [mask, blurred(bevel), blurred(GLOW_SIZE * fs * dpr)].map((img) => {
      const tex = new THREE.CanvasTexture(img);
      tex.generateMipmaps = false;
      tex.minFilter = THREE.LinearFilter;
      return tex;
    });
    const u = material.uniforms;
    [u.uMask.value, u.uBlur.value, u.uHalo.value] = textures;
    u.uTexel.value.set(1.5 / mask.width, 1.5 / mask.height);
    u.uEm.value.set(w / fs, h / fs);
    u.uK.value = bevel * 0.55;
    render(performance.now());
  };

  const start = performance.now();
  const ease = (t: number) => t * t * (3 - 2 * t);
  const render = (now: number) => {
    if (!textures.length) return;
    const t = (now - start) / 1000;
    const u = material.uniforms;
    if (!still) {
      const cycle = (((t - FIRST_SWEEP) % PERIOD) + PERIOD) % PERIOD;
      u.uSweep.value = t < FIRST_SWEEP ? 0 : ease(Math.min(1, cycle / SWEEP));
      u.uAngle.value = 0.6 + (t / ORBIT) * Math.PI * 2;
    }
    renderer.render(scene, camera);
  };

  // Only animate while on screen.
  let onScreen = false;
  const watch = new IntersectionObserver(([entry]) => {
    onScreen = entry.isIntersecting;
    renderer.setAnimationLoop(onScreen && !still ? render : null);
  });
  watch.observe(meta);
  let pending = 0;
  const redraw = () => { if (!stopped) pending ||= requestAnimationFrame(() => { pending = 0; draw(); }); };
  const resized = new ResizeObserver(redraw);
  resized.observe(meta);
  document.fonts.ready.then(redraw);

  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    renderer.setAnimationLoop(null);
    watch.disconnect();
    resized.disconnect();
    cancelAnimationFrame(pending);
    textures.forEach((tex) => tex.dispose());
    quad.geometry.dispose();
    material.dispose();
    renderer.dispose();
    canvas.remove();
    meta.classList.remove('metal');
  };
  return stop;
}
