import { TEMPLATE, FPS, frameInfo, totalFrames } from './template.js?v=10';
import { exportFast, exportFallback, exportPlan, checkAudio, buildEditAudio, prepareFrame, prepareOverlay, overlayRange, makeRenderer } from './engine.js?v=10';

const $ = (id) => document.getElementById(id);
const state = {
  intro: null, // 인트로 영상
  drop: null, // 드롭 컷 (선택)
  cuts: [], // 메인 컷
  audio: null, // { buffer, mode: builtin|song|other, offset }
  busy: false,
  sfx: null, // 드롭 효과음 { buffer, name }
  overlay: null, // 드롭 오버레이 미디어
};
let nextId = 1;
let audioCtx = null;
const getAC = () => (audioCtx ||= new (window.AudioContext || window.webkitAudioContext)());

// ---------- 설정 ----------
function cfg() {
  let sec = parseFloat($('introLen').value);
  if (!Number.isFinite(sec)) sec = TEMPLATE.introDefault / FPS;
  const frames = Math.round(Math.min(TEMPLATE.introMax, Math.max(TEMPLATE.introMin, sec * FPS)));
  const sfx = state.sfx ? { buffer: state.sfx.buffer, gain: (parseFloat($('sfxVol').value) || 0) / 100, offset: parseFloat($('sfxOffset').value) || 0 } : null;
  const num = (id, d) => { const v = parseFloat($(id).value); return Number.isFinite(v) ? v : d; };
  const overlay = state.overlay ? {
    scale: num('ovSize', 50) / 100, x: num('ovX', 50) / 100, y: num('ovY', 50) / 100,
    offset: num('ovOffset', 0), duration: Math.max(0.1, num('ovDur', 1.3)),
  } : null;
  return { introFrames: frames, hasDrop: !!state.drop, dropFx: $('dropFx').checked, muffle: $('muffle').checked, sfx, overlay };
}
function opts() {
  return { caption: $('textInput').value, captionMode: $('captionMode').value, showCaption: $('showText').checked, flicker: $('flicker').checked };
}
function media() {
  return { intro: state.intro, drop: state.drop, cuts: state.cuts.slice(0, 5), overlay: state.overlay };
}

// ---------- 화면 표시 도우미 ----------
const ICON = (id) => `<svg class="ic" width="18" height="18" aria-hidden="true"><use href="#i-${id}"/></svg>`;
function setInfo(el, kind, text) {
  el.className = el.id === 'musicInfo' ? `info ${kind || ''}` : `hint info ${kind || ''}`;
  el.innerHTML = (kind === 'ok' ? ICON('check') : kind === 'warn' ? ICON('alert') : '') + `<span>${escapeHtml(text)}</span>`;
}

// ---------- 음악 ----------
async function loadBuiltin() {
  try {
    const res = await fetch(TEMPLATE.builtin.url);
    if (!res.ok) throw new Error(res.status);
    const buffer = await getAC().decodeAudioData(await res.arrayBuffer());
    state.audio = { buffer, mode: 'builtin' };
    setInfo($('musicInfo'), 'ok', `기본 음원: ${TEMPLATE.song.name} · 참고 에딧과 같은 구간이 자동으로 맞춰져요.`);
    $('musicOpts').classList.add('hidden');
    $('musicHint').classList.add('hidden');
    $('resetMusicBtn').classList.add('hidden');
  } catch (err) {
    console.error(err);
    setInfo($('musicInfo'), 'warn', '기본 음원을 불러오지 못했어요. 음원 파일을 직접 넣어 주세요.');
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
    const buffer = await getAC().decodeAudioData(await file.arrayBuffer());
    const dur = buffer.duration;
    const isSong = Math.abs(dur - TEMPLATE.song.length) < 1.5;
    state.audio = { buffer, mode: isSong ? 'song' : 'other', offset: 0 };
    setInfo($('musicInfo'), isSong ? 'ok' : '', `${file.name} · ${fmt(dur)}`);
    $('resetMusicBtn').classList.remove('hidden');
    $('musicOpts').classList.toggle('hidden', isSong);
    $('offsetInput').value = '0';
    const hint = $('musicHint');
    hint.classList.remove('hidden');
    if (isSong) setInfo(hint, 'ok', `${TEMPLATE.song.name} 원곡 길이와 같아요. 참고 에딧과 같은 구간으로 맞췄어요.`);
    else setInfo(hint, 'warn', '템플릿 음악과 다른 곡이에요. 박자에 맞추려면 "음악 시작 지점"을 조절하세요. 인트로가 끝나고 컷이 시작될 때 드롭이 오면 잘 맞아요.');
    setStatus('');
  } catch (err) {
    console.error(err);
    setStatus('이 음악 파일을 읽을 수 없어요. mp3나 m4a 파일로 다시 시도해 주세요.');
  }
  refresh();
});
$('offsetInput').addEventListener('change', () => {
  if (state.audio && state.audio.mode === 'other') state.audio.offset = Math.max(0, parseFloat($('offsetInput').value) || 0);
});

// ---------- 미디어 불러오기 ----------
async function loadMedia(file) {
  const url = URL.createObjectURL(file);
  const isVideo = file.type.startsWith('video/') || /\.(mp4|mov|m4v|webm)$/i.test(file.name);
  if (isVideo) {
    const v = document.createElement('video');
    v.muted = true;
    v.playsInline = true;
    v.setAttribute('playsinline', '');
    v.preload = 'auto';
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
      duration: v.duration || 0, start: 0, focusX: 0.5, focusY: v.videoHeight > v.videoWidth * 1.1 ? 0.38 : 0.5,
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
  return { id: nextId++, file, type: 'image', el: img, w, h, duration: 0, start: 0, focusX: 0.5, focusY: h > w * 1.1 ? 0.38 : 0.5, thumb: url };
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

const BAD_FILE = '이 브라우저에서 열 수 없는 파일이 있어요 (HEIC 사진이나 HEVC 영상이면 JPG/MP4로 바꿔서 넣어 주세요).';

async function pickSingle(input, key) {
  input.addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    setStatus('파일을 불러오는 중…');
    try {
      state[key] = await loadMedia(file);
      setStatus('');
    } catch (err) {
      console.warn(err);
      setStatus(BAD_FILE);
    }
    renderCards();
    refresh();
  });
}
pickSingle($('introInput'), 'intro');
pickSingle($('dropInput'), 'drop');

$('cutsInput').addEventListener('change', async (e) => {
  const files = [...e.target.files];
  e.target.value = '';
  if (!files.length) return;
  setStatus(`${files.length}개 파일을 불러오는 중…`);
  let failed = 0;
  for (const f of files) {
    try { state.cuts.push(await loadMedia(f)); } catch (err) { console.warn(err); failed++; }
  }
  setStatus(failed ? BAD_FILE : '');
  renderCards();
  refresh();
});

$('introFromVideo').addEventListener('click', () => {
  const m = state.intro;
  if (!m || m.type !== 'video') {
    setStatus('인트로 영상이 동영상일 때만 쓸 수 있어요.');
    return;
  }
  const extra = state.drop ? -TEMPLATE.dropK / FPS : 0;
  const len = Math.min(TEMPLATE.introMax / FPS, Math.max(TEMPLATE.introMin / FPS, m.duration - (m.start || 0) + extra));
  $('introLen').value = len.toFixed(1);
  refresh();
});

// ---------- 목록 표시 ----------
function itemHTML(m, title, sub) {
  return `
    <img class="thumb" src="${m.thumb}" alt="">
    <div class="meta">
      <div class="slot">${title} <small>${sub}</small></div>
      <div class="name">${escapeHtml(m.file.name)}<span class="badge">${m.type === 'video' ? '영상 ' + fmt(m.duration) : '사진'}</span></div>
      <div class="opts">
        <label>위치 ↕ <input type="range" min="0" max="1" step="0.01" value="${m.focusY}" data-k="focusY"></label>
        ${m.type === 'video' ? `<label>시작 <input type="number" min="0" max="${Math.max(0, m.duration - 0.3).toFixed(1)}" step="0.1" value="${m.start}" data-k="start">초</label>` : ''}
      </div>
    </div>`;
}

function bindOpts(li, m) {
  li.querySelectorAll('[data-k]').forEach((inp) => {
    inp.addEventListener('input', () => {
      const v = parseFloat(inp.value);
      if (Number.isFinite(v)) m[inp.dataset.k] = v;
      refresh();
    });
  });
}

function renderCards() {
  for (const [key, el] of [['intro', $('introCard')], ['drop', $('dropCard')]]) {
    el.innerHTML = '';
    const m = state[key];
    const zone = document.querySelector(`.drop[data-drop=${key}]`);
    const label = key === 'intro' ? '인트로 영상' : '드롭 컷';
    zone.classList.toggle('drop-sm', !!m);
    zone.querySelector('span').innerHTML = m ? `다른 파일로 바꾸기` : `${label} 선택 <small>또는 여기로 끌어다 놓기</small>`;
    if (!m) continue;
    const div = document.createElement('div');
    div.className = 'media-item';
    const name = key === 'intro' ? '인트로 영상' : '드롭 컷';
    div.innerHTML = itemHTML(m, name, '') + `<div class="ctrls"><button type="button" class="icon-btn del" data-a="del" aria-label="${name} 삭제">${ICON('x')}</button></div>`;
    bindOpts(div, m);
    div.querySelector('[data-a=del]').addEventListener('click', () => { state[key] = null; renderCards(); refresh(); });
    el.appendChild(div);
  }
  const ol = $('cutsList');
  ol.innerHTML = '';
  state.cuts.forEach((m, i) => {
    const li = document.createElement('li');
    li.className = 'media-item';
    const slot = TEMPLATE.slots[i];
    const title = slot ? `<span class="tag">${i + 1}</span>${slot.label}` : `${i + 1} · 사용 안 됨`;
    const sub = slot ? slot.hint : '컷은 5개까지만 써요';
    li.innerHTML = itemHTML(m, title, sub) + `
      <div class="ctrls">
        <button type="button" class="icon-btn" data-a="up" aria-label="${i + 1}번 컷 위로" ${i === 0 ? 'disabled' : ''}>${ICON('up')}</button>
        <button type="button" class="icon-btn" data-a="down" aria-label="${i + 1}번 컷 아래로" ${i === state.cuts.length - 1 ? 'disabled' : ''}>${ICON('down')}</button>
        <button type="button" class="icon-btn del" data-a="del" aria-label="${i + 1}번 컷 삭제">${ICON('x')}</button>
      </div>`;
    bindOpts(li, m);
    li.querySelectorAll('[data-a]').forEach((b) => {
      b.addEventListener('click', () => {
        const a = b.dataset.a;
        const c = state.cuts;
        if (a === 'up' && i > 0) [c[i - 1], c[i]] = [c[i], c[i - 1]];
        if (a === 'down' && i < c.length - 1) [c[i + 1], c[i]] = [c[i], c[i + 1]];
        if (a === 'del') c.splice(i, 1);
        renderCards();
        refresh();
      });
    });
    ol.appendChild(li);
  });
  const n = state.cuts.length;
  $('cutsCount').textContent = n ? `${n}개${n < 5 ? ` · ${5 - n}개 더 넣으면 장면마다 달라져요` : n > 5 ? ' · 앞의 5개만 써요' : ''}` : '';
}

$('shuffleBtn').addEventListener('click', () => {
  const a = state.cuts;
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  renderCards();
  refresh();
});
$('clearBtn').addEventListener('click', () => { state.cuts = []; renderCards(); refresh(); });

// ---------- 미리보기 ----------
['textInput', 'showText', 'captionMode', 'aspectSelect', 'qualitySelect', 'introLen', 'dropFx', 'flicker', 'muffle', 'sfxVol', 'sfxOffset', 'ovSize', 'ovX', 'ovY', 'ovOffset', 'ovDur'].forEach((id) => $(id).addEventListener('input', refresh));

function outSize(q) {
  return $('aspectSelect').value === '9:16' ? { w: q, h: Math.round((q * 16) / 9 / 2) * 2 } : { w: q, h: q };
}

function previewCanvas() {
  const c = $('preview');
  const { w, h } = outSize(parseInt($('aspectSelect').value === '9:16' ? 360 : 540, 10));
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  return c;
}

function describe(info) {
  if (info.solid === 'white') return '끝 · 흰 화면';
  if (info.solid) return '끝';
  if (info.phrase === 0) return info.layer.src === 'drop' ? '드롭 컷' : '인트로';
  const s = TEMPLATE.slots[info.layer.slot];
  return `${info.phrase}번째 · ${s.label}`;
}

let drawToken = 0;
async function drawStill() {
  if (state.busy) return;
  const token = ++drawToken;
  const c = previewCanvas();
  const conf = cfg();
  const total = totalFrames(conf);
  const scrub = $('scrub');
  scrub.max = String(total - 1);
  const f = Math.min(total - 1, parseInt(scrub.value, 10) || 0);
  $('timeLabel').textContent = fmt(f / FPS, true) + ` / ${fmt(total / FPS, true)}`;
  const info = frameInfo(f, conf);
  $('segLabel').textContent = describe(info);
  const r = makeRenderer(c, { ...opts(), sharpen: false }, conf);
  const m = media();
  if (!m.intro && !m.cuts.length) {
    r.draw(info, null, await prepareOverlay(m, conf, f));
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#888';
    ctx.font = '600 15px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('인트로 영상과 컷을 넣으면 여기에 미리보기가 나와요', c.width / 2, c.height * 0.3);
    return;
  }
  const fr = info.solid ? null : await prepareFrame(m, info);
  const ov = await prepareOverlay(m, conf, f);
  if (token !== drawToken) return;
  r.draw(info, fr, ov);
  c.style.touchAction = ov ? 'none' : 'pan-y'; // 오버레이가 보일 때만 끌기 우선
}
$('scrub').addEventListener('input', drawStill);

function stepState(id, done, text) {
  const card = $(id);
  card.classList.toggle('done', !!done);
  const st = card.querySelector('.state');
  if (st) st.textContent = text || '';
}

function refresh() {
  const ready = !!state.audio && !!(state.intro || state.cuts.length);
  $('makeBtn').disabled = !ready || state.busy;
  $('previewBtn').disabled = !ready || state.busy;
  const n = Math.min(5, state.cuts.length);
  stepState('step1', !!state.audio, state.audio ? '준비됨' : '');
  stepState('step2', !!state.intro, state.intro ? `${(cfg().introFrames / FPS).toFixed(1)}초` : '영상 필요');
  stepState('step3', n >= 5, n ? `${n} / 5` : '0 / 5');
  const missing = [];
  if (!state.audio) missing.push('음악');
  if (!state.intro && !state.cuts.length) missing.push('인트로 영상이나 컷');
  $('readyHint').textContent = state.busy ? '' : missing.length ? `${missing.join(', ')}을(를) 넣으면 만들 수 있어요.` : '';
  drawStill();
}

// ---------- 끌어다 놓기 ----------
document.querySelectorAll('.drop[data-drop]').forEach((zone) => {
  const input = zone.querySelector('input[type=file]');
  ['dragenter', 'dragover'].forEach((ev) => zone.addEventListener(ev, (e) => { e.preventDefault(); zone.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => zone.addEventListener(ev, () => zone.classList.remove('over')));
  zone.addEventListener('drop', (e) => {
    e.preventDefault();
    const audioZone = input.accept.includes('audio');
    const files = [...(e.dataTransfer?.files || [])].filter((f) => (audioZone
      ? /^audio\//.test(f.type) || /\.(mp3|m4a|wav|aac|ogg)$/i.test(f.name)
      : /^(image|video)\//.test(f.type) || /\.(mp4|mov|m4v|webm|jpe?g|png|webp|gif)$/i.test(f.name)));
    if (!files.length) return;
    const dt = new DataTransfer();
    (input.multiple ? files : files.slice(0, 1)).forEach((f) => dt.items.add(f));
    input.files = dt.files;
    input.dispatchEvent(new Event('change'));
  });
});

// ---------- 내보내기 ----------
async function run(quality, isPreview) {
  if (state.busy) return;
  // 버튼을 누른 순간에 소리 재생 허락을 받아 둠 (아이폰 사파리)
  const ac = getAC();
  if (ac.state !== 'running') ac.resume().catch(() => {});
  state.busy = true;
  refresh();
  const { w, h } = outSize(quality);
  const conf = cfg();
  const o = { ...opts(), sharpen: !isPreview };
  $('progressWrap').classList.remove('hidden');
  $('result').classList.add('hidden');
  const pc = previewCanvas();
  const pctx = pc.getContext('2d');
  const started = performance.now();
  const onProgress = (p, canvas) => {
    $('progressBar').style.width = `${(p * 100).toFixed(1)}%`;
    $('progressRole').setAttribute('aria-valuenow', String(Math.round(p * 100)));
    const el = (performance.now() - started) / 1000;
    const eta = p > 0.03 ? Math.max(0, el / p - el) : 0;
    $('progressText').textContent = `${isPreview ? '미리보기 만드는 중' : '만드는 중'}… ${Math.round(p * 100)}%${eta ? ` · 약 ${Math.ceil(eta)}초 남음` : ''}`;
    if (canvas) pctx.drawImage(canvas, 0, 0, pc.width, pc.height);
  };
  try {
    const audio = buildEditAudio(state.audio, conf);
    const args = { media: media(), cfg: conf, audio, width: w, height: h, opts: o, onProgress };
    let out;
    const plan = await exportPlan(w, h);
    if (plan.mode === 'fast') {
      try {
        out = await exportFast(args);
      } catch (e) {
        if (e.message !== 'SILENT_AUDIO') throw e;
        // 소리가 확인되지 않으면 녹화 방식으로 다시 만듦
        console.warn('audio check failed', e.tried);
        setStatus('이 기기에서 오디오 인코딩이 제대로 되지 않아서, 음악과 함께 실시간으로 녹화하는 방식으로 다시 만들어요. 끝날 때까지 화면을 켜 두세요.');
        out = await exportFallback({ ...args, displayCanvas: pc, audioContext: ac });
        out.tried = e.tried;
      }
    } else {
      setStatus('이 브라우저에서는 그려 둔 뒤 음악과 함께 실시간으로 녹화해요. 끝날 때까지 화면을 켜 두세요.');
      out = await exportFallback({ ...args, displayCanvas: pc, audioContext: ac });
    }
    if (!out.audioCheck) out.audioCheck = await checkAudio(out.blob);
    showResult(out, isPreview);
    $('diag').textContent = `오디오 ${String(out.audioCodec || '?').toUpperCase()} · ${out.audioCheck.ok ? '소리 확인됨' : '소리 확인 안 됨'}${out.tried ? ' · 시도 ' + out.tried.join(', ') : ''} · ${navigator.userAgent.match(/(iPhone|iPad|Android|Windows|Mac OS X|Linux)/)?.[0] || ''}`;
    setStatus(out.audioCodec && out.audioCodec !== 'aac'
      ? '이 브라우저는 AAC 오디오를 만들지 못해서 Opus 오디오로 저장했어요. 아이폰 사진 앱 등 일부 앱에서는 소리가 안 날 수 있어요. 그럴 땐 PC나 안드로이드의 Chrome에서 만들어 보세요.'
      : '');
  } catch (err) {
    console.error(err);
    setStatus('영상을 만드는 중 문제가 생겼어요: ' + (err?.message || err));
  } finally {
    state.busy = false;
    $('progressWrap').classList.add('hidden');
    refresh();
  }
}
$('previewBtn').addEventListener('click', () => run(360, true));
$('makeBtn').addEventListener('click', () => run(parseInt($('qualitySelect').value, 10), false));

let lastUrl = null;
function showResult({ blob, ext }, isPreview) {
  if (lastUrl) URL.revokeObjectURL(lastUrl);
  lastUrl = URL.createObjectURL(blob);
  const name = `raya-edit${isPreview ? '-preview' : ''}.${ext}`;
  $('resultTitle').textContent = isPreview ? '미리보기 (저화질)' : '완성!';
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
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  $('result').scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
  $('resultTitle').focus({ preventScroll: true });
}

// ---------- 유틸 ----------
function setStatus(s) { $('status').textContent = s; }
function fmt(t, cs = false) {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return cs ? `${m}:${s.toFixed(2).padStart(5, '0')}` : `${m}:${String(Math.floor(s)).padStart(2, '0')}`;
}
function escapeHtml(s) { return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

// ---------- 드롭 효과음 ----------
function renderSfx() {
  const card = $('sfxCard');
  card.innerHTML = '';
  const has = !!state.sfx;
  $('sfxOpts').classList.toggle('hidden', !has);
  $('sfxOffsetHelp').classList.toggle('hidden', !has);
  const zone = document.querySelector('.drop[data-drop=sfx]');
  zone.querySelector('span').innerHTML = has ? '다른 효과음으로 바꾸기' : '효과음 파일 선택 <small>(mp3·wav·m4a)</small>';
  if (!has) return;
  const div = document.createElement('div');
  div.className = 'media-item sfx-item';
  div.innerHTML = `<span class="sfx-icon" aria-hidden="true">${ICON('music')}</span>
    <div class="meta"><div class="slot">드롭 효과음</div><div class="name">${escapeHtml(state.sfx.name)}<span class="badge">${state.sfx.buffer.duration.toFixed(1)}초</span></div></div>
    <div class="ctrls"><button type="button" class="icon-btn del" aria-label="드롭 효과음 삭제">${ICON('x')}</button></div>`;
  div.querySelector('button').addEventListener('click', () => { state.sfx = null; renderSfx(); refresh(); });
  card.appendChild(div);
}

$('sfxInput').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const buffer = await getAC().decodeAudioData(await file.arrayBuffer());
    if (buffer.duration > 10) setStatus('효과음이 10초보다 길어요. 앞 10초만 써요.');
    else setStatus('');
    state.sfx = { buffer, name: file.name };
  } catch (err) {
    console.error(err);
    setStatus('이 효과음 파일을 읽을 수 없어요. mp3나 wav 파일로 다시 시도해 주세요.');
  }
  renderSfx();
  refresh();
});
$('sfxVol').addEventListener('input', () => { $('sfxVolLabel').textContent = `${$('sfxVol').value}%`; });

let dropPlayer = null;
$('dropListenBtn').addEventListener('click', () => {
  if (!state.audio) return;
  const ac = getAC();
  ac.resume();
  if (dropPlayer) { try { dropPlayer.stop(); } catch (e) {} dropPlayer = null; return; }
  const conf = cfg();
  const audio = buildEditAudio(state.audio, conf);
  const buf = ac.createBuffer(2, audio.frames, audio.sampleRate);
  buf.copyToChannel(audio.chans[0], 0);
  buf.copyToChannel(audio.chans[1], 1);
  const src = ac.createBufferSource();
  src.buffer = buf;
  src.connect(ac.destination);
  const tDrop = (conf.introFrames + TEMPLATE.dropK) / FPS;
  src.start(0, Math.max(0, tDrop - 2.5), 5);
  dropPlayer = src;
  src.onended = () => { if (dropPlayer === src) dropPlayer = null; };
});

// ---------- 드롭 오버레이 ----------
function renderOverlay() {
  const card = $('ovCard');
  card.innerHTML = '';
  const m = state.overlay;
  $('ovOpts').classList.toggle('hidden', !m);
  const zone = document.querySelector('.drop[data-drop=overlay]');
  zone.classList.toggle('drop-sm', !!m);
  zone.querySelector('span').innerHTML = m ? '다른 파일로 바꾸기' : '오버레이 이미지·영상 선택 <small>투명 PNG 가능 · 끌어다 놓기</small>';
  if (!m) return;
  const div = document.createElement('div');
  div.className = 'media-item';
  div.innerHTML = `<img class="thumb ov-thumb" src="${m.thumb}" alt="">
    <div class="meta"><div class="slot">드롭 오버레이</div><div class="name">${escapeHtml(m.file.name)}<span class="badge">${m.type === 'video' ? '영상 ' + fmt(m.duration) : '사진'}</span></div></div>
    <div class="ctrls"><button type="button" class="icon-btn del" aria-label="드롭 오버레이 삭제">${ICON('x')}</button></div>`;
  div.querySelector('button').addEventListener('click', () => { state.overlay = null; renderOverlay(); refresh(); });
  card.appendChild(div);
}

function jumpToOverlay() {
  const r = overlayRange(cfg());
  if (!r) return;
  $('scrub').value = String(Math.max(0, r.start + 4));
  drawStill();
}

$('ovInput').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    state.overlay = await loadMedia(file);
    setStatus('');
  } catch (err) {
    console.warn(err);
    setStatus(BAD_FILE);
  }
  renderOverlay();
  refresh();
  jumpToOverlay();
});
$('ovJump').addEventListener('click', jumpToOverlay);
for (const [id, unit] of [['ovSize', '%'], ['ovX', '%'], ['ovY', '%']]) {
  $(id).addEventListener('input', () => { $(id + 'Label').textContent = $(id).value + unit; });
}

// 미리보기 화면에서 끌어서 오버레이 위치 옮기기
(() => {
  const c = $('preview');
  let dragging = false;
  const visible = () => {
    const r = overlayRange(cfg());
    const f = parseInt($('scrub').value, 10) || 0;
    return r && state.overlay && f >= r.start && f < r.end;
  };
  const move = (e) => {
    const rect = c.getBoundingClientRect();
    const x = Math.round(Math.min(100, Math.max(0, ((e.clientX - rect.left) / rect.width) * 100)));
    const y = Math.round(Math.min(100, Math.max(0, ((e.clientY - rect.top) / rect.height) * 100)));
    $('ovX').value = x; $('ovY').value = y;
    $('ovXLabel').textContent = x + '%'; $('ovYLabel').textContent = y + '%';
    drawStill();
  };
  c.addEventListener('pointerdown', (e) => {
    if (!visible() || state.busy) return;
    dragging = true;
    c.setPointerCapture(e.pointerId);
    move(e);
  });
  c.addEventListener('pointermove', (e) => { if (dragging) move(e); });
  c.addEventListener('pointerup', () => { dragging = false; });
  c.addEventListener('pointercancel', () => { dragging = false; });
})();

$('introLen').value = (TEMPLATE.introDefault / FPS).toFixed(1);
renderCards();
refresh();
loadBuiltin();
