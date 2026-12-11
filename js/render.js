import { TEMPLATE, segmentAt } from './template.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, p) => a + (b - a) * p;
const smooth = (p) => p * p * (3 - 2 * p);

// 결정적 난수 (같은 프레임은 항상 같은 결과)
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function inRanges(t, ranges) {
  for (const r of ranges) if (t >= r[0] && t < r[1]) return true;
  return false;
}

export class Renderer {
  constructor(canvas, opts = {}) {
    this.canvas = canvas;
    this.W = canvas.width;
    this.H = canvas.height;
    this.ctx = canvas.getContext('2d', { willReadFrequently: true, alpha: false });
    this.work = document.createElement('canvas');
    this.work.width = this.W;
    this.work.height = this.H;
    this.wctx = this.work.getContext('2d');
    this.text = opts.text ?? 'THE GOAT:';
    this.showText = opts.showText ?? true;
    this.sharpen = opts.sharpen ?? true;
    this.grain = opts.grain ?? true;
    this.noise = new Int8Array(1 << 16);
    const r = rng(7);
    for (let i = 0; i < this.noise.length; i++) this.noise[i] = Math.round((r() - 0.5) * 14);
    this._lut = new Uint8ClampedArray(256);
    this._vignette = this._makeVignette();
  }

  _makeVignette() {
    const { W, H } = this;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const g = c.getContext('2d');
    const rad = g.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.hypot(W, H) * 0.6);
    rad.addColorStop(0, 'rgba(0,0,0,0)');
    rad.addColorStop(1, 'rgba(0,0,0,0.42)');
    g.fillStyle = rad;
    g.fillRect(0, 0, W, H);
    return c;
  }

  // 한 장의 미디어를 화면에 꽉 차게 그림 (cover)
  _drawSource(ctx, f, scale, dx, dy, rot, alpha) {
    const { W, H } = this;
    const base = Math.max(W / f.w, H / f.h) * scale;
    const dw = f.w * base;
    const dh = f.h * base;
    let x = W / 2 - f.focusX * dw;
    let y = H / 2 - f.focusY * dh;
    x = clamp(x, W - dw, 0) + dx;
    y = clamp(y, H - dh, 0) + dy;
    ctx.globalAlpha = alpha;
    if (rot) {
      ctx.save();
      ctx.translate(W / 2, H / 2);
      ctx.rotate(rot);
      ctx.translate(-W / 2, -H / 2);
      ctx.drawImage(f.img, x, y, dw, dh);
      ctx.restore();
    } else {
      ctx.drawImage(f.img, x, y, dw, dh);
    }
  }

  // 모션 블러: 여러 장을 조금씩 어긋나게 겹쳐 그려 평균을 냄
  _drawBlurred(ctx, f, scale, dx, dy, rot, amount, spin) {
    if (amount < 0.02) {
      this._drawSource(ctx, f, scale, dx, dy, rot, 1);
      return;
    }
    const n = 9;
    const { W } = this;
    for (let k = 0; k < n; k++) {
      const u = k / (n - 1) - 0.5;
      const s = scale * (1 + u * 0.18 * amount);
      const ox = dx + (spin ? 0 : u * W * 0.22 * amount);
      const r = rot + (spin ? u * 0.32 * amount : 0);
      this._drawSource(ctx, f, s, ox, dy, r, 1 / (k + 1));
    }
    ctx.globalAlpha = 1;
  }

  // t: 편집 영상 기준 시간(초), getFrame(segIndex) -> {img,w,h,focusX,focusY,isImage}
  draw(t, getFrame, frameIndex = Math.round(t * 30)) {
    const { ctx, W, H } = this;
    ctx.globalAlpha = 1;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);
    if (t >= TEMPLATE.videoEnd) return;

    const si = segmentAt(t);
    if (si < 0) return;
    const seg = TEMPLATE.segments[si];
    const f = getFrame(si);
    const rand = rng(frameIndex * 9973 + 17);

    if (f && f.img) {
      const p = clamp((t - seg.s) / (seg.e - seg.s), 0, 1);
      let scale = lerp(seg.zoom[0], seg.zoom[1], smooth(p));
      let dx = 0;
      let dy = 0;
      let rot = 0;
      let blur = 0;

      // 사진은 살짝 흘러가는 움직임 추가
      if (f.isImage) {
        dx += Math.sin(p * Math.PI * 0.9 + seg.slot) * W * 0.012;
        dy += Math.cos(p * Math.PI * 0.7 + seg.slot) * H * 0.008;
      }
      // 박자에 맞춘 줌 펀치
      if (seg.pulses) {
        const period = 60 / TEMPLATE.bpm;
        if (t >= seg.pulses) {
          const dt = (t - seg.pulses) % period;
          scale *= 1 + 0.065 * Math.exp(-dt / 0.11);
        }
      }
      if (seg.blurIn && t < seg.blurIn[1]) {
        const q = clamp((t - seg.blurIn[0]) / (seg.blurIn[1] - seg.blurIn[0]), 0, 1);
        blur = Math.max(blur, 1 - smooth(q));
        const sh = (1 - q) * W * 0.035;
        dx += (rand() - 0.5) * sh;
        dy += (rand() - 0.5) * sh;
        if (seg.spin) rot += (1 - q) * 0.12;
      }
      if (seg.blurOut && t >= seg.blurOut[0]) {
        const q = clamp((t - seg.blurOut[0]) / (seg.blurOut[1] - seg.blurOut[0]), 0, 1);
        blur = Math.max(blur, smooth(q));
        scale *= 1 + q * 0.06;
      }
      this._drawBlurred(ctx, f, scale, dx, dy, rot, blur, !!seg.spin);
    }

    ctx.globalAlpha = 1;
    ctx.drawImage(this._vignette, 0, 0);

    // 전체 화면 효과 세기 계산
    let red = 0;
    for (const r of TEMPLATE.red) {
      if (t >= r[0] && t < r[3]) {
        if (t < r[1]) red = (t - r[0]) / (r[1] - r[0]);
        else if (t < r[2]) red = 1;
        else red = 1 - (t - r[2]) / (r[3] - r[2]);
      }
    }
    let exposure = 0;
    for (const [s, len, k] of TEMPLATE.flashes) {
      if (t >= s && t < s + len) exposure = Math.max(exposure, k * (1 - (t - s) / len));
    }
    const over = inRanges(t, TEMPLATE.overexpose);
    if (over) exposure = Math.max(exposure, 0.72);
    const invert = inRanges(t, TEMPLATE.invert) ? 1 : 0;
    const gray = inRanges(t, TEMPLATE.gray) ? 1 : 0;

    this._pixelPass({ red, exposure, invert, gray, frameIndex });

    if (over) this._glitch(rand);
    if (this.showText && this.text) this._drawText(t);
  }

  _pixelPass({ red, exposure, invert, gray, frameIndex }) {
    const { ctx, W, H } = this;
    const img = ctx.getImageData(0, 0, W, H);
    const d = img.data;
    const src = this.sharpen ? d.slice() : null;
    const lut = this._lut;
    const contrast = 1.14;
    const bright = -6;
    for (let v = 0; v < 256; v++) {
      let x = v + (255 - v) * exposure;
      lut[v] = (x - 128) * contrast + 128 + bright;
    }
    const sat = 0.9 * (1 - gray);
    const noise = this.noise;
    const grain = this.grain;
    let nOff = (frameIndex * 7919) & 0xffff;
    const k = 0.35; // 샤픈 강도
    const row = W * 4;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        let r, g, b;
        if (src && x > 0 && y > 0 && x < W - 1 && y < H - 1) {
          r = src[i] * (1 + 4 * k) - k * (src[i - 4] + src[i + 4] + src[i - row] + src[i + row]);
          g = src[i + 1] * (1 + 4 * k) - k * (src[i - 3] + src[i + 5] + src[i + 1 - row] + src[i + 1 + row]);
          b = src[i + 2] * (1 + 4 * k) - k * (src[i - 2] + src[i + 6] + src[i + 2 - row] + src[i + 2 + row]);
          r = r < 0 ? 0 : r > 255 ? 255 : r;
          g = g < 0 ? 0 : g > 255 ? 255 : g;
          b = b < 0 ? 0 : b > 255 ? 255 : b;
        } else {
          r = d[i];
          g = d[i + 1];
          b = d[i + 2];
        }
        r = lut[r | 0];
        g = lut[g | 0];
        b = lut[b | 0];
        const l = 0.299 * r + 0.587 * g + 0.114 * b;
        r = l + (r - l) * sat;
        g = l + (g - l) * sat;
        b = l + (b - l) * sat;
        // 살짝 차가운 그림자 / 따뜻한 하이라이트
        const tone = (l - 128) / 128;
        r += tone * 4;
        b -= tone * 4;
        if (red > 0) {
          const L = l / 255;
          r = lerp(r, 120 + 135 * L, red);
          g = lerp(g, 22 + 80 * L * L, red);
          b = lerp(b, 28 + 82 * L * L, red);
        }
        if (invert) {
          r = 255 - r;
          g = 255 - g;
          b = 255 - b;
        }
        if (grain) {
          const n = noise[nOff];
          nOff = (nOff + 1) & 0xffff;
          r += n;
          g += n;
          b += n;
        }
        d[i] = r;
        d[i + 1] = g;
        d[i + 2] = b;
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  _glitch(rand) {
    const { ctx, W, H, work, wctx } = this;
    wctx.drawImage(this.canvas, 0, 0);
    for (let i = 0; i < 4; i++) {
      const y = Math.floor(rand() * H);
      const h = Math.floor(H * (0.03 + rand() * 0.1));
      const off = (rand() - 0.5) * W * 0.16;
      ctx.drawImage(work, 0, y, W, h, off, y, W, h);
    }
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.fillRect(W * (0.2 + rand() * 0.5), H * (0.1 + rand() * 0.6), W * (0.08 + rand() * 0.12), H * 0.035);
  }

  _font() {
    const size = Math.round(this.W * 0.037);
    return { size, css: `800 ${size}px "Helvetica Neue", Helvetica, Arial, "Apple SD Gothic Neo", "Noto Sans KR", sans-serif` };
  }

  _drawText(t) {
    const end = TEMPLATE.textEnd;
    const scatterLen = 0.32;
    if (t >= end + scatterLen) return;
    const { ctx, W, H } = this;
    const { size, css } = this._font();
    const y = H * (W === H ? 0.577 : 0.55);
    ctx.save();
    ctx.font = css;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fff';
    const glow = (fn) => {
      ctx.shadowColor = 'rgba(0,0,0,0.55)';
      ctx.shadowBlur = size * 0.6;
      fn();
      ctx.shadowColor = 'rgba(255,255,255,0.95)';
      ctx.shadowBlur = size * 0.45;
      fn();
    };
    if (t < end) {
      ctx.textAlign = 'center';
      glow(() => ctx.fillText(this.text, W / 2, y));
    } else {
      // 드롭 후 글자가 사방으로 흩어지며 사라짐
      const p = (t - end) / scatterLen;
      const chars = [...this.text];
      const total = ctx.measureText(this.text).width;
      let x = W / 2 - total / 2;
      const r = rng(12345);
      ctx.textAlign = 'left';
      for (const ch of chars) {
        const w = ctx.measureText(ch).width;
        const ang = r() * Math.PI * 2;
        const dist = Math.pow(p, 0.6) * W * (0.25 + r() * 0.35);
        const cx = x + w / 2 + Math.cos(ang) * dist;
        const cy = y + Math.sin(ang) * dist;
        ctx.save();
        ctx.globalAlpha = clamp(1 - p * 0.9, 0, 1);
        ctx.translate(cx, cy);
        ctx.rotate((r() - 0.5) * 4 * p);
        const s = 1 - p * 0.45;
        ctx.scale(s, s);
        glow(() => ctx.fillText(ch, -w / 2, 0));
        ctx.restore();
        x += w;
      }
    }
    ctx.restore();
  }
}
