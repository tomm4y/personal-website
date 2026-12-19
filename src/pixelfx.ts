// Pixel-art bursts of pink hearts and white sparkles, drawn on a fixed 2D overlay. Positions are in viewport px.
interface Bit { x: number; y: number; vx: number; vy: number; life: number; span: number; unit: number; heart: boolean; twinkle: number }

export interface BurstOptions { hearts?: number; sparkles?: number; speed?: number; unit?: number }

const PINK = '#f280e9';
const HEART = ['.XX.XX.', 'XXXXXXX', 'XXXXXXX', '.XXXXX.', '..XXX..', '...X...'];
const SPARKLE = ['.X.', 'XXX', '.X.'];
const GRID = 3;
const bits: Bit[] = [];
let canvas: HTMLCanvasElement | null = null;
let ctx: CanvasRenderingContext2D | null = null;
let frame = 0;
let last = 0;

function fit() {
  if (!canvas || !ctx) return;
  const dpr = Math.min(devicePixelRatio, 2);
  canvas.width = canvas.clientWidth * dpr;
  canvas.height = canvas.clientHeight * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

export function burst(x: number, y: number, { hearts = 26, sparkles = 18, speed = 480, unit = 3 }: BurstOptions = {}): void {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.className = 'fx-layer fx-pixels';
    canvas.setAttribute('aria-hidden', 'true');
    document.body.append(canvas);
    ctx = canvas.getContext('2d');
    addEventListener('resize', fit);
    fit();
  }
  const add = (heart: boolean, v: number, span: number, size: number) => {
    const a = Math.random() * Math.PI * 2;
    bits.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: span, span, unit: size, heart, twinkle: Math.random() * 6 });
  };
  for (let i = 0; i < hearts; i++) add(true, speed * (0.3 + Math.random() * 0.7), 0.7 + Math.random() * 0.6, unit * (Math.random() < 0.3 ? 2 : 1));
  for (let i = 0; i < sparkles; i++) add(false, speed * (0.15 + Math.random() * 0.5), 0.5 + Math.random() * 0.7, unit);
  if (!frame) {
    last = performance.now();
    frame = requestAnimationFrame(tick);
  }
}

function draw(c: CanvasRenderingContext2D, shape: string[], x: number, y: number, unit: number) {
  const left = Math.round(x / GRID) * GRID - (shape[0].length * unit) / 2;
  const top = Math.round(y / GRID) * GRID - (shape.length * unit) / 2;
  shape.forEach((row, r) => {
    for (let col = 0; col < row.length; col++) if (row[col] === 'X') c.fillRect(left + col * unit, top + r * unit, unit, unit);
  });
}

function tick(now: number) {
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;
  const c = ctx!;
  c.clearRect(0, 0, canvas!.clientWidth, canvas!.clientHeight);
  for (let i = bits.length - 1; i >= 0; i--) {
    const b = bits[i];
    b.life -= dt;
    if (b.life <= 0) { bits.splice(i, 1); continue; }
    b.vx *= 1 - 3.2 * dt;
    b.vy = b.vy * (1 - 3.2 * dt) + (b.heart ? 220 : -30) * dt;
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    const fade = Math.ceil((b.life / b.span) * 4) / 4; // stepped fade, for the pixel look
    if (b.heart) {
      c.globalAlpha = fade;
      c.fillStyle = PINK;
      draw(c, HEART, b.x, b.y, b.unit);
      c.fillStyle = '#ffffff';
      draw(c, ['X'], b.x - 1.5 * b.unit, b.y - 1.5 * b.unit, b.unit); // highlight pixel
    } else {
      c.globalAlpha = fade * (Math.sin(now / 60 + b.twinkle) > -0.2 ? 0.85 : 0.25);
      c.fillStyle = '#ffffff';
      draw(c, SPARKLE, b.x, b.y, b.unit);
    }
  }
  frame = bits.length ? requestAnimationFrame(tick) : 0;
}

export function disposePixelFx(): void {
  cancelAnimationFrame(frame);
  frame = 0;
  bits.length = 0;
  removeEventListener('resize', fit);
  canvas?.remove();
  canvas = null;
  ctx = null;
}
