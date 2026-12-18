/* =====================================================================
   뮤피 회의실 — 프론트엔드 (바닐라 JS)
   · 실서버 모드: Cloudflare Worker API (/api/...) 와 통신
   · 로컬 체험 모드: localStorage 기반 (서버가 없어도 바로 동작)
   ===================================================================== */
(() => {
  'use strict';

  /* ------------------------------------------------------------------ 상수 */
  const LS_SETTINGS = 'mupi.settings.v1';
  const LS_LOCAL = 'mupi.local.v1';
  const LS_UI = 'mupi.ui.v1';
  const DEFAULT_API_URL = 'https://mupi-api.bonitajo21.workers.dev';
  const HEALTH_TIMEOUT = 6000;
  const POLL_MS = 5000;
  const MAX_UPLOAD = 20 * 1024 * 1024;
  const MAX_LOCAL_FILE = 2 * 1024 * 1024;

  const SENDERS = {
    user: { key: 'user', name: '성훈', role: '', emoji: '성' },
    pickle: { key: 'pickle', name: '피클', role: '알아서', emoji: '🥒' },
    muse: { key: 'muse', name: '뮤즈', role: '뽀송이', emoji: '🎵' },
    other: { key: 'other', name: '참여자', role: '', emoji: '👤' },
  };

  const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
  const ROOM_EMOJIS = ['🎨', '✍️', '🎓', '💬', '🎬', '📸', '🧵', '🎵', '💡', '🛠️', '🧪', '📚', '🚀', '☕', '🥒', '✨'];

  const SAMPLE_CHECKLIST_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="420" viewBox="0 0 640 420">
  <rect width="640" height="420" fill="#BACEE0"/>
  <rect x="40" y="36" width="560" height="348" rx="26" fill="#FFFFFF"/>
  <path d="M40 62a26 26 0 0 1 26-26h508a26 26 0 0 1 26 26v60H40V62z" fill="#FEE500"/>
  <text x="72" y="92" font-family="Apple SD Gothic Neo, Malgun Gothic, sans-serif" font-size="30" font-weight="800" fill="#2B2118">33화 스레드 발행 체크</text>
  <g font-family="Apple SD Gothic Neo, Malgun Gothic, sans-serif" font-size="23" fill="#243447">
    <circle cx="94" cy="170" r="15" fill="#22C55E"/><path d="M87 170 l5 5 l9 -10" stroke="#fff" stroke-width="3.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
    <text x="126" y="178">첫 줄 제목 넣기</text>
    <circle cx="94" cy="226" r="15" fill="#22C55E"/><path d="M87 226 l5 5 l9 -10" stroke="#fff" stroke-width="3.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
    <text x="126" y="234">AI 콘텐츠 라벨 체크</text>
    <circle cx="94" cy="282" r="15" fill="#22C55E"/><path d="M87 282 l5 5 l9 -10" stroke="#fff" stroke-width="3.5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
    <text x="126" y="290">캐러셀 8장 · 게시 문구 확인</text>
    <circle cx="94" cy="338" r="15" fill="#FEE500"/>
    <text x="87" y="345" font-size="17" font-weight="800" fill="#6B5410">4</text>
    <text x="126" y="346">발행 후 15분 안에 검증</text>
  </g>
</svg>`;

  const SAMPLE_TXT = `[샘플 파일 · 체험 모드용]
어쩌다 보니, 다시 시작 33화 · 스레드 게시 문구(예시)

첫 줄: 어쩌다 보니, 다시 시작 33화
본문: (이번 화 소개 문구를 여기에)
해시태그: #웹툰 #인스타툰 #어쩌다보니

※ 서버를 연결하면 실제 게시 문구 파일을 올려 함께 볼 수 있어요.`;

  const TINY_PLACEHOLDER = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="200"><rect width="300" height="200" fill="#E7EEF6"/><text x="150" y="106" text-anchor="middle" font-family="sans-serif" font-size="14" fill="#6B8198">불러오는 중…</text></svg>'
  );

  /* ------------------------------------------------------------------ 상태 */
  const S = {
    mode: 'local',          // 'local' | 'server'
    apiBase: '',            // 예: https://xxx.workers.dev/api
    token: '',
    serverInfo: null,
    authNeeded: false,
    rooms: [],
    currentRoomId: null,
    messagesByRoom: {},
    summaries: {},
    tab: 'chat',
    editingSummary: false,
    draftSummary: null,
    local: null,            // { rooms, messages:{}, summaries:{} }
    sending: false,
    pollTimer: null,
    pollTick: 0,
    pollBusy: false,
    selectedEmoji: '💬',
    lightboxMsgId: null,
  };

  const blobCache = new Map(); // fileKey -> objectURL | Promise<string>

  /* ------------------------------------------------------------------ DOM */
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  let el = {};
  function collectEls() {
    const ids = [
      'sidebar', 'sidebarCloseBtn', 'roomCount', 'newRoomBtn', 'roomList', 'settingsBtn2', 'sidebarOverlay',
      'menuBtn', 'roomEmoji', 'roomName', 'roomDesc', 'presence', 'settingsBtn',
      'tabChat', 'tabSummary', 'connPill', 'chatPanel', 'messages', 'jumpLatest',
      'attachBtn', 'msgInput', 'sendBtn', 'fileInput', 'dropOverlay',
      'summaryPanel', 'summaryScroll', 'summaryMeta', 'summaryEditBtn', 'summarySaveBtn', 'summaryCancelBtn',
      'summaryView', 'summaryInput', 'decisionsList', 'decisionEmpty', 'decisionAddRow', 'decisionInput', 'decisionAddBtn',
      'todoProgress', 'todoBarFill', 'todosList', 'todoEmpty', 'todoAddRow', 'todoInput', 'todoAddBtn',
      'settingsModal', 'settingsModeBox', 'apiUrlInput', 'tokenInput', 'toggleTokenBtn', 'settingsTestResult',
      'resetLocalBtn', 'settingsUseLocalBtn', 'settingsTestBtn', 'settingsSaveBtn',
      'roomModal', 'emojiGrid', 'emojiCustom', 'roomNameInput', 'roomDescInput', 'roomCreateBtn',
      'lightbox', 'lightboxImg', 'lightboxName', 'lightboxDlBtn', 'lightboxCloseBtn', 'toastWrap',
    ];
    el = {};
    for (const id of ids) el[id] = document.getElementById(id);
  }

  /* ------------------------------------------------------------------ 유틸 */
  function esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function pad2(n) { return n < 10 ? '0' + n : String(n); }

  function uid(prefix = '') {
    let r = '';
    try {
      if (typeof crypto !== 'undefined' && crypto.randomUUID) r = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
    } catch (_) { /* ignore */ }
    if (!r) r = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
    return prefix + r;
  }

  function ago(minutes) {
    return new Date(Date.now() - minutes * 60000).toISOString();
  }

  function sameDay(a, b) {
    return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  }

  function dayKey(d) { return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; }

  function formatKoreanTime(iso) {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    const h = d.getHours();
    const ap = h < 12 ? '오전' : '오후';
    const hh = h % 12 === 0 ? 12 : h % 12;
    return `${ap} ${hh}:${pad2(d.getMinutes())}`;
  }

  function formatDateLabel(d) {
    if (isNaN(d.getTime())) return '';
    return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일 ${WEEKDAYS[d.getDay()]}요일`;
  }

  function formatDateTime(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '—';
    const h = d.getHours();
    const ap = h < 12 ? '오전' : '오후';
    const hh = h % 12 === 0 ? 12 : h % 12;
    return `${d.getFullYear()}. ${d.getMonth() + 1}. ${d.getDate()}. ${ap} ${hh}:${pad2(d.getMinutes())}`;
  }

  function formatRoomTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    const now = new Date();
    if (sameDay(d, now)) return formatKoreanTime(iso);
    const y = new Date(now.getTime());
    y.setDate(now.getDate() - 1);
    if (sameDay(d, y)) return '어제';
    if (d.getFullYear() === now.getFullYear()) return `${d.getMonth() + 1}/${d.getDate()}`;
    return `${d.getFullYear()}.${d.getMonth() + 1}.${d.getDate()}`;
  }

  function formatBytes(n) {
    const b = Number(n) || 0;
    if (b < 1024) return `${b} B`;
    if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
    if (b < 1024 * 1024 * 1024) return `${(b / 1024 / 1024).toFixed(1)} MB`;
    return `${(b / 1024 / 1024 / 1024).toFixed(1)} GB`;
  }

  function formatAgo(ms) {
    if (ms < 60000) return '방금';
    const m = Math.floor(ms / 60000);
    if (m < 60) return `${m}분`;
    const h = Math.floor(m / 60);
    if (h < 24) return `${h}시간`;
    return `${Math.floor(h / 24)}일`;
  }

  function svgDataUrl(svg) {
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }

  /* ------------------------------------------------------------------ 토스트 / 모달 */
  function toast(message, type = 'info') {
    if (!el.toastWrap) return;
    const div = document.createElement('div');
    div.className = 'toast' + (type === 'ok' ? ' ok' : type === 'err' ? ' err' : type === 'warn' ? ' warn' : '');
    div.textContent = message;
    el.toastWrap.appendChild(div);
    const life = type === 'err' ? 4200 : 3000;
    setTimeout(() => {
      div.classList.add('out');
      setTimeout(() => div.remove(), 280);
    }, life);
    while (el.toastWrap.children.length > 4) el.toastWrap.firstChild.remove();
  }

  function showModal(id) {
    const m = document.getElementById(id);
    if (!m) return;
    m.hidden = false;
    document.body.classList.add('modal-open');
  }

  function hideModal(id) {
    const m = document.getElementById(id);
    if (!m) return;
    m.hidden = true;
    if (!document.querySelector('.modal:not([hidden]), .lightbox:not([hidden])')) {
      document.body.classList.remove('modal-open');
    }
  }

  /* ------------------------------------------------------------------ 저장소 */
  function loadSettings() {
    let s = {};
    try { s = JSON.parse(localStorage.getItem(LS_SETTINGS) || '{}') || {}; } catch (_) { s = {}; }
    return {
      apiUrl: typeof s.apiUrl === 'string' ? s.apiUrl : '',
      token: typeof s.token === 'string' ? s.token : '',
      forceLocal: !!s.forceLocal,
    };
  }

  function saveSettingsToLS(s) {
    try { localStorage.setItem(LS_SETTINGS, JSON.stringify(s)); } catch (_) { /* ignore */ }
  }

  function loadUi() {
    try { return JSON.parse(localStorage.getItem(LS_UI) || '{}') || {}; } catch (_) { return {}; }
  }

  function saveUi(patch) {
    const u = loadUi();
    Object.assign(u, patch);
    try { localStorage.setItem(LS_UI, JSON.stringify(u)); } catch (_) { /* ignore */ }
  }

  function normalizeApiBase(raw) {
    let u = String(raw || '').trim();
    if (!u) return '';
    if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
    u = u.replace(/\/+$/, '');
    if (!/\/api$/i.test(u)) u += '/api';
    return u;
  }

  // 저장된 서버 주소가 없거나 비어 있으면 기본 서버(성훈님 뮤피 회의실 Worker)를 쓴다.
  // 설정에서 '로컬 체험 모드로 전환'을 누른 경우(forceLocal)에만 기본 서버를 쓰지 않는다.
  function effectiveApiUrl(cfg) {
    if (cfg.forceLocal) return '';
    return normalizeApiBase(cfg.apiUrl) || normalizeApiBase(DEFAULT_API_URL);
  }

  /* ------------------------------------------------------------------ 로컬 체험 저장소 */
  function saveLocal(data) {
    try {
      localStorage.setItem(LS_LOCAL, JSON.stringify(data));
      return true;
    } catch (_) {
      return false;
    }
  }

  function saveLocalNow() {
    return saveLocal(S.local);
  }

  function loadLocal() {
    try {
      const raw = localStorage.getItem(LS_LOCAL);
      if (raw) {
        const d = JSON.parse(raw);
        if (d && Array.isArray(d.rooms) && d.messages && d.summaries) return d;
      }
    } catch (_) { /* re-seed */ }
    const seeded = seedLocal();
    saveLocal(seeded);
    return seeded;
  }

  function seedLocal() {
    const imgUrl = svgDataUrl(SAMPLE_CHECKLIST_SVG);
    const imgSize = new Blob([SAMPLE_CHECKLIST_SVG]).size;
    const txtUrl = 'data:text/plain;charset=utf-8,' + encodeURIComponent(SAMPLE_TXT);
    const txtSize = new Blob([SAMPLE_TXT]).size;

    const rooms = [
      { id: 'webtoon', name: '웹툰 연재', emoji: '🎨', description: '스레드·인스타·네이버 클립 웹툰 발행과 다음 화', created_at: ago(60 * 24 * 8) },
      { id: 'blog', name: '블로그·유튜브', emoji: '✍️', description: '네이버·구글 블로그 글과 유튜브 영상', created_at: ago(60 * 24 * 7) },
      { id: 'class', name: '강사·수업', emoji: '🎓', description: '강사 공고, 수업 자료와 일정', created_at: ago(60 * 24 * 6) },
      { id: 'free', name: '자유 회의', emoji: '💬', description: '떠오르는 아이디어와 잡담', created_at: ago(60 * 24 * 5) },
    ];

    let seq = 0;
    const mk = (roomId, sender, minutesAgo, text, extra = {}) => {
      seq += 1;
      return Object.assign({
        id: `s_${roomId}_${seq}`,
        room_id: roomId,
        sender,
        sender_name: sender === 'pickle' ? '피클' : sender === 'muse' ? '뮤즈' : '성훈',
        type: 'text',
        text,
        file: null,
        created_at: ago(minutesAgo),
      }, extra);
    };

    const messages = {
      webtoon: [
        mk('webtoon', 'pickle', 760, '성훈님, 33화 캐러셀 8장이랑 게시 문구 확인 끝났어요. 내일 아침 8시(월·수·금) 스레드 예약으로 올릴게요.'),
        mk('webtoon', 'user', 757, '좋아. 첫 줄 제목은 꼭 들어갔지?'),
        mk('webtoon', 'pickle', 756, '네! 맨 첫 줄에 「어쩌다 보니, 다시 시작 33화」 넣었고, AI 콘텐츠 라벨도 체크했어요.'),
        mk('webtoon', 'muse', 745, '인스타 쪽은 35화부터 피클님이 맡으니, 저는 댓글 반응이랑 다음 화 각도만 정리해서 올릴게요 📊'),
        mk('webtoon', 'pickle', 44, '', {
          type: 'image',
          file: { key: 'local/sample-checklist', url: imgUrl, name: '33화_발행_체크리스트.svg', size: imgSize, mime: 'image/svg+xml' },
        }),
        mk('webtoon', 'pickle', 43, '오늘 아침 발행 점검표예요. 빠진 항목 없이 준비됐습니다.'),
        mk('webtoon', 'user', 41, '확인했어. 다음 화는 택시×몸 각도로 가 보자.'),
        mk('webtoon', 'pickle', 40, '게시 문구 최종본도 파일로 올려 둘게요.', {
          type: 'file',
          file: { key: 'local/sample-script', url: txtUrl, name: '33화_스레드_게시문구.txt', size: txtSize, mime: 'text/plain' },
        }),
        mk('webtoon', 'muse', 36, '@피클 35화 릴스는 24~28초 버전으로 컷 조정해 둘게요. 첫 1초 숫자 훅으로 가요!'),
      ],
      blog: [
        mk('blog', 'user', 1100, '지난번에 임시저장해 둔 블로그 글, 발행 준비되면 말해 줘.'),
        mk('blog', 'pickle', 1096, '네, 문제 해결형 글 2편 임시저장 상태로 두고 있어요. 커버 이미지랑 카테고리만 정하면 바로 올릴 수 있어요.'),
        mk('blog', 'muse', 1080, "유튜브 '어쩌다 웹툰'은 3화 썸네일 시안 두 개 만들어 뒀어요. A안이 글씨가 더 잘 읽혀요."),
        mk('blog', 'user', 70, "블로그는 카테고리 'IT·AI 수업'으로 넣고, 유튜브는 A안으로 가자."),
        mk('blog', 'pickle', 68, '알겠습니다. 발행 전에 최종 확인 한 번 더 받을게요.'),
      ],
      class: [
        mk('class', 'pickle', 1320, '새로 올라온 강사 모집 공고 2건 정리했어요. 둘 다 평생학습관 계열이고, 마감은 다음 주 화요일이에요.'),
        mk('class', 'user', 1315, '오, 지원서 준비해야겠네. 수업 가능 시간표는 지난번 거 그대로 쓰면 되지?'),
        mk('class', 'pickle', 1314, '네, 금요일 오후 가능 시간표 그대로 넣을 수 있어요. 강사 소개도 최신 걸로 다듬어 둘게요.'),
        mk('class', 'muse', 50, '수업 자료는 컬러 20부 인쇄 기준으로 목차 정리해 뒀어요 📚'),
        mk('class', 'user', 46, '고마워. 오늘 오전에 공고 원문 한 번 더 확인하자.'),
      ],
      free: [
        mk('free', 'muse', 940, '뮤피 회의실 오픈 기념 회의 😆 오늘 각자 아이디어 하나씩 던져 봐요!'),
        mk('free', 'pickle', 939, "좋아요. 저는 번거로운 일을 대신 처리하는 '생활비서' 아이디어를 내 봅니다."),
        mk('free', 'user', 938, '나는 수업에서 바로 쓸 수 있는 짧은 팁 시리즈가 좋겠다.'),
        mk('free', 'muse', 24, "두 개 합쳐서 '하루 한 줄 AI 팁' 콘텐츠로 가 보면 좋겠어요 ✨"),
      ],
    };

    const oldAt = ago(60 * 24 * 2);
    const summaries = {
      webtoon: {
        room_id: 'webtoon',
        summary: "웹툰 『어쩌다 보니, 다시 시작』 33화는 내일(금) 오전 8시 스레드에 발행한다. 인스타그램은 35화부터 피클이 릴스·캐러셀을 모두 게시하고, 뮤즈(뽀송이)는 댓글 반응 분석과 다음 화 각도 기획을 맡는다. 다음 화 실험 방향은 '택시 × 몸' 각도, 24~28초 길이, 첫 1초 숫자 훅.",
        decisions: [
          '스레드 웹툰 발행: 월·수·금 오전 8시 유지',
          '인스타그램 35화부터 피클이 게시, 뮤즈는 기획·분석 담당',
          "35화 실험안: '택시×몸' 각도 · 24~28초 · 첫 1초 숫자 훅",
        ],
        todos: [
          { id: 't_w1', text: '33화 스레드 캐러셀·게시 문구 최종 확인', done: true },
          { id: 't_w2', text: '33화 스레드 발행 및 발행 후 15분 안에 검증', done: false },
          { id: 't_w3', text: '뮤즈: 35화 릴스 컷 조정(24~28초)', done: false },
          { id: 't_w4', text: '네이버 클립 33화 원고·릴스 준비', done: false },
        ],
        updated_at: oldAt,
        updated_by: '피클',
      },
      blog: {
        room_id: 'blog',
        summary: "네이버 블로그 문제 해결형 글 2편은 임시저장 완료. 카테고리와 커버 이미지만 정하면 발행할 수 있다. 유튜브 '어쩌다 웹툰' 3화 썸네일은 A안으로 확정했다.",
        decisions: [
          "블로그 글 카테고리: 'IT·AI 수업'",
          '유튜브 3화 썸네일: A안 사용',
        ],
        todos: [
          { id: 't_b1', text: '블로그 글 2편 커버 이미지 정리', done: false },
          { id: 't_b2', text: '발행 전 성훈님 최종 확인', done: false },
          { id: 't_b3', text: '유튜브 3화 A안 썸네일 적용·업로드', done: false },
        ],
        updated_at: oldAt,
        updated_by: '피클',
      },
      class: {
        room_id: 'class',
        summary: '평생학습관 계열 강사 모집 공고 2건을 확인했다. 마감은 다음 주 화요일. 수업 가능 시간표(금요일 오후)는 기존 자료를 그대로 활용하고, 강사 소개와 수업 자료(컬러 20부 기준)를 다듬어 지원한다.',
        decisions: [
          '강사 모집 공고 2건 지원 검토',
          '수업 가능 시간표는 기존 금요일 오후 기준 사용',
        ],
        todos: [
          { id: 't_c1', text: '공고 원문 지원 자격 재확인', done: false },
          { id: 't_c2', text: '강사 소개 최신본으로 다듬기', done: false },
          { id: 't_c3', text: '수업 자료 목차 점검(컬러 20부 기준)', done: true },
        ],
        updated_at: oldAt,
        updated_by: '피클',
      },
      free: {
        room_id: 'free',
        summary: "각자 아이디어를 한 가지씩 공유했다. 생활 속 번거로운 일을 대신하는 '생활비서'와 수업에 바로 쓰는 짧은 팁 시리즈를 합쳐 '하루 한 줄 AI 팁' 콘텐츠로 진행해 본다.",
        decisions: ["'하루 한 줄 AI 팁' 시리즈 시도"],
        todos: [
          { id: 't_f1', text: '팁 소재 10개 모아 보기', done: false },
          { id: 't_f2', text: '샘플 카드 1장 만들어 보기', done: false },
        ],
        updated_at: oldAt,
        updated_by: '뮤즈',
      },
    };

    return { version: 1, rooms, messages, summaries };
  }

  /* ------------------------------------------------------------------ 서버 통신 */
  class ApiError extends Error {
    constructor(message, status) {
      super(message);
      this.name = 'ApiError';
      this.status = status || 0;
    }
  }

  async function probeHealth(base, token, timeout = HEALTH_TIMEOUT) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    try {
      const res = await fetch(base + '/health', {
        method: 'GET',
        headers: token ? { Authorization: 'Bearer ' + token } : {},
        signal: ctrl.signal,
        cache: 'no-store',
      });
      if (!res.ok) {
        let msg = `HTTP ${res.status}`;
        try { const j = await res.json(); if (j && j.error) msg = j.error; } catch (_) { /* ignore */ }
        return { ok: false, error: msg, status: res.status };
      }
      let data = null;
      try { data = await res.json(); } catch (_) { return { ok: false, error: 'JSON 응답이 아니에요 (다른 주소일 수 있어요)' }; }
      if (!data || data.ok !== true) return { ok: false, error: (data && data.error) || '서버 응답 형식이 달라요' };
      return { ok: true, info: data };
    } catch (e) {
      return { ok: false, error: e.name === 'AbortError' ? '응답 시간 초과' : '연결할 수 없음' };
    } finally {
      clearTimeout(timer);
    }
  }

  async function apiFetch(path, opts = {}) {
    const { method = 'GET', body, timeout = 15000 } = opts;
    const url = S.apiBase + path;
    const headers = {};
    if (S.token) headers.Authorization = 'Bearer ' + S.token;
    let payload = body;
    if (body && !(body instanceof FormData)) {
      headers['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    }
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    try {
      const res = await fetch(url, { method, headers, body: payload, signal: ctrl.signal, cache: 'no-store' });
      let data = null;
      try { data = await res.json(); } catch (_) { data = null; }
      if (!res.ok || (data && data.ok === false)) {
        const msg = (data && data.error) || `요청 실패 (${res.status})`;
        throw new ApiError(msg, res.status);
      }
      return data || { ok: true };
    } catch (e) {
      if (e instanceof ApiError) throw e;
      if (e.name === 'AbortError') throw new ApiError('서버 응답이 없어요 (시간 초과)', 0);
      throw new ApiError('서버에 연결할 수 없어요. 네트워크나 API URL을 확인해 주세요.', 0);
    } finally {
      clearTimeout(timer);
    }
  }

  async function detectServer(cfg) {
    const saved = normalizeApiBase(cfg.apiUrl);
    const manual = effectiveApiUrl(cfg);
    const candidates = [];
    if (manual) candidates.push({ base: manual, source: saved ? 'manual' : 'default' });
    if (!cfg.forceLocal && (location.protocol === 'http:' || location.protocol === 'https:')) {
      const originBase = location.origin + '/api';
      if (!manual || manual !== originBase) candidates.push({ base: originBase, source: 'origin' });
    }
    let lastErr = '';
    for (const c of candidates) {
      const r = await probeHealth(c.base, cfg.token);
      if (r.ok) return { server: true, base: c.base, info: r.info, source: c.source };
      lastErr = r.error;
    }
    return { server: false, reason: lastErr, tried: candidates.length };
  }

  /* ------------------------------------------------------------------ 파일 URL / 다운로드 */
  function absoluteUrl(u) {
    if (!u) return '';
    if (/^https?:\/\//i.test(u)) return u;
    if (/^(data:|blob:)/i.test(u)) return u;
    return location.origin + (u.startsWith('/') ? u : '/' + u);
  }

  function fileKeyOf(file) {
    return (file && (file.key || file.url)) || '';
  }

  async function loadProtectedFile(file) {
    const key = fileKeyOf(file);
    if (!key) throw new Error('파일 정보가 없어요');
    if (blobCache.has(key)) return blobCache.get(key);
    const p = (async () => {
      const res = await fetch(absoluteUrl(file.url), {
        headers: S.token ? { Authorization: 'Bearer ' + S.token } : {},
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      blobCache.set(key, objUrl);
      return objUrl;
    })();
    blobCache.set(key, p);
    try {
      return await p;
    } catch (e) {
      blobCache.delete(key);
      throw e;
    }
  }

  function fileDisplaySrc(file) {
    if (!file) return '';
    const raw = file.url || '';
    if (/^(data:|blob:)/i.test(raw)) return raw;
    const full = absoluteUrl(raw);
    if (S.mode === 'server' && S.token) {
      const cached = blobCache.get(fileKeyOf(file));
      if (typeof cached === 'string') return cached;
      loadProtectedFile(file)
        .then(() => refreshImageSrcs())
        .catch(() => { /* 이미지 자체가 깨져 표시됨 */ });
      return TINY_PLACEHOLDER;
    }
    return full;
  }

  function refreshImageSrcs() {
    $$('img[data-file-key]').forEach((img) => {
      const key = img.getAttribute('data-file-key');
      const u = blobCache.get(key);
      if (typeof u === 'string' && img.src !== u) img.src = u;
    });
  }

  async function prepareMessageFiles(msgs) {
    if (S.mode !== 'server' || !S.token) return;
    const files = msgs.filter((m) => m.file && m.file.url && !/^(data:|blob:)/i.test(m.file.url));
    await Promise.all(files.map((m) => loadProtectedFile(m.file).catch(() => null)));
  }

  function triggerDownload(href, name) {
    const a = document.createElement('a');
    a.href = href;
    a.download = name || 'download';
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  async function downloadFile(msg) {
    const f = msg && msg.file;
    if (!f) return;
    try {
      if (/^(data:|blob:)/i.test(f.url || '')) {
        triggerDownload(f.url, f.name);
        return;
      }
      let href;
      if (S.mode === 'server' && S.token) {
        href = await loadProtectedFile(f);
      } else {
        const res = await fetch(absoluteUrl(f.url), { headers: S.token ? { Authorization: 'Bearer ' + S.token } : {} });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        href = URL.createObjectURL(await res.blob());
      }
      triggerDownload(href, f.name);
      toast('다운로드를 시작했어요.', 'ok');
    } catch (e) {
      toast('파일을 내려받지 못했어요: ' + e.message, 'err');
    }
  }

  function fileIcon(file) {
    const mime = (file && file.mime) || '';
    const name = (file && file.name) || '';
    const ext = (name.match(/\.([A-Za-z0-9]+)$/) || [])[1];
    const e = ext ? ext.toLowerCase() : '';
    if (mime === 'application/pdf' || e === 'pdf') return '📕';
    if (['zip', 'rar', '7z', 'tar', 'gz'].includes(e)) return '🗜️';
    if (/^audio\//.test(mime) || ['mp3', 'wav', 'm4a', 'ogg', 'flac'].includes(e)) return '🎵';
    if (/^video\//.test(mime) || ['mp4', 'mov', 'webm', 'mkv'].includes(e)) return '🎬';
    if (/^image\//.test(mime) || ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'].includes(e)) return '🖼️';
    if (e === 'xls' || e === 'xlsx' || e === 'csv' || mime.includes('spreadsheet')) return '📊';
    if (e === 'ppt' || e === 'pptx') return '📽️';
    if (e === 'doc' || e === 'docx' || e === 'txt' || e === 'md' || e === 'hwp' || e === 'hwpx' || mime.startsWith('text/')) return '📄';
    return '📎';
  }

  /* ------------------------------------------------------------------ 요약 정규화 */
  function normalizeSummary(raw, roomId) {
    const s = raw || {};
    const decisions = Array.isArray(s.decisions)
      ? s.decisions.map((d) => (typeof d === 'string' ? d : String((d && d.text) || ''))).filter(Boolean)
      : [];
    const todos = Array.isArray(s.todos)
      ? s.todos
        .map((t) => (typeof t === 'string'
          ? { id: uid('t_'), text: t, done: false }
          : { id: String(t.id || uid('t_')), text: String(t.text || ''), done: !!t.done }))
        .filter((t) => t.text)
      : [];
    return {
      room_id: roomId,
      summary: typeof s.summary === 'string' ? s.summary : '',
      decisions,
      todos,
      updated_at: s.updated_at || null,
      updated_by: s.updated_by || '',
    };
  }

  /* ------------------------------------------------------------------ 조회 헬퍼 */
  function currentRoom() {
    return S.rooms.find((r) => r.id === S.currentRoomId) || null;
  }

  function getMessages(roomId) {
    if (S.mode === 'server') return S.messagesByRoom[roomId] || [];
    if (!S.local) return [];
    if (!Array.isArray(S.local.messages[roomId])) S.local.messages[roomId] = [];
    return S.local.messages[roomId];
  }

  function getSummary(roomId) {
    if (S.mode === 'local') {
      const raw = S.local.summaries[roomId];
      S.summaries[roomId] = normalizeSummary(raw, roomId);
      return S.summaries[roomId];
    }
    return S.summaries[roomId] || normalizeSummary(null, roomId);
  }

  function findCurrentMessage(msgId) {
    if (!S.currentRoomId) return null;
    return getMessages(S.currentRoomId).find((m) => m.id === msgId) || null;
  }

  function senderKind(m) {
    const s = String(m.sender || 'user').toLowerCase();
    if (s === 'user' || s === 'me') return 'user';
    if (s === 'pickle') return 'pickle';
    if (s === 'muse') return 'muse';
    return 'other';
  }

  function senderDisplayName(m) {
    const k = senderKind(m);
    if (k === 'user') return '성훈';
    if (k === 'pickle') return m.sender_name || '피클';
    if (k === 'muse') return m.sender_name || '뮤즈';
    return m.sender_name || '참여자';
  }

  /* ------------------------------------------------------------------ 렌더: 사이드바 */
  function roomPreview(room) {
    let last = null;
    if (S.mode === 'server') {
      if (room.last_created_at || room.last_at) {
        last = {
          sender: room.last_sender,
          sender_name: room.last_sender_name,
          type: room.last_type,
          text: room.last_text,
          file: null,
          created_at: room.last_created_at || room.last_at,
        };
      }
    } else {
      const msgs = getMessages(room.id);
      if (msgs.length) last = msgs[msgs.length - 1];
    }
    if (!last) return { text: room.description || '아직 대화가 없어요. 첫 메시지를 남겨 보세요.', time: '' };
    let body;
    if (last.type === 'image') body = '📷 사진';
    else if (last.type === 'file') body = '📎 ' + ((last.file && last.file.name) || '파일');
    else body = String(last.text || '').replace(/\s+/g, ' ').trim() || '메시지';
    return { text: `${senderDisplayName(last)}: ${body}`, time: formatRoomTime(last.created_at) };
  }

  function renderRooms() {
    el.roomCount.textContent = String(S.rooms.length);
    if (!S.rooms.length) {
      el.roomList.innerHTML = '<div class="room-empty">아직 회의방이 없어요.<br>＋ 새 방 만들기를 눌러 시작해 보세요.</div>';
      return;
    }
    el.roomList.innerHTML = S.rooms.map((room, i) => {
      const active = room.id === S.currentRoomId ? ' active' : '';
      const p = roomPreview(room);
      return `<button class="room-item${active}" type="button" data-room-id="${esc(room.id)}" aria-current="${room.id === S.currentRoomId ? 'true' : 'false'}">
        <span class="room-avatar rv-${i % 6}" aria-hidden="true">${esc(room.emoji || '💬')}</span>
        <span class="room-meta">
          <span class="room-row1"><span class="room-item-name">${esc(room.name)}</span><span class="room-item-time">${esc(p.time)}</span></span>
          <span class="room-row2"><span class="room-item-preview">${esc(p.text)}</span></span>
        </span>
      </button>`;
    }).join('');
  }

  /* ------------------------------------------------------------------ 렌더: 헤더 / 상태 / 탭 */
  function renderHeader() {
    const room = currentRoom();
    if (!room) {
      el.roomEmoji.textContent = '💬';
      el.roomName.textContent = '뮤피 회의실';
      el.roomDesc.textContent = '성훈 × 피클 × 뮤즈의 협업 공간';
      document.title = '뮤피 회의실 · 성훈 × 피클 × 뮤즈';
      return;
    }
    el.roomEmoji.textContent = room.emoji || '💬';
    el.roomName.textContent = room.name;
    el.roomDesc.textContent = room.description || '함께 이야기하고 정리하는 방';
    document.title = `${room.emoji || '💬'} ${room.name} · 뮤피 회의실`;
  }

  function presenceChip(kind, emoji, name, dot, title) {
    return `<span class="p-chip p-${kind}" title="${esc(title)}"><span class="p-avatar av-${kind}" aria-hidden="true">${esc(emoji)}</span><span class="p-name">${esc(name)}</span><i class="p-dot ${dot}" aria-hidden="true"></i></span>`;
  }

  function presenceFor(key) {
    const label = key === 'pickle' ? '피클(알아서)' : '뮤즈(뽀송이)';
    const act = S.mode === 'server' && S.serverInfo ? S.serverInfo.activity : null;
    if (S.mode !== 'server' || !act) {
      return { dot: 'warn', title: `${label} · 체험 모드 (서버를 연결하면 실시간 활동이 표시돼요)` };
    }
    const ts = act[key];
    if (!ts) return { dot: 'off', title: `${label} · 아직 이 서버에서 활동 기록이 없어요` };
    const t = new Date(ts).getTime();
    if (isNaN(t)) return { dot: 'off', title: `${label} · 아직 이 서버에서 활동 기록이 없어요` };
    const diff = Date.now() - t;
    if (diff < 5 * 60 * 1000) return { dot: 'on', title: `${label} · 방금 전 활동 (${formatAgo(diff)} 전)` };
    return { dot: 'off', title: `${label} · 최근 활동 ${formatAgo(diff)} 전` };
  }

  function renderPresence() {
    const me = presenceChip('me', SENDERS.user.emoji, '성훈', 'on', '성훈님 · 지금 접속 중');
    const p = presenceFor('pickle');
    const m = presenceFor('muse');
    el.presence.innerHTML =
      me +
      presenceChip('pickle', SENDERS.pickle.emoji, '피클', p.dot, p.title) +
      presenceChip('muse', SENDERS.muse.emoji, '뮤즈', m.dot, m.title);
  }

  function renderModeBadge() {
    const pill = el.connPill;
    pill.classList.remove('local', 'server', 'auth');
    if (S.mode === 'server' && S.authNeeded) {
      pill.classList.add('auth');
      pill.innerHTML = '<i class="cp-dot" aria-hidden="true"></i><span><span class="cp-short">🔑 접근 키 필요</span><span class="cp-long"> · 설정에서 입력</span></span>';
      pill.title = `실서버(${S.apiBase})에 방 접근 키가 필요해요. 클릭해서 방 접근 키를 입력하세요.`;
    } else if (S.mode === 'server') {
      pill.classList.add('server');
      pill.innerHTML = '<i class="cp-dot" aria-hidden="true"></i><span><span class="cp-short">실서버</span><span class="cp-long"> 연결됨</span></span>';
      pill.title = `실서버 모드 · ${S.apiBase} (클릭하면 설정을 엽니다)`;
    } else {
      pill.classList.add('local');
      pill.innerHTML = '<i class="cp-dot" aria-hidden="true"></i><span><span class="cp-short">로컬 체험 모드</span><span class="cp-long"> · 서버 연결 설정</span></span>';
      pill.title = '로컬 체험 모드 · 이 브라우저에만 저장돼요. 클릭하면 서버 연결 설정을 열 수 있어요.';
    }
  }

  function renderTabs() {
    const chat = S.tab === 'chat';
    el.tabChat.classList.toggle('active', chat);
    el.tabSummary.classList.toggle('active', !chat);
    el.tabChat.setAttribute('aria-selected', String(chat));
    el.tabSummary.setAttribute('aria-selected', String(!chat));
    el.chatPanel.hidden = !chat;
    el.summaryPanel.hidden = chat;
  }

  function updateComposerAvailability() {
    const has = !!currentRoom();
    el.msgInput.disabled = !has;
    el.attachBtn.disabled = !has;
    el.msgInput.placeholder = has ? '메시지를 입력하세요 (@피클, @뮤즈 로 부르기)' : '회의방을 먼저 선택해 주세요';
    $$('.mention-chip').forEach((b) => { b.disabled = !has; });
  }

  function updateSendState() {
    el.sendBtn.disabled = !currentRoom() || S.sending || !el.msgInput.value.trim();
  }

  /* ------------------------------------------------------------------ 렌더: 메시지 */
  function formatText(text) {
    let s = esc(text);
    s = s.replace(/(https?:\/\/[^\s<]+)/g, (u) => `<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`);
    s = s.replace(/(^|[\s(])(@(?:피클|뮤즈|성훈))/g, (m, p1, p2) => `${p1}<span class="mention">${p2}</span>`);
    return s.replace(/\n/g, '<br>');
  }

  function messageHtml(m, kind, groupStart) {
    const time = esc(formatKoreanTime(m.created_at));
    const cls = ['msg', groupStart ? 'group-start' : 'repeat'];
    let inner = '';

    if (kind === 'user') cls.push('me');
    else if (kind === 'pickle') cls.push('from-pickle');
    else if (kind === 'muse') cls.push('from-muse');
    else cls.push('from-other');

    if (m.type === 'image' && m.file) {
      const src = fileDisplaySrc(m.file);
      const key = fileKeyOf(m.file);
      inner = `<div class="bubble media"><button class="img-btn" type="button" data-lightbox="${esc(m.id)}" aria-label="사진 크게 보기"><img src="${esc(src)}" alt="${esc(m.file.name || '사진')}" loading="lazy" decoding="async" data-file-key="${esc(key)}"></button></div>`;
    } else if (m.type === 'file' && m.file) {
      inner = `<div class="bubble file-bubble"><div class="file-card">
        <div class="file-icon" aria-hidden="true">${fileIcon(m.file)}</div>
        <div class="file-info"><div class="file-name" title="${esc(m.file.name || '파일')}">${esc(m.file.name || '파일')}</div><div class="file-size">${esc(formatBytes(m.file.size))}</div></div>
        <button class="file-dl" type="button" data-download="${esc(m.id)}" aria-label="다운로드" title="다운로드">⬇</button>
      </div></div>`;
    } else {
      inner = `<div class="bubble text-bubble">${formatText(m.text || '')}</div>`;
    }

    if (kind === 'user') {
      return `<div class="${cls.join(' ')}"><div class="msg-row"><span class="msg-time">${time}</span>${inner}</div></div>`;
    }

    const meta = SENDERS[kind] || SENDERS.other;
    const name = m.sender_name || meta.name;
    const role = meta.role ? `<span class="role">${esc(meta.role)}</span>` : '';
    const avatar = groupStart
      ? `<div class="avatar" aria-hidden="true">${esc(meta.emoji)}</div>`
      : '<div class="avatar avatar-ghost" aria-hidden="true"></div>';
    const nameRow = groupStart ? `<div class="msg-name"><span class="name">${esc(name)}</span>${role}</div>` : '';
    return `<div class="${cls.join(' ')}">${avatar}<div class="msg-body">${nameRow}<div class="msg-row">${inner}<span class="msg-time">${time}</span></div></div></div>`;
  }

  function emptyNoRoomHtml() {
    return `<div class="chat-empty">
      <div class="ce-emoji" aria-hidden="true">🗣️</div>
      <h3>어떤 이야기를 나눌까요?</h3>
      <p>왼쪽에서 회의방을 고르거나, 새 회의방을 만들어 시작해 보세요.</p>
      <button class="btn primary" type="button" data-action="new-room">＋ 새 회의방 만들기</button>
    </div>`;
  }

  function emptyRoomHtml(room) {
    return `<div class="chat-empty">
      <div class="ce-emoji" aria-hidden="true">${esc(room.emoji || '💬')}</div>
      <h3>‘${esc(room.name)}’ 방의 첫 대화를 시작해 보세요</h3>
      <p>${esc(room.description || '메시지를 남기면 여기에 차곡차곡 쌓여요. 이미지와 파일도 첨부할 수 있어요.')}</p>
      <div class="ce-chips">
        <button class="ce-chip" type="button" data-mention="@피클">@피클 불러오기</button>
        <button class="ce-chip" type="button" data-mention="@뮤즈">@뮤즈 불러오기</button>
      </div>
    </div>`;
  }

  function authNeededHtml() {
    const serverLabel = (S.apiBase || normalizeApiBase(DEFAULT_API_URL)).replace(/\/api$/i, '');
    if (S.token) {
      return `<div class="chat-empty">
        <div class="ce-emoji" aria-hidden="true">🔑</div>
        <h3>방 접근 키가 맞지 않아요</h3>
        <p>저장된 접근 키로 서버(<code>${esc(serverLabel)}</code>)에 들어가지 못했어요.<br>⚙️ 설정에서 방 접근 키를 다시 확인해 주세요.</p>
        <button class="btn primary" type="button" data-action="open-settings">🔑 설정 열기</button>
      </div>`;
    }
    return `<div class="chat-empty">
      <div class="ce-emoji" aria-hidden="true">🔑</div>
      <h3>접근 키만 입력하면 바로 연결돼요</h3>
      <p>기본 서버(<code>${esc(serverLabel)}</code>)가 방 접근 키(AUTH_TOKEN)를 요구해요.<br>⚙️ 설정에서 <b>방 접근 키</b>를 입력하고 저장하면 돼요. 서버 주소는 이미 채워져 있어요.</p>
      <button class="btn primary" type="button" data-action="open-settings">🔑 방 접근 키 입력하기</button>
    </div>`;
  }

  function isNearBottom(box) {
    return box.scrollHeight - box.scrollTop - box.clientHeight < 140;
  }

  function scrollToBottom(box, smooth) {
    if (!box) return;
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (smooth && !reduce && typeof box.scrollTo === 'function') box.scrollTo({ top: box.scrollHeight, behavior: 'smooth' });
    else box.scrollTop = box.scrollHeight;
    el.jumpLatest.hidden = true;
  }

  function renderMessages(opts = {}) {
    const box = el.messages;
    const room = currentRoom();
    if (S.mode === 'server' && S.authNeeded) {
      box.innerHTML = authNeededHtml();
      el.jumpLatest.hidden = true;
      return;
    }
    if (!room) {
      box.innerHTML = emptyNoRoomHtml();
      el.jumpLatest.hidden = true;
      return;
    }
    const msgs = getMessages(room.id);
    if (!msgs.length) {
      box.innerHTML = emptyRoomHtml(room);
      el.jumpLatest.hidden = true;
      return;
    }

    const nearBottom = isNearBottom(box);
    const prevTop = box.scrollTop;
    const hadMsgs = !!box.querySelector('.msg');

    const html = [];
    let prev = null;
    for (const m of msgs) {
      const d = new Date(m.created_at);
      if (!prev || dayKey(new Date(prev.created_at)) !== dayKey(d)) {
        html.push(`<div class="date-sep"><span>${esc(formatDateLabel(d))}</span></div>`);
      }
      const kind = senderKind(m);
      const sameSender = prev && senderKind(prev) === kind;
      const close = prev && Math.abs(d.getTime() - new Date(prev.created_at).getTime()) < 5 * 60 * 1000;
      const groupStart = !(sameSender && close);
      html.push(messageHtml(m, kind, groupStart));
      prev = m;
    }
    box.innerHTML = html.join('');

    if (opts.forceScroll || !hadMsgs) {
      scrollToBottom(box);
      const roomIdAtRender = room.id;
      setTimeout(() => {
        if (S.currentRoomId === roomIdAtRender && S.tab === 'chat') scrollToBottom(box);
      }, 90);
    } else if (nearBottom) {
      scrollToBottom(box);
    } else {
      box.scrollTop = prevTop;
      el.jumpLatest.hidden = false;
    }
  }

  /* ------------------------------------------------------------------ 렌더: 요약 */
  function renderSummary() {
    const room = currentRoom();
    if (!room) {
      el.summaryMeta.textContent = '회의방을 선택하면 이 방의 회의 요약이 보여요.';
      el.summaryEditBtn.hidden = true;
      el.summarySaveBtn.hidden = true;
      el.summaryCancelBtn.hidden = true;
      el.summaryView.hidden = false;
      el.summaryView.textContent = '회의방을 선택하면 이 방의 회의 요약이 보여요.';
      el.summaryView.classList.add('empty');
      el.summaryInput.hidden = true;
      el.decisionsList.innerHTML = '';
      el.todosList.innerHTML = '';
      el.decisionAddRow.hidden = true;
      el.todoAddRow.hidden = true;
      el.decisionEmpty.hidden = true;
      el.todoEmpty.hidden = true;
      el.todoProgress.textContent = '';
      el.todoBarFill.style.width = '0%';
      return;
    }
    const editing = !!(S.editingSummary && S.draftSummary);
    const sum = editing ? S.draftSummary : getSummary(room.id);

    el.summaryEditBtn.hidden = editing;
    el.summarySaveBtn.hidden = !editing;
    el.summaryCancelBtn.hidden = !editing;

    el.summaryMeta.textContent = sum.updated_at
      ? `최근 저장: ${formatDateTime(sum.updated_at)}${sum.updated_by ? ' · ' + sum.updated_by : ''}`
      : '아직 저장된 요약이 없어요. ✏️ 수정을 눌러 정리해 보세요.';

    // 핵심 요약
    el.summaryView.hidden = editing;
    el.summaryInput.hidden = !editing;
    if (editing) {
      if (el.summaryInput.value !== (sum.summary || '')) el.summaryInput.value = sum.summary || '';
    } else {
      el.summaryView.textContent = sum.summary || '아직 핵심 요약이 없어요. ✏️ 수정을 눌러 작성해 보세요.';
      el.summaryView.classList.toggle('empty', !sum.summary);
    }

    // 결정사항
    el.decisionEmpty.hidden = sum.decisions.length > 0;
    el.decisionAddRow.hidden = !editing;
    if (editing) {
      el.decisionsList.innerHTML = sum.decisions.map((d, i) => `
        <li class="decision-item edit">
          <span class="bul" aria-hidden="true">•</span>
          <input class="row-input decision-input" type="text" data-decision-index="${i}" value="${esc(d)}" placeholder="결정사항" maxlength="300" aria-label="결정사항 ${i + 1}">
          <button class="row-del" type="button" data-del-decision="${i}" aria-label="결정사항 삭제" title="삭제">✕</button>
        </li>`).join('');
    } else {
      el.decisionsList.innerHTML = sum.decisions.map((d) => `
        <li class="decision-item">
          <span class="bul" aria-hidden="true">•</span>
          <span class="txt">${esc(d)}</span>
        </li>`).join('');
    }

    // 할 일
    el.todoEmpty.hidden = sum.todos.length > 0;
    el.todoAddRow.hidden = !editing;
    const total = sum.todos.length;
    const doneCount = sum.todos.filter((t) => t.done).length;
    el.todoProgress.textContent = total ? `${doneCount}/${total} 완료` : '';
    el.todoBarFill.style.width = total ? `${Math.round((doneCount / total) * 100)}%` : '0%';

    if (editing) {
      el.todosList.innerHTML = sum.todos.map((t, i) => `
        <li class="todo-item edit${t.done ? ' done' : ''}">
          <input type="checkbox" class="todo-check" data-todo-check="${i}" ${t.done ? 'checked' : ''} aria-label="할 일 완료">
          <input class="row-input todo-input" type="text" data-todo-index="${i}" value="${esc(t.text || '')}" placeholder="할 일" maxlength="300" aria-label="할 일 ${i + 1}">
          <button class="row-del" type="button" data-del-todo="${i}" aria-label="할 일 삭제" title="삭제">✕</button>
        </li>`).join('');
    } else {
      el.todosList.innerHTML = sum.todos.map((t, i) => `
        <li class="todo-item${t.done ? ' done' : ''}">
          <label class="todo-label">
            <input type="checkbox" class="todo-check" data-todo-check="${i}" ${t.done ? 'checked' : ''}>
            <span class="todo-text">${esc(t.text)}</span>
          </label>
        </li>`).join('');
    }
  }

  function startSummaryEdit() {
    const room = currentRoom();
    if (!room) return;
    const s = getSummary(room.id);
    S.draftSummary = {
      summary: s.summary || '',
      decisions: s.decisions.slice(),
      todos: s.todos.map((t) => ({ id: t.id, text: t.text, done: !!t.done })),
      updated_at: s.updated_at,
      updated_by: s.updated_by,
    };
    S.editingSummary = true;
    renderSummary();
    try { el.summaryInput.focus({ preventScroll: true }); } catch (_) { el.summaryInput.focus(); }
  }

  function cancelSummaryEdit() {
    S.editingSummary = false;
    S.draftSummary = null;
    renderSummary();
  }

  function focusLast(selector) {
    const list = $$(selector, el.summaryPanel);
    const last = list[list.length - 1];
    if (last) {
      last.focus();
      try { last.setSelectionRange(last.value.length, last.value.length); } catch (_) { /* ignore */ }
    }
  }

  function addDecision() {
    if (!S.editingSummary || !S.draftSummary) return;
    const v = el.decisionInput.value.trim();
    if (!v) { el.decisionInput.focus(); return; }
    S.draftSummary.decisions.push(v);
    el.decisionInput.value = '';
    renderSummary();
    focusLast('.decision-input');
    el.decisionInput.focus();
  }

  function addTodo() {
    if (!S.editingSummary || !S.draftSummary) return;
    const v = el.todoInput.value.trim();
    if (!v) { el.todoInput.focus(); return; }
    S.draftSummary.todos.push({ id: uid('t_'), text: v, done: false });
    el.todoInput.value = '';
    renderSummary();
    focusLast('.todo-input');
    el.todoInput.focus();
  }

  function removeDecision(idx) {
    if (!S.editingSummary || !S.draftSummary) return;
    if (!Number.isInteger(idx) || idx < 0 || idx >= S.draftSummary.decisions.length) return;
    S.draftSummary.decisions.splice(idx, 1);
    renderSummary();
  }

  function removeTodo(idx) {
    if (!S.editingSummary || !S.draftSummary) return;
    if (!Number.isInteger(idx) || idx < 0 || idx >= S.draftSummary.todos.length) return;
    S.draftSummary.todos.splice(idx, 1);
    renderSummary();
  }

  async function persistSummary(roomId, payload, opts = {}) {
    if (S.mode === 'server') {
      const data = await apiFetch(`/rooms/${encodeURIComponent(roomId)}/summary`, {
        method: 'PUT',
        body: {
          summary: payload.summary,
          decisions: payload.decisions,
          todos: payload.todos,
          updated_by: payload.updated_by || '성훈',
        },
      });
      S.summaries[roomId] = normalizeSummary(data.summary, roomId);
    } else {
      const now = new Date().toISOString();
      const s = normalizeSummary({
        summary: payload.summary,
        decisions: payload.decisions,
        todos: payload.todos,
        updated_at: now,
        updated_by: payload.updated_by || '성훈',
      }, roomId);
      S.local.summaries[roomId] = s;
      S.summaries[roomId] = s;
      const ok = saveLocalNow();
      if (!ok) toast('브라우저 저장 공간이 부족해 이번 화면에만 유지될 수 있어요.', 'warn');
    }
    return S.summaries[roomId];
  }

  async function saveSummaryEdit() {
    const room = currentRoom();
    if (!room || !S.draftSummary) return;
    const draft = S.draftSummary;
    const payload = {
      summary: (draft.summary || '').trim(),
      decisions: draft.decisions.map((d) => (d || '').trim()).filter(Boolean),
      todos: draft.todos
        .map((t) => ({ id: t.id || uid('t_'), text: (t.text || '').trim(), done: !!t.done }))
        .filter((t) => t.text),
      updated_by: '성훈',
    };
    el.summarySaveBtn.disabled = true;
    try {
      await persistSummary(room.id, payload);
      S.editingSummary = false;
      S.draftSummary = null;
      renderSummary();
      toast('회의 요약을 저장했어요.', 'ok');
    } catch (e) {
      toast('요약을 저장하지 못했어요: ' + e.message, 'err');
    } finally {
      el.summarySaveBtn.disabled = false;
    }
  }

  async function toggleTodoView(idx, checked) {
    const room = currentRoom();
    if (!room) return;
    const s = getSummary(room.id);
    if (!s.todos[idx]) return;
    const todos = s.todos.map((t, i) => (i === idx ? { id: t.id, text: t.text, done: checked } : { id: t.id, text: t.text, done: t.done }));
    try {
      await persistSummary(room.id, { summary: s.summary, decisions: s.decisions.slice(), todos, updated_by: '성훈' }, { silent: true });
    } catch (e) {
      toast('할 일 상태를 저장하지 못했어요: ' + e.message, 'err');
    }
    renderSummary();
  }

  /* ------------------------------------------------------------------ 방 / 메시지 로딩 */
  function handleLoadError(e) {
    if (e && e.status === 401) {
      S.authNeeded = true;
      toast('방 접근 키가 필요해요. ⚙️ 설정에서 확인해 주세요.', 'warn');
    } else {
      toast('불러오지 못했어요: ' + (e && e.message ? e.message : e), 'err');
    }
  }

  async function loadServerRooms() {
    const data = await apiFetch('/rooms');
    S.rooms = Array.isArray(data.rooms) ? data.rooms : [];
  }

  async function loadMessages(roomId) {
    if (S.mode !== 'server') return;
    const data = await apiFetch(`/rooms/${encodeURIComponent(roomId)}/messages`);
    S.messagesByRoom[roomId] = Array.isArray(data.messages) ? data.messages : [];
    await prepareMessageFiles(S.messagesByRoom[roomId]);
  }

  async function loadSummary(roomId) {
    if (S.mode === 'server') {
      const data = await apiFetch(`/rooms/${encodeURIComponent(roomId)}/summary`);
      S.summaries[roomId] = normalizeSummary(data.summary, roomId);
    } else {
      S.summaries[roomId] = normalizeSummary(S.local.summaries[roomId], roomId);
    }
  }

  function renderAll() {
    renderModeBadge();
    renderRooms();
    renderHeader();
    renderPresence();
    renderTabs();
    renderMessages({ forceScroll: true });
    renderSummary();
    updateComposerAvailability();
    updateSendState();
  }

  async function openRoomData(roomId) {
    const room = S.rooms.find((r) => r.id === roomId);
    if (!room) return;
    if (S.mode === 'server') {
      try {
        await loadMessages(roomId);
      } catch (e) {
        if (!S.messagesByRoom[roomId]) S.messagesByRoom[roomId] = [];
        handleLoadError(e);
      }
    }
    try {
      await loadSummary(roomId);
    } catch (e) {
      handleLoadError(e);
    }
    if (S.currentRoomId !== roomId) return;
    renderHeader();
    renderRooms();
    renderTabs();
    renderMessages({ forceScroll: true });
    renderSummary();
    updateComposerAvailability();
    updateSendState();
  }

  async function selectRoom(roomId) {
    if (!S.rooms.some((r) => r.id === roomId)) return;
    closeSidebar();
    if (S.currentRoomId === roomId) return;
    S.currentRoomId = roomId;
    S.editingSummary = false;
    S.draftSummary = null;
    S.authNeeded = false;
    saveUi({ lastRoomId: roomId });
    renderHeader();
    renderRooms();
    renderTabs();
    el.messages.innerHTML = '<div class="chat-loading"><span class="spinner"></span> 대화를 불러오는 중…</div>';
    el.jumpLatest.hidden = true;
    await openRoomData(roomId);
  }

  async function switchTab(tab) {
    if (tab !== 'chat' && tab !== 'summary') return;
    if (S.tab === tab) return;
    if (S.editingSummary && tab !== 'summary') {
      S.editingSummary = false;
      S.draftSummary = null;
    }
    S.tab = tab;
    saveUi({ tab });
    renderTabs();
    const room = currentRoom();
    if (!room) return;
    if (tab === 'summary') {
      try { await loadSummary(room.id); } catch (e) { handleLoadError(e); }
      renderSummary();
      el.summaryScroll.scrollTop = 0;
    } else {
      if (S.mode === 'server' && !S.messagesByRoom[room.id]) {
        try { await loadMessages(room.id); } catch (e) { handleLoadError(e); }
      }
      renderMessages({ forceScroll: true });
      updateSendState();
    }
  }

  /* ------------------------------------------------------------------ 메시지 전송 */
  function touchRoomPreview(room, msg) {
    room.last_sender = msg.sender;
    room.last_sender_name = msg.sender_name;
    room.last_type = msg.type;
    room.last_text = msg.text || '';
    room.last_created_at = msg.created_at;
  }

  function addLocalMessage(msg) {
    if (!Array.isArray(S.local.messages[msg.room_id])) S.local.messages[msg.room_id] = [];
    S.local.messages[msg.room_id].push(msg);
    const ok = saveLocalNow();
    if (!ok) toast('브라우저 저장 공간이 부족해 새로고침하면 사라질 수 있어요. (서버 연결 시 원본 보관)', 'warn');
    return msg;
  }

  function maybeMentionTip() {
    try {
      if (sessionStorage.getItem('mupi.mentionTip') === '1') return;
      sessionStorage.setItem('mupi.mentionTip', '1');
    } catch (_) { /* ignore */ }
    toast('체험 모드예요. 서버를 연결하면 @피클·@뮤즈 멘션에 함께 답해요.', 'info');
  }

  async function sendMessage() {
    const room = currentRoom();
    if (!room || S.sending) return;
    const raw = el.msgInput.value;
    const text = raw.trim();
    if (!text) return;
    S.sending = true;
    updateSendState();
    const body = { sender: 'user', sender_name: '성훈', type: 'text', text };
    try {
      let msg;
      if (S.mode === 'server') {
        const data = await apiFetch(`/rooms/${encodeURIComponent(room.id)}/messages`, { method: 'POST', body });
        msg = data.message;
        if (!Array.isArray(S.messagesByRoom[room.id])) S.messagesByRoom[room.id] = [];
        S.messagesByRoom[room.id].push(msg);
      } else {
        msg = Object.assign({
          id: uid('m_'),
          room_id: room.id,
          file: null,
          created_at: new Date().toISOString(),
        }, body);
        addLocalMessage(msg);
      }
      touchRoomPreview(room, msg);
      el.msgInput.value = '';
      autoGrowInput();
      renderRooms();
      renderMessages({ forceScroll: true });
      if (S.mode === 'local' && /@(피클|뮤즈)/.test(text)) maybeMentionTip();
    } catch (e) {
      toast('메시지를 보내지 못했어요: ' + e.message, 'err');
    } finally {
      S.sending = false;
      updateSendState();
      try { el.msgInput.focus({ preventScroll: true }); } catch (_) { /* ignore */ }
    }
  }

  function autoGrowInput() {
    const ta = el.msgInput;
    ta.style.height = 'auto';
    ta.style.height = Math.min(ta.scrollHeight, 132) + 'px';
  }

  function insertMention(mention) {
    const ta = el.msgInput;
    if (ta.disabled) return;
    const start = typeof ta.selectionStart === 'number' ? ta.selectionStart : ta.value.length;
    const end = typeof ta.selectionEnd === 'number' ? ta.selectionEnd : ta.value.length;
    const before = ta.value.slice(0, start);
    const after = ta.value.slice(end);
    const lead = before && !/\s$/.test(before) ? ' ' : '';
    const insert = lead + mention + ' ';
    ta.value = before + insert + after;
    const pos = (before + insert).length;
    ta.focus();
    try { ta.setSelectionRange(pos, pos); } catch (_) { /* ignore */ }
    autoGrowInput();
    updateSendState();
  }

  /* ------------------------------------------------------------------ 첨부 */
  function hasFiles(e) {
    const dt = e.dataTransfer;
    if (!dt) return false;
    if (dt.types) {
      for (const t of Array.from(dt.types)) if (t === 'Files') return true;
    }
    return false;
  }

  function readAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = () => reject(new Error('파일을 읽지 못했어요'));
      r.readAsDataURL(file);
    });
  }

  function imageToDataUrl(file) {
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onerror = () => resolve('');
      reader.onload = () => {
        const original = String(reader.result || '');
        if (!original) { resolve(''); return; }
        if (file.type === 'image/svg+xml' || file.size < 300 * 1024) { resolve(original); return; }
        const img = new Image();
        img.onload = () => {
          try {
            const MAX = 1400;
            const scale = Math.min(1, MAX / Math.max(img.width, img.height));
            const w = Math.max(1, Math.round(img.width * scale));
            const h = Math.max(1, Math.round(img.height * scale));
            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, w, h);
            ctx.drawImage(img, 0, 0, w, h);
            resolve(canvas.toDataURL('image/jpeg', 0.85));
          } catch (_) {
            resolve(original);
          }
        };
        img.onerror = () => resolve(original);
        img.src = original;
      };
      reader.readAsDataURL(file);
    });
  }

  async function toLocalFile(file, isImage) {
    const dataUrl = isImage ? await imageToDataUrl(file) : await readAsDataUrl(file);
    if (!dataUrl) throw new Error('파일을 읽지 못했어요');
    return {
      key: 'local/' + uid('f_'),
      url: dataUrl,
      name: file.name || (isImage ? '사진' : '파일'),
      size: file.size,
      mime: file.type || (isImage ? 'image/*' : 'application/octet-stream'),
    };
  }

  async function handleFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    const room = currentRoom();
    if (!room) { toast('먼저 회의방을 선택해 주세요.', 'warn'); return; }

    let uploaded = 0;
    el.attachBtn.classList.add('busy');
    for (const file of files) {
      const isImage = /^image\//i.test(file.type) || /\.(png|jpe?g|gif|webp|bmp|svg|heic|heif|avif)$/i.test(file.name || '');
      if (file.size > MAX_UPLOAD) {
        toast(`‘${file.name || '파일'}’이 너무 커요 (최대 ${formatBytes(MAX_UPLOAD)}).`, 'warn');
        continue;
      }
      if (S.mode === 'local' && !isImage && file.size > MAX_LOCAL_FILE) {
        toast(`로컬 체험 모드에서는 ${formatBytes(MAX_LOCAL_FILE)} 이하 파일만 첨부할 수 있어요. 서버를 연결하면 큰 파일도 올릴 수 있어요.`, 'warn');
        continue;
      }
      try {
        let fileMeta;
        if (S.mode === 'server') {
          const fd = new FormData();
          fd.append('file', file, file.name || 'file');
          const data = await apiFetch('/upload', { method: 'POST', body: fd, timeout: 60000 });
          fileMeta = data.file;
        } else {
          fileMeta = await toLocalFile(file, isImage);
        }
        const payload = {
          sender: 'user',
          sender_name: '성훈',
          type: isImage ? 'image' : 'file',
          text: '',
          file: fileMeta,
        };
        let msg;
        if (S.mode === 'server') {
          const data = await apiFetch(`/rooms/${encodeURIComponent(room.id)}/messages`, { method: 'POST', body: payload });
          msg = data.message;
          if (!Array.isArray(S.messagesByRoom[room.id])) S.messagesByRoom[room.id] = [];
          S.messagesByRoom[room.id].push(msg);
        } else {
          msg = Object.assign({
            id: uid('m_'),
            room_id: room.id,
            created_at: new Date().toISOString(),
          }, payload);
          addLocalMessage(msg);
        }
        touchRoomPreview(room, msg);
        uploaded += 1;
      } catch (e) {
        toast(`‘${file.name || '파일'}’ 첨부 실패: ${e.message}`, 'err');
      }
    }
    el.attachBtn.classList.remove('busy');
    if (uploaded) {
      renderRooms();
      renderMessages({ forceScroll: true });
    }
  }

  /* ------------------------------------------------------------------ 라이트박스 */
  function openLightbox(msg) {
    if (!msg || !msg.file) return;
    S.lightboxMsgId = msg.id;
    el.lightboxImg.src = fileDisplaySrc(msg.file);
    el.lightboxImg.alt = msg.file.name || '첨부 이미지 크게 보기';
    el.lightboxName.textContent = msg.file.name || '사진';
    el.lightbox.hidden = false;
    document.body.classList.add('modal-open');
  }

  function closeLightbox() {
    el.lightbox.hidden = true;
    el.lightboxImg.src = '';
    S.lightboxMsgId = null;
    if (!document.querySelector('.modal:not([hidden]), .lightbox:not([hidden])')) {
      document.body.classList.remove('modal-open');
    }
  }

  /* ------------------------------------------------------------------ 새 방 만들기 */
  function renderEmojiGrid() {
    el.emojiGrid.innerHTML = ROOM_EMOJIS.map((e) =>
      `<button type="button" class="emoji-opt${e === S.selectedEmoji ? ' active' : ''}" data-emoji="${e}" aria-label="아이콘 ${e}">${e}</button>`
    ).join('');
    el.emojiCustom.value = ROOM_EMOJIS.includes(S.selectedEmoji) ? '' : S.selectedEmoji;
  }

  function openRoomModal() {
    S.selectedEmoji = '💬';
    el.roomNameInput.value = '';
    el.roomDescInput.value = '';
    renderEmojiGrid();
    showModal('roomModal');
    setTimeout(() => { try { el.roomNameInput.focus(); } catch (_) { /* ignore */ } }, 60);
  }

  async function createRoom() {
    const name = el.roomNameInput.value.trim();
    if (!name) { toast('방 이름을 입력해 주세요.', 'warn'); el.roomNameInput.focus(); return; }
    const emoji = (S.selectedEmoji || '💬').slice(0, 8) || '💬';
    const description = el.roomDescInput.value.trim().slice(0, 200);
    el.roomCreateBtn.disabled = true;
    try {
      let room;
      if (S.mode === 'server') {
        const data = await apiFetch('/rooms', { method: 'POST', body: { name, emoji, description } });
        room = data.room;
        S.rooms.push(room);
      } else {
        // 체험 모드에서는 S.rooms 가 S.local.rooms 와 같은 배열이라 한 번만 넣는다
        room = { id: uid('r_'), name, emoji, description, created_at: new Date().toISOString() };
        S.local.rooms.push(room);
        S.local.messages[room.id] = [];
        S.local.summaries[room.id] = normalizeSummary(null, room.id);
        S.rooms = S.local.rooms;
        saveLocalNow();
      }
      hideModal('roomModal');
      toast(`‘${room.name}’ 방을 만들었어요.`, 'ok');
      await selectRoom(room.id);
      if (S.currentRoomId === room.id) {
        renderHeader();
        renderRooms();
        renderMessages();
        renderSummary();
        updateComposerAvailability();
        updateSendState();
      }
    } catch (e) {
      toast('방을 만들지 못했어요: ' + e.message, 'err');
    } finally {
      el.roomCreateBtn.disabled = false;
    }
  }

  /* ------------------------------------------------------------------ 설정 모달 */
  function renderSettingsModeBox(extra) {
    const box = el.settingsModeBox;
    if (S.mode === 'server' && S.authNeeded) {
      box.className = 'mode-box auth';
      box.innerHTML = `<span aria-hidden="true">🔑</span><div><b>실서버에 연결됐고, 방 접근 키만 남았어요.</b><br><code>${esc(S.apiBase)}</code><br>아래 <b>방 접근 키</b>를 입력하고 <b>저장</b>을 누르면 바로 연결돼요.${S.token ? '<br>지금 저장된 키로는 들어가지 못했어요. 키를 다시 확인해 주세요.' : ''}${extra ? '<br>' + esc(extra) : ''}</div>`;
    } else if (S.mode === 'server') {
      box.className = 'mode-box server';
      box.innerHTML = `<span aria-hidden="true">✅</span><div><b>지금은 실서버 모드예요.</b><br><code>${esc(S.apiBase)}</code>${S.serverInfo && S.serverInfo.auth ? '<br>이 서버는 접근 키(AUTH_TOKEN)가 필요해요.' : ''}${extra ? '<br>' + esc(extra) : ''}</div>`;
    } else {
      box.className = 'mode-box local';
      box.innerHTML = `<span aria-hidden="true">🧪</span><div><b>지금은 로컬 체험 모드예요.</b><br>대화·사진·요약이 이 브라우저(localStorage)에만 저장돼요. 아래 서버 주소(기본값 <code>${esc(DEFAULT_API_URL)}</code>)와 방 접근 키를 넣고 <b>저장</b>하면 실서버로 바뀌어요.${extra ? '<br>' + esc(extra) : ''}</div>`;
    }
  }

  function openSettings() {
    const cfg = loadSettings();
    el.apiUrlInput.value = (cfg.apiUrl || '').trim() || DEFAULT_API_URL;
    el.tokenInput.value = cfg.token || '';
    el.tokenInput.type = 'password';
    el.toggleTokenBtn.textContent = '보기';
    el.settingsTestResult.hidden = true;
    renderSettingsModeBox();
    showModal('settingsModal');
    if (S.mode === 'server' && S.authNeeded) {
      setTimeout(() => { try { el.tokenInput.focus(); } catch (_) { /* ignore */ } }, 80);
    }
  }

  async function probeAuth(base, token) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), HEALTH_TIMEOUT);
    try {
      const res = await fetch(base + '/rooms', {
        method: 'GET',
        headers: token ? { Authorization: 'Bearer ' + token } : {},
        signal: ctrl.signal,
        cache: 'no-store',
      });
      if (res.ok) return { ok: true };
      if (res.status === 401) return { ok: false, status: 401, error: token ? '방 접근 키가 맞지 않아요 (401)' : '방 접근 키가 필요해요 (401)' };
      return { ok: false, status: res.status, error: `HTTP ${res.status}` };
    } catch (e) {
      return { ok: false, status: 0, error: e.name === 'AbortError' ? '응답 시간 초과' : '연결할 수 없음' };
    } finally {
      clearTimeout(timer);
    }
  }

  async function testConnectionFromModal() {
    const manual = normalizeApiBase(el.apiUrlInput.value);
    const token = el.tokenInput.value.trim();
    const candidates = [];
    if (manual) candidates.push(manual);
    if ((location.protocol === 'http:' || location.protocol === 'https:') && (!manual || manual !== location.origin + '/api')) {
      candidates.push(location.origin + '/api');
    }
    const out = el.settingsTestResult;
    out.hidden = false;
    out.className = 'test-result info';
    out.textContent = '연결을 확인하는 중…';
    el.settingsTestBtn.disabled = true;
    try {
      if (!candidates.length) {
        out.className = 'test-result info';
        out.innerHTML = 'API URL을 입력하면 서버에 연결을 시험해 볼 수 있어요.<br>지금은 자동 확인할 주소가 없어요.';
        return;
      }
      let last = '';
      for (const base of candidates) {
        const r = await probeHealth(base, token);
        if (!r.ok) {
          last = `${base} → ${r.error}`;
          continue;
        }
        if (r.info.auth) {
          // 이 서버는 접근 키를 확인해야 하므로 /rooms 로 키가 실제로 통하는지 확인한다
          const a = await probeAuth(base, token);
          if (!a.ok) {
            // 서버는 살아 있으니 다른 후보로 넘기지 않고 이 서버의 키 문제로 바로 안내한다
            out.className = 'test-result err';
            out.innerHTML = token
              ? `🔑 서버(<code>${esc(base)}</code>)에는 연결됐지만 방 접근 키가 맞지 않아요.<br>${esc(a.error)}<br><small>방 접근 키를 다시 확인해 주세요.</small>`
              : `🔑 서버(<code>${esc(base)}</code>)에는 연결됐어요. 아래 <b>방 접근 키</b>를 입력하고 다시 테스트해 보세요.<br>${esc(a.error)}`;
            return;
          }
          out.className = 'test-result ok';
          out.innerHTML = `✅ 연결 성공! <code>${esc(base)}</code><br>🔑 방 접근 키까지 확인됐어요. 아래 <b>저장</b>을 누르면 실서버로 연결돼요. · 서버 시각 ${esc(formatDateTime(r.info.time))}`;
          return;
        }
        out.className = 'test-result ok';
        out.innerHTML = `✅ 연결 성공! <code>${esc(base)}</code><br>접근 키가 설정되지 않아 누구나 접근할 수 있는 서버예요. · 서버 시각 ${esc(formatDateTime(r.info.time))}`;
        return;
      }
      out.className = 'test-result err';
      out.innerHTML = `❌ 연결하지 못했어요.<br>${esc(last)}<br><small>Worker 배포 주소와 네트워크를 확인해 주세요. 확인 경로: <code>/api/health</code></small>`;
    } finally {
      el.settingsTestBtn.disabled = false;
    }
  }

  async function saveSettingsFromModal() {
    const apiUrl = el.apiUrlInput.value.trim() || DEFAULT_API_URL;
    const token = el.tokenInput.value.trim();
    saveSettingsToLS({ apiUrl, token, forceLocal: false });
    const out = el.settingsTestResult;
    const res = await boot();
    if (res.mode === 'server' && res.authNeeded) {
      // 접근 키가 비었거나 틀린 경우: 모달을 열어 둔 채로 키를 고칠 수 있게 안내한다
      renderSettingsModeBox();
      out.hidden = false;
      out.className = 'test-result err';
      out.innerHTML = token
        ? '🔑 방 접근 키가 맞지 않아요. 키를 다시 확인해 주세요.'
        : '🔑 방 접근 키를 입력해 주세요. 서버 주소는 저장됐고, 키만 넣으면 바로 연결돼요.';
      try { el.tokenInput.focus(); } catch (_) { /* ignore */ }
      return;
    }
    if (res.mode !== 'server') {
      renderSettingsModeBox();
      out.hidden = false;
      out.className = 'test-result err';
      out.innerHTML = '❌ 서버에 연결하지 못했어요. 주소와 네트워크를 확인해 주세요. (지금은 로컬 체험 모드로 열려 있어요)'; 
      return;
    }
    hideModal('settingsModal');
    toast('설정을 저장하고 실서버에 연결됐어요.', 'ok');
  }

  async function useLocalFromModal() {
    const token = el.tokenInput.value.trim();
    saveSettingsToLS({ apiUrl: '', token, forceLocal: true });
    hideModal('settingsModal');
    await boot();
    toast('로컬 체험 모드로 전환했어요.', 'info');
  }

  async function resetLocalFromModal() {
    if (!window.confirm('이 브라우저에 저장된 체험용 대화·요약을 처음 샘플 상태로 되돌릴까요?')) return;
    if (S.mode !== 'local') {
      toast('실서버 모드에서는 체험 데이터를 쓰지 않아요.', 'info');
      return;
    }
    try { localStorage.removeItem(LS_LOCAL); } catch (_) { /* ignore */ }
    hideModal('settingsModal');
    await boot();
    toast('체험 데이터를 처음 상태로 되돌렸어요.', 'ok');
  }

  /* ------------------------------------------------------------------ 폴링 (실서버) */
  function startPolling() {
    stopPolling();
    S.pollTimer = setInterval(pollServer, POLL_MS);
  }

  function stopPolling() {
    if (S.pollTimer) {
      clearInterval(S.pollTimer);
      S.pollTimer = null;
    }
  }

  async function pollServer() {
    if (S.mode !== 'server' || S.pollBusy || document.hidden) return;
    S.pollBusy = true;
    try {
      const h = await probeHealth(S.apiBase, S.token, 4000);
      if (h.ok) {
        S.serverInfo = h.info;
        renderPresence();
      }
      const room = currentRoom();
      if (room && !S.authNeeded) {
        const data = await apiFetch(`/rooms/${encodeURIComponent(room.id)}/messages`, { timeout: 8000 });
        const incoming = Array.isArray(data.messages) ? data.messages : [];
        const cur = S.messagesByRoom[room.id] || [];
        const changed = incoming.length !== cur.length ||
          (incoming.length && cur.length && incoming[incoming.length - 1].id !== cur[cur.length - 1].id);
        if (changed) {
          S.messagesByRoom[room.id] = incoming;
          await prepareMessageFiles(incoming);
          if (S.currentRoomId === room.id) {
            renderMessages();
            renderRooms();
          }
        }
      }
      S.pollTick += 1;
      if (S.pollTick % 3 === 0) {
        try {
          const rd = await apiFetch('/rooms', { timeout: 8000 });
          if (Array.isArray(rd.rooms)) {
            S.rooms = rd.rooms;
            renderRooms();
            renderHeader();
          }
        } catch (_) { /* 다음 주기에 재시도 */ }
      }
    } catch (_) {
      /* 네트워크가 잠깐 끊긴 경우는 조용히 넘어가고 다음 주기에 다시 시도한다 */
    } finally {
      S.pollBusy = false;
    }
  }

  /* ------------------------------------------------------------------ 부팅 */
  function enterLocal() {
    S.mode = 'local';
    S.apiBase = '';
    S.serverInfo = null;
    S.authNeeded = false;
    S.local = loadLocal();
    S.rooms = S.local.rooms;
    S.messagesByRoom = {};
    S.summaries = {};
    for (const r of S.rooms) {
      if (!Array.isArray(S.local.messages[r.id])) S.local.messages[r.id] = [];
      if (!S.local.summaries[r.id]) S.local.summaries[r.id] = normalizeSummary(null, r.id);
    }
  }

  async function boot() {
    stopPolling();
    S.editingSummary = false;
    S.draftSummary = null;
    S.tab = 'chat';
    S.authNeeded = false;
    S.pollTick = 0;
    blobCache.clear();

    const cfg = loadSettings();
    S.token = cfg.token || '';
    const det = await detectServer(cfg);
    let serverOk = false;

    if (det.server) {
      S.mode = 'server';
      S.apiBase = det.base;
      S.serverInfo = det.info;
      S.messagesByRoom = {};
      S.summaries = {};
      if (det.info && det.info.auth && !S.token) S.authNeeded = true;
      try {
        await loadServerRooms();
        serverOk = true;
      } catch (e) {
        if (e.status === 401) {
          S.authNeeded = true;
          S.rooms = [];
          serverOk = true;
        } else {
          enterLocal();
          toast('서버에 연결하지 못해 로컬 체험 모드로 열었어요.', 'warn');
        }
      }
    } else {
      enterLocal();
      if (!cfg.forceLocal) {
        const label = normalizeApiBase(cfg.apiUrl) ? '서버' : '기본 서버';
        toast(`${label}에 연결하지 못해 로컬 체험 모드로 열었어요${det.reason ? ' (' + det.reason + ')' : ''}.`, 'warn');
      }
    }

    if (S.mode === 'server' && S.authNeeded) {
      toast(S.token
        ? '방 접근 키가 맞지 않아요. ⚙️ 설정에서 키를 다시 확인해 주세요.'
        : '이 서버는 방 접근 키가 필요해요. ⚙️ 설정에서 키만 입력하고 저장하면 바로 연결돼요.', 'warn');
    }

    const want = loadUi().lastRoomId;
    const target = S.rooms.find((r) => r.id === want) || S.rooms[0] || null;
    S.currentRoomId = target ? target.id : null;

    renderAll();
    if (target) {
      await openRoomData(target.id);
    }
    if (S.mode === 'server' && serverOk) startPolling();
    return { mode: S.mode, authNeeded: S.authNeeded, serverOk };
  }

  /* ------------------------------------------------------------------ 사이드바 (모바일) */
  function openSidebar() {
    el.sidebar.classList.add('open');
    el.sidebarOverlay.hidden = false;
  }

  function closeSidebar() {
    el.sidebar.classList.remove('open');
    el.sidebarOverlay.hidden = true;
  }

  /* ------------------------------------------------------------------ 이벤트 바인딩 */
  function bindEvents() {
    // 사이드바
    el.menuBtn.addEventListener('click', openSidebar);
    el.sidebarCloseBtn.addEventListener('click', closeSidebar);
    el.sidebarOverlay.addEventListener('click', closeSidebar);
    el.newRoomBtn.addEventListener('click', openRoomModal);

    el.roomList.addEventListener('click', (e) => {
      const item = e.target.closest('[data-room-id]');
      if (item) selectRoom(item.dataset.roomId);
    });

    // 설정
    el.settingsBtn.addEventListener('click', openSettings);
    el.settingsBtn2.addEventListener('click', openSettings);
    el.connPill.addEventListener('click', openSettings);

    // 탭
    el.tabChat.addEventListener('click', () => switchTab('chat'));
    el.tabSummary.addEventListener('click', () => switchTab('summary'));

    // 입력
    el.msgInput.addEventListener('input', () => { autoGrowInput(); updateSendState(); });
    el.msgInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        if (e.isComposing || e.keyCode === 229) return; // 한글 IME 조합 중에는 전송하지 않음
        e.preventDefault();
        sendMessage();
      }
    });
    el.msgInput.addEventListener('paste', (e) => {
      const files = e.clipboardData && e.clipboardData.files;
      if (files && files.length) {
        e.preventDefault();
        handleFiles(files);
      }
    });
    el.sendBtn.addEventListener('click', sendMessage);

    // 첨부
    el.attachBtn.addEventListener('click', () => el.fileInput.click());
    el.fileInput.addEventListener('change', () => {
      if (el.fileInput.files && el.fileInput.files.length) handleFiles(el.fileInput.files);
      el.fileInput.value = '';
    });

    // 드래그앤드롭
    let dragDepth = 0;
    el.chatPanel.addEventListener('dragenter', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth += 1;
      if (currentRoom()) el.dropOverlay.hidden = false;
    });
    el.chatPanel.addEventListener('dragover', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      try { e.dataTransfer.dropEffect = 'copy'; } catch (_) { /* ignore */ }
    });
    el.chatPanel.addEventListener('dragleave', (e) => {
      if (!hasFiles(e)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) el.dropOverlay.hidden = true;
    });
    el.chatPanel.addEventListener('drop', (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth = 0;
      el.dropOverlay.hidden = true;
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) handleFiles(e.dataTransfer.files);
    });
    window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
    window.addEventListener('drop', (e) => { if (hasFiles(e)) e.preventDefault(); });

    // 메시지 영역 클릭
    el.messages.addEventListener('click', (e) => {
      const light = e.target.closest('[data-lightbox]');
      if (light) {
        const msg = findCurrentMessage(light.dataset.lightbox);
        if (msg) openLightbox(msg);
        return;
      }
      const dl = e.target.closest('[data-download]');
      if (dl) {
        const msg = findCurrentMessage(dl.dataset.download);
        if (msg) downloadFile(msg);
        return;
      }
      const act = e.target.closest('[data-action]');
      if (act) {
        const a = act.dataset.action;
        if (a === 'new-room') openRoomModal();
        else if (a === 'open-settings') openSettings();
        return;
      }
    });

    el.messages.addEventListener('scroll', () => {
      if (isNearBottom(el.messages)) el.jumpLatest.hidden = true;
    }, { passive: true });

    // 이미지가 늦게 로드돼 높이가 늘어나도 보고 있던 맨 아래를 유지
    el.messages.addEventListener('load', (e) => {
      if (e.target && e.target.tagName === 'IMG' && S.tab === 'chat' && isNearBottom(el.messages)) {
        scrollToBottom(el.messages);
      }
    }, true);

    el.jumpLatest.addEventListener('click', () => scrollToBottom(el.messages, true));

    // 요약 탭
    el.summaryPanel.addEventListener('click', (e) => {
      const t = e.target.closest('button');
      if (!t) return;
      if (t.id === 'summaryEditBtn') { startSummaryEdit(); return; }
      if (t.id === 'summarySaveBtn') { saveSummaryEdit(); return; }
      if (t.id === 'summaryCancelBtn') { cancelSummaryEdit(); return; }
      if (t.id === 'decisionAddBtn') { addDecision(); return; }
      if (t.id === 'todoAddBtn') { addTodo(); return; }
      if (t.dataset.delDecision !== undefined) { removeDecision(Number(t.dataset.delDecision)); return; }
      if (t.dataset.delTodo !== undefined) { removeTodo(Number(t.dataset.delTodo)); return; }
    });

    el.summaryPanel.addEventListener('input', (e) => {
      if (!S.editingSummary || !S.draftSummary) return;
      const t = e.target;
      if (t.id === 'summaryInput') { S.draftSummary.summary = t.value; return; }
      if (t.classList && t.classList.contains('decision-input')) {
        const i = Number(t.dataset.decisionIndex);
        if (Number.isInteger(i)) S.draftSummary.decisions[i] = t.value;
        return;
      }
      if (t.classList && t.classList.contains('todo-input')) {
        const i = Number(t.dataset.todoIndex);
        if (Number.isInteger(i) && S.draftSummary.todos[i]) S.draftSummary.todos[i].text = t.value;
      }
    });

    el.summaryPanel.addEventListener('change', (e) => {
      const t = e.target;
      if (!t.classList || !t.classList.contains('todo-check')) return;
      const i = Number(t.dataset.todoCheck);
      if (!Number.isInteger(i)) return;
      if (S.editingSummary && S.draftSummary) {
        if (S.draftSummary.todos[i]) {
          S.draftSummary.todos[i].done = t.checked;
          renderSummary();
        }
      } else {
        toggleTodoView(i, t.checked);
      }
    });

    el.decisionInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); addDecision(); }
    });
    el.todoInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); addTodo(); }
    });

    // 새 방 모달
    el.emojiGrid.addEventListener('click', (e) => {
      const b = e.target.closest('[data-emoji]');
      if (!b) return;
      S.selectedEmoji = b.dataset.emoji;
      el.emojiCustom.value = '';
      renderEmojiGrid();
    });
    el.emojiCustom.addEventListener('input', () => {
      const v = el.emojiCustom.value.trim();
      if (v) {
        S.selectedEmoji = v.slice(0, 8);
        $$('.emoji-opt', el.emojiGrid).forEach((b) => b.classList.toggle('active', false));
      }
    });
    el.roomCreateBtn.addEventListener('click', createRoom);
    el.roomNameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); createRoom(); }
    });
    el.roomDescInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); createRoom(); }
    });

    // 설정 모달
    el.toggleTokenBtn.addEventListener('click', () => {
      const show = el.tokenInput.type === 'password';
      el.tokenInput.type = show ? 'text' : 'password';
      el.toggleTokenBtn.textContent = show ? '숨기기' : '보기';
    });
    el.settingsTestBtn.addEventListener('click', testConnectionFromModal);
    el.settingsSaveBtn.addEventListener('click', saveSettingsFromModal);
    el.settingsUseLocalBtn.addEventListener('click', useLocalFromModal);
    el.resetLocalBtn.addEventListener('click', resetLocalFromModal);

    // 라이트박스
    el.lightboxCloseBtn.addEventListener('click', closeLightbox);
    el.lightboxDlBtn.addEventListener('click', () => {
      if (!S.lightboxMsgId) return;
      const msg = findCurrentMessage(S.lightboxMsgId);
      if (msg) downloadFile(msg);
    });

    // 문서 전역: 멘션 칩, 닫기, ESC
    document.addEventListener('click', (e) => {
      const men = e.target.closest('[data-mention]');
      if (men && !men.disabled) {
        insertMention(men.dataset.mention);
        return;
      }
      const closer = e.target.closest('[data-close]');
      if (closer) {
        hideModal(closer.dataset.close);
        return;
      }
      if (e.target.closest('[data-close-lightbox]')) {
        closeLightbox();
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (!el.lightbox.hidden) { closeLightbox(); return; }
      if (!el.settingsModal.hidden) { hideModal('settingsModal'); return; }
      if (!el.roomModal.hidden) { hideModal('roomModal'); return; }
      if (el.sidebar.classList.contains('open')) closeSidebar();
    });
  }

  /* ------------------------------------------------------------------ 시작 */
  async function init() {
    collectEls();
    bindEvents();
    updateSendState();
    try {
      await boot();
    } catch (e) {
      console.error(e);
      try { enterLocal(); renderAll(); } catch (_) { /* ignore */ }
      toast('초기화 중 문제가 있었어요. 새로고침해 주세요.', 'err');
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
