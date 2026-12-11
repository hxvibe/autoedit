import { TEMPLATE, segmentAt } from './template.js';
import { Renderer } from './render.js';

const FPS = 30;

export function clipTimeFor(assign, media, si, t) {
  const a = assign[si];
  const m = media[a.mediaIndex];
  const seg = TEMPLATE.segments[si];
  let ct = a.clipStart + (t - seg.s);
  if (m.type === 'video' && m.duration > 0.1) {
    const max = m.duration - 0.05;
    if (ct > max) ct = ct % max;
  }
  return Math.max(0, ct);
}

export function frameGetter(media, assign) {
  return (si) => {
    const a = assign[si];
    if (!a) return null;
    const m = media[a.mediaIndex];
    return { img: m.el, w: m.w, h: m.h, focusX: m.focusX ?? 0.5, focusY: m.focusY ?? 0.5, isImage: m.type === 'image' };
  };
}

function seek(v, time) {
  return new Promise((res) => {
    if (Math.abs(v.currentTime - time) < 0.002 && v.readyState >= 2) return res();
    let to;
    const done = () => {
      v.removeEventListener('seeked', done);
      clearTimeout(to);
      res();
    };
    to = setTimeout(done, 3000);
    v.addEventListener('seeked', done);
    v.currentTime = time;
  });
}

// 편집용 음악 만들기
// plan: { speed, parts: [{ t0, src }] } — t0(편집 시간)부터 원곡 src 지점을 speed배속으로 재생
export function renderEditAudio(buffer, plan, duration = TEMPLATE.duration) {
  const sr = buffer.sampleRate;
  const n = Math.round(duration * sr);
  const speed = plan.speed || 1;
  const parts = plan.parts;
  const xf = Math.round(0.03 * sr);
  const chans = [];
  for (let c = 0; c < 2; c++) {
    const src = buffer.getChannelData(Math.min(c, buffer.numberOfChannels - 1));
    const out = new Float32Array(n);
    const sample = (pos) => {
      if (pos < 0 || pos >= src.length - 1) return 0;
      const i = Math.floor(pos);
      const f = pos - i;
      return src[i] * (1 - f) + src[i + 1] * f;
    };
    for (let pi = 0; pi < parts.length; pi++) {
      const p = parts[pi];
      const start = Math.round(p.t0 * sr);
      const end = pi + 1 < parts.length ? Math.round(parts[pi + 1].t0 * sr) : n;
      // 다음 구간과 30ms 겹쳐서 자연스럽게 이어 붙임
      const stop = Math.min(n, pi + 1 < parts.length ? end + xf : end);
      const from = pi > 0 ? start : 0;
      for (let i = from; i < stop; i++) {
        const v = sample((p.src + ((i - start) / sr) * speed) * sr);
        let g = 1;
        if (pi > 0 && i < start + xf) g = (i - start) / xf;
        if (pi + 1 < parts.length && i >= end) g = 1 - (i - end) / xf;
        out[i] += v * g;
      }
    }
    const fadeIn = Math.round(0.02 * sr);
    const fadeOut = Math.round(0.4 * sr);
    for (let i = 0; i < fadeIn && i < n; i++) out[i] *= i / fadeIn;
    for (let i = 0; i < fadeOut && i < n; i++) out[n - 1 - i] *= i / fadeOut;
    chans.push(out);
  }
  return { sampleRate: sr, frames: n, chans };
}

export function toAudioBuffer(ctx, audio) {
  const b = ctx.createBuffer(2, audio.frames, audio.sampleRate);
  b.copyToChannel(audio.chans[0], 0);
  b.copyToChannel(audio.chans[1], 1);
  return b;
}

async function pickVideoConfig(width, height) {
  if (typeof VideoEncoder === 'undefined') return null;
  const bitrate = width * height > 1e6 ? 12_000_000 : 8_000_000;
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
  const cands = [
    { codec: 'mp4a.40.2', mux: 'aac' },
    { codec: 'opus', mux: 'opus' },
  ];
  for (const c of cands) {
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

export async function canFastExport(width, height) {
  const v = await pickVideoConfig(width, height);
  const a = await pickAudioConfig(48000);
  return !!(v && a && window.Mp4Muxer);
}

// 빠른 내보내기: WebCodecs로 프레임 단위 인코딩 → MP4
export async function exportFast({ media, assign, audio, width, height, text, showText, onProgress, signal }) {
  const vSel = await pickVideoConfig(width, height);
  const aSel = await pickAudioConfig(audio.sampleRate);
  if (!vSel || !aSel) throw new Error('NO_WEBCODECS');

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const renderer = new Renderer(canvas, { text, showText, sharpen: true });
  const getFrame = frameGetter(media, assign);

  const muxer = new Mp4Muxer.Muxer({
    target: new Mp4Muxer.ArrayBufferTarget(),
    video: { codec: vSel.mux, width, height, frameRate: FPS },
    audio: { codec: aSel.mux, numberOfChannels: 2, sampleRate: aSel.cfg.sampleRate },
    fastStart: 'in-memory',
    firstTimestampBehavior: 'offset',
  });

  let encErr = null;
  const venc = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (e) => (encErr = e),
  });
  venc.configure(vSel.cfg);

  const total = Math.round(TEMPLATE.duration * FPS);
  for (let i = 0; i < total; i++) {
    if (signal?.aborted) throw new Error('ABORTED');
    if (encErr) throw encErr;
    const t = i / FPS;
    const si = segmentAt(t);
    if (si >= 0 && t < TEMPLATE.videoEnd) {
      const m = media[assign[si].mediaIndex];
      if (m.type === 'video') await seek(m.el, clipTimeFor(assign, media, si, t));
    }
    renderer.draw(t, getFrame, i);
    const frame = new VideoFrame(canvas, { timestamp: Math.round((i * 1e6) / FPS), duration: Math.round(1e6 / FPS) });
    venc.encode(frame, { keyFrame: i % 60 === 0 });
    frame.close();
    while (venc.encodeQueueSize > 8) await new Promise((r) => setTimeout(r, 5));
    if (i % 3 === 0) {
      onProgress?.(i / total, canvas);
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  await venc.flush();
  venc.close();

  // 오디오 인코딩
  const aenc = new AudioEncoder({
    output: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
    error: (e) => (encErr = e),
  });
  aenc.configure(aSel.cfg);
  const sr = aSel.cfg.sampleRate;
  const chans = resample(audio.chans, audio.sampleRate, sr);
  const n = chans[0].length;
  const block = 4096;
  for (let p = 0; p < n; p += block) {
    const len = Math.min(block, n - p);
    const data = new Float32Array(len * 2);
    data.set(chans[0].subarray(p, p + len), 0);
    data.set(chans[1].subarray(p, p + len), len);
    const ad = new AudioData({
      format: 'f32-planar',
      sampleRate: sr,
      numberOfFrames: len,
      numberOfChannels: 2,
      timestamp: Math.round((p / sr) * 1e6),
      data,
    });
    aenc.encode(ad);
    ad.close();
  }
  await aenc.flush();
  aenc.close();
  if (encErr) throw encErr;

  muxer.finalize();
  onProgress?.(1, canvas);
  return { blob: new Blob([muxer.target.buffer], { type: 'video/mp4' }), ext: 'mp4' };
}

// 실시간 재생 (미리보기 / 구형 브라우저용 녹화 내보내기)
export function playRealtime({ canvas, media, assign, audioBuffer, text, showText, record = false, sharpen = false, onTime, onEnd }) {
  const renderer = new Renderer(canvas, { text, showText, sharpen, grain: true });
  const getFrame = frameGetter(media, assign);
  const ac = new (window.AudioContext || window.webkitAudioContext)();
  const src = ac.createBufferSource();
  src.buffer = audioBuffer;
  src.connect(ac.destination);

  let recorder = null;
  const chunks = [];
  let mime = '';
  if (record) {
    const dest = ac.createMediaStreamDestination();
    src.connect(dest);
    const stream = canvas.captureStream(FPS);
    dest.stream.getAudioTracks().forEach((tr) => stream.addTrack(tr));
    const types = ['video/mp4;codecs=avc1,mp4a', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
    mime = types.find((ty) => window.MediaRecorder && MediaRecorder.isTypeSupported(ty)) || '';
    recorder = new MediaRecorder(stream, { mimeType: mime || undefined, videoBitsPerSecond: 8_000_000 });
    recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  }

  let stopped = false;
  let curSi = -1;
  let curVideo = null;
  const t0 = ac.currentTime + 0.25;
  src.start(t0, 0, TEMPLATE.duration);

  const finish = () => {
    if (stopped) return;
    stopped = true;
    curVideo?.pause();
    try { src.stop(); } catch (e) {}
    const done = () => {
      ac.close();
      if (record) {
        const type = recorder.mimeType || mime || 'video/webm';
        onEnd?.({ blob: new Blob(chunks, { type }), ext: type.includes('mp4') ? 'mp4' : 'webm' });
      } else onEnd?.(null);
    };
    if (recorder && recorder.state !== 'inactive') {
      recorder.onstop = done;
      recorder.stop();
    } else done();
  };

  const loop = () => {
    if (stopped) return;
    const t = ac.currentTime - t0;
    if (t >= TEMPLATE.duration) return finish();
    if (recorder && recorder.state === 'inactive' && t >= 0) recorder.start(250);
    const tt = Math.max(0, t);
    const si = segmentAt(tt);
    if (si !== curSi) {
      curSi = si;
      const next = si >= 0 ? media[assign[si].mediaIndex] : null;
      const nextVideo = next && next.type === 'video' ? next.el : null;
      if (curVideo && curVideo !== nextVideo) curVideo.pause();
      if (nextVideo) {
        nextVideo.currentTime = clipTimeFor(assign, media, si, tt);
        nextVideo.play().catch(() => {});
      }
      curVideo = nextVideo;
    }
    renderer.draw(tt, getFrame, Math.round(tt * FPS));
    onTime?.(tt);
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  return { stop: finish };
}
