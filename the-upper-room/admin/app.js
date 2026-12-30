/* 마가의 다락방 · 운영 어드민 (HTML + Vanilla JS + Chart.js + Supabase JS)
   · 프론트엔드에는 publishable 키만 사용한다 (config.js). 모든 조회/수정은 서버 RPC·RLS( is_admin() )가 검사한다.
   · 4개 탭: 통계·대시보드 / 신고·차단 처리 / 사용자 관리 / 콘텐츠·금칙어 */
(() => {
  'use strict';

  const CFG = window.ADMIN_CONFIG || {};
  const root = document.documentElement;

  if (!window.supabase || !CFG.SUPABASE_URL || !CFG.SUPABASE_PUBLISHABLE_KEY) {
    document.body.innerHTML = '<div style="padding:40px;text-align:center;font-family:sans-serif">설정(config.js) 또는 라이브러리를 불러오지 못했어요. 새로고침 해 주세요.</div>';
    return;
  }

  const sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  });

  // ───────────────────────── 상수
  const REASONS = {
    spam_ad: ['광고 · 스팸 · 외부 링크', 'butter'],
    other_religion: ['타종교 포교 · 이단 · 교리 왜곡', 'lavender'],
    politics_hate: ['정치 · 분쟁 · 혐오 표현', 'sky'],
    abuse: ['욕설 · 비방 · 불쾌한 내용', 'coral'],
    nsfw_illegal: ['음란 · 불법 · 사기 의심', 'coral'],
    privacy: ['개인정보 노출', 'sage'],
    other: ['기타 (직접 입력)', 'outline'],
  };
  const POST_CATS = { word: ['말씀', 'butter'], praise: ['찬양', 'sky'], daily: ['일상', 'sage'], thanks: ['감사', 'lavender'], testimony: ['간증', 'lavender'] };
  const PRAYER_CATS = { health: '건강', family: '가족', career: '진로·직장', faith: '신앙' };
  const PRAYER_CAT_COLORS = { health: '#BFD8C3', family: '#F2CF7A', career: '#BFD6EE', faith: '#D3CBF0' };
  const TARGET_LABEL = { post: '게시글', prayer: '기도제목', profile: '프로필', recommendation: '추천' };
  const STATUS_LABEL = { open: ['대기', 'coral'], actioned: ['처리완료', 'sage'], dismissed: ['기각', 'outline'] };
  const ACTION_LABEL = { hide: '숨김', delete: '삭제', dismiss: '기각' };
  const ROLE_LABEL = { member: '일반 회원', moderator: '운영자(moderator)', admin: '관리자(admin)' };
  const D7_TEXT = '가입일(D+7)에 다시 활동한 비율 · 가입 7일 이상 지난 사용자 기준 (KST)';

  const ERR_KO = {
    report_not_found: '신고를 찾을 수 없어요.',
    report_not_open: '이미 처리된 신고예요.',
    cannot_hide_target: '이 대상은 숨김 처리할 수 없어요.',
    cannot_delete_target: '이 대상은 삭제할 수 없어요.',
    cannot_suspend_on_dismiss: '기각할 때는 이용제한을 함께 할 수 없어요.',
    cannot_suspend_self: '자기 자신은 이용제한할 수 없어요.',
    cannot_suspend_admin: '관리자 계정은 이용제한할 수 없어요.',
    target_author_not_found: '대상 작성자를 찾을 수 없어요.',
    cannot_change_self_role: '자기 자신의 권한은 바꿀 수 없어요.',
    cannot_change_seed_role: '시드·테스트 계정은 권한을 바꿀 수 없어요.',
    user_not_found: '사용자를 찾을 수 없어요.',
    content_not_found: '콘텐츠를 찾을 수 없어요.',
    invalid_role: '잘못된 권한이에요.',
    invalid_filter: '잘못된 필터예요.',
    invalid_status: '잘못된 상태예요.',
  };

  // ───────────────────────── 상태
  const state = {
    user: null,
    profile: null,
    tab: 'dashboard',
    excludeSeed: localStorage.getItem('ur_admin_exclude_seed') !== '0', // 기본 ON (시드 제외)
    signupRange: 30,
    dash: null,
    charts: {},
    reports: { status: 'open', reason: 'all', data: null, loading: false },
    users: { query: '', limit: 50, offset: 0, rows: [], total: 0, loading: false },
    content: { sub: 'content', filter: 'all', query: '', limit: 40, offset: 0, rows: [], total: 0, loading: false },
    banned: { rows: [], loading: false },
    openBadge: null,
    pollTimer: null,
    realtimeChannel: null,
    userSearchTimer: null,
    contentSearchTimer: null,
    dashLoading: false,
  };

  // ───────────────────────── DOM helpers
  const $ = (sel, el = document) => el.querySelector(sel);
  const $$ = (sel, el = document) => Array.from(el.querySelectorAll(sel));
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (n) => (n == null ? '—' : Number(n).toLocaleString('ko-KR'));
  const pct = (r) => (r == null ? '—' : (Math.round(r * 1000) / 10) + '%');
  const badge = (text, tone = '') => `<span class="badge ${tone}">${esc(text)}</span>`;

  function fmtDate(iso) {
    if (!iso) return '—';
    try {
      const p = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(iso));
      const g = (t) => (p.find((x) => x.type === t) || {}).value;
      return `${g('year')}.${g('month')}.${g('day')}`;
    } catch { return '—'; }
  }
  function fmtDateTime(iso) {
    if (!iso) return '—';
    try {
      const p = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(iso));
      const g = (t) => (p.find((x) => x.type === t) || {}).value;
      return `${g('month')}.${g('day')} ${g('hour')}:${g('minute')}`;
    } catch { return '—'; }
  }
  function fmtFull(iso) {
    if (!iso) return '—';
    try {
      const p = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(iso));
      const g = (t) => (p.find((x) => x.type === t) || {}).value;
      return `${g('year')}.${g('month')}.${g('day')} ${g('hour')}:${g('minute')}`;
    } catch { return '—'; }
  }
  function timeAgo(iso) {
    if (!iso) return '—';
    const s = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
    if (s < 60) return '방금 전';
    const m = Math.floor(s / 60); if (m < 60) return `${m}분 전`;
    const h = Math.floor(m / 60); if (h < 24) return `${h}시간 전`;
    const d = Math.floor(h / 24); if (d < 8) return `${d}일 전`;
    return fmtDate(iso);
  }
  const dayShort = (d) => String(d || '').slice(5).replace('-', '/');

  // ───────────────────────── 토스트 · 모달
  function toast(message, type = '') {
    const host = $('#toast-root');
    if (!host) return;
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = message;
    host.appendChild(el);
    setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity .25s'; setTimeout(() => el.remove(), 280); }, 3400);
  }

  function closeModal() { const r = $('#modal-root'); r.innerHTML = ''; }
  function openModal({ title, subtitle = '', bodyHTML = '', confirmText = '확인', confirmClass = 'primary', cancelText = '취소', onConfirm, onCancel, showCancel = true }) {
    const host = $('#modal-root');
    host.innerHTML = `
      <div class="modal-backdrop" data-modal-backdrop>
        <div class="modal" role="dialog" aria-modal="true" aria-label="${esc(title)}">
          <h3>${esc(title)}</h3>
          ${subtitle ? `<p class="modal-sub">${esc(subtitle)}</p>` : ''}
          ${bodyHTML}
          <div class="modal-actions">
            ${showCancel ? `<button type="button" class="btn ghost" data-modal-cancel>${esc(cancelText)}</button>` : ''}
            <button type="button" class="btn ${confirmClass}" data-modal-confirm>${esc(confirmText)}</button>
          </div>
        </div>
      </div>`;
    const backdrop = $('[data-modal-backdrop]', host);
    const confirmBtn = $('[data-modal-confirm]', host);
    const cancelBtn = $('[data-modal-cancel]', host);
    const close = () => { closeModal(); if (onCancel) onCancel(); };
    cancelBtn && cancelBtn.addEventListener('click', close);
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });
    confirmBtn.addEventListener('click', async () => {
      if (!onConfirm) { closeModal(); return; }
      confirmBtn.disabled = true;
      try { await onConfirm(); } finally { if (confirmBtn.isConnected) confirmBtn.disabled = false; }
    });
    return host;
  }

  // ───────────────────────── RPC · 에러
  async function forceLogout(message) {
    try { await sb.auth.signOut(); } catch { /* ignore */ }
    cleanupSession();
    showLogin(message || '');
  }
  function errKo(err) {
    const msg = String((err && err.message) || err || '');
    if (msg.includes('금칙어')) return msg;
    for (const k of Object.keys(ERR_KO)) if (msg.includes(k)) return ERR_KO[k];
    if (err && err.code === '23505') return '이미 같은 패턴이 있어요.';
    if (err && err.code === '23514') return '입력값이 허용 범위를 벗어났어요.';
    if (err && err.code === '42501') return '관리자 권한이 없습니다.';
    return msg || '요청을 처리하지 못했어요.';
  }
  async function rpc(fn, params = {}) {
    const { data, error } = await sb.rpc(fn, params);
    if (error) {
      if (error.code === '42501' || /forbidden|admin_only|not authenticated/i.test(error.message || '')) {
        await forceLogout('관리자 권한이 없습니다.');
      }
      const e = new Error(error.message || 'rpc error'); e.code = error.code; e.raw = error;
      throw e;
    }
    return data;
  }

  // ───────────────────────── 로그인
  function showLogin(message = '') {
    $('#app-view').classList.add('hidden');
    $('#login-view').classList.remove('hidden');
    const err = $('#login-error');
    if (message) { err.textContent = message; err.classList.remove('hidden'); } else { err.textContent = ''; err.classList.add('hidden'); }
  }
  function showLoginError(message) { const err = $('#login-error'); err.textContent = message; err.classList.remove('hidden'); }
  function mapLoginError(err) {
    const m = String((err && err.message) || '');
    if (/Invalid login credentials/i.test(m)) return '이메일 또는 비밀번호가 올바르지 않아요.';
    if (/Email not confirmed/i.test(m)) return '이메일 확인이 아직 안 된 계정이에요.';
    if (/rate limit|too many/i.test(m)) return '시도가 너무 많아요. 잠시 뒤 다시 시도해 주세요.';
    return m || '로그인하지 못했어요.';
  }

  async function handleSession(session) {
    if (!session || !session.user) { showLogin(); return; }
    // profiles.role === 'admin' (moderator 도 서버 is_admin 규칙상 허용) 확인
    const { data: profile, error } = await sb.from('profiles').select('id,name,role').eq('id', session.user.id).maybeSingle();
    if (error) { showLogin('프로필을 확인하지 못했어요: ' + error.message); return; }
    if (!profile || !['admin', 'moderator'].includes(profile.role)) {
      await sb.auth.signOut();
      showLogin('관리자 권한이 없습니다.');
      return;
    }
    state.user = session.user;
    state.profile = profile;
    enterApp();
  }

  function enterApp() {
    $('#login-view').classList.add('hidden');
    $('#app-view').classList.remove('hidden');
    $('#me-name').textContent = state.profile.name || '(이름 없음)';
    $('#me-email').textContent = `${state.user.email || ''} · ${ROLE_LABEL[state.profile.role] || state.profile.role}`;
    $('#seed-toggle').checked = state.excludeSeed;
    switchTab(state.tab || 'dashboard');
    initReportWatch();
  }

  function cleanupSession() {
    if (state.pollTimer) { clearInterval(state.pollTimer); state.pollTimer = null; }
    if (state.realtimeChannel) { try { sb.removeChannel(state.realtimeChannel); } catch { /* ignore */ } state.realtimeChannel = null; }
    Object.keys(state.charts).forEach((k) => { try { state.charts[k].destroy(); } catch { /* ignore */ } delete state.charts[k]; });
    state.user = null; state.profile = null; state.dash = null; state.openBadge = null;
    state.reports.data = null; state.users.rows = []; state.users.total = 0; state.content.rows = []; state.content.total = 0; state.banned.rows = [];
    $('#nav-report-badge').classList.add('hidden');
    $('#nav-report-badge-m').classList.add('hidden');
    closeModal();
  }

  async function boot() {
    bindStaticEvents();
    sb.auth.onAuthStateChange((event, session) => {
      setTimeout(() => {
        if (event === 'SIGNED_OUT') { if (state.user) { cleanupSession(); showLogin(); } }
        else if ((event === 'SIGNED_IN' || event === 'INITIAL_SESSION') && session && !state.user) { handleSession(session); }
      }, 0);
    });
    const { data } = await sb.auth.getSession();
    if (data && data.session) { await handleSession(data.session); } else { showLogin(); }
  }

  // ───────────────────────── 탭 전환
  function switchTab(tab) {
    state.tab = tab;
    $$('.tab-panel').forEach((p) => p.classList.toggle('hidden', p.dataset.panel !== tab));
    $$('.nav-item, .bn-item').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    if (tab === 'dashboard') loadDashboard();
    else if (tab === 'reports') loadReports();
    else if (tab === 'users') loadUsers(true);
    else if (tab === 'content') {
      if (state.content.sub === 'content') loadContent(true);
      else loadBanned();
    }
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  // ═════════════════════════ 대시보드
  async function loadDashboard() {
    if (state.dashLoading) return;
    state.dashLoading = true;
    const errEl = $('#dash-error'); errEl.classList.add('hidden');
    $('#dash-updated').textContent = '불러오는 중…';
    try {
      const data = await rpc('admin_stats', { p_include_seed: !state.excludeSeed });
      state.dash = data;
      renderDashboard(data);
    } catch (e) {
      $('#dash-updated').textContent = '불러오지 못했어요';
      errEl.textContent = errKo(e);
      errEl.innerHTML += ' <button type="button" class="btn ghost small" id="dash-retry">다시 시도</button>';
      const rb = $('#dash-retry'); if (rb) rb.addEventListener('click', loadDashboard);
    } finally {
      state.dashLoading = false;
    }
  }

  function setKpi(id, value, sub) {
    const el = $(id); if (!el) return;
    el.classList.remove('skeleton');
    $('.kpi-value', el).textContent = value;
    $('.kpi-sub', el).innerHTML = sub || '&nbsp;';
  }

  function chartColors() {
    return { ink: '#1F1E1C', muted: '#8D877D', grid: '#EDE8DE', butter: '#F2CF7A', sage: '#BFD8C3', sky: '#BFD6EE', lavender: '#D3CBF0', coral: '#EE8A76' };
  }
  function destroyChart(key) { if (state.charts[key]) { try { state.charts[key].destroy(); } catch { /* ignore */ } delete state.charts[key]; } }
  function baseChartOptions() {
    const c = chartColors();
    return {
      responsive: true, maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: true, position: 'bottom', labels: { boxWidth: 9, boxHeight: 9, usePointStyle: true, pointStyle: 'circle', color: c.muted, font: { size: 11, family: 'Pretendard Variable' } } },
        tooltip: { backgroundColor: '#1F1E1C', padding: 10, cornerRadius: 8, titleFont: { size: 12 }, bodyFont: { size: 12 } },
      },
      scales: {
        x: { grid: { display: false }, ticks: { color: c.muted, font: { size: 10.5 }, maxRotation: 0, autoSkipPadding: 12 } },
        y: { beginAtZero: true, grid: { color: c.grid }, ticks: { color: c.muted, font: { size: 10.5 }, precision: 0 }, border: { display: false } },
      },
    };
  }

  function renderDashboard(d) {
    $('#dash-updated').textContent = `업데이트 ${fmtDateTime(d.generated_at)} (KST) · 오늘 ${d.today} · ${d.include_seed ? '시드 포함' : '시드 제외'}`;

    // KPI
    setKpi('#kpi-today', num(d.users.today), `어제 ${num(d.users.yesterday)} · 최근 7일 ${num(d.users.last_7d)}`);
    $('#kpi-today').classList.add('today');
    setKpi('#kpi-total', num(d.users.total), d.include_seed ? `시드 ${num(d.seed.total)}명 포함` : `시드 ${num(d.seed.total)}명 제외`);
    setKpi('#kpi-active', num(d.users.active_today), `최근 7일(WAU) ${num(d.users.active_7d)} · 30일 ${num(d.users.active_30d)}`);
    setKpi('#kpi-reports', num(d.reports.open), `24시간 초과 ${num(d.reports.open_over_24h)} · 처리완료 ${num(d.reports.actioned)}`);
    $('#kpi-reports').classList.toggle('alert', d.reports.open > 0);

    // 배지 (report open)
    updateBadge(d.reports.open);

    // 리텐션
    const ret = d.retention;
    $('#ret-d7').textContent = pct(ret.d7_rate);
    $('#ret-d7-note').textContent = ret.d7_eligible > 0
      ? `대상 ${num(ret.d7_eligible)}명 중 ${num(ret.d7_retained)}명 · ${D7_TEXT}`
      : '아직 D+7을 지난 가입 코호트가 없어요 (가입 7일 이상 경과 0명). 대신 재방문율을 봐요.';
    $('#ret-return').textContent = pct(ret.returning_rate);
    $('#ret-return-note').textContent = `가입 다음 날 이후에도 다시 활동한 비율 · ${num(ret.returning_eligible)}명 중 ${num(ret.returning_active)}명 (D+7 전 대체 지표)`;

    // 중보 퍼널
    const f = d.prayers.funnel;
    const maxF = Math.max(1, f.request, f.interceded, f.answered);
    const steps = [
      { label: '1. 기도 부탁', value: f.request, rate: '', color: 'var(--butter)' },
      { label: '2. 중보기도', value: f.interceded, rate: `전환 ${pct(f.request_to_interceded)}`, color: 'var(--sage)' },
      { label: '3. 감사 고백', value: f.answered, rate: `전환 ${pct(f.interceded_to_answered)}`, color: 'var(--sky)' },
    ];
    $('#prayer-funnel').innerHTML = steps.map((s) => `
      <div class="funnel-step">
        <div class="funnel-top"><span>${s.label}</span><span class="rate">${s.rate}</span></div>
        <div style="display:flex;align-items:center;gap:8px">
          <div class="funnel-bar" style="flex:1"><span style="width:${Math.max(s.value ? 4 : 0, Math.round((s.value / maxF) * 100))}%;background:${s.color}"></span></div>
          <strong style="min-width:34px;text-align:right;font-variant-numeric:tabular-nums">${num(s.value)}</strong>
        </div>
      </div>`).join('') + `<p class="muted small" style="margin-top:2px">전체 기도 ${num(d.prayers.total)} · 중보 참여 ${num(d.prayers.intercession_total)}회 · 요청→응답 ${pct(f.request_to_answered)} · 진행 중 ${num(d.prayers.active)}</p>`;

    // 차트: 가입 추이
    renderSignupChart(d);
    // 차트: 일별 활동
    renderActivityChart(d);
    // 도넛: 글 카테고리
    renderPostCatChart(d);
    // 도넛: 반응
    renderReactionChart(d);
    // 기도 카테고리
    renderPrayerCategories(d);

    // 기능별 활동
    const featureItems = [
      { label: '게시글', value: d.posts.total, sub: `공유 <b>${num(d.posts.shared)}</b> · 나만 <b>${num(d.posts.private)}</b> · 숨김 <b>${num(d.posts.hidden)}</b> · 7일 <b>${num(d.posts.last_7d)}</b>` },
      { label: '반응', value: d.reactions.total, sub: `아멘 <b>${num(d.reactions.by_kind.amen)}</b> · 은혜 <b>${num(d.reactions.by_kind.grace)}</b> · 평안 <b>${num(d.reactions.by_kind.peace)}</b>` + ((d.reactions.by_kind.pray + d.reactions.by_kind.with) ? ` · 구 반응 <b>${num(d.reactions.by_kind.pray + d.reactions.by_kind.with)}</b>` : '') },
      { label: '기도제목', value: d.prayers.total, sub: `진행 중 <b>${num(d.prayers.active)}</b> · 감사 고백 <b>${num(d.prayers.answered)}</b> · 긴급 <b>${num(d.prayers.urgent)}</b> · 7일 <b>${num(d.prayers.last_7d)}</b>` },
      { label: '성경 읽기 체크', value: d.reading.checks_total, sub: `오늘 <b>${num(d.reading.checks_today)}</b> · 7일 <b>${num(d.reading.checks_7d)}</b> · 오늘 읽은 사람 <b>${num(d.reading.readers_today)}</b>` },
      { label: '말씀카드', value: d.word_cards.total, sub: `최근 7일 <b>${num(d.word_cards.last_7d)}</b>` },
      { label: '모임(말씀·릴레이)', value: d.mates.groups_total, sub: `말씀 <b>${num(d.mates.groups_word)}</b> · 릴레이 <b>${num(d.mates.groups_relay)}</b> · 멤버 <b>${num(d.mates.group_members)}</b> · 활동 체크 7일 <b>${num(d.mates.checks_7d)}</b>` },
      { label: '말씀 나눔 · 이웃', value: d.mates.verse_tags, sub: `서로 이웃(팔로우) <b>${num(d.mates.follows)}</b> · 오늘 모임 체크 <b>${num(d.mates.checks_today)}</b>` },
      { label: '말씀 달력 체크', value: d.calendar.today, sub: `오늘 <b>${num(d.calendar.today)}</b> · 7일 <b>${num(d.calendar.last_7d)}</b>` },
      { label: '검토 플래그', value: d.flags.total, sub: `최근 7일 <b>${num(d.flags.last_7d)}</b> · 금칙어(flag) 자동 기록` },
      { label: '숨김 콘텐츠', value: (d.hidden.posts || 0) + (d.hidden.prayers || 0), sub: `글 <b>${num(d.hidden.posts)}</b> · 기도 <b>${num(d.hidden.prayers)}</b>` },
      { label: '오늘 읽은 사람', value: d.reading.readers_today, sub: `7일 읽은 사람 <b>${num(d.reading.readers_7d)}</b>` },
      { label: '진행 중 기도(중보)', value: d.prayers.prayers_with_intercession, sub: `중보 참여 누적 <b>${num(d.prayers.intercession_total)}</b>회` },
    ];
    $('#feature-grid').innerHTML = featureItems.map((it) => `
      <div class="feature-item"><span class="fi-label">${it.label}</span><span class="fi-value">${num(it.value)}</span><span class="fi-sub">${it.sub}</span></div>`).join('');
  }

  function renderSignupChart(d) {
    const c = chartColors();
    const series = (d.signup_series || []).slice(-state.signupRange);
    const labels = series.map((x) => dayShort(x.day));
    const ctx = $('#chart-signups'); if (!ctx) return;
    destroyChart('signups');
    const opts = baseChartOptions();
    opts.scales.y.title = { display: false };
    opts.scales.y1 = { position: 'right', beginAtZero: true, grid: { drawOnChartArea: false }, ticks: { color: c.muted, font: { size: 10.5 }, precision: 0 }, border: { display: false } };
    state.charts.signups = new Chart(ctx, {
      type: 'bar',
      data: {
        labels,
        datasets: [
          { label: '신규 가입', data: series.map((x) => x.signups), backgroundColor: c.butter, borderRadius: 6, maxBarThickness: 22, yAxisID: 'y' },
          { type: 'line', label: '누적 가입', data: series.map((x) => x.cumulative), borderColor: c.ink, backgroundColor: c.ink, borderWidth: 2, pointRadius: 0, tension: .35, yAxisID: 'y1' },
        ],
      },
      options: opts,
    });
  }
  function renderActivityChart(d) {
    const c = chartColors();
    const series = (d.activity_series || []).slice(-14);
    const labels = series.map((x) => dayShort(x.day));
    const ctx = $('#chart-activity'); if (!ctx) return;
    destroyChart('activity');
    const opts = baseChartOptions();
    opts.scales.y1 = { position: 'right', beginAtZero: true, grid: { drawOnChartArea: false }, ticks: { color: c.muted, font: { size: 10.5 }, precision: 0 }, border: { display: false } };
    state.charts.activity = new Chart(ctx, {
      type: 'bar',
      data: {
        labels,
        datasets: [
          { label: '글', data: series.map((x) => x.posts), backgroundColor: c.sky, borderRadius: 4, maxBarThickness: 12, yAxisID: 'y' },
          { label: '기도', data: series.map((x) => x.prayers), backgroundColor: c.sage, borderRadius: 4, maxBarThickness: 12, yAxisID: 'y' },
          { label: '반응', data: series.map((x) => x.reactions), backgroundColor: c.butter, borderRadius: 4, maxBarThickness: 12, yAxisID: 'y' },
          { label: '성경읽기', data: series.map((x) => x.reading), backgroundColor: c.lavender, borderRadius: 4, maxBarThickness: 12, yAxisID: 'y' },
          { type: 'line', label: '활성 사용자', data: series.map((x) => x.active), borderColor: c.ink, backgroundColor: c.ink, borderWidth: 2, pointRadius: 0, tension: .35, yAxisID: 'y1' },
        ],
      },
      options: opts,
    });
  }
  function renderPostCatChart(d) {
    const c = chartColors();
    const order = ['word', 'praise', 'daily', 'thanks', 'testimony'];
    const labels = order.map((k) => POST_CATS[k][0]);
    const colors = [c.butter, c.sky, c.sage, c.lavender, c.coral];
    const values = order.map((k) => d.posts.by_category[k] || 0);
    const ctx = $('#chart-postcat'); if (!ctx) return;
    destroyChart('postcat');
    const opts = baseChartOptions(); delete opts.scales;
    opts.plugins.legend.display = false;
    state.charts.postcat = new Chart(ctx, {
      type: 'doughnut',
      data: { labels, datasets: [{ data: values, backgroundColor: colors, borderColor: '#fff', borderWidth: 2, hoverOffset: 4 }] },
      options: { ...opts, cutout: '64%' },
    });
    const total = values.reduce((a, b) => a + b, 0);
    $('#postcat-legend').innerHTML = order.map((k, i) => `
      <div class="legend-row"><span class="legend-dot" style="background:${colors[i]}"></span><span class="lg-label">${labels[i]}</span><span class="lg-val">${num(values[i])}<span class="lg-sub"> · ${total ? Math.round(values[i] / total * 100) : 0}%</span></span></div>`).join('');
  }
  function renderReactionChart(d) {
    const c = chartColors();
    const order = [['amen', '아멘'], ['grace', '은혜'], ['peace', '평안'], ['pray', '기도(구)'], ['with', '함께(구)']];
    const colors = [c.butter, c.sage, c.sky, '#DCD5C8', c.lavender];
    const values = order.map(([k]) => d.reactions.by_kind[k] || 0);
    const ctx = $('#chart-reactions'); if (!ctx) return;
    destroyChart('reaction');
    const opts = baseChartOptions(); delete opts.scales;
    opts.plugins.legend.display = false;
    state.charts.reaction = new Chart(ctx, {
      type: 'doughnut',
      data: { labels: order.map(([, l]) => l), datasets: [{ data: values, backgroundColor: colors, borderColor: '#fff', borderWidth: 2, hoverOffset: 4 }] },
      options: { ...opts, cutout: '64%' },
    });
    const total = values.reduce((a, b) => a + b, 0);
    $('#reaction-legend').innerHTML = order.map(([k, l], i) => `
      <div class="legend-row"><span class="legend-dot" style="background:${colors[i]}"></span><span class="lg-label">${l}</span><span class="lg-val">${num(values[i])}<span class="lg-sub"> · ${total ? Math.round(values[i] / total * 100) : 0}%</span></span></div>`).join('');
  }
  function renderPrayerCategories(d) {
    const cat = d.prayers.by_category;
    const keys = ['health', 'family', 'career', 'faith'];
    const max = Math.max(1, ...keys.map((k) => cat[k] || 0));
    $('#prayer-cats').innerHTML = keys.map((k) => `
      <div class="hbar-row"><span>${PRAYER_CATS[k]}</span>
        <div class="hbar-track"><div class="hbar-fill" style="width:${Math.max(cat[k] ? 4 : 0, Math.round((cat[k] || 0) / max * 100))}%;background:${PRAYER_CAT_COLORS[k]}"></div></div>
        <span class="num">${num(cat[k] || 0)}</span></div>`).join('');
    $('#prayer-mini').innerHTML = [
      ['긴급 기도', d.prayers.urgent], ['감사 고백(응답)', d.prayers.answered],
      ['진행 중', d.prayers.active], ['중보 참여', d.prayers.intercession_total],
    ].map(([l, v]) => `<div class="mini-stat"><span>${l}</span><strong>${num(v)}</strong></div>`).join('');
  }

  // ═════════════════════════ 신고·차단
  async function loadReports() {
    if (state.reports.loading) return;
    state.reports.loading = true;
    const errEl = $('#reports-error'); errEl.classList.add('hidden');
    if (!state.reports.data) $('#report-list').innerHTML = '<div class="loading"><span class="spinner"></span>신고 목록을 불러오는 중…</div>';
    try {
      const data = await rpc('admin_list_reports', {
        p_status: state.reports.status,
        p_reason: state.reports.reason === 'all' ? null : state.reports.reason,
        p_limit: 100,
      });
      state.reports.data = data;
      renderReports();
    } catch (e) {
      errEl.textContent = errKo(e); errEl.classList.remove('hidden');
    } finally {
      state.reports.loading = false;
    }
  }

  function updateBadge(open) {
    if (open == null) return;
    [['#nav-report-badge'], ['#nav-report-badge-m']].forEach(([sel]) => {
      const el = $(sel); if (!el) return;
      el.textContent = open > 99 ? '99+' : String(open);
      el.classList.toggle('hidden', !(open > 0));
    });
  }

  function renderReports() {
    const data = state.reports.data; if (!data) return;
    const cts = data.counts || {};
    $('#cnt-open').textContent = num(cts.open || 0);
    $('#cnt-actioned').textContent = num(cts.actioned || 0);
    $('#cnt-dismissed').textContent = num(cts.dismissed || 0);
    $('#cnt-all').textContent = num(cts.all || 0);
    updateBadge(cts.open || 0);
    const list = $('#report-list');
    const rows = data.rows || [];
    if (!rows.length) {
      list.innerHTML = `<div class="empty"><strong>${state.reports.status === 'open' ? '처리할 신고가 없어요' : '해당하는 신고가 없어요'}</strong>${state.reports.status === 'open' ? '새 신고가 들어오면 여기에 바로 표시돼요.' : '다른 상태·사유 필터를 골라 보세요.'}</div>`;
      return;
    }
    list.innerHTML = rows.map(renderReportCard).join('');
  }

  function reasonBadge(cat) {
    const [label, tone] = REASONS[cat] || REASONS.other;
    return badge(label, tone);
  }
  function targetBadge(target) { return badge(TARGET_LABEL[target] || target, 'ink'); }
  function statusBadge(status) { const [l, t] = STATUS_LABEL[status] || [status, '']; return badge(l, t); }

  function renderTargetBox(rep) {
    const t = rep.target_data;
    if (!rep.target_exists || !t) return '<div class="target-missing">원본이 이미 삭제됐거나 찾을 수 없어요.</div>';
    const authorBits = `${esc(t.author_name || t.name || '(이름 없음)')} ${t.author_email ? `<span>· ${esc(t.author_email)}</span>` : ''}`;
    const seed = t.is_seed ? ' ' + badge('시드', 'outline') : '';
    const meta = `<div class="target-meta">${targetBadge(rep.target)} <span>${authorBits}</span>${seed} <span>· ${fmtFull(t.created_at)}</span></div>`;
    if (rep.target === 'post') {
      const cat = POST_CATS[t.category] || [t.category, ''];
      return `<div class="target-box">${meta}
        <div class="cc-head" style="margin-top:2px">${badge(cat[0], cat[1])} ${badge(t.visibility === 'shared' ? '공유' : '나만 보기', t.visibility === 'shared' ? 'sage' : 'outline')} ${t.is_hidden_by_admin ? badge('숨김됨', 'coral') : ''}</div>
        ${t.title ? `<div class="target-title">${esc(t.title)}</div>` : ''}
        ${t.ref ? `<div class="cc-ref">${esc(t.ref)}</div>` : ''}
        ${t.quote ? `<div class="cc-ref">“${esc(t.quote)}”</div>` : ''}
        <div class="target-body">${esc(t.body || '(본문 없음)')}</div>
      </div>`;
    }
    if (rep.target === 'prayer') {
      return `<div class="target-box">${meta}
        <div class="cc-head" style="margin-top:2px">${badge(PRAYER_CATS[t.category] || t.category, 'butter')} ${t.urgent ? badge('긴급', 'coral') : ''} ${t.is_anonymous ? badge('익명', 'outline') : badge('실명', 'outline')} ${t.answered_at ? badge('감사 고백', 'lavender') : badge('진행 중', 'sage')} ${t.is_hidden_by_admin ? badge('숨김됨', 'coral') : ''}</div>
        <div class="target-title">${esc(t.title)}</div>
        <div class="target-body">${esc(t.story || '(내용 없음)')}</div>
        ${t.gratitude ? `<div class="rep-resolution"><b>감사 고백</b> · ${esc(t.gratitude)}</div>` : ''}
      </div>`;
    }
    if (rep.target === 'profile') {
      return `<div class="target-box">${meta}
        <div class="target-title">${esc(t.name)} ${t.is_seed ? badge('시드', 'outline') : ''} ${badge(ROLE_LABEL[t.role] || t.role, t.role === 'admin' ? 'ink' : 'outline')} ${t.suspended_until && new Date(t.suspended_until) > new Date() ? badge('이용제한 중', 'coral') : ''}</div>
        <div class="cc-ref">${esc(t.email || '')} · 가입 ${fmtDate(t.created_at)}</div>
        ${t.suspended_reason ? `<div class="rep-resolution"><b>이용제한 사유</b> · ${esc(t.suspended_reason)}</div>` : ''}
      </div>`;
    }
    if (rep.target === 'recommendation') {
      return `<div class="target-box">${meta}
        <div class="target-title">${t.kind === 'verse' ? '말씀 구절 추천' : '찬양 추천'} · ${esc(t.ref || '')}</div>
        <div class="target-body">${esc(t.text || '')}</div>
      </div>`;
    }
    return '';
  }

  function renderReportCard(rep) {
    const overdue = rep.status === 'open' && rep.sla_overdue;
    const ageTxt = rep.status === 'open' ? (overdue ? `⚠ 24시간 초과 · ${timeAgo(rep.created_at)}` : timeAgo(rep.created_at)) : timeAgo(rep.created_at);
    const open = rep.status === 'open';
    const actions = open ? `
      <div class="rep-actions">
        ${rep.target === 'post' || rep.target === 'prayer' ? `<button type="button" class="btn soft-butter small" data-rep-action="hide" data-report-id="${esc(rep.id)}">숨김</button>` : ''}
        ${rep.target !== 'profile' ? `<button type="button" class="btn danger-soft small" data-rep-action="delete" data-report-id="${esc(rep.id)}">삭제</button>` : ''}
        <button type="button" class="btn ghost small" data-rep-action="dismiss" data-report-id="${esc(rep.id)}">기각</button>
        <span class="spacer"></span>
        ${rep.same_open > 1 ? `<span class="muted small">같은 대상 대기 신고 ${rep.same_open}건</span>` : ''}
      </div>` : `
      <div class="rep-resolution">
        <b>${esc(ACTION_LABEL[rep.resolution_action] || rep.resolution_action || '처리')}</b> · ${esc(rep.handled_by_name || '관리자')} · ${fmtFull(rep.handled_at)}
        ${rep.resolution_note ? ` · 메모: ${esc(rep.resolution_note)}` : ''}
      </div>`;
    return `
      <article class="card report-card ${overdue ? 'overdue' : ''} ${open ? '' : 'handled'}" data-report-card="${esc(rep.id)}">
        <div class="rep-head">
          ${targetBadge(rep.target)}
          ${reasonBadge(rep.reason_category)}
          ${statusBadge(rep.status)}
          ${rep.same_open > 1 && open ? badge(`동일 대상 ${rep.same_open}건`, 'outline') : ''}
          <span class="age ${overdue ? 'overdue' : ''}">${ageTxt}</span>
        </div>
        <p class="rep-reason">${esc(rep.reason || '(사유 없음)')}</p>
        ${renderTargetBox(rep)}
        <div class="rep-meta">
          <span>신고자: ${esc(rep.reporter?.name || '알 수 없음')} (${esc(rep.reporter?.email || '')})${rep.reporter?.is_seed ? ' · 시드' : ''}</span>
          <span>· ${fmtFull(rep.created_at)}</span>
        </div>
        ${actions}
      </article>`;
  }

  function openReportAction(reportId, action) {
    const rep = (state.reports.data?.rows || []).find((r) => r.id === reportId);
    if (!rep) return;
    const t = rep.target_data || {};
    const preview = rep.target === 'profile' ? `${t.name || ''} (${t.email || ''})` : (t.title || t.ref || '(제목 없음)') + ' — ' + String(t.body || t.story || t.text || '').slice(0, 80);
    const isDismiss = action === 'dismiss';
    const titleMap = { hide: '신고 대상 숨김', delete: '신고 대상 삭제', dismiss: '신고 기각' };
    const bodyHTML = `
      <div class="modal-target">${esc(TARGET_LABEL[rep.target] || rep.target)} · ${esc(preview)}</div>
      ${!isDismiss && rep.target !== 'profile' ? `
        <label class="field"><span>작성자 이용제한 (선택)</span>
          <select id="modal-suspend-days" class="select">
            <option value="0">제한하지 않음</option>
            <option value="1">1일</option><option value="3">3일</option><option value="7">7일</option><option value="30">30일</option>
          </select>
        </label>` : ''}
      <label class="field"><span>처리 메모 (선택)</span>
        <textarea id="modal-note" rows="3" maxlength="300" placeholder="예: 스팸 광고 링크 포함 — 숨김 처리"></textarea>
      </label>
      ${!isDismiss ? `<p class="muted small">같은 대상에 들어온 다른 대기 신고도 함께 처리돼요.</p>` : ''}
      ${action === 'delete' ? `<p class="form-error">삭제는 되돌릴 수 없어요. 신고 대상 원본이 삭제되고 관련 신고도 정리돼요.</p>` : ''}
    `;
    openModal({
      title: titleMap[action] || '신고 처리',
      subtitle: `신고 사유: ${(REASONS[rep.reason_category] || REASONS.other)[0]}`,
      bodyHTML,
      confirmText: action === 'delete' ? '삭제하기' : action === 'dismiss' ? '기각하기' : '숨김 처리',
      confirmClass: action === 'delete' ? 'danger' : 'primary',
      onConfirm: async () => {
        const note = ($('#modal-note')?.value || '').trim();
        const days = parseInt($('#modal-suspend-days')?.value || '0', 10);
        try {
          await rpc('admin_handle_report', {
            p_report_id: rep.id, p_action: action, p_note: note || null,
            p_suspend_days: days > 0 ? days : null,
          });
          closeModal();
          toast(days > 0 ? `처리했어요 · 작성자 ${days}일 이용제한` : '처리했어요', 'success');
          state.reports.data = null;
          await loadReports();
          refreshReportBadge();
        } catch (e) {
          toast(errKo(e), 'error');
        }
      },
    });
  }

  // ═════════════════════════ 사용자 관리
  async function loadUsers(reset = true) {
    if (state.users.loading) return;
    if (reset) { state.users.offset = 0; state.users.rows = []; }
    state.users.loading = true;
    const errEl = $('#users-error'); errEl.classList.add('hidden');
    if (reset) $('#user-list').innerHTML = '<div class="loading"><span class="spinner"></span>사용자를 불러오는 중…</div>';
    try {
      const data = await rpc('admin_list_users', {
        p_query: state.users.query ? state.users.query : null,
        p_limit: state.users.limit,
        p_offset: reset ? 0 : state.users.rows.length,
      });
      state.users.total = data.total;
      state.users.rows = reset ? data.rows : state.users.rows.concat(data.rows);
      state.users.offset = state.users.rows.length;
      renderUsers();
    } catch (e) {
      errEl.textContent = errKo(e); errEl.classList.remove('hidden');
      if (reset) $('#user-list').innerHTML = '';
    } finally {
      state.users.loading = false;
    }
  }

  function renderUsers() {
    const list = $('#user-list');
    const rows = state.users.rows;
    if (!rows.length) {
      list.innerHTML = `<div class="empty"><strong>${state.users.query ? '검색 결과가 없어요' : '사용자가 없어요'}</strong>${state.users.query ? '다른 닉네임·이메일·ID로 검색해 보세요.' : ''}</div>`;
      $('#user-more').classList.add('hidden');
      return;
    }
    const myId = state.user && state.user.id;
    list.innerHTML = rows.map((u) => {
      const isSelf = u.id === myId;
      const suspended = u.is_suspended;
      const roleOpts = ['member', 'moderator', 'admin'].map((r) => `<option value="${r}" ${u.role === r ? 'selected' : ''}>${ROLE_LABEL[r]}</option>`).join('');
      const roleDisabled = isSelf || u.is_seed ? 'disabled' : '';
      const suspendDisabled = isSelf || u.role === 'admin' ? 'disabled' : '';
      return `
        <article class="card user-card" data-user-id="${esc(u.id)}">
          <div class="u-main">
            <div class="u-name-row">
              <span class="u-name">${esc(u.name || '(이름 없음)')}</span>
              ${isSelf ? badge('나', 'ink') : ''}
              ${u.is_seed ? badge('시드', 'outline') : ''}
              ${u.role === 'admin' ? badge('관리자', 'butter') : u.role === 'moderator' ? badge('운영자', 'lavender') : ''}
              ${suspended ? badge(`이용제한 ~${fmtDate(u.suspended_until)}`, 'coral') : ''}
            </div>
            <span class="u-email" title="${esc(u.email || '')}">${esc(u.email || '(이메일 없음)')}</span>
            <span class="u-email" style="font-size:11px;color:var(--line-strong)">ID ${esc(u.id)}</span>
          </div>
          <div class="u-meta">
            <span>가입 <b>${fmtDate(u.created_at)}</b></span>
            <span>최근 로그인 <b>${u.last_sign_in_at ? timeAgo(u.last_sign_in_at) : '—'}</b></span>
            <span>최근 활동 <b>${u.last_active_at ? timeAgo(u.last_active_at) : '없음'}</b></span>
          </div>
          <div class="u-counts">
            <span>글 <b>${num(u.post_count)}</b> · 기도 <b>${num(u.prayer_count)}</b></span>
            ${u.open_reports_against > 0 ? `<span style="color:var(--coral-deep);font-weight:700">받은 대기 신고 ${num(u.open_reports_against)}건</span>` : '<span class="muted">받은 대기 신고 없음</span>'}
            ${suspended && u.suspended_reason ? `<span class="muted">사유: ${esc(u.suspended_reason)}</span>` : ''}
          </div>
          <div class="u-actions">
            <select class="select u-role-select" data-user-role="${esc(u.id)}" aria-label="권한 변경" ${roleDisabled} title="${isSelf ? '자기 자신의 권한은 바꿀 수 없어요' : u.is_seed ? '시드 계정은 권한을 바꿀 수 없어요' : '권한 변경'}">${roleOpts}</select>
            ${suspended
              ? `<button type="button" class="btn ghost small" data-user-unsuspend="${esc(u.id)}" ${suspendDisabled}>이용제한 해제</button>`
              : `<button type="button" class="btn danger-soft small" data-user-suspend="${esc(u.id)}" ${suspendDisabled} title="${u.role === 'admin' ? '관리자 계정은 이용제한할 수 없어요' : ''}">이용제한</button>`}
          </div>
        </article>`;
    }).join('');
    $('#user-more').classList.toggle('hidden', rows.length >= state.users.total);
  }

  function confirmRoleChange(selectEl, user) {
    const newRole = selectEl.value;
    const prevRole = user.role;
    openModal({
      title: '권한 변경',
      subtitle: `${user.name} (${user.email || user.id})`,
      bodyHTML: `<div class="modal-target">${esc(ROLE_LABEL[prevRole] || prevRole)} → <b>${esc(ROLE_LABEL[newRole] || newRole)}</b></div>
        <p class="muted small">${newRole === 'admin' ? '관리자(admin)는 모든 어드민 기능과 권한 변경을 할 수 있어요.' : newRole === 'moderator' ? '운영자(moderator)는 신고·콘텐츠·이용제한을 다룰 수 있지만 권한 변경은 할 수 없어요.' : '일반 회원은 어드민에 들어올 수 없어요.'}</p>`,
      confirmText: '변경하기',
      onConfirm: async () => {
        try {
          await rpc('admin_set_role', { p_user_id: user.id, p_role: newRole });
          closeModal(); toast('권한을 바꿨어요', 'success'); await loadUsers(true);
        } catch (e) { toast(errKo(e), 'error'); selectEl.value = prevRole; }
      },
      onCancel: () => { selectEl.value = prevRole; },
    });
  }

  function openSuspendModal(user) {
    openModal({
      title: '이용제한',
      subtitle: `${user.name} (${user.email || user.id})`,
      bodyHTML: `
        <label class="field"><span>기간</span>
          <select id="user-suspend-days" class="select">
            <option value="1">1일</option><option value="3">3일</option><option value="7" selected>7일</option><option value="30">30일</option>
          </select>
        </label>
        <label class="field"><span>사유 (선택)</span><textarea id="user-suspend-note" rows="2" maxlength="200" placeholder="예: 반복 광고 글"></textarea></label>
        <p class="muted small">이용제한 중에는 글·기도 작성이 막혀요 (suspended_until).</p>`,
      confirmText: '이용제한',
      confirmClass: 'danger',
      onConfirm: async () => {
        const days = parseInt($('#user-suspend-days')?.value || '7', 10);
        const note = ($('#user-suspend-note')?.value || '').trim();
        try {
          await rpc('admin_set_suspension', { p_user_id: user.id, p_days: days, p_note: note || null });
          closeModal(); toast(`${days}일 이용제한했어요`, 'success'); await loadUsers(true);
        } catch (e) { toast(errKo(e), 'error'); }
      },
    });
  }
  function confirmUnsuspend(user) {
    openModal({
      title: '이용제한 해제',
      subtitle: `${user.name} (${user.email || user.id})`,
      bodyHTML: `<div class="modal-target">이용제한을 해제하면 바로 다시 글·기도를 작성할 수 있어요.</div>`,
      confirmText: '해제하기',
      onConfirm: async () => {
        try {
          await rpc('admin_set_suspension', { p_user_id: user.id, p_days: null, p_note: null });
          closeModal(); toast('이용제한을 해제했어요', 'success'); await loadUsers(true);
        } catch (e) { toast(errKo(e), 'error'); }
      },
    });
  }

  // ═════════════════════════ 콘텐츠 관리
  async function loadContent(reset = true) {
    if (state.content.loading) return;
    if (reset) { state.content.offset = 0; state.content.rows = []; }
    state.content.loading = true;
    const errEl = $('#content-error'); errEl.classList.add('hidden');
    if (reset) $('#content-list').innerHTML = '<div class="loading"><span class="spinner"></span>콘텐츠를 불러오는 중…</div>';
    try {
      const data = await rpc('admin_list_content', {
        p_filter: state.content.filter,
        p_query: state.content.query ? state.content.query : null,
        p_limit: state.content.limit,
        p_offset: reset ? 0 : state.content.rows.length,
      });
      state.content.total = data.total;
      state.content.rows = reset ? data.rows : state.content.rows.concat(data.rows);
      state.content.offset = state.content.rows.length;
      renderContent(data.counts || {});
    } catch (e) {
      errEl.textContent = errKo(e); errEl.classList.remove('hidden');
      if (reset) $('#content-list').innerHTML = '';
    } finally {
      state.content.loading = false;
    }
  }

  function renderContent(counts) {
    $$('#content-filters .cnt').forEach((el) => { const k = el.dataset.cnt; if (counts[k] != null) el.textContent = num(counts[k]); });
    const list = $('#content-list');
    const rows = state.content.rows;
    if (!rows.length) {
      list.innerHTML = `<div class="empty"><strong>${state.content.query ? '검색 결과가 없어요' : '콘텐츠가 없어요'}</strong>${state.content.query ? '다른 검색어나 필터로 찾아보세요.' : ''}</div>`;
      $('#content-more').classList.add('hidden');
      return;
    }
    list.innerHTML = rows.map((it) => {
      const isPost = it.kind === 'post';
      const catLabel = isPost ? (POST_CATS[it.category] || [it.category, ''])[0] : (PRAYER_CATS[it.category] || it.category);
      const catTone = isPost ? (POST_CATS[it.category] || ['', 'outline'])[1] : 'butter';
      const headBadges = [
        badge(isPost ? '글' : '기도', isPost ? 'sky' : 'sage'),
        badge(catLabel, catTone),
        isPost ? badge(it.visibility === 'shared' ? '공유' : '나만 보기', it.visibility === 'shared' ? 'sage' : 'outline') : '',
        !isPost && it.is_anonymous ? badge('익명', 'outline') : '',
        !isPost && it.urgent ? badge('긴급', 'coral') : '',
        !isPost && it.answered_at ? badge('감사 고백', 'lavender') : '',
        it.is_hidden_by_admin ? badge('숨김됨', 'coral') : '',
        it.flag_count > 0 ? badge(`검토 플래그 ${it.flag_count}`, 'butter') : '',
      ].filter(Boolean).join(' ');
      const bodyText = isPost
        ? [it.quote ? `“${it.quote}”` : '', it.ref ? `[${it.ref}]` : '', it.body || ''].filter(Boolean).join('\n')
        : [it.story || '', it.gratitude ? `\n감사 고백: ${it.gratitude}` : ''].join('');
      const stats = isPost
        ? `<span>반응 <b>${num(it.engagement)}</b></span>`
        : `<span>중보 <b>${num(it.engagement)}</b></span>${it.answered_at ? `<span>응답 <b>${fmtDate(it.answered_at)}</b></span>` : ''}`;
      return `
        <article class="card content-card ${it.is_hidden_by_admin ? 'hidden-content' : ''}" data-content-kind="${esc(it.kind)}" data-content-id="${esc(it.id)}">
          <div class="cc-head">${headBadges}<span class="date">${fmtFull(it.created_at)}</span></div>
          <div class="cc-author">${esc(it.author_name || '(이름 없음)')} · ${esc(it.author_email || '')}${it.is_seed ? ' · 시드' : ''}</div>
          ${it.title ? `<div class="cc-title">${esc(it.title)}</div>` : ''}
          <div class="cc-body" data-expandable>${esc(bodyText || '(내용 없음)')}</div>
          <div class="cc-foot">
            <div class="stats">${stats}${it.flag_count > 0 ? `<span>플래그 <b>${num(it.flag_count)}</b></span>` : ''}</div>
            <span class="spacer"></span>
            <button type="button" class="btn ghost small" data-expand>${'펼치기'}</button>
            <button type="button" class="btn ${it.is_hidden_by_admin ? 'soft-butter' : 'ghost'} small" data-content-hide="${it.is_hidden_by_admin ? 'false' : 'true'}">${it.is_hidden_by_admin ? '복구' : '숨김'}</button>
            <button type="button" class="btn danger-soft small" data-content-delete>삭제</button>
          </div>
        </article>`;
    }).join('');
    $('#content-more').classList.toggle('hidden', rows.length >= state.content.total);
  }

  function confirmContentDelete(item) {
    const preview = (item.title || '') + ' — ' + String(item.body || item.story || '').slice(0, 80);
    openModal({
      title: item.kind === 'post' ? '글 삭제' : '기도제목 삭제',
      subtitle: `${item.author_name || ''} · ${item.author_email || ''}`,
      bodyHTML: `<div class="modal-target">${esc(preview || '(내용 없음)')}</div>
        <p class="form-error">삭제는 되돌릴 수 없어요. 반응·중보·신고 등 연결된 기록도 함께 정리돼요.</p>`,
      confirmText: '삭제하기',
      confirmClass: 'danger',
      onConfirm: async () => {
        try {
          await rpc('admin_delete_content', { p_kind: item.kind, p_id: item.id });
          closeModal(); toast('삭제했어요', 'success'); await loadContent(true); refreshReportBadge();
        } catch (e) { toast(errKo(e), 'error'); }
      },
    });
  }

  // ═════════════════════════ 금칙어 관리
  async function loadBanned() {
    state.banned.loading = true;
    const errEl = $('#banned-error'); errEl.classList.add('hidden');
    $('#banned-list').innerHTML = '<div class="loading"><span class="spinner"></span>금칙어를 불러오는 중…</div>';
    try {
      const { data, error } = await sb.from('banned_words')
        .select('id,pattern,match_type,action,note,is_active,created_at')
        .order('created_at', { ascending: false });
      if (error) throw error;
      state.banned.rows = data || [];
      renderBanned();
    } catch (e) {
      errEl.textContent = errKo(e); errEl.classList.remove('hidden');
      $('#banned-list').innerHTML = '';
    } finally { state.banned.loading = false; }
  }

  function renderBanned() {
    const list = $('#banned-list');
    const rows = state.banned.rows;
    if (!rows.length) { list.innerHTML = '<div class="empty"><strong>등록된 금칙어가 없어요</strong>위에서 첫 패턴을 추가해 보세요.</div>'; return; }
    list.innerHTML = rows.map((w) => `
      <article class="card banned-item ${w.is_active ? '' : 'off'}" data-word-id="${esc(w.id)}">
        <code class="banned-pattern">${esc(w.pattern)}</code>
        ${badge(w.match_type === 'regex' ? '정규식' : '포함', 'outline')}
        ${w.action === 'block' ? badge('차단', 'coral') : badge('검토 플래그', 'sky')}
        ${w.is_active ? badge('활성', 'sage') : badge('비활성', 'outline')}
        <span class="banned-note">${esc(w.note || '')}</span>
        <span class="spacer"></span>
        <label class="seed-toggle" title="${w.is_active ? '비활성으로 바꾸기' : '활성으로 바꾸기'}">
          <input type="checkbox" data-word-toggle ${w.is_active ? 'checked' : ''}>
          <span class="switch-ui" aria-hidden="true"></span>
          <span>${w.is_active ? '활성' : '비활성'}</span>
        </label>
        <button type="button" class="btn ghost small" data-word-delete>삭제</button>
      </article>`).join('');
  }

  async function addBannedWord(e) {
    e.preventDefault();
    const errEl = $('#banned-form-error'); errEl.classList.add('hidden');
    const pattern = ($('#banned-pattern').value || '').trim();
    const matchType = $('#banned-match').value;
    const action = $('#banned-action').value;
    const note = ($('#banned-note').value || '').trim();
    if (!pattern) { errEl.textContent = '패턴을 입력해 주세요.'; errEl.classList.remove('hidden'); return; }
    if (matchType === 'regex') {
      try { new RegExp(pattern); } catch (err) { errEl.textContent = '정규식이 올바르지 않아요: ' + err.message; errEl.classList.remove('hidden'); return; }
    }
    const btn = $('#banned-add'); btn.disabled = true;
    try {
      const { error } = await sb.from('banned_words').insert({ pattern, match_type: matchType, action, note: note || null });
      if (error) throw error;
      $('#banned-form').reset();
      toast('금칙어를 추가했어요', 'success');
      await loadBanned();
    } catch (err) {
      errEl.textContent = errKo(err); errEl.classList.remove('hidden');
    } finally { btn.disabled = false; }
  }

  async function toggleBannedWord(id, active) {
    try {
      const { error } = await sb.from('banned_words').update({ is_active: active }).eq('id', id);
      if (error) throw error;
      const row = state.banned.rows.find((w) => w.id === id); if (row) row.is_active = active;
      renderBanned(); toast(active ? '활성화했어요' : '비활성화했어요', 'success');
    } catch (e) { toast(errKo(e), 'error'); loadBanned(); }
  }
  function confirmDeleteBannedWord(word) {
    openModal({
      title: '금칙어 삭제',
      subtitle: word.pattern,
      bodyHTML: `<div class="modal-target">${word.action === 'block' ? '차단' : '검토 플래그'} · ${word.match_type === 'regex' ? '정규식' : '포함'}</div>
        <p class="muted small">이 단어에 연결된 검토 플래그 기록도 함께 지워져요.</p>`,
      confirmText: '삭제하기', confirmClass: 'danger',
      onConfirm: async () => {
        try {
          const { error } = await sb.from('banned_words').delete().eq('id', word.id);
          if (error) throw error;
          closeModal(); toast('삭제했어요', 'success'); await loadBanned();
        } catch (e) { toast(errKo(e), 'error'); }
      },
    });
  }

  // ═════════════════════════ 신고 배지 · 실시간/폴링 감시
  async function refreshReportBadge() {
    if (!state.user) return;
    try {
      const j = await rpc('admin_open_reports_count');
      const prev = state.openBadge;
      state.openBadge = j.open;
      updateBadge(j.open);
      if (prev !== null && j.open > prev) toast(`🚩 새 신고가 ${j.open - prev}건 접수됐어요`, 'error');
    } catch (e) { /* 무시: 권한 없음은 rpc 가 로그아웃 처리 */ }
  }

  function initReportWatch() {
    refreshReportBadge();
    if (state.pollTimer) clearInterval(state.pollTimer);
    state.pollTimer = setInterval(() => {
      if (!document.hidden) refreshReportBadge();
    }, 30000);
    if (state.realtimeChannel) { try { sb.removeChannel(state.realtimeChannel); } catch { /* ignore */ } }
    try {
      state.realtimeChannel = sb.channel('admin-reports-watch')
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'reports' }, () => {
          refreshReportBadge();
          if (state.tab === 'reports') loadReports();
        })
        .subscribe();
    } catch (e) { /* realtime 미지원 시 폴링만 사용 */ }
  }

  // ═════════════════════════ 이벤트 바인딩
  function bindStaticEvents() {
    $('#login-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      $('#login-error').classList.add('hidden');
      const email = ($('#login-email').value || '').trim();
      const password = $('#login-password').value || '';
      if (!email || !password) { showLoginError('이메일과 비밀번호를 입력해 주세요.'); return; }
      const btn = $('#login-submit'); btn.disabled = true; btn.textContent = '로그인 중…';
      try {
        const { data, error } = await sb.auth.signInWithPassword({ email, password });
        if (error) { showLoginError(mapLoginError(error)); return; }
        await handleSession(data.session);
      } catch (err) {
        showLoginError(mapLoginError(err));
      } finally { btn.disabled = false; btn.textContent = '로그인'; }
    });

    $('#google-login').addEventListener('click', async () => {
      $('#login-error').classList.add('hidden');
      const base = location.origin + location.pathname.replace(/index\.html$/i, '');
      const { error } = await sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: base, queryParams: { prompt: 'select_account' } } });
      if (error) showLoginError('Google 로그인을 시작하지 못했어요: ' + error.message);
    });

    const logout = async () => { try { await sb.auth.signOut(); } catch { /* ignore */ } cleanupSession(); showLogin(); };
    $('#logout-btn').addEventListener('click', logout);
    $('#logout-btn-mobile').addEventListener('click', logout);

    $$('.nav-item, .bn-item').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));

    // 대시보드
    $('#seed-toggle').checked = state.excludeSeed;
    $('#seed-toggle').addEventListener('change', (e) => {
      state.excludeSeed = !!e.target.checked;
      localStorage.setItem('ur_admin_exclude_seed', state.excludeSeed ? '1' : '0');
      loadDashboard();
    });
    $('#dash-refresh').addEventListener('click', () => { loadDashboard(); refreshReportBadge(); });
    $('#kpi-reports').addEventListener('click', () => switchTab('reports'));
    $('#kpi-reports').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); switchTab('reports'); } });
    $$('#signup-range button').forEach((b) => b.addEventListener('click', () => {
      state.signupRange = parseInt(b.dataset.days, 10) || 30;
      $$('#signup-range button').forEach((x) => x.classList.toggle('active', x === b));
      if (state.dash) renderSignupChart(state.dash);
    }));

    // 신고
    $('#reports-refresh').addEventListener('click', () => { state.reports.data = null; loadReports(); refreshReportBadge(); });
    $$('#report-status-seg button').forEach((b) => b.addEventListener('click', () => {
      state.reports.status = b.dataset.status;
      $$('#report-status-seg button').forEach((x) => x.classList.toggle('active', x === b));
      state.reports.data = null; loadReports();
    }));
    $('#report-reason-filter').addEventListener('change', (e) => {
      state.reports.reason = e.target.value; state.reports.data = null; loadReports();
    });
    $('#report-list').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-rep-action]');
      if (btn) { openReportAction(btn.dataset.reportId, btn.dataset.repAction); return; }
      const body = e.target.closest('.target-body');
      if (body) body.classList.toggle('expanded');
    });

    // 사용자
    $('#users-refresh').addEventListener('click', () => loadUsers(true));
    $('#user-search').addEventListener('input', (e) => {
      state.users.query = (e.target.value || '').trim();
      clearTimeout(state.userSearchTimer);
      state.userSearchTimer = setTimeout(() => loadUsers(true), 320);
    });
    $('#user-load-more').addEventListener('click', () => loadUsers(false));
    $('#user-list').addEventListener('change', (e) => {
      const sel = e.target.closest('[data-user-role]');
      if (!sel) return;
      const user = state.users.rows.find((u) => u.id === sel.dataset.userRole);
      if (user) confirmRoleChange(sel, user);
    });
    $('#user-list').addEventListener('click', (e) => {
      const susp = e.target.closest('[data-user-suspend]');
      if (susp) { const u = state.users.rows.find((x) => x.id === susp.dataset.userSuspend); if (u) openSuspendModal(u); return; }
      const uns = e.target.closest('[data-user-unsuspend]');
      if (uns) { const u = state.users.rows.find((x) => x.id === uns.dataset.userUnsuspend); if (u) confirmUnsuspend(u); }
    });

    // 콘텐츠
    $$('#content-subtabs button').forEach((b) => b.addEventListener('click', () => {
      state.content.sub = b.dataset.sub;
      $$('#content-subtabs button').forEach((x) => x.classList.toggle('active', x === b));
      $('#content-pane').classList.toggle('hidden', state.content.sub !== 'content');
      $('#banned-pane').classList.toggle('hidden', state.content.sub !== 'banned');
      if (state.content.sub === 'content' && !state.content.rows.length) loadContent(true);
      if (state.content.sub === 'banned') loadBanned();
    }));
    $$('#content-filters .chip').forEach((b) => b.addEventListener('click', () => {
      state.content.filter = b.dataset.filter;
      $$('#content-filters .chip').forEach((x) => x.classList.toggle('active', x === b));
      loadContent(true);
    }));
    $('#content-search').addEventListener('input', (e) => {
      state.content.query = (e.target.value || '').trim();
      clearTimeout(state.contentSearchTimer);
      state.contentSearchTimer = setTimeout(() => loadContent(true), 320);
    });
    $('#content-load-more').addEventListener('click', () => loadContent(false));
    $('#content-list').addEventListener('click', async (e) => {
      const card = e.target.closest('[data-content-id]'); if (!card) return;
      const item = state.content.rows.find((r) => r.id === card.dataset.contentId && r.kind === card.dataset.contentKind);
      if (!item) return;
      if (e.target.closest('[data-expand]')) {
        const body = $('[data-expandable]', card);
        body.classList.toggle('expanded');
        e.target.closest('[data-expand]').textContent = body.classList.contains('expanded') ? '접기' : '펼치기';
        return;
      }
      const hideBtn = e.target.closest('[data-content-hide]');
      if (hideBtn) {
        const hidden = hideBtn.dataset.contentHide === 'true';
        try {
          await rpc('admin_set_content_hidden', { p_kind: item.kind, p_id: item.id, p_hidden: hidden });
          toast(hidden ? '숨김 처리했어요' : '복구했어요', 'success');
          await loadContent(true);
          refreshReportBadge();
        } catch (err) { toast(errKo(err), 'error'); }
        return;
      }
      if (e.target.closest('[data-content-delete]')) confirmContentDelete(item);
    });

    // 금칙어
    $('#banned-form').addEventListener('submit', addBannedWord);
    $('#banned-list').addEventListener('change', (e) => {
      const t = e.target.closest('[data-word-toggle]'); if (!t) return;
      const item = t.closest('[data-word-id]'); if (!item) return;
      toggleBannedWord(item.dataset.wordId, t.checked);
    });
    $('#banned-list').addEventListener('click', (e) => {
      const del = e.target.closest('[data-word-delete]'); if (!del) return;
      const item = del.closest('[data-word-id]'); if (!item) return;
      const word = state.banned.rows.find((w) => w.id === item.dataset.wordId); if (word) confirmDeleteBannedWord(word);
    });

    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });
  }

  // 시작
  boot().catch((e) => {
    console.error(e);
    showLogin('초기화에 실패했어요: ' + (e && e.message ? e.message : e));
  });
})();
