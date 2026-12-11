// Raya style edit 템플릿 — 참고 영상 2개를 프레임 단위로 분석한 값 (ANALYSIS.md 참고)
// 시간 단위는 프레임(30fps). 프레이즈 안의 위치 k: k0 = 인트로의 마지막 프레임.

export const FPS = 30;

const ZOOM = {
  F: [1.00, 1.03, 1.06, 1.08, 1.12, 1.16, 1.20, 1.23, 1.27, 1.29, 1.30, 1.31, 1.31, 1.29, 1.23, 1.16, 1.05],
  G: [1.00, 1.11, 1.18, 1.24, 1.30, 1.32, 1.36, 1.39, 1.39, 1.42, 1.43, 1.42, 1.40, 1.39, 1.35, 1.27, 1.11],
  H: [1.10, 1.23, 1.29, 1.30, 1.34, 1.37, 1.38, 1.41, 1.41, 1.36, 1.19, 1.11, 1.08, 1.07, 1.04, 1.01, 1.01, 1.00,
      1.08, 1.18, 1.22, 1.26, 1.30, 1.33, 1.36, 1.37, 1.38, 1.40, 1.40, 1.41, 1.41, 1.40, 1.37, 1.34, 1.34, 1.30],
  I: [1.10, 1.09, 1.08, 1.07, 1.06, 1.04, 1.03, 1.02, 1.01, 1.01, 1.01, 1.01, 1.00, 1.01, 1.04, 1.12, 1.25],
  J: [1.12, 1.22, 1.29, 1.34, 1.37, 1.38, 1.40, 1.40, 1.40, 1.26, 1.16, 1.11, 1.07, 1.04, 1.03, 1.01, 1.01, 1.01,
      1.10, 1.19, 1.26, 1.30, 1.34, 1.37, 1.38, 1.40, 1.34, 1.18, 1.11, 1.07, 1.04, 1.03, 1.01, 1.01, 1.00, 1.04,
      1.18, 1.26, 1.32, 1.34, 1.37, 1.38, 1.40, 1.41, 1.22, 1.12, 1.08, 1.05, 1.04, 1.03, 1.01, 1.01, 1.00],
};

const eo = (u, p) => 1 - Math.pow(1 - Math.min(1, Math.max(0, u)), p); // ease-out

// 소스 재생 위치(초, 클립 시작 기준) — 두 참고 영상의 피사체 움직임 곡선에서 추출
const REMAP = {
  F: (k) => 0.62 * eo((k - 1) / 16, 1.8), // 빠르게 시작해서 느려짐
  G: (k) => (k - 18) / FPS, // 보통 속도
  H: (k) => (k <= 44 ? 0.34 * eo((k - 35) / 9, 1.8) // 앞으로 (빠름→느림)
    : k <= 52 ? 0.34 * (1 - eo((k - 45) / 7, 1.8)) // 되감기
    : 0.3 * eo((k - 53) / 17, 1.4)), // 다시 앞으로 (느리게)
  I: (k) => (k - 71) / FPS,
  J: (k) => { // 반 박(9프레임)마다 앞뒤 왕복
    const j = k - 88;
    const half = Math.min(5, Math.floor(j / 9));
    const e = eo((j - half * 9) / 9, 1.7);
    return 0.27 * (half % 2 === 0 ? e : 1 - e);
  },
};
const REMAP_MAX = { F: 0.62, G: 17 / FPS, H: 0.34, I: 17 / FPS, J: 0.27 };

export const TEMPLATE = {
  name: 'Raya style edit',
  song: {
    name: 'FUNK MANDALA (Slowed)',
    length: 106.1, // 원곡 파일 길이 (초)
    phraseStart: 47.398, // 곡에서 프레이즈가 시작하는 위치 (k0)
  },
  builtin: { url: 'audio/funk-mandala.mp3', from: 20.4 }, // 내장 음원은 곡의 20.4초부터 잘라 둠
  introDefault: 437, // 인트로 길이(프레임) 기본값 = 참고 영상1 (14.57초)
  introMin: 90,
  introMax: 26 * FPS,
  phraseLen: 140,
  tailFrames: 18, // 흰 화면 뒤 검은 화면
  bpm: 102.5,

  slots: [
    { id: 'F', k0: 1, k1: 17, label: '줌인 + 색 반전', hint: '전환과 함께 등장, 줌인하다가 색 반전 2프레임' },
    { id: 'G', k0: 18, k1: 34, label: '흑백·좌우반전 스트로브', hint: '컬러와 흑백(좌우반전)이 번갈아 깜빡임' },
    { id: 'H', k0: 35, k1: 70, label: '되감기 바운스', hint: '재생 → 되감기 → 재생, 줌인·줌아웃' },
    { id: 'I', k0: 71, k1: 87, label: '반전 글리치', hint: '반전 사각형이 3번 번쩍임' },
    { id: 'J', k0: 88, k1: 140, label: '왕복 줌 바운스', hint: '반 박마다 앞뒤로 왕복 재생 + 줌' },
  ],

  // 프레이즈 효과 (k 기준)
  hblur: { '-1': 0.3, 0: 1.0, 17: 0.55, 34: 0.8, 69: 0.45, 70: 1.0, 87: 0.6, 139: 0.4, 140: 1.0 },
  dblur: { 1: 1.0, 2: 0.6, 3: 0.32, 4: 0.12, 71: 1.0, 72: 0.55, 73: 0.25 },
  wash: { 1: 0.45, 2: 0.16, 3: 0.05, 71: 0.42, 72: 0.12 },
  invert: new Set([13, 14]),
  grayMirror: new Set([22, 23, 24, 25, 28, 29, 30, 31]),
  // 반전 사각형 [x0, y0, x1, y1] (화면 비율)
  rects: {
    74: [0.40, 0.40, 0.61, 0.61], 75: [0.40, 0.40, 0.61, 0.61],
    78: [0.35, 0.20, 0.64, 0.30], 79: [0.35, 0.20, 0.64, 0.30],
    83: [0, 0, 0.5, 1], 84: [0, 0, 0.5, 1],
  },
  // 드롭 (참고 영상1): 프레이즈 40프레임 전, 빨간 플래시 + 효과음
  dropK: -40,
  red: { '-42': 0.25, '-41': 0.7, '-40': 0.88, '-39': 0.6, '-38': 0.38, '-37': 0.15 },
  redPosterize: new Set([-40]),
  ring: [2, 12], // 자막이 원형으로 흩어지는 구간
};

export function slotOf(k) {
  return TEMPLATE.slots.findIndex((s) => k >= s.k0 && k <= s.k1);
}

// 출력 프레임 f → 이 프레임에서 할 일
export function frameInfo(f, cfg) {
  const P0 = cfg.introFrames; // k0의 프레임 번호
  const end = P0 + 2 * TEMPLATE.phraseLen;
  const info = { f, solid: null, layer: null, fx: {}, k: null, phrase: 0 };
  if (f === end) { info.solid = 'white'; return info; }
  if (f > end) { info.solid = 'black'; return info; }
  if (f <= P0) {
    const k = f - P0; // 0 이하
    info.k = k;
    const useDrop = cfg.hasDrop && k >= TEMPLATE.dropK;
    if (useDrop) info.layer = { src: 'drop', t: (k - TEMPLATE.dropK) / FPS, zoom: 1.04 + 0.06 * ((k - TEMPLATE.dropK) / -TEMPLATE.dropK) };
    else info.layer = { src: 'intro', t: f / FPS, zoom: 1 + 0.08 * (f / Math.max(1, P0)) };
    if (TEMPLATE.hblur[k] != null) info.fx.hblur = TEMPLATE.hblur[k];
    if (cfg.dropFx && TEMPLATE.red[k] != null && P0 >= 45) {
      info.fx.red = TEMPLATE.red[k];
      info.fx.posterize = TEMPLATE.redPosterize.has(k);
    }
    return info;
  }
  const kk = f - P0;
  const phrase = kk <= TEMPLATE.phraseLen ? 1 : 2;
  const k = phrase === 1 ? kk : kk - TEMPLATE.phraseLen;
  info.k = k;
  info.phrase = phrase;
  const si = slotOf(k);
  const slot = TEMPLATE.slots[si];
  info.layer = {
    src: 'slot',
    slot: si,
    t: REMAP[slot.id](k),
    zoom: ZOOM[slot.id][k - slot.k0] ?? 1,
    mirror: TEMPLATE.grayMirror.has(k),
  };
  const fx = info.fx;
  if (TEMPLATE.hblur[k] != null) fx.hblur = TEMPLATE.hblur[k];
  if (TEMPLATE.dblur[k] != null) fx.dblur = TEMPLATE.dblur[k];
  if (TEMPLATE.wash[k] != null) fx.wash = TEMPLATE.wash[k];
  if (TEMPLATE.invert.has(k)) fx.invert = true;
  if (TEMPLATE.grayMirror.has(k)) fx.gray = true;
  if (TEMPLATE.rects[k]) fx.rect = TEMPLATE.rects[k];
  return info;
}

export function totalFrames(cfg) {
  return cfg.introFrames + 2 * TEMPLATE.phraseLen + 1 + TEMPLATE.tailFrames;
}

// 슬롯별로 필요한 소스 길이(초) — 영상 시작 지점을 정할 때 사용
export function slotNeeds(si) {
  return REMAP_MAX[TEMPLATE.slots[si].id] + 0.05;
}
