import { TEMPLATE, FPS } from './template.js?v=10';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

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

const FONT = '"Helvetica Neue", Helvetica, Arial, "Apple SD Gothic Neo", "Noto Sans KR", sans-serif';
const DIAG = (65 * Math.PI) / 180; // 전환 블러 방향 (왼쪽 위 → 오른쪽 아래)

export class Renderer {
  constructor(canvas, opts = {}) {
    this.canvas = canvas;
    this.W = canvas.width;
    this.H = canvas.height;
    this.ctx = canvas.getContext('2d', { willReadFrequently: true, alpha: false });
    this.caption = (opts.caption ?? '').trim();
    this.captionMode = opts.captionMode || 'fixed'; // fixed | words
    this.sharpen = opts.sharpen ?? true;
    this.grain = opts.grain ?? true;
    this.introFrames = opts.introFrames ?? TEMPLATE.introDefault;
    this.noise = new Int8Array(1 << 16);
    const r = rng(7);
    for (let i = 0; i < this.noise.length; i++) this.noise[i] = Math.round((r() - 0.5) * 10);
    this.lut = new Uint8ClampedArray(256);
    for (let v = 0; v < 256; v++) this.lut[v] = (v - 128) * 1.08 + 126;
    this.words = this.caption ? this.caption.split(/\s+/) : [];
    this.flickerOn = opts.flicker ?? true;
    this.lutCache = new Map();
  }

  // 참고 영상 2개 모두: 화면 전체 밝기가 살짝 밝아졌다 어두워짐을 처음부터 끝까지 반복
  // 측정값: 평균 ±2.4%(최대 ±5%), 2~5프레임마다 바뀌고 70% 확률로 방향이 뒤집힘 (자기상관이 참고 영상과 맞도록 조정)
  _flicker(f) {
    if (!this.flickerOn) return 1;
    if (!this._fl) {
      const r = rng(4242);
      const pts = [];
      let pos = 0;
      let sign = 1;
      while (pos < 4000) {
        if (r() < 0.7) sign = -sign;
        const amp = (0.012 + r() * 0.038) * (r() < 0.12 ? 0.3 : 1);
        pts.push([pos, sign * amp]);
        pos += 2 + Math.floor(r() * 4);
      }
      this._fl = pts;
    }
    const pts = this._fl;
    let i = 0;
    while (i < pts.length - 2 && pts[i + 1][0] <= f) i++;
    const [p0, v0] = pts[i];
    const [p1, v1] = pts[i + 1];
    const e = 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, (f - p0) / (p1 - p0)));
    return 1 + v0 + (v1 - v0) * e;
  }

  _lutFor(gain) {
    const key = Math.round(gain * 1000);
    let lut = this.lutCache.get(key);
    if (!lut) {
      lut = new Uint8ClampedArray(256);
      for (let v = 0; v < 256; v++) lut[v] = ((v * key) / 1000 - 128) * 1.08 + 126;
      this.lutCache.set(key, lut);
    }
    return lut;
  }

  // 미디어 한 장을 화면에 꽉 차게 (cover) 그림
  _place(f, zoom) {
    const { W, H } = this;
    const base = Math.max(W / f.w, H / f.h) * zoom;
    const dw = f.w * base;
    const dh = f.h * base;
    const x = clamp(W / 2 - (f.focusX ?? 0.5) * dw, W - dw, 0);
    const y = clamp(H / 2 - (f.focusY ?? 0.5) * dh, H - dh, 0);
    return { x, y, dw, dh };
  }

  _drawLayer(f, layer, fx) {
    const { ctx, W, H } = this;
    const p = this._place(f, Math.max(1, layer.zoom || 1));
    let len = 0;
    let ang = 0;
    if (fx.dblur) { len = fx.dblur * 0.42 * W; ang = DIAG; }
    else if (fx.hblur) { len = fx.hblur * 0.11 * W; ang = 0; }
    const n = len > 2 ? (len > W * 0.15 ? 14 : 8) : 1;
    ctx.save();
    if (layer.mirror) { ctx.translate(W, 0); ctx.scale(-1, 1); }
    for (let i = 0; i < n; i++) {
      const u = n === 1 ? 0 : i / (n - 1) - 0.5;
      const ox = Math.cos(ang) * len * u;
      const oy = Math.sin(ang) * len * u;
      // 블러가 클 때는 살짝 확대해서 가장자리가 비지 않게
      const s = 1 + (len / W) * 0.6;
      const dw = p.dw * s;
      const dh = p.dh * s;
      ctx.globalAlpha = 1 / (i + 1);
      ctx.drawImage(f.img, p.x - (dw - p.dw) / 2 + ox, p.y - (dh - p.dh) / 2 + oy, dw, dh);
    }
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  // info: template.frameInfo 결과, f: {img,w,h,focusX,focusY} 또는 null
  draw(info, f, ov = null) {
    const { ctx, W, H } = this;
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    if (info.solid) {
      ctx.fillStyle = info.solid === 'white' ? '#f8f8f8' : '#000';
      ctx.fillRect(0, 0, W, H);
      if (ov) this._drawOverlay(ov);
      return;
    }
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, H);
    const fx = info.fx || {};
    if (f && f.img) this._drawLayer(f, info.layer, fx);
    this._pixelPass(fx, info.f);
    if (fx.rect) {
      const [x0, y0, x1, y1] = fx.rect;
      ctx.globalCompositeOperation = 'difference';
      ctx.fillStyle = '#fff';
      ctx.fillRect(Math.round(x0 * W), Math.round(y0 * H), Math.round((x1 - x0) * W), Math.round((y1 - y0) * H));
      ctx.globalCompositeOperation = 'source-over';
    }
    if (this.caption) this._drawCaption(info);
    if (ov) this._drawOverlay(ov);
  }

  // 드롭 오버레이: 모든 효과·자막 위에 올라가는 이미지/영상 (투명 PNG·투명 WebM 지원)
  _drawOverlay(ov) {
    const { ctx, W, H } = this;
    const w = ov.scale * W;
    const h = (w * ov.h) / ov.w;
    const pop = 1 - Math.pow(1 - clamp(ov.appear, 0, 1), 2);
    const s = 0.86 + 0.14 * pop;
    ctx.save();
    ctx.globalAlpha = clamp(Math.min(pop * 1.4, ov.fade), 0, 1);
    ctx.translate(ov.x * W, ov.y * H);
    ctx.scale(s, s);
    ctx.drawImage(ov.img, -w / 2, -h / 2, w, h);
    ctx.restore();
  }

  _pixelPass(fx, frameIndex) {
    const { ctx, W, H } = this;
    const img = ctx.getImageData(0, 0, W, H);
    const d = img.data;
    const src = this.sharpen && !fx.dblur && !fx.hblur ? d.slice() : null;
    const lut = this._lutFor(this._flicker(frameIndex));
    const sat = fx.gray ? 0 : 0.96;
    const wash = fx.wash || 0;
    const red = fx.red || 0;
    const post = !!fx.posterize;
    const inv = !!fx.invert;
    const noise = this.noise;
    const grain = this.grain;
    let nOff = (frameIndex * 7919) & 0xffff;
    const k = 0.3;
    const row = W * 4;
    for (let y = 0; y < H; y++) {
      const edgeY = y === 0 || y === H - 1;
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        let r, g, b;
        if (src && !edgeY && x > 0 && x < W - 1) {
          r = src[i] * (1 + 4 * k) - k * (src[i - 4] + src[i + 4] + src[i - row] + src[i + row]);
          g = src[i + 1] * (1 + 4 * k) - k * (src[i - 3] + src[i + 5] + src[i + 1 - row] + src[i + 1 + row]);
          b = src[i + 2] * (1 + 4 * k) - k * (src[i - 2] + src[i + 6] + src[i + 2 - row] + src[i + 2 + row]);
          r = r < 0 ? 0 : r > 255 ? 255 : r | 0;
          g = g < 0 ? 0 : g > 255 ? 255 : g | 0;
          b = b < 0 ? 0 : b > 255 ? 255 : b | 0;
        } else {
          r = d[i]; g = d[i + 1]; b = d[i + 2];
        }
        r = lut[r]; g = lut[g]; b = lut[b];
        let l = 0.299 * r + 0.587 * g + 0.114 * b;
        r = l + (r - l) * sat;
        g = l + (g - l) * sat;
        b = l + (b - l) * sat;
        if (red > 0) {
          let L = l / 255;
          if (post) L = clamp((L - 0.5) * 3 + 0.5, 0, 1);
          // 참고 영상1의 밝은 빨강 (어두운 곳은 진한 빨강, 밝은 곳은 밝은 빨강)
          r = r + (140 + 105 * L - r) * red;
          g = g + (32 + 48 * L - g) * red;
          b = b + (38 + 48 * L - b) * red;
        }
        if (inv) { r = 255 - r; g = 255 - g; b = 255 - b; }
        if (wash > 0) {
          r += (250 - r) * wash; g += (250 - g) * wash; b += (250 - b) * wash;
        }
        if (grain) {
          const n = noise[nOff];
          nOff = (nOff + 1) & 0xffff;
          r += n; g += n; b += n;
        }
        d[i] = r; d[i + 1] = g; d[i + 2] = b;
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  // ---------- 자막 ----------
  _font(scale = 1) {
    const size = Math.round(this.W * 0.044 * scale);
    return { size, css: `700 ${size}px ${FONT}` };
  }

  _glowText(text, x, y, size) {
    const { ctx } = this;
    ctx.shadowColor = 'rgba(0,0,0,0.5)';
    ctx.shadowBlur = size * 0.9;
    ctx.fillText(text, x, y);
    ctx.shadowColor = 'rgba(255,255,255,0.75)';
    ctx.shadowBlur = size * 0.25;
    ctx.fillText(text, x, y);
    ctx.shadowBlur = 0;
    ctx.shadowColor = 'transparent';
    ctx.fillText(text, x, y);
  }

  _captionY() {
    return this.H * (this.W === this.H ? 0.576 : 0.56);
  }

  _drawCaption(info) {
    if (info.k == null || info.phrase === 2) return;
    const k = info.k;
    const [r0, r1] = TEMPLATE.ring;
    if (info.phrase === 1 && k > (this.captionMode === 'words' ? 9 : r1)) return;
    const { ctx, W } = this;
    ctx.save();
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fff';
    if (this.captionMode === 'words') this._drawWords(info);
    else if (info.phrase === 1 && k >= r0) this._drawRing(k);
    else {
      const { size, css } = this._font();
      ctx.font = css;
      ctx.textAlign = 'center';
      this._fitWidth(this.caption, size);
      this._glowText(this.caption, W / 2, this._captionY(), size);
    }
    ctx.restore();
  }

  _fitWidth(text, size) {
    const { ctx, W } = this;
    const w = ctx.measureText(text).width;
    if (w > W * 0.86) ctx.font = `700 ${Math.floor((size * W * 0.86) / w)}px ${FONT}`;
  }

  // 참고 영상1: 프레이즈 첫 전환에서 글자들이 원형으로 배치되어 돌면서 커지고 사라짐
  _drawRing(k) {
    const { ctx, W, H } = this;
    const [r0, r1] = TEMPLATE.ring;
    const p = (k - r0) / (r1 - r0);
    const chars = [...this.caption.replace(/\s+/g, '')];
    const n = Math.max(chars.length, 6);
    const radius = W * (0.17 + 0.11 * p);
    const rot = -Math.PI / 2 - 0.9 + 0.55 * p;
    const { size } = this._font(0.72 - 0.15 * p);
    ctx.font = `700 ${size}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.globalAlpha = clamp(1 - p, 0, 1);
    const cx = W * 0.47;
    const cy = H * 0.5;
    chars.forEach((ch, i) => {
      const a = rot + (i / n) * Math.PI * 2;
      ctx.save();
      ctx.translate(cx + Math.cos(a) * radius, cy + Math.sin(a) * radius);
      ctx.rotate(a + Math.PI / 2);
      this._glowText(ch, 0, 0, size);
      ctx.restore();
    });
    ctx.globalAlpha = 1;
  }

  // 참고 영상2: 단어가 한 박자씩 블러와 함께 나타나고, 끝날 때 앞 단어부터 흐려짐
  _drawWords(info) {
    const { ctx, W } = this;
    const words = this.words;
    if (!words.length) return;
    const P0 = this.introFrames;
    const f = info.f;
    const beat = (60 / TEMPLATE.bpm) * FPS;
    const startF = 6;
    const step = Math.min(beat, (P0 - 30) / words.length);
    const { size, css } = this._font();
    ctx.font = css;
    // 줄 나누기
    const lines = [];
    let cur = [];
    for (let i = 0; i < words.length; i++) {
      const test = [...cur, words[i]].join(' ');
      if (cur.length && ctx.measureText(test).width > W * 0.8) { lines.push(cur); cur = []; }
      cur.push(i);
    }
    if (cur.length) lines.push(cur);
    const lineH = size * 1.15;
    const y0 = this._captionY() - ((lines.length - 1) * lineH) / 2;
    const space = ctx.measureText(' ').width;
    ctx.textAlign = 'left';
    lines.forEach((ln, li) => {
      const total = ln.reduce((s, i) => s + ctx.measureText(words[i]).width, 0) + space * (ln.length - 1);
      let x = W / 2 - total / 2;
      ln.forEach((i) => {
        const w = ctx.measureText(words[i]).width;
        const appear = clamp((f - (startF + i * step)) / 3, 0, 1);
        const fadeStart = P0 - 6 + i * 2;
        const vanish = clamp(1 - (f - fadeStart) / 4, 0, 1);
        const a = appear * vanish;
        if (a > 0.01) {
          ctx.save();
          ctx.globalAlpha = a;
          const blur = (1 - appear) + (1 - vanish);
          if (blur > 0.05 && 'filter' in ctx) ctx.filter = `blur(${(blur * size * 0.25).toFixed(1)}px)`;
          this._glowText(words[i], x, y0 + li * lineH, size);
          ctx.restore();
        }
        x += w + space;
      });
    });
  }
}
