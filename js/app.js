import { TEMPLATE, assignMedia, segmentAt } from './template.js';
import { Renderer } from './render.js';
import { exportFast, playRealtime, canFastExport, clipTimeFor, frameGetter, renderEditAudio, toAudioBuffer } from './engine.js';

const $ = (id) => document.getElementById(id);
const state = {
  media: [], // {id, file, type, el, w, h, duration, start, focusX, focusY, thumb}
  source: null, // 불러온 음원 (AudioBuffer)
  musicMode: '', // builtin | raya | simple
  edit: null, // { key, audio, buffer } 편집용으로 처리된 음악 캐시
  busy: false,
  player: null,
  listenSrc: null,
};
let nextId = 1;
let audioCtx = null;
const getAC = () => (audioCtx ||= new (window.AudioContext || window.webkitAudioContext)());

// ---------- 음악 ----------
// 기본 내장 음원(audio/raya.mp3)은 참고 에딧과 똑같이 처리된(1.045배속 + 이어 붙이기) 25초 파일
const BUILTIN_URL = 'audio/raya.mp3';

function plan() {
  if (state.musicMode === 'builtin') return { speed: 1, parts: [{ t0: 0, src: TEMPLATE.builtinOffset }] };
  if (state.musicMode === 'raya') return TEMPLATE.music;
  return { speed: 1, parts: [{ t0: 0, src: offset() }] };
}

function editAudio() {
  if (!state.source) return null;
  const key = JSON.stringify(plan());
  if (!state.edit || state.edit.key !== key || state.edit.src !== state.source) {
    const audio = renderEditAudio(state.source, plan());
    state.edit = { key, src: state.source, audio, buffer: toAudioBuffer(getAC(), audio) };
  }
  return state.edit;
}

function showMusic(mode, info, hint) {
  state.musicMode = mode;
  state.edit = null;
  $('musicInfo').textContent = info;
  $('musicOpts').classList.toggle('hidden', mode !== 'simple');
  $('offsetHint').classList.toggle('hidden', !hint);
  $('offsetHint').textContent = hint || '';
  $('resetMusicBtn').classList.toggle('hidden', mode === 'builtin');
}

async function loadBuiltin() {
  try {
    const res = await fetch(BUILTIN_URL);
    if (!res.ok) throw new Error(res.status);
    state.source = await getAC().decodeAudioData(await res.arrayBuffer());
    showMusic('builtin', '✅ 기본 음원: RAYA · 참고 에딧과 같은 속도와 구간으로 들어가 있어요.');
  } catch (err) {
    console.error(err);
    $('musicInfo').textContent = '기본 음원을 불러오지 못했어요. 음원 파일을 직접 넣어 주세요.';
  }
  refresh();
}
$('resetMusicBtn').addEventListener('click', loadBuiltin);

$('musicInput').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  setStatus('음악을 불러오는 중…');
  try {
    const ab = await getAC().decodeAudioData(await file.arrayBuffer());
    state.source = ab;
    const dur = ab.duration;
    if (Math.abs(dur - TEMPLATE.music.songLength) < 1.5) {
      showMusic('raya', `${file.name} · ${fmt(dur)}`, '✅ RAYA (Slowed) 1:48 버전으로 인식했어요. 참고 에딧처럼 1.045배 빠르게, 1:12 구간에서 드롭 때 0:07 구간으로 이어 붙여요.');
    } else {
      $('offsetInput').value = '0.00';
      showMusic('simple', `${file.name} · ${fmt(dur)}`, '⚠️ RAYA (Slowed) 1:48 버전이 아니라서 자동으로 맞출 수 없어요. 시작 지점부터 25초를 그대로 써요. 드롭(13.2초)에 맞게 시작 지점을 조절해 주세요.');
    }
    setStatus('');
  } catch (err) {
    console.error(err);
    setStatus('이 음악 파일을 읽을 수 없어요. mp3나 m4a 파일로 다시 시도해 주세요.');
  }
  refresh();
});

$('listenBtn').addEventListener('click', () => {
  const ed = editAudio();
  if (!ed) return;
  if (state.listenSrc) {
    try { state.listenSrc.stop(); } catch (e) {}
    state.listenSrc = null;
    $('listenBtn').textContent = '▶ 이 구간 들어보기';
    return;
  }
  const ac = getAC();
  ac.resume();
  const src = ac.createBufferSource();
  src.buffer = ed.buffer;
  src.connect(ac.destination);
  src.start(0, 0, 15);
  src.onended = () => {
    if (state.listenSrc === src) {
      state.listenSrc = null;
      $('listenBtn').textContent = '▶ 이 구간 들어보기';
    }
  };
  state.listenSrc = src;
  $('listenBtn').textContent = '■ 정지';
});
$('offsetInput').addEventListener('change', refresh);

function offset() {
  const v = parseFloat($('offsetInput').value);
  return Number.isFinite(v) ? Math.max(0, v) : 0;
}

// ---------- 사진·영상 ----------
$('mediaInput').addEventListener('change', async (e) => {
  const files = [...e.target.files];
  e.target.value = '';
  if (!files.length) return;
  setStatus(`${files.length}개 파일을 불러오는 중…`);
  let failed = 0;
  for (const f of files) {
    try {
      state.media.push(await loadMedia(f));
    } catch (err) {
      console.warn(err);
      failed++;
    }
  }
  setStatus(failed ? `${failed}개 파일은 이 브라우저에서 열 수 없었어요 (HEIC 사진이나 HEVC 영상이면 JPG/MP4로 바꿔서 넣어 주세요).` : '');
  renderList();
  refresh();
});

async function loadMedia(file) {
  const url = URL.createObjectURL(file);
  const isVideo = file.type.startsWith('video/') || /\.(mp4|mov|m4v|webm)$/i.test(file.name);
  if (isVideo) {
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.setAttribute('playsinline', '');
    v.preload = 'auto';
    v.crossOrigin = 'anonymous';
    v.src = url;
    await new Promise((res, rej) => {
      const to = setTimeout(() => rej(new Error('timeout')), 20000);
      v.addEventListener('loadeddata', () => { clearTimeout(to); res(); }, { once: true });
      v.addEventListener('error', () => { clearTimeout(to); rej(new Error('video error')); }, { once: true });
    });
    try { await v.play(); v.pause(); } catch (e) {}
    if (!v.videoWidth) throw new Error('no video size');
    const m = {
      id: nextId++, file, type: 'video', el: v, w: v.videoWidth, h: v.videoHeight,
      duration: v.duration || 0, start: 0, focusX: 0.5,
      focusY: v.videoHeight > v.videoWidth * 1.1 ? 0.38 : 0.5,
    };
    await seekTo(v, Math.min(0.2, m.duration / 2));
    m.thumb = makeThumb(v, m.w, m.h);
    return m;
  }
  const img = new Image();
  img.src = url;
  await img.decode();
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  return {
    id: nextId++, file, type: 'image', el: img, w, h, duration: 0, start: 0, focusX: 0.5,
    focusY: h > w * 1.1 ? 0.38 : 0.5, thumb: url,
  };
}

function makeThumb(el, w, h) {
  const c = document.createElement('canvas');
  const s = 128 / Math.min(w, h);
  c.width = Math.round(w * s);
  c.height = Math.round(h * s);
  c.getContext('2d').drawImage(el, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.7);
}

function seekTo(v, t) {
  return new Promise((res) => {
    if (Math.abs(v.currentTime - t) < 0.002 && v.readyState >= 2) return res();
    const to = setTimeout(res, 3000);
    v.addEventListener('seeked', () => { clearTimeout(to); res(); }, { once: true });
    v.currentTime = t;
  });
}

function slotLabel(i) {
  const n = TEMPLATE.slots.length;
  if (i < n) {
    const s = TEMPLATE.slots[i];
    const seg = TEMPLATE.segments.find((g) => g.slot === i);
    return `${i + 1} · ${s.label} <small>${fmtShort(seg.s)}~ · ${s.hint}</small>`;
  }
  const reps = TEMPLATE.segments.filter((g) => g.repeat);
  const seg = reps[i - n];
  if (seg) return `${i + 1} · 후반 컷 <small>${fmtShort(seg.s)}~ · 반복 장면 대신 들어감</small>`;
  return `${i + 1} · <small>사용 안 됨 (최대 15개)</small>`;
}

function renderList() {
  const ol = $('mediaList');
  ol.innerHTML = '';
  state.media.forEach((m, i) => {
    const li = document.createElement('li');
    li.className = 'media-item';
    li.innerHTML = `
      <img class="thumb" src="${m.thumb}" alt="">
      <div class="meta">
        <div class="slot">${slotLabel(i)}</div>
        <div class="name">${escapeHtml(m.file.name)}<span class="badge">${m.type === 'video' ? '영상 ' + fmt(m.duration) : '사진'}</span></div>
        <div class="opts">
          <label>위치 ↕ <input type="range" min="0" max="1" step="0.01" value="${m.focusY}" data-k="focusY"></label>
          ${m.type === 'video' ? `<label>시작 <input type="number" min="0" max="${Math.max(0, m.duration - 0.5).toFixed(1)}" step="0.1" value="${m.start}" data-k="start">초</label>` : ''}
        </div>
      </div>
      <div class="ctrls">
        <button data-a="up" title="위로">↑</button>
        <button data-a="down" title="아래로">↓</button>
        <button data-a="del" title="삭제">✕</button>
      </div>`;
    li.querySelectorAll('[data-k]').forEach((inp) => {
      inp.addEventListener('input', () => {
        const v = parseFloat(inp.value);
        if (Number.isFinite(v)) m[inp.dataset.k] = v;
        refresh();
      });
    });
    li.querySelectorAll('[data-a]').forEach((b) => {
      b.addEventListener('click', () => {
        const a = b.dataset.a;
        if (a === 'up' && i > 0) [state.media[i - 1], state.media[i]] = [state.media[i], state.media[i - 1]];
        if (a === 'down' && i < state.media.length - 1) [state.media[i + 1], state.media[i]] = [state.media[i], state.media[i + 1]];
        if (a === 'del') state.media.splice(i, 1);
        renderList();
        refresh();
      });
    });
    ol.appendChild(li);
  });
  const n = state.media.length;
  $('mediaCount').textContent = n ? `${n}개 · 장면 ${TEMPLATE.slots.length}개${n > 15 ? ' (15개까지만 사용돼요)' : ''}` : '';
}

$('shuffleBtn').addEventListener('click', () => {
  const a = state.media;
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  renderList();
  refresh();
});
$('clearBtn').addEventListener('click', () => {
  state.media = [];
  renderList();
  refresh();
});

// ---------- 설정 / 미리보기 ----------
['textInput', 'showText', 'aspectSelect', 'qualitySelect'].forEach((id) => $(id).addEventListener('input', refresh));

function outSize() {
  const q = parseInt($('qualitySelect').value, 10);
  return $('aspectSelect').value === '9:16' ? { w: q, h: Math.round((q * 16) / 9) } : { w: q, h: q };
}

function previewCanvas() {
  const c = $('preview');
  const portrait = $('aspectSelect').value === '9:16';
  const w = portrait ? 360 : 540;
  const h = portrait ? 640 : 540;
  if (c.width !== w || c.height !== h) {
    c.width = w;
    c.height = h;
  }
  return c;
}

let drawToken = 0;
async function drawStill() {
  if (state.player) return;
  const token = ++drawToken;
  const c = previewCanvas();
  const t = parseFloat($('scrub').value);
  $('timeLabel').textContent = fmt(t, true);
  const si = segmentAt(t);
  const seg = TEMPLATE.segments[si];
  $('segLabel').textContent = seg ? `장면: ${TEMPLATE.slots[seg.slot].label}${seg.repeat ? ' (반복)' : ''}` : '끝 (검은 화면)';
  const r = new Renderer(c, { text: $('textInput').value, showText: $('showText').checked, sharpen: false });
  if (!state.media.length) {
    r.draw(t, () => null);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#777';
    ctx.font = '600 16px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('사진·영상을 넣으면 여기에 미리보기가 나와요', c.width / 2, c.height * 0.3);
    return;
  }
  const assign = assignMedia(state.media);
  if (si >= 0) {
    const m = state.media[assign[si].mediaIndex];
    if (m.type === 'video') await seekTo(m.el, clipTimeFor(assign, state.media, si, t));
  }
  if (token !== drawToken) return;
  r.draw(t, frameGetter(state.media, assign), Math.round(t * 30));
}
$('scrub').addEventListener('input', drawStill);

function refresh() {
  const ready = !!state.source && state.media.length > 0;
  $('makeBtn').disabled = !ready || state.busy;
  $('playBtn').disabled = !ready || (state.busy && !state.player);
  drawStill();
}

$('playBtn').addEventListener('click', () => {
  if (state.player) {
    state.player.stop();
    return;
  }
  const c = previewCanvas();
  const assign = assignMedia(state.media);
  state.busy = true;
  $('playBtn').textContent = '■ 정지';
  $('makeBtn').disabled = true;
  state.player = playRealtime({
    canvas: c,
    media: state.media,
    assign,
    audioBuffer: editAudio().buffer,
    text: $('textInput').value,
    showText: $('showText').checked,
    onTime: (t) => {
      $('scrub').value = t;
      $('timeLabel').textContent = fmt(t, true);
    },
    onEnd: () => {
      state.player = null;
      state.busy = false;
      $('playBtn').textContent = '▶ 미리보기';
      refresh();
    },
  });
});

// ---------- 내보내기 ----------
$('makeBtn').addEventListener('click', async () => {
  if (state.busy) return;
  state.busy = true;
  refresh();
  const { w, h } = outSize();
  const assign = assignMedia(state.media);
  $('progressWrap').classList.remove('hidden');
  $('result').classList.add('hidden');
  const pc = previewCanvas();
  const pctx = pc.getContext('2d');
  const started = performance.now();
  const onProgress = (p, canvas) => {
    $('progressBar').style.width = `${(p * 100).toFixed(1)}%`;
    const el = (performance.now() - started) / 1000;
    const eta = p > 0.03 ? Math.max(0, el / p - el) : 0;
    $('progressText').textContent = `만드는 중… ${Math.round(p * 100)}%${eta ? ` · 약 ${Math.ceil(eta)}초 남음` : ''}`;
    if (canvas) pctx.drawImage(canvas, 0, 0, pc.width, pc.height);
  };
  try {
    let out;
    if (await canFastExport(w, h)) {
      out = await exportFast({
        media: state.media, assign, audio: editAudio().audio,
        width: w, height: h, text: $('textInput').value, showText: $('showText').checked, onProgress,
      });
    } else {
      setStatus('이 브라우저는 빠른 내보내기를 지원하지 않아서, 영상을 실시간으로 재생하며 녹화해요. 끝날 때까지 화면을 켜 두세요.');
      out = await recordRealtime(w, h, assign, onProgress);
    }
    showResult(out);
    setStatus('');
  } catch (err) {
    console.error(err);
    setStatus('영상을 만드는 중 문제가 생겼어요: ' + (err?.message || err));
  } finally {
    state.busy = false;
    $('progressWrap').classList.add('hidden');
    refresh();
  }
});

function recordRealtime(w, h, assign, onProgress) {
  return new Promise((resolve, reject) => {
    const c = $('preview');
    c.width = w;
    c.height = h;
    try {
      state.player = playRealtime({
        canvas: c, media: state.media, assign, audioBuffer: editAudio().buffer,
        text: $('textInput').value, showText: $('showText').checked, record: true, sharpen: false,
        onTime: (t) => onProgress(t / TEMPLATE.duration),
        onEnd: (out) => {
          state.player = null;
          out ? resolve(out) : reject(new Error('녹화 실패'));
        },
      });
    } catch (e) {
      state.player = null;
      reject(e);
    }
  });
}

let lastUrl = null;
function showResult({ blob, ext }) {
  if (lastUrl) URL.revokeObjectURL(lastUrl);
  lastUrl = URL.createObjectURL(blob);
  const name = `raya-edit.${ext}`;
  $('resultVideo').src = lastUrl;
  const a = $('downloadLink');
  a.href = lastUrl;
  a.download = name;
  $('result').classList.remove('hidden');
  const file = new File([blob], name, { type: blob.type });
  const sb = $('shareBtn');
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    sb.classList.remove('hidden');
    sb.onclick = () => navigator.share({ files: [file] }).catch(() => {});
  } else sb.classList.add('hidden');
  $('result').scrollIntoView({ behavior: 'smooth' });
}

// ---------- 유틸 ----------
function setStatus(s) { $('status').textContent = s; }
function fmt(t, cs = false) {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return cs ? `${m}:${s.toFixed(2).padStart(5, '0')}` : `${m}:${String(Math.floor(s)).padStart(2, '0')}`;
}
function fmtShort(t) { return `${t.toFixed(1)}초`; }
function escapeHtml(s) { return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

refresh();
loadBuiltin();
