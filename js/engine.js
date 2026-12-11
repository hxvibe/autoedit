import { TEMPLATE, FPS, frameInfo, totalFrames, slotNeeds } from './template.js?v=10';
import { Renderer } from './render.js?v=10';

// ---------- 소스 프레임 ----------
function pingpong(t, start, dur) {
  const L = Math.max(0.05, dur - start - 0.05);
  let x = (t - start) % (2 * L);
  if (x < 0) x += 2 * L;
  if (x > L) x = 2 * L - x;
  return start + x;
}

function slotMedia(media, si) {
  const cuts = media.cuts.length ? media.cuts : media.intro ? [media.intro] : [];
  return cuts[si % cuts.length] || null;
}

// info → { m: 미디어, t: 소스 시간(초) }
export function resolveSource(media, info) {
  const L = info.layer;
  if (!L) return null;
  let m = null;
  let t = 0;
  if (L.src === 'intro') m = media.intro || media.cuts[0];
  else if (L.src === 'drop') m = media.drop || media.intro || media.cuts[0];
  else m = slotMedia(media, L.slot);
  if (!m) return null;
  if (m.type === 'video') {
    const dur = Math.max(0.1, m.duration);
    if (L.src === 'slot') {
      const need = slotNeeds(L.slot);
      const start = Math.max(0, Math.min(m.start || 0, dur - need));
      t = Math.min(start + L.t, dur - 0.04);
    } else {
      const start = Math.min(m.start || 0, Math.max(0, dur - 0.3));
      t = start + L.t;
      if (t > dur - 0.05) t = pingpong(t, start, dur); // 영상이 짧으면 앞뒤로 왕복해서 채움
    }
  }
  return { m, t };
}

export function frameFor(m) {
  return { img: m.el, w: m.w, h: m.h, focusX: m.focusX ?? 0.5, focusY: m.focusY ?? 0.5 };
}

export function seek(v, time) {
  return new Promise((res) => {
    if (Math.abs(v.currentTime - time) < 0.004 && v.readyState >= 2) return res();
    let to;
    const done = () => {
      v.removeEventListener('seeked', done);
      clearTimeout(to);
      res();
    };
    to = setTimeout(done, 3000);
    v.addEventListener('seeked', done);
    v.currentTime = Math.max(0, time);
  });
}

// 드롭 오버레이 (드롭 순간부터 정해진 길이 동안 맨 위에 표시)
export function overlayRange(cfg) {
  const o = cfg.overlay;
  if (!o) return null;
  const start = cfg.introFrames + TEMPLATE.dropK + Math.round((o.offset || 0) * FPS);
  return { start, end: start + Math.max(1, Math.round((o.duration || 1.3) * FPS)) };
}

export async function prepareOverlay(media, cfg, f) {
  const m = media.overlay;
  const r = overlayRange(cfg);
  if (!m || !r || f < r.start || f >= r.end) return null;
  const k = f - r.start;
  if (m.type === 'video') {
    const L = Math.max(0.1, m.duration - 0.05);
    await seek(m.el, ((m.start || 0) + k / FPS) % L);
  }
  const o = cfg.overlay;
  return { img: m.el, w: m.w, h: m.h, scale: o.scale, x: o.x, y: o.y, appear: (k + 1) / 4, fade: (r.end - f) / 3 };
}

export async function prepareFrame(media, info) {
  const s = resolveSource(media, info);
  if (!s) return null;
  if (s.m.type === 'video') await seek(s.m.el, s.t);
  return frameFor(s.m);
}

// ---------- 음악 ----------
// audio: { buffer: AudioBuffer, mode: 'builtin'|'song'|'other', offset }
export function songPosAtStart(cfg) {
  return TEMPLATE.song.phraseStart - cfg.introFrames / FPS;
}

export function buildEditAudio(audio, cfg) {
  const buf = audio.buffer;
  const sr = buf.sampleRate;
  const dur = totalFrames(cfg) / FPS;
  const n = Math.round(dur * sr);
  let startPos;
  if (audio.mode === 'builtin') startPos = songPosAtStart(cfg) - TEMPLATE.builtin.from;
  else if (audio.mode === 'song') startPos = songPosAtStart(cfg);
  else startPos = audio.offset || 0;
  const s0 = Math.round(startPos * sr);
  const endT = (cfg.introFrames + 2 * TEMPLATE.phraseLen) / FPS; // 흰 화면 시점
  const endN = Math.round(endT * sr);
  const chans = [];
  for (let c = 0; c < 2; c++) {
    const src = buf.getChannelData(Math.min(c, buf.numberOfChannels - 1));
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const j = s0 + i;
      out[i] = j >= 0 && j < src.length ? src[j] : 0;
    }
    const fi = Math.round(0.015 * sr);
    for (let i = 0; i < fi && i < n; i++) out[i] *= i / fi;
    // 흰 화면부터 지수적으로 페이드아웃 (참고 영상: 0.25초에 −18dB, 0.4초에 −29dB)
    for (let i = endN; i < n; i++) {
      const dt = (i - endN) / sr;
      out[i] *= dt > 0.6 ? 0 : Math.exp(-dt / 0.12);
    }
    chans.push(out);
  }
  if (cfg.muffle) muffleIntro(chans, sr, cfg.introFrames);
  if (cfg.dropFx && cfg.introFrames >= 45) addZap(chans, sr, (cfg.introFrames + TEMPLATE.dropK) / FPS);
  if (cfg.sfx) mixSfx(chans, sr, cfg.sfx, (cfg.introFrames + TEMPLATE.dropK) / FPS + (cfg.sfx.offset || 0));
  // 효과음을 더해서 넘친 부분은 부드럽게 눌러 줌
  for (const ch of chans) for (let i = 0; i < ch.length; i++) {
    const x = ch[i];
    if (x > 0.95) ch[i] = 0.95 + 0.05 * Math.tanh((x - 0.95) / 0.05);
    else if (x < -0.95) ch[i] = -0.95 + 0.05 * Math.tanh((x + 0.95) / 0.05);
  }
  return { sampleRate: sr, frames: n, chans };
}

// 참고 영상2: 드롭 전까지 "물먹은 소리" — 1차 로우패스(약 1.1kHz) + 전체 −1.7dB.
// 드롭 직전(k −45)부터 첫 전환(k0)까지 필터가 열림 (측정: 4.7kHz 대역 손실 13→8→4→1→0dB)
function muffleIntro(chans, sr, introFrames) {
  const tOpen0 = (introFrames - 45) / FPS;
  const tOpen1 = introFrames / FPS;
  const fcLo = 1100;
  const fcHi = 20000;
  const gLo = Math.pow(10, -1.7 / 20);
  const end = Math.min(chans[0].length, Math.ceil(tOpen1 * sr) + 1);
  for (const ch of chans) {
    let y = ch[0];
    let a = 0;
    let g = gLo;
    for (let i = 0; i < end; i++) {
      if ((i & 63) === 0) {
        const t = i / sr;
        const u = t <= tOpen0 ? 0 : Math.min(1, (t - tOpen0) / (tOpen1 - tOpen0));
        const fc = fcLo * Math.pow(fcHi / fcLo, u);
        a = 1 - Math.exp((-2 * Math.PI * fc) / sr);
        g = gLo + (1 - gLo) * u;
      }
      y += a * (ch[i] - y);
      // 필터가 완전히 열리는 순간에는 원래 소리로 자연스럽게 이어지도록 섞음
      const t = i / sr;
      const mix = t > tOpen1 - 0.05 ? (t - (tOpen1 - 0.05)) / 0.05 : 0;
      ch[i] = (y * (1 - mix) + ch[i] * mix) * g;
    }
  }
}

// 사용자가 넣은 드롭 효과음을 섞음 (최대 10초)
function mixSfx(chans, sr, sfx, t0) {
  const b = sfx.buffer;
  const ratio = b.sampleRate / sr;
  const len = Math.min(Math.floor(b.duration * sr), 10 * sr);
  const s0 = Math.round(t0 * sr);
  const g = sfx.gain ?? 1;
  const srcs = [b.getChannelData(0), b.getChannelData(Math.min(1, b.numberOfChannels - 1))];
  for (let c = 0; c < 2; c++) {
    const src = srcs[c];
    const out = chans[c];
    for (let i = 0; i < len; i++) {
      const j = s0 + i;
      if (j < 0 || j >= out.length) continue;
      const x = i * ratio;
      const k = Math.floor(x);
      const v = (src[k] ?? 0) * (1 - (x - k)) + (src[k + 1] ?? 0) * (x - k);
      const fade = Math.min(1, (len - i) / (0.02 * sr)); // 끝을 짧게 페이드
      out[j] += v * g * fade;
    }
  }
}

// 참고 영상1 드롭 효과음 근사: 짧은 바람 소리 + 1.5kHz→280Hz로 떨어지는 톤
function addZap(chans, sr, tDrop) {
  const r = rng(99);
  const w0 = Math.round((tDrop - 0.38) * sr);
  const w1 = Math.round((tDrop - 0.1) * sr);
  let lp = 0;
  let hp = 0;
  let prev = 0;
  for (let i = Math.max(0, w0); i < w1 && i < chans[0].length; i++) {
    const u = (i - w0) / (w1 - w0);
    const x = r() * 2 - 1;
    lp += 0.35 * (x - lp);
    hp = 0.92 * (hp + lp - prev);
    prev = lp;
    const v = hp * 0.16 * u * u;
    chans[0][i] += v;
    chans[1][i] += v;
  }
  const t0 = tDrop - 0.13;
  const T = 0.34;
  const s0 = Math.round(t0 * sr);
  let ph = 0;
  for (let i = 0; i < T * sr; i++) {
    const t = i / sr;
    const f = 1500 * Math.pow(280 / 1500, Math.min(1, t / 0.3));
    ph += (2 * Math.PI * f) / sr;
    const env = Math.min(1, t / 0.01) * Math.exp(-t / 0.13);
    const v = (Math.sin(ph) + Math.sin(2 * ph) / 2 + Math.sin(3 * ph) / 3 + Math.sin(4 * ph) / 5) * 0.22 * env
      + Math.sin(2 * Math.PI * 70 * t) * 0.2 * Math.exp(-t / 0.09);
    const j = s0 + i;
    if (j >= 0 && j < chans[0].length) {
      chans[0][j] += v;
      chans[1][j] += v;
    }
  }
}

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

export function toAudioBuffer(ctx, audio) {
  const b = ctx.createBuffer(2, audio.frames, audio.sampleRate);
  b.copyToChannel(audio.chans[0], 0);
  b.copyToChannel(audio.chans[1], 1);
  return b;
}

// ---------- 인코더 ----------
async function pickVideoConfig(width, height) {
  if (typeof VideoEncoder === 'undefined') return null;
  const bitrate = width * height > 1e6 ? 12_000_000 : width * height > 3e5 ? 8_000_000 : 3_000_000;
  const cands = [
    { codec: 'avc1.640028', mux: 'avc', avc: { format: 'avc' } },
    { codec: 'avc1.4d0028', mux: 'avc', avc: { format: 'avc' } },
    { codec: 'avc1.42e028', mux: 'avc', avc: { format: 'avc' } },
    { codec: 'vp09.00.40.08', mux: 'vp9' },
    { codec: 'av01.0.08M.08', mux: 'av1' },
  ];
  for (const c of cands) {
    const cfg = { codec: c.codec, width, height, bitrate, framerate: FPS };
    if (c.avc) cfg.avc = c.avc;
    try {
      const r = await VideoEncoder.isConfigSupported(cfg);
      if (r.supported) return { cfg, mux: c.mux };
    } catch (e) {}
  }
  return null;
}

async function pickAudioConfig(sampleRate) {
  if (typeof AudioEncoder === 'undefined') return null;
  for (const c of [{ codec: 'mp4a.40.2', mux: 'aac' }, { codec: 'opus', mux: 'opus' }]) {
    for (const sr of [sampleRate, 48000, 44100]) {
      const cfg = { codec: c.codec, sampleRate: sr, numberOfChannels: 2, bitrate: 192000 };
      try {
        const r = await AudioEncoder.isConfigSupported(cfg);
        if (r.supported) return { cfg, mux: c.mux };
      } catch (e) {}
    }
  }
  return null;
}

function resample(chans, fromSr, toSr) {
  if (fromSr === toSr) return chans;
  const ratio = fromSr / toSr;
  return chans.map((ch) => {
    const n = Math.floor(ch.length / ratio);
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = i * ratio;
      const i0 = Math.floor(x);
      const f = x - i0;
      out[i] = ch[i0] * (1 - f) + (ch[i0 + 1] ?? ch[i0]) * f;
    }
    return out;
  });
}

// 어떤 방식으로 만들지: AAC 오디오를 최우선 (Opus 오디오는 아이폰 등에서 소리가 안 날 수 있음)
export async function exportPlan(width, height) {
  const v = await pickVideoConfig(width, height);
  const cands = await audioCandidates(48000);
  const a = cands[0];
  const fast = !!(v && a && window.Mp4Muxer);
  const recAac = !!(window.MediaRecorder && ['video/mp4;codecs=avc1,mp4a', 'video/mp4;codecs="avc1,mp4a.40.2"'].some((t) => MediaRecorder.isTypeSupported(t)));
  if (fast && a.mux === 'aac') return { mode: 'fast', audio: 'aac' };
  if (recAac) return { mode: 'fallback', audio: 'aac' };
  if (fast) return { mode: 'fast', audio: a.mux };
  return { mode: 'fallback', audio: 'unknown' };
}

export async function canFastExport(width, height) {
  return (await exportPlan(width, height)).mode === 'fast';
}

export function makeRenderer(canvas, opts, cfg) {
  return new Renderer(canvas, {
    caption: opts.showCaption ? opts.caption : '',
    captionMode: opts.captionMode,
    sharpen: opts.sharpen ?? true,
    grain: true,
    introFrames: cfg.introFrames,
    flicker: opts.flicker ?? true,
  });
}

// 오디오 인코더 후보 (AAC 우선)
async function audioCandidates(sampleRate) {
  const out = [];
  if (typeof AudioEncoder === 'undefined') return out;
  for (const c of [{ codec: 'mp4a.40.2', mux: 'aac' }, { codec: 'opus', mux: 'opus' }]) {
    for (const sr of [sampleRate, 48000, 44100]) {
      const cfg = { codec: c.codec, sampleRate: sr, numberOfChannels: 2, bitrate: 192000 };
      if (c.mux === 'aac') cfg.aac = { format: 'aac' };
      try {
        const r = await AudioEncoder.isConfigSupported(cfg);
        if (r.supported) { out.push({ cfg, mux: c.mux }); break; }
      } catch (e) {}
    }
  }
  return out;
}

// 2바이트 AAC AudioSpecificConfig (AAC-LC)
function aacASC(sampleRate, channels) {
  const rates = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
  const idx = Math.max(0, rates.indexOf(sampleRate));
  return new Uint8Array([(2 << 3) | (idx >> 1), ((idx & 1) << 7) | (channels << 3)]);
}

// 결과 파일에 실제로 소리가 들어 있는지 디코딩해서 확인
export async function checkAudio(blob) {
  try {
    const Ctx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const ctx = new Ctx(2, 44100, 44100);
    const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
    const d = buf.getChannelData(0);
    let sum = 0;
    let n = 0;
    for (let i = 0; i < d.length; i += 64) { sum += d[i] * d[i]; n++; }
    const rms = Math.sqrt(sum / Math.max(1, n));
    return { ok: rms > 0.003 && buf.duration > 1, rms, duration: buf.duration };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
}

async function encodeAudioInto(muxer, sel, audio) {
  let err = null;
  const sr = sel.cfg.sampleRate;
  const aenc = new AudioEncoder({
    output: (chunk, meta) => {
      let data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      // ADTS 헤더가 붙어 나오는 기기 대비: 헤더 제거
      if (sel.mux === 'aac' && data.length > 7 && data[0] === 0xff && (data[1] & 0xf0) === 0xf0) {
        const hl = data[1] & 1 ? 7 : 9;
        data = data.subarray(hl);
      }
      // 디코더 설정이 비어 있으면 넘기지 않음 (mp4-muxer가 올바른 설정을 덮어쓰는 문제)
      let m;
      if (meta?.decoderConfig) {
        const desc = meta.decoderConfig.description;
        const len = desc ? desc.byteLength : 0;
        if (sel.mux === 'aac') m = { decoderConfig: { codec: 'mp4a.40.2', sampleRate: sr, numberOfChannels: 2, description: len >= 2 ? desc : aacASC(sr, 2) } };
        else if (len >= 18) m = { decoderConfig: { ...meta.decoderConfig } };
      }
      muxer.addAudioChunkRaw(data, chunk.type, chunk.timestamp, chunk.duration, m);
    },
    error: (e) => (err = e),
  });
  aenc.configure(sel.cfg);
  const chans = resample(audio.chans, audio.sampleRate, sr);
  const n = chans[0].length;
  for (let p = 0; p < n; p += 4096) {
    const len = Math.min(4096, n - p);
    const data = new Float32Array(len * 2);
    data.set(chans[0].subarray(p, p + len), 0);
    data.set(chans[1].subarray(p, p + len), len);
    const ad = new AudioData({ format: 'f32-planar', sampleRate: sr, numberOfFrames: len, numberOfChannels: 2, timestamp: Math.round((p / sr) * 1e6), data });
    aenc.encode(ad);
    ad.close();
  }
  await aenc.flush();
  aenc.close();
  if (err) throw err;
}

// 빠른 내보내기: WebCodecs로 프레임 단위 인코딩 → MP4.
// 영상은 한 번만 인코딩하고, 오디오는 소리가 확인될 때까지 형식을 바꿔 다시 묶음
export async function exportFast({ media, cfg, audio, width, height, opts, onProgress, signal }) {
  const vSel = await pickVideoConfig(width, height);
  const aCands = await audioCandidates(audio.sampleRate);
  if (!vSel || !aCands.length) throw new Error('NO_WEBCODECS');
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const renderer = makeRenderer(canvas, opts, cfg);
  const vchunks = [];
  let encErr = null;
  const venc = new VideoEncoder({
    output: (chunk, meta) => {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      vchunks.push({ data, type: chunk.type, timestamp: chunk.timestamp, duration: chunk.duration, meta });
    },
    error: (e) => (encErr = e),
  });
  venc.configure(vSel.cfg);
  const total = totalFrames(cfg);
  for (let i = 0; i < total; i++) {
    if (signal?.aborted) throw new Error('ABORTED');
    if (encErr) throw encErr;
    const info = frameInfo(i, cfg);
    const fr = info.solid ? null : await prepareFrame(media, info);
    renderer.draw(info, fr, await prepareOverlay(media, cfg, i));
    const frame = new VideoFrame(canvas, { timestamp: Math.round((i * 1e6) / FPS), duration: Math.round(1e6 / FPS) });
    venc.encode(frame, { keyFrame: i % 60 === 0 });
    frame.close();
    while (venc.encodeQueueSize > 8) await new Promise((r) => setTimeout(r, 4));
    if (i % 3 === 0) {
      onProgress?.((i / total) * 0.95, canvas);
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  await venc.flush();
  venc.close();
  if (encErr) throw encErr;

  const tried = [];
  for (const sel of aCands) {
    try {
      const muxer = new Mp4Muxer.Muxer({
        target: new Mp4Muxer.ArrayBufferTarget(),
        video: { codec: vSel.mux, width, height, frameRate: FPS },
        audio: { codec: sel.mux, numberOfChannels: 2, sampleRate: sel.cfg.sampleRate },
        fastStart: 'in-memory',
        firstTimestampBehavior: 'offset',
      });
      for (const c of vchunks) muxer.addVideoChunkRaw(c.data, c.type, c.timestamp, c.duration, c.meta);
      await encodeAudioInto(muxer, sel, audio);
      muxer.finalize();
      const blob = new Blob([muxer.target.buffer], { type: 'video/mp4' });
      const check = await checkAudio(blob);
      tried.push(`${sel.mux}:${check.ok ? 'ok' : check.error || 'silent'}`);
      if (check.ok) {
        onProgress?.(1, canvas);
        return { blob, ext: 'mp4', audioCodec: sel.mux, audioCheck: check, tried };
      }
    } catch (e) {
      tried.push(`${sel.mux}:${e?.message || e}`);
    }
  }
  const e = new Error('SILENT_AUDIO');
  e.tried = tried;
  throw e;
}

// 구형 브라우저용: 프레임을 먼저 전부 그려 두고(JPEG), 음악과 함께 실시간 재생하며 녹화
export async function exportFallback({ media, cfg, audio, width, height, opts, onProgress, displayCanvas, audioContext }) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const renderer = makeRenderer(canvas, opts, cfg);
  const total = totalFrames(cfg);
  const frames = [];
  for (let i = 0; i < total; i++) {
    const info = frameInfo(i, cfg);
    const fr = info.solid ? null : await prepareFrame(media, info);
    renderer.draw(info, fr, await prepareOverlay(media, cfg, i));
    frames.push(await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.92)));
    if (i % 3 === 0) {
      onProgress?.((i / total) * 0.7, canvas);
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  const out = displayCanvas;
  out.width = width;
  out.height = height;
  const octx = out.getContext('2d');
  const ac = audioContext || new (window.AudioContext || window.webkitAudioContext)();
  if (ac.state !== 'running') await ac.resume();
  const src = ac.createBufferSource();
  src.buffer = toAudioBuffer(ac, audio);
  const dest = ac.createMediaStreamDestination();
  src.connect(dest);
  src.connect(ac.destination);
  const stream = out.captureStream(FPS);
  dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
  const types = ['video/mp4;codecs=avc1,mp4a', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm'];
  const mime = types.find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || '';
  const rec = new MediaRecorder(stream, { mimeType: mime || undefined, videoBitsPerSecond: 8_000_000 });
  const chunks = [];
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const first = await createImageBitmap(frames[0]);
  octx.drawImage(first, 0, 0);
  const t0 = ac.currentTime + 0.3;
  src.start(t0);
  rec.start(250);
  let last = -1;
  await new Promise((resolve) => {
    const loop = async () => {
      const i = Math.floor((ac.currentTime - t0) * FPS);
      if (i >= total) return resolve();
      if (i >= 0 && i !== last) {
        last = i;
        const bmp = await createImageBitmap(frames[i]);
        octx.drawImage(bmp, 0, 0);
        bmp.close?.();
        onProgress?.(0.7 + 0.3 * (i / total));
      }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  });
  await new Promise((r) => { rec.onstop = r; rec.stop(); });
  src.disconnect();
  if (!audioContext) ac.close();
  const type = rec.mimeType || mime || 'video/webm';
  return { blob: new Blob(chunks, { type }), ext: type.includes('mp4') ? 'mp4' : 'webm', audioCodec: type.includes('mp4') ? 'aac' : 'opus' };
}
