// RAYA (Slowed) 스타일 편집 템플릿
// 모든 시간은 "편집 영상 기준 초"입니다. 음악은 SONG_OFFSET 초 지점부터 재생됩니다.
// 타이밍은 참고 편집 영상의 컷/효과 위치를 프레임 단위로 측정해 만들었습니다.

export const TEMPLATE = {
  name: 'RAYA',
  // 참고 에딧의 음악 = RAYA (Slowed) 1:48 버전을 1.045배 빠르게(음높이도 함께 올라감) 재생하고,
  // 1:12.1 지점부터 쓰다가 드롭(13.2초)에서 0:07.5 지점으로 이어 붙인 것
  music: {
    songLength: 108.6,
    speed: 1.045,
    parts: [
      { t0: 0, src: 72.118 },
      { t0: 13.2, src: 7.548 },
    ],
  },
  builtinOffset: 0.5, // 내장 음원(audio/raya.mp3)은 이미 위 처리를 한 파일이고, 앞에 0.5초 여유가 있음
  duration: 24.93,
  videoEnd: 23.93, // 이후로는 검은 화면 + 음악 여운
  bpm: 102.3,
  textEnd: 14.5, // 자막은 드롭 직후 흩어지며 사라짐

  // 고유 장면 슬롯 (사용자가 넣은 사진/영상이 순서대로 들어감)
  slots: [
    { label: '오프닝', hint: '넓은 장면, 분위기 있는 컷' },
    { label: '클로즈업', hint: '얼굴이 크게 나온 컷 (가장 길게 나옴)' },
    { label: '짧은 컷', hint: '뒷모습이나 다른 각도' },
    { label: '드롭 직전', hint: '천천히 보여줄 컷' },
    { label: '드롭', hint: '드롭에 맞춰 등장하는 메인 컷' },
    { label: '빠른 컷 1', hint: '움직임 있는 컷' },
    { label: '빠른 컷 2', hint: '흑백/컬러가 깜빡이는 컷' },
    { label: '빠른 컷 3', hint: '따뜻한 톤, 웃는 컷 등' },
    { label: '빠른 컷 4', hint: '전신이나 넓은 컷' },
    { label: '마무리', hint: '마지막까지 남는 컷' },
  ],

  // 장면 배치. slot: 위 슬롯 번호, repeat: 같은 슬롯의 두 번째 등장(사진/영상이 11개 이상이면 새 컷으로 교체)
  segments: [
    { slot: 0, s: 0.0, e: 3.33, zoom: [1.0, 1.08] },
    { slot: 1, s: 3.33, e: 8.57, zoom: [1.02, 1.14] },
    { slot: 2, s: 8.57, e: 9.3, zoom: [1.06, 1.1] },
    { slot: 3, s: 9.3, e: 13.2, zoom: [1.0, 1.1] },
    { slot: 4, s: 13.2, e: 14.57, zoom: [1.06, 1.12], blurOut: [14.45, 14.57] },
    { slot: 5, s: 14.57, e: 15.13, zoom: [1.16, 1.08], blurIn: [14.57, 14.87], spin: true, blurOut: [15.05, 15.13] },
    { slot: 6, s: 15.13, e: 15.73, zoom: [1.08, 1.12] },
    { slot: 7, s: 15.73, e: 16.93, zoom: [1.04, 1.12], blurOut: [16.83, 16.93] },
    { slot: 8, s: 16.93, e: 17.47, zoom: [1.12, 1.05], blurIn: [16.93, 17.1], blurOut: [17.4, 17.47] },
    { slot: 9, s: 17.47, e: 19.27, zoom: [1.04, 1.1], pulses: 17.86, blurOut: [19.17, 19.27] },
    { slot: 5, s: 19.27, e: 19.83, zoom: [1.16, 1.08], blurIn: [19.27, 19.5], spin: true, blurOut: [19.76, 19.83], repeat: true },
    { slot: 6, s: 19.83, e: 20.4, zoom: [1.08, 1.12], repeat: true },
    { slot: 7, s: 20.4, e: 21.57, zoom: [1.04, 1.12], blurOut: [21.5, 21.57], repeat: true },
    { slot: 8, s: 21.57, e: 22.13, zoom: [1.12, 1.05], blurIn: [21.57, 21.75], blurOut: [22.07, 22.13], repeat: true },
    { slot: 9, s: 22.13, e: 23.93, zoom: [1.04, 1.12], pulses: 22.54, repeat: true },
  ],

  // 전체 화면 효과
  // red: 빨간 단색 플래시 [시작, 최대 시작, 최대 끝, 끝]
  red: [[13.13, 13.2, 13.27, 13.34]],
  // flash: 밝게 번쩍 [시작, 길이, 세기]
  flashes: [
    [13.3, 0.22, 0.55],
    [14.55, 0.1, 0.75],
    [16.93, 0.1, 0.6],
    [19.27, 0.12, 0.6],
    [21.57, 0.1, 0.6],
  ],
  // overexpose: 하얗게 날아가는 프레임 + 글리치 [시작, 끝]
  overexpose: [
    [17.33, 17.4],
    [22.0, 22.07],
  ],
  // invert: 색 반전 [시작, 끝]
  invert: [
    [15.0, 15.06],
    [19.67, 19.73],
  ],
  // gray: 흑백 (컬러와 번갈아 깜빡임) [시작, 끝]
  gray: [
    [15.3, 15.43],
    [15.5, 15.63],
    [19.97, 20.1],
    [20.17, 20.3],
  ],
};

export function segmentAt(t) {
  const segs = TEMPLATE.segments;
  for (let i = 0; i < segs.length; i++) {
    if (t >= segs[i].s && t < segs[i].e) return i;
  }
  return -1;
}

// 사진/영상 목록을 장면(세그먼트)에 배정
// 반환: segments와 같은 길이의 배열 [{ mediaIndex, clipStart }]
export function assignMedia(media) {
  const n = media.length;
  const segs = TEMPLATE.segments;
  const nSlots = TEMPLATE.slots.length;
  if (!n) return [];
  const out = [];
  const firstBySlot = {};
  let extra = nSlots;
  const usesByMedia = new Map();

  segs.forEach((seg, i) => {
    let mi;
    let reuseFirst = false;
    if (!seg.repeat) {
      mi = seg.slot % n;
    } else if (extra < n) {
      mi = extra++;
    } else {
      mi = firstBySlot[seg.slot].mediaIndex;
      reuseFirst = true;
    }
    let clipStart = 0;
    const m = media[mi];
    if (reuseFirst) {
      clipStart = firstBySlot[seg.slot].clipStart;
    } else if (m.type === 'video') {
      const used = usesByMedia.get(mi) || 0;
      usesByMedia.set(mi, used + 1);
      const segLen = seg.e - seg.s;
      const room = Math.max(0, m.duration - (m.start || 0) - segLen);
      // 같은 영상을 여러 장면에 쓰면 서로 다른 부분을 쓰도록 나눔
      clipStart = (m.start || 0) + (used ? (used * 2.7) % Math.max(room, 0.001) : 0);
      if (clipStart > m.duration - 0.05) clipStart = 0;
    }
    const a = { mediaIndex: mi, clipStart };
    if (!seg.repeat) firstBySlot[seg.slot] = a;
    out.push(a);
  });
  return out;
}
