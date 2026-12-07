import { escapeHtml, showToast } from './app.js';

const SUB_TABS = [
  { id: 'methods', label: '墓碑词 & 3 秒排雷', countKey: 'methods' },
  { id: 'quiz', label: '遴选 133 题实战', countKey: 'quiz' },
  { id: 'knowledge', label: '一页纸 100 考点 & 配对', countKey: 'knowledge' },
  { id: 'timeline', label: '史纲与时政时间轴', countKey: 'timeline' },
  { id: 'ca', label: '肖重点时政 25 专题', countKey: 'ca' },
];

function shuffleIndices(n) {
  const arr = Array.from({ length: n }, (_, i) => i);
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function renderSegments(segments, inVerdictRow = false) {
  if (!Array.isArray(segments) || !segments.length) return '';
  return segments.map((seg) => {
    const raw = escapeHtml(seg[0] || '');
    const tag = seg[1] || '';
    if (!tag) return raw;
    if (tag === 'r') return `<mark class="pol-hl pol-hl-red">${raw}</mark>`;
    if (tag === 'o') return `<span class="pol-hl-orange">${raw}</span>`;
    if (tag === 'b') return inVerdictRow ? raw : `<span class="pol-hl-blue">${raw}</span>`;
    if (tag === 't') return `<span class="pol-hl-teal">${raw}</span>`;
    if (tag === 'p') return `<span class="pol-hl-purple">${raw}</span>`;
    if (tag === 'g') return `<span class="pol-hl-green">${raw}</span>`;
    return raw;
  }).join('');
}

function formatMethodLine(line) {
  const s = escapeHtml(line);
  if (/^(❌|错因|错误)/.test(line) || line.includes('❌')) {
    return `<p class="pol-line pol-line-bad">${s}</p>`;
  }
  if (/^(✅|改正|正确|核心|口诀)/.test(line) || line.includes('✅')) {
    return `<p class="pol-line pol-line-good">${s}</p>`;
  }
  if (/^(典例|比如|例如|注意|特例|反例|⚠️)/.test(line)) {
    return `<p class="pol-line pol-line-note">${s}</p>`;
  }
  return `<p class="pol-line">${s}</p>`;
}

function formatMethodEntry(entry) {
  const segHtml = Array.isArray(entry.segments) && entry.segments.length
    ? renderSegments(entry.segments, Boolean(entry.verdict))
    : escapeHtml(entry.text || '');
  const refHtml = entry.examRef
    ? `<span class="pol-entry-ref">${escapeHtml(entry.examRef)}</span>`
    : '';

  if (entry.verdict === 'wrong') {
    return `
      <div class="pol-entry pol-entry-wrong">
        <span class="pol-verdict-pill pol-verdict-wrong"><span aria-hidden="true">❌</span> 错</span>
        <span class="pol-entry-body">${segHtml}${refHtml}</span>
      </div>
    `;
  }
  if (entry.verdict === 'right') {
    return `
      <div class="pol-entry pol-entry-right">
        <span class="pol-verdict-pill pol-verdict-right"><span aria-hidden="true">✅</span> 对</span>
        <span class="pol-entry-body">${segHtml}${refHtml}</span>
      </div>
    `;
  }
  if (entry.kind === 'heading-bad') {
    return `<p class="pol-line pol-line-head-bad">${segHtml}</p>`;
  }
  if (entry.kind === 'heading-good') {
    return `<p class="pol-line pol-line-head-good">${segHtml}</p>`;
  }
  if (entry.kind === 'tip') {
    return `<p class="pol-line pol-line-tip">${segHtml}${refHtml}</p>`;
  }
  if (entry.kind === 'note') {
    return `<p class="pol-line pol-line-note">${segHtml}${refHtml}</p>`;
  }
  if (entry.kind === 'option') {
    return `<p class="pol-line pol-line-option">${segHtml}${refHtml}</p>`;
  }
  return `<p class="pol-line pol-line-plain">${segHtml}${refHtml}</p>`;
}

export function initPoliticsView(store) {
  const root = document.getElementById('subject-politics');
  if (!root) {
    return { activate() {}, render() {}, getPrintSummary: () => '导出科目：考研政治' };
  }

  const state = {
    loaded: false,
    loading: false,
    error: null,
    activeTab: 'methods',
    data: { methods: null, quiz: null, knowledge: null, timeline: null, ca: null },

    // Tab 1: Methods & 3-second Quick Judge
    qjOrder: [],
    qjPos: 0,
    qjPicked: null, // true | false | null
    methodGroup: 'all',
    methodSearch: '',
    methodHighOnly: false,
    methodStarOnly: false,
    methodHideMastered: false,

    // Tab 2: 133-Question Quiz
    quizChapter: 'all',
    quizFilter: 'all', // all | single | multi | mistakes | undone
    quizSearch: '',
    quizIdx: 0,
    quizPending: new Set(),

    // Tab 3: 100 Knowledge Points & Pair Matchers
    pairDeckIdx: 0,
    pairRightOrder: [],
    pairSelLeft: null,
    pairMatched: new Set(),
    pairWrongFlash: null,
    kSubject: 'all',
    kSubTopic: 'all',
    kSearch: '',
    kMask: false,
    kRevealed: new Set(),
    kStarOnly: false,
    kHideMastered: false,

    // Tab 4: History & Current Affairs Timeline (1840-2026)
    tlEra: 'all',
    tlThread: 'all',
    tlSearch: '',
    tlMask: false,
    tlRevealed: new Set(),
    tlBoundaryOnly: false,
    tlStarOnly: false,
    tlHideMastered: false,
    tlDrillOpen: false,
    tlDrillMode: 'order', // 'order' | 'hat'
    tlOrderIdx: 0,
    tlOrderShuffled: [],
    tlOrderPicked: [],
    tlHatIdx: 0,
    tlHatRightOrder: [],
    tlHatSelLeft: null,
    tlHatMatched: new Set(),
    tlHatWrongFlash: null,

    // Tab 5: Current Affairs
    caScope: 'all', // all | domestic | intl
    caSearch: '',
    caMask: false,
    caRevealed: new Set(),
    caAllOpen: false,
    caOpenTopics: new Set(['ca-domestic-01']),
    caStarOnly: false,
    caHideMastered: false,
  };

  async function ensureLoaded() {
    if (state.loaded || state.loading) return;
    state.loading = true;
    renderLoading();
    try {
      const [mRes, qRes, kRes, tlRes, caRes] = await Promise.all([
        fetch('./data/politics/methods.json'),
        fetch('./data/politics/quiz.json'),
        fetch('./data/politics/knowledge.json'),
        fetch('./data/politics/timeline.json'),
        fetch('./data/politics/current_affairs.json'),
      ]);
      if (!mRes.ok || !qRes.ok || !kRes.ok || !caRes.ok) {
        throw new Error(`HTTP ${mRes.status}/${qRes.status}/${kRes.status}/${caRes.status}`);
      }
      const [methods, quiz, knowledge, timeline, ca] = await Promise.all([
        mRes.json(),
        qRes.json(),
        kRes.json(),
        tlRes.ok ? tlRes.json() : Promise.resolve(null),
        caRes.json(),
      ]);
      state.data = { methods, quiz, knowledge, timeline, ca };
      state.qjOrder = Array.from({ length: (methods.quickJudge || []).length }, (_, i) => i);
      resetPairDeck(0);
      resetTlOrderDrill(0);
      resetTlHatDrill(0);
      state.loaded = true;
      state.error = null;
    } catch (err) {
      state.error = err.message || '加载失败';
    } finally {
      state.loading = false;
      render();
    }
  }

  function resetPairDeck(idx) {
    const decks = state.data.knowledge?.pairDrills || [];
    if (!decks.length) return;
    state.pairDeckIdx = Math.max(0, Math.min(idx, decks.length - 1));
    const pairs = decks[state.pairDeckIdx].pairs || [];
    state.pairRightOrder = shuffleIndices(pairs.length);
    state.pairSelLeft = null;
    state.pairMatched = new Set();
    state.pairWrongFlash = null;
  }

  function resetTlOrderDrill(idx) {
    const drills = state.data.timeline?.orderDrills || [];
    if (!drills.length) return;
    state.tlOrderIdx = Math.max(0, Math.min(idx, drills.length - 1));
    const items = drills[state.tlOrderIdx].items || [];
    let order = shuffleIndices(items.length);
    if (order.every((v, i) => v === i) && order.length > 1) {
      [order[0], order[1]] = [order[1], order[0]];
    }
    state.tlOrderShuffled = order;
    state.tlOrderPicked = [];
  }

  function resetTlHatDrill(idx) {
    const drills = state.data.timeline?.hatDrills || [];
    if (!drills.length) return;
    state.tlHatIdx = Math.max(0, Math.min(idx, drills.length - 1));
    const pairs = drills[state.tlHatIdx].pairs || [];
    state.tlHatRightOrder = shuffleIndices(pairs.length);
    state.tlHatSelLeft = null;
    state.tlHatMatched = new Set();
    state.tlHatWrongFlash = null;
  }

  function renderLoading() {
    root.innerHTML = `
      <section class="card pol-loading">
        <p class="pol-loading-title">正在加载考研政治四大核心题库与速背手册…</p>
        <p class="pol-loading-sub">解题方法与墓碑词（73 条） · 遴选 133 题 · 一页纸 100 考点 · 肖重点时政 25 专题</p>
      </section>
    `;
  }

  function getTabCounts() {
    return {
      methods: state.data.methods?.items?.length || 73,
      quiz: state.data.quiz?.questions?.length || 133,
      knowledge: state.data.knowledge?.items?.length || 100,
      timeline: state.data.timeline?.events?.length || 65,
      ca: state.data.ca?.meta?.totalItems || 269,
    };
  }

  function getFilteredQuiz() {
    const all = state.data.quiz?.questions || [];
    const kw = state.quizSearch.trim().toLowerCase();
    return all.filter((q) => {
      if (state.quizChapter !== 'all' && q.chapterId !== state.quizChapter) return false;
      if (state.quizFilter === 'single' && q.type !== 'single') return false;
      if (state.quizFilter === 'multi' && q.type !== 'multi') return false;
      if (state.quizFilter === 'mistakes' && !store.politicsMistakes.has(q.id)) return false;
      if (state.quizFilter === 'undone' && store.politicsAnswers[q.id]) return false;
      if (kw) {
        const hay = `${q.num} ${q.examTag} ${q.stem} ${q.options.map(o => o.text).join(' ')} ${q.explanation}`.toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });
  }

  function renderHeroAndShell() {
    const counts = getTabCounts();
    const answeredCnt = Object.keys(store.politicsAnswers).length;
    const correctCnt = Object.values(store.politicsAnswers).filter(a => a && a.correct).length;
    const mistakeCnt = store.politicsMistakes.size;
    const masteredCnt = store.politicsMastered.size;

    const tabsHtml = SUB_TABS.map((t) => {
      const active = state.activeTab === t.id;
      return `
        <button type="button" role="tab" id="pol-tab-${t.id}" class="pol-tab"
          aria-selected="${active ? 'true' : 'false'}"
          tabindex="${active ? '0' : '-1'}"
          data-pol-tab="${t.id}">
          <span>${escapeHtml(t.label)}</span>
          <span class="pol-tab-badge">${counts[t.countKey]}</span>
        </button>
      `;
    }).join('');

    return `
      <section class="card pol-hero">
        <div class="pol-hero-top">
          <div>
            <div class="pol-eyebrow">
              <span class="badge-chip badge-rose">考研政治核心提分</span>
              <span class="pol-eyebrow-meta">澄潇宇一页纸（方法 + 133 遴选题 + 100 考点）× 肖秀荣重点时政 25 专题</span>
            </div>
            <h2 class="pol-hero-title">考研政治 · 选择题排雷、考点速背与时政冲刺工坊</h2>
          </div>
          <div class="pol-hero-stats" aria-label="政治学习进度统计">
            <div class="pol-stat-pill"><span>遴选题进度</span><strong>${answeredCnt} / ${counts.quiz}</strong></div>
            <div class="pol-stat-pill"><span>刷题正确率</span><strong>${answeredCnt ? Math.round((correctCnt / answeredCnt) * 100) : 0}%</strong></div>
            <div class="pol-stat-pill pol-stat-warn"><span>错题本</span><strong>${mistakeCnt}</strong></div>
            <div class="pol-stat-pill pol-stat-ok"><span>已背会</span><strong>${masteredCnt}</strong></div>
          </div>
        </div>
        <div class="pol-tablist" role="tablist" aria-label="考研政治功能分区">
          ${tabsHtml}
        </div>
      </section>

      <div id="pol-panel-methods" role="tabpanel" aria-labelledby="pol-tab-methods" ${state.activeTab === 'methods' ? '' : 'hidden="until-found"'}>
        <div class="pol-panel-inner" id="polInnerMethods"></div>
      </div>
      <div id="pol-panel-quiz" role="tabpanel" aria-labelledby="pol-tab-quiz" ${state.activeTab === 'quiz' ? '' : 'hidden="until-found"'}>
        <div class="pol-panel-inner" id="polInnerQuiz"></div>
      </div>
      <div id="pol-panel-knowledge" role="tabpanel" aria-labelledby="pol-tab-knowledge" ${state.activeTab === 'knowledge' ? '' : 'hidden="until-found"'}>
        <div class="pol-panel-inner" id="polInnerKnowledge"></div>
      </div>
      <div id="pol-panel-timeline" role="tabpanel" aria-labelledby="pol-tab-timeline" ${state.activeTab === 'timeline' ? '' : 'hidden="until-found"'}>
        <div class="pol-panel-inner" id="polInnerTimeline"></div>
      </div>
      <div id="pol-panel-ca" role="tabpanel" aria-labelledby="pol-tab-ca" ${state.activeTab === 'ca' ? '' : 'hidden="until-found"'}>
        <div class="pol-panel-inner" id="polInnerCa"></div>
      </div>
    `;
  }

  function renderMethodsPanel() {
    const el = root.querySelector('#polInnerMethods');
    if (!el || !state.data.methods) return;

    const qjList = state.data.methods.quickJudge || [];
    const totalQj = qjList.length;
    const curQj = qjList[state.qjOrder[state.qjPos] ?? 0];
    const stats = store.politicsJudgeStats || { right: 0, wrong: 0, streak: 0 };
    const totalTried = stats.right + stats.wrong;
    const acc = totalTried ? Math.round((stats.right / totalTried) * 100) : 0;

    let qjResultHtml = '';
    if (state.qjPicked !== null && curQj) {
      const isRight = state.qjPicked === curQj.verdict;
      qjResultHtml = `
        <div class="pol-qj-feedback ${isRight ? 'is-correct' : 'is-wrong'}">
          <div class="pol-qj-verdict-row">
            <strong>${isRight ? '判断准确！' : '踩坑警报！'}</strong>
            <span class="pol-chip">${curQj.verdict ? '原句结论：✅ 正确/保留' : '原句结论：❌ 错误/排雷'}</span>
            <span class="pol-chip pol-chip-amber">触发词：${escapeHtml(curQj.keyword)}</span>
            <span class="pol-chip pol-chip-muted">${escapeHtml(curQj.exam)}</span>
          </div>
          <p class="pol-qj-reason">${escapeHtml(curQj.reason)}</p>
        </div>
      `;
    }

    const qjHtml = curQj ? `
      <section class="card pol-qj-card" aria-label="墓碑词 3 秒排雷快判">
        <div class="pol-qj-head">
          <div>
            <span class="badge-chip badge-amber">⚡ 3 秒排雷快判</span>
            <h3 class="pol-block-title">直觉快判：这句话在考研政治选择题里该保留还是排雷？</h3>
          </div>
          <div class="pol-qj-meta">
            <span>第 <strong>${state.qjPos + 1}</strong> / ${totalQj} 题</span>
            <span>正确率 <strong>${acc}%</strong>（${stats.right}/${totalTried}）</span>
            <span>连对 <strong>${stats.streak}</strong></span>
            <button type="button" class="btn btn-ghost btn-sm" data-action="qj-shuffle">洗牌重来</button>
          </div>
        </div>
        <div class="pol-qj-statement">「${escapeHtml(curQj.statement)}」</div>
        <div class="pol-qj-actions">
          <button type="button" class="btn pol-btn-keep ${state.qjPicked === true ? 'is-picked' : ''}" data-action="qj-pick" data-val="true" ${state.qjPicked !== null ? 'disabled' : ''}>✅ 正确 / 保留选项</button>
          <button type="button" class="btn pol-btn-kill ${state.qjPicked === false ? 'is-picked' : ''}" data-action="qj-pick" data-val="false" ${state.qjPicked !== null ? 'disabled' : ''}>❌ 墓碑词 / 排除陷阱</button>
          <button type="button" class="btn btn-subtle" data-action="qj-prev">上一句</button>
          <button type="button" class="btn btn-primary" data-action="qj-next">下一句 →</button>
        </div>
        ${qjResultHtml}
      </section>
    ` : '';

    // Filter 73 method & tombstone cards
    const groups = state.data.methods.groups || [];
    const allItems = state.data.methods.items || [];
    const kw = state.methodSearch.trim().toLowerCase();
    const filtered = allItems.filter((it) => {
      if (state.methodGroup !== 'all' && it.groupId !== state.methodGroup) return false;
      if (state.methodHighOnly && !it.highFreq) return false;
      if (state.methodStarOnly && !store.politicsStarred.has(it.id)) return false;
      if (state.methodHideMastered && store.politicsMastered.has(it.id)) return false;
      if (kw) {
        const hay = `${it.num} ${it.title} ${it.breadcrumb} ${it.paragraphs.join(' ')}`.toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });

    const groupPills = [
      `<button type="button" class="pill-btn ${state.methodGroup === 'all' ? 'active' : ''}" data-action="m-group" data-val="all">全部 (${allItems.length})</button>`,
      ...groups.map((g) => {
        const c = allItems.filter(x => x.groupId === g.id).length;
        return `<button type="button" class="pill-btn ${state.methodGroup === g.id ? 'active' : ''}" data-action="m-group" data-val="${escapeHtml(g.id)}">${escapeHtml(g.label)} (${c})</button>`;
      }),
    ].join('');

    const cardsHtml = filtered.length
      ? filtered.map((it) => {
          const starred = store.politicsStarred.has(it.id);
          const mastered = store.politicsMastered.has(it.id);
          const tagsHtml = (it.examTags || []).slice(0, 6).map(tg => `<span class="pol-exam-tag">${escapeHtml(tg)}</span>`).join('');
          return `
            <article class="card pol-method-card ${mastered ? 'is-mastered' : ''} ${it.highFreq ? 'is-high' : ''}">
              <div class="pol-card-head">
                <div class="pol-card-title-wrap">
                  <span class="pol-num-tag">方法 ${String(it.num).padStart(3, '0')}</span>
                  <span class="pol-group-tag">${escapeHtml(it.groupLabel)}</span>
                  ${it.highFreq ? '<span class="pol-high-tag">★ 高频核心</span>' : ''}
                  <span class="pol-page-tag">P.${it.page}</span>
                </div>
                <div class="pol-card-actions">
                  <button type="button" class="pol-icon-toggle ${starred ? 'active-star' : ''}" data-action="pol-star" data-id="${it.id}" aria-pressed="${starred}">${starred ? '★ 重点' : '☆ 重点'}</button>
                  <button type="button" class="pol-icon-toggle ${mastered ? 'active-ok' : ''}" data-action="pol-master" data-id="${it.id}" aria-pressed="${mastered}">${mastered ? '✓ 已掌握' : '✓ 掌握'}</button>
                </div>
              </div>
              <h4 class="pol-card-title">${escapeHtml(it.title)}</h4>
              ${tagsHtml ? `<div class="pol-exam-tags">${tagsHtml}</div>` : ''}
              <div class="pol-card-body">
                ${Array.isArray(it.entries) && it.entries.length
                  ? it.entries.map(formatMethodEntry).join('')
                  : it.paragraphs.map(formatMethodLine).join('')}
              </div>
            </article>
          `;
        }).join('')
      : '<div class="card pol-empty">当前筛选条件下没有匹配的方法卡片，试试清空搜索或放宽条件。</div>';

    el.innerHTML = `
      ${qjHtml}
      <section class="card pol-toolbar">
        <div class="pol-pill-row">${groupPills}</div>
        <div class="pol-filter-row">
          <input type="search" class="pol-search-input" data-action="m-search" value="${escapeHtml(state.methodSearch)}" placeholder="搜索墓碑词、命题手法、真题年份（如 根本 / 引擎 / 2024 / 唯一）…" aria-label="搜索解题方法与墓碑词">
          <div class="pol-toggle-group">
            <button type="button" class="btn btn-sm ${state.methodHighOnly ? 'btn-primary' : 'btn-ghost'}" data-action="m-toggle" data-flag="methodHighOnly">★ 只看高频</button>
            <button type="button" class="btn btn-sm ${state.methodStarOnly ? 'btn-primary' : 'btn-ghost'}" data-action="m-toggle" data-flag="methodStarOnly">☆ 只看重点</button>
            <button type="button" class="btn btn-sm ${state.methodHideMastered ? 'btn-primary' : 'btn-ghost'}" data-action="m-toggle" data-flag="methodHideMastered">隐藏已掌握</button>
          </div>
          <span class="pol-count-note">显示 <strong>${filtered.length}</strong> / ${allItems.length} 条</span>
        </div>
        <div class="pol-legend-bar" aria-label="对错标注图例">
          <span class="pol-legend-item"><span class="pol-verdict-pill pol-verdict-wrong"><span aria-hidden="true">❌</span> 错</span> 墓碑词陷阱 / 错误选项</span>
          <span class="pol-legend-item"><span class="pol-verdict-pill pol-verdict-right"><span aria-hidden="true">✅</span> 对</span> 正确表述 / 特例保留</span>
          <span class="pol-legend-item"><mark class="pol-hl pol-hl-red">红字高亮</mark> 触发墓碑词 / 核心扣分点</span>
        </div>
      </section>
      <div class="pol-method-grid">${cardsHtml}</div>
    `;
  }

  function renderQuizPanel() {
    const el = root.querySelector('#polInnerQuiz');
    if (!el || !state.data.quiz) return;

    const chapters = state.data.quiz.chapters || [];
    const allQs = state.data.quiz.questions || [];
    const list = getFilteredQuiz();
    if (state.quizIdx >= list.length) state.quizIdx = Math.max(0, list.length - 1);
    const cur = list[state.quizIdx];

    const chapterPills = [
      `<button type="button" class="pill-btn ${state.quizChapter === 'all' ? 'active' : ''}" data-action="q-chap" data-val="all">全部专题 (${allQs.length})</button>`,
      ...chapters.map((c) => {
        const cnt = allQs.filter(q => q.chapterId === c.id).length;
        return `<button type="button" class="pill-btn ${state.quizChapter === c.id ? 'active' : ''}" data-action="q-chap" data-val="${escapeHtml(c.id)}">${escapeHtml(c.code)} ${escapeHtml(c.name)} (${cnt})</button>`;
      }),
    ].join('');

    const filterBtns = [
      { id: 'all', label: '全部' },
      { id: 'single', label: '单选题 (40)' },
      { id: 'multi', label: '多选题 (93)' },
      { id: 'mistakes', label: `错题本 (${store.politicsMistakes.size})` },
      { id: 'undone', label: '未做题' },
    ].map(f => `<button type="button" class="btn btn-sm ${state.quizFilter === f.id ? 'btn-primary' : 'btn-ghost'}" data-action="q-filter" data-val="${f.id}">${f.label}</button>`).join('');

    let cardHtml = '';
    if (!cur) {
      cardHtml = `<section class="card pol-empty">当前筛选条件下暂无题目（错题本清空或已全部刷完！可切换上方专题或筛选条件）。</section>`;
    } else {
      const saved = store.politicsAnswers[cur.id] || null;
      const isSubmitted = Boolean(saved);
      const selectedSet = isSubmitted ? new Set(saved.selected.split('')) : state.quizPending;
      const ansSet = new Set(cur.answer.split(''));
      const starred = store.politicsStarred.has(cur.id);

      const optsHtml = cur.options.map((opt) => {
        const picked = selectedSet.has(opt.key);
        const isAns = ansSet.has(opt.key);
        let cls = 'pol-opt-btn';
        if (isSubmitted) {
          if (isAns && picked) cls += ' is-correct';
          else if (isAns && !picked) cls += ' is-missed';
          else if (!isAns && picked) cls += ' is-wrong';
        } else if (picked) {
          cls += ' is-selected';
        }
        return `
          <button type="button" class="${cls}" data-action="q-opt" data-key="${opt.key}" ${isSubmitted ? 'disabled' : ''}>
            <span class="pol-opt-key">${opt.key}</span>
            <span class="pol-opt-text">${escapeHtml(opt.text)}</span>
          </button>
        `;
      }).join('');

      const jumpDots = list.map((q, i) => {
        const rec = store.politicsAnswers[q.id];
        let cls = 'pol-q-dot';
        if (i === state.quizIdx) cls += ' is-cur';
        else if (rec) cls += rec.correct ? ' is-ok' : ' is-err';
        return `<button type="button" class="${cls}" data-action="q-jump" data-idx="${i}" title="习题 ${String(q.num).padStart(3, '0')}">${q.num}</button>`;
      }).join('');

      cardHtml = `
        <section class="card pol-quiz-card">
          <div class="pol-card-head">
            <div class="pol-card-title-wrap">
              <span class="pol-num-tag">习题 ${String(cur.num).padStart(3, '0')}</span>
              <span class="badge-chip ${cur.type === 'single' ? 'badge-sky' : 'badge-purple'}">${cur.type === 'single' ? '单选题' : '多选题（少选错选均不给分）'}</span>
              <span class="pol-group-tag">${escapeHtml(cur.chapterName)}</span>
              ${cur.examTag ? `<span class="pol-exam-tag">${escapeHtml(cur.examTag)}</span>` : ''}
              <span class="pol-page-tag">P.${cur.page}</span>
            </div>
            <div class="pol-card-actions">
              <span class="pol-q-pos">第 <strong>${state.quizIdx + 1}</strong> / ${list.length} 题</span>
              <button type="button" class="pol-icon-toggle ${starred ? 'active-star' : ''}" data-action="pol-star" data-id="${cur.id}" aria-pressed="${starred}">${starred ? '★ 重点' : '☆ 重点'}</button>
            </div>
          </div>

          <div class="pol-quiz-stem">${escapeHtml(cur.stem)}</div>
          <div class="pol-quiz-options">${optsHtml}</div>

          <div class="pol-quiz-controls">
            ${!isSubmitted
              ? `<button type="button" class="btn btn-primary" data-action="q-submit" ${selectedSet.size === 0 ? 'disabled' : ''}>提交判分</button>`
              : `<button type="button" class="btn btn-ghost" data-action="q-retry">重做本题</button>`}
            <button type="button" class="btn btn-subtle" data-action="q-prev" ${state.quizIdx === 0 ? 'disabled' : ''}>← 上一题</button>
            <button type="button" class="btn btn-solid" data-action="q-next" ${state.quizIdx >= list.length - 1 ? 'disabled' : ''}>下一题 →</button>
          </div>

          ${isSubmitted ? `
            <div class="pol-quiz-result ${saved.correct ? 'is-correct' : 'is-wrong'}">
              <div class="pol-qj-verdict-row">
                <strong>${saved.correct ? '✓ 回答正确！' : '✕ 回答有误（已加入错题本）'}</strong>
                <span class="pol-chip">你的选择：${escapeHtml(saved.selected)}</span>
                <span class="pol-chip pol-chip-ok">标准答案：${escapeHtml(cur.answer)}</span>
              </div>
              <div class="pol-quiz-expl">
                <strong>原版逐题解析：</strong>
                ${cur.explanation.split('\n').filter(Boolean).map(p => `<p>${escapeHtml(p)}</p>`).join('')}
              </div>
            </div>
          ` : ''}

          <details class="pol-q-map-details">
            <summary class="pol-details-summary">题号快跳面板（共 ${list.length} 题 · 绿对 / 红错）</summary>
            <div class="pol-q-dot-grid">${jumpDots}</div>
          </details>
        </section>
      `;
    }

    el.innerHTML = `
      <section class="card pol-toolbar">
        <div class="pol-pill-row">${chapterPills}</div>
        <div class="pol-filter-row">
          <div class="pol-toggle-group">${filterBtns}</div>
          <input type="search" class="pol-search-input" data-action="q-search" value="${escapeHtml(state.quizSearch)}" placeholder="按题号、年份或关键词搜索 133 题（如 2026 / 民营经济 / 根本）…" aria-label="搜索政治遴选题">
          <button type="button" class="btn btn-sm btn-danger-ghost" data-action="q-reset-all">清空作答记录</button>
        </div>
      </section>
      ${cardHtml}
    `;
  }

  function renderKnowledgePanel() {
    const el = root.querySelector('#polInnerKnowledge');
    if (!el || !state.data.knowledge) return;

    const decks = state.data.knowledge.pairDrills || [];
    const curDeck = decks[state.pairDeckIdx];
    const pairs = curDeck?.pairs || [];
    const deckTabs = decks.map((d, i) => `
      <button type="button" class="pill-btn ${i === state.pairDeckIdx ? 'active' : ''}" data-action="pair-deck" data-idx="${i}">${escapeHtml(d.title)}</button>
    `).join('');

    const leftCol = pairs.map((p, i) => {
      const done = state.pairMatched.has(i);
      const sel = state.pairSelLeft === i;
      return `
        <button type="button" class="pol-pair-btn ${done ? 'is-matched' : ''} ${sel ? 'is-selected' : ''}"
          data-action="pair-left" data-idx="${i}" ${done ? 'disabled' : ''}>
          <span class="pol-pair-badge">${i + 1}</span>
          <span>${escapeHtml(p.left)}</span>
        </button>
      `;
    }).join('');

    const rightCol = state.pairRightOrder.map((origIdx) => {
      const p = pairs[origIdx];
      if (!p) return '';
      const done = state.pairMatched.has(origIdx);
      const wrong = state.pairWrongFlash === origIdx;
      return `
        <button type="button" class="pol-pair-btn ${done ? 'is-matched' : ''} ${wrong ? 'is-wrong' : ''}"
          data-action="pair-right" data-orig="${origIdx}" ${done ? 'disabled' : ''}>
          <span>${escapeHtml(p.right)}</span>
        </button>
      `;
    }).join('');

    const pairHtml = curDeck ? `
      <section class="card pol-pair-card" aria-label="高频易混考点配对器">
        <div class="pol-qj-head">
          <div>
            <span class="badge-chip badge-purple">🧩 高频易混配对器</span>
            <h3 class="pol-block-title">${escapeHtml(curDeck.title)}</h3>
            <p class="pol-sub-desc">${escapeHtml(curDeck.desc)}（先点左列，再点右列匹配）</p>
          </div>
          <div class="pol-qj-meta">
            <span>已完成 <strong>${state.pairMatched.size}</strong> / ${pairs.length}</span>
            <button type="button" class="btn btn-ghost btn-sm" data-action="pair-reset">洗牌重玩</button>
          </div>
        </div>
        <div class="pol-pill-row">${deckTabs}</div>
        <div class="pol-pair-board">
          <div class="pol-pair-col">${leftCol}</div>
          <div class="pol-pair-col">${rightCol}</div>
        </div>
        ${state.pairMatched.size === pairs.length ? '<div class="pol-pair-done">✓ 本组配对全对！帽子与时间轴彻底焊死，点上方切换下一组。</div>' : ''}
      </section>
    ` : '';

    // 100 Knowledge Points
    const allK = state.data.knowledge.items || [];
    const subjects = state.data.knowledge.subjects || ['马原', '史纲', '其他'];
    const subTopics = [...new Set(allK.filter(x => state.kSubject === 'all' || x.subject === state.kSubject).map(x => x.subTopic))];
    const kw = state.kSearch.trim().toLowerCase();

    const filteredK = allK.filter((it) => {
      if (state.kSubject !== 'all' && it.subject !== state.kSubject) return false;
      if (state.kSubTopic !== 'all' && it.subTopic !== state.kSubTopic) return false;
      if (state.kStarOnly && !store.politicsStarred.has(it.id)) return false;
      if (state.kHideMastered && store.politicsMastered.has(it.id)) return false;
      if (kw) {
        const hay = `${it.num} ${it.subject} ${it.subTopic} ${it.title} ${it.facts.map(f => `${f.prompt} ${f.answer}`).join(' ')}`.toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });

    const subjPills = [
      `<button type="button" class="pill-btn ${state.kSubject === 'all' ? 'active' : ''}" data-action="k-subj" data-val="all">全部 (${allK.length})</button>`,
      ...subjects.map(s => `<button type="button" class="pill-btn ${state.kSubject === s ? 'active' : ''}" data-action="k-subj" data-val="${escapeHtml(s)}">${escapeHtml(s)} (${allK.filter(x => x.subject === s).length})</button>`),
    ].join('');

    const subTopicPills = subTopics.length > 1 ? [
      `<button type="button" class="pill-btn pill-btn-sm ${state.kSubTopic === 'all' ? 'active' : ''}" data-action="k-subt" data-val="all">全部子专题</button>`,
      ...subTopics.map(st => `<button type="button" class="pill-btn pill-btn-sm ${state.kSubTopic === st ? 'active' : ''}" data-action="k-subt" data-val="${escapeHtml(st)}">${escapeHtml(st)}</button>`),
    ].join('') : '';

    const kCardsHtml = filteredK.length
      ? filteredK.map((it) => {
          const starred = store.politicsStarred.has(it.id);
          const mastered = store.politicsMastered.has(it.id);
          const factsHtml = it.facts.map((f, idx) => {
            const fKey = `${it.id}-${idx}`;
            const masked = state.kMask && !state.kRevealed.has(fKey);
            const isVerdict = f.verdict === 'wrong' || f.verdict === 'right';
            const ansHtml = Array.isArray(f.segments) && f.segments.length
              ? renderSegments(f.segments, false)
              : escapeHtml(f.answer);
            const promptHtml = Array.isArray(f.promptSegments) && f.promptSegments.length
              ? renderSegments(f.promptSegments, false)
              : escapeHtml(f.prompt || '');

            if (f.verdict === 'wrong') {
              return `
                <li class="pol-fact-row pol-fact-entry pol-entry-wrong">
                  <span class="pol-verdict-pill pol-verdict-wrong"><span aria-hidden="true">❌</span> 错</span>
                  <button type="button" class="pol-mask-val pol-mask-flex ${masked ? 'is-masked' : ''}" data-action="k-reveal" data-key="${fKey}">
                    ${ansHtml}
                  </button>
                </li>
              `;
            }
            if (f.verdict === 'right') {
              return `
                <li class="pol-fact-row pol-fact-entry pol-entry-right">
                  <span class="pol-verdict-pill pol-verdict-right"><span aria-hidden="true">✅</span> 对</span>
                  <button type="button" class="pol-mask-val pol-mask-flex ${masked ? 'is-masked' : ''}" data-action="k-reveal" data-key="${fKey}">
                    ${ansHtml}
                  </button>
                </li>
              `;
            }
            if (f.kind === 'mnemonic') {
              return `
                <li class="pol-fact-row pol-fact-entry pol-fact-mnemonic">
                  <span class="pol-verdict-pill pol-verdict-mnemonic"><span aria-hidden="true">✅</span> 口诀</span>
                  <button type="button" class="pol-mask-val pol-mask-flex ${masked ? 'is-masked' : ''}" data-action="k-reveal" data-key="${fKey}">
                    ${ansHtml}
                  </button>
                </li>
              `;
            }

            const rowCls = f.kind === 'warn'
              ? 'pol-fact-row pol-fact-warn'
              : (f.kind === 'section' ? 'pol-fact-row pol-fact-section' : 'pol-fact-row');

            if (f.prompt) {
              return `
                <li class="${rowCls}">
                  <span class="pol-fact-prompt">${promptHtml}：</span>
                  <button type="button" class="pol-mask-val ${masked ? 'is-masked' : ''}" data-action="k-reveal" data-key="${fKey}">
                    ${ansHtml}
                  </button>
                </li>
              `;
            }
            return `
              <li class="${rowCls}">
                <button type="button" class="pol-mask-val pol-mask-full ${masked ? 'is-masked' : ''}" data-action="k-reveal" data-key="${fKey}">
                  ${ansHtml}
                </button>
              </li>
            `;
          }).join('');

          return `
            <article class="card pol-k-card ${mastered ? 'is-mastered' : ''}">
              <div class="pol-card-head">
                <div class="pol-card-title-wrap">
                  <span class="pol-num-tag">考点 ${String(it.num).padStart(3, '0')}</span>
                  <span class="pol-group-tag">${escapeHtml(it.subject)} · ${escapeHtml(it.subTopic)}</span>
                  <span class="pol-page-tag">P.${it.page}</span>
                </div>
                <div class="pol-card-actions">
                  <button type="button" class="pol-icon-toggle ${starred ? 'active-star' : ''}" data-action="pol-star" data-id="${it.id}" aria-pressed="${starred}">${starred ? '★ 重点' : '☆ 重点'}</button>
                  <button type="button" class="pol-icon-toggle ${mastered ? 'active-ok' : ''}" data-action="pol-master" data-id="${it.id}" aria-pressed="${mastered}">${mastered ? '✓ 已背会' : '✓ 背会'}</button>
                </div>
              </div>
              <h4 class="pol-card-title">${escapeHtml(it.title)}</h4>
              <ul class="pol-fact-list">${factsHtml}</ul>
            </article>
          `;
        }).join('')
      : '<div class="card pol-empty">当前筛选条件下无匹配知识点。</div>';

    el.innerHTML = `
      ${pairHtml}
      <section class="card pol-toolbar">
        <div class="pol-pill-row">${subjPills}</div>
        ${subTopicPills ? `<div class="pol-pill-row pol-pill-row-sub">${subTopicPills}</div>` : ''}
        <div class="pol-filter-row">
          <input type="search" class="pol-search-input" data-action="k-search" value="${escapeHtml(state.kSearch)}" placeholder="搜索 100 个一页纸核心考点（如 枢纽 / 遵义会议 / 土地 / 矛盾）…" aria-label="搜索政治核心知识点">
          <div class="pol-toggle-group">
            <button type="button" class="btn btn-sm ${state.kMask ? 'btn-primary' : 'btn-ghost'}" data-action="k-mask">默写遮罩：${state.kMask ? '开（点遮罩翻开）' : '关'}</button>
            <button type="button" class="btn btn-sm ${state.kStarOnly ? 'btn-primary' : 'btn-ghost'}" data-action="k-toggle" data-flag="kStarOnly">☆ 只看重点</button>
            <button type="button" class="btn btn-sm ${state.kHideMastered ? 'btn-primary' : 'btn-ghost'}" data-action="k-toggle" data-flag="kHideMastered">隐藏已背会</button>
          </div>
          <span class="pol-count-note">显示 <strong>${filteredK.length}</strong> / ${allK.length} 条</span>
        </div>
        <div class="pol-legend-bar" aria-label="知识点标注图例">
          <span class="pol-legend-item"><span class="pol-verdict-pill pol-verdict-right"><span aria-hidden="true">✅</span> 对</span> 正确结论</span>
          <span class="pol-legend-item"><span class="pol-verdict-pill pol-verdict-wrong"><span aria-hidden="true">❌</span> 错</span> 易错陷阱辨析</span>
          <span class="pol-legend-item"><span class="pol-verdict-pill pol-verdict-mnemonic"><span aria-hidden="true">✅</span> 口诀</span> 速记口诀</span>
          <span class="pol-legend-item"><mark class="pol-hl pol-hl-red">红字</mark> / <span class="pol-hl-blue">蓝字</span> 原书核心得分词</span>
        </div>
      </section>
      <div class="pol-k-grid">${kCardsHtml}</div>
    `;
  }

  function renderCaPanel() {
    const el = root.querySelector('#polInnerCa');
    if (!el || !state.data.ca) return;

    const meta = state.data.ca.meta || {};
    const allTopics = state.data.ca.topics || [];
    const kw = state.caSearch.trim().toLowerCase();

    const filteredTopics = allTopics
      .filter(t => state.caScope === 'all' || t.scope === state.caScope)
      .map((t) => {
        const items = t.items.filter((it) => {
          if (state.caStarOnly && !store.politicsStarred.has(it.id)) return false;
          if (state.caHideMastered && store.politicsMastered.has(it.id)) return false;
          if (kw) {
            const hay = `${t.title} ${it.lead} ${it.points.join(' ')}`.toLowerCase();
            if (!hay.includes(kw)) return false;
          }
          return true;
        });
        return { ...t, items };
      })
      .filter(t => t.items.length > 0);

    const visibleItemsCount = filteredTopics.reduce((acc, t) => acc + t.items.length, 0);
    const allExpanded = filteredTopics.length > 0 && filteredTopics.every(t => state.caAllOpen || state.caOpenTopics.has(t.id) || Boolean(kw));

    const topicsHtml = filteredTopics.length
      ? filteredTopics.map((t) => {
          const isOpen = state.caAllOpen || state.caOpenTopics.has(t.id) || Boolean(kw);
          const rowsHtml = t.items.map((it) => {
            const starred = store.politicsStarred.has(it.id);
            const mastered = store.politicsMastered.has(it.id);
            const ptsHtml = it.points.map((pt, pIdx) => {
              const pKey = `${it.id}-${pIdx}`;
              const masked = state.caMask && !state.caRevealed.has(pKey);
              return `
                <li>
                  <button type="button" class="pol-mask-val pol-mask-full ${masked ? 'is-masked' : ''}" data-action="ca-reveal" data-key="${pKey}">
                    ${escapeHtml(pt)}
                  </button>
                </li>
              `;
            }).join('');
            return `
              <div class="pol-ca-item ${mastered ? 'is-mastered' : ''}">
                <div class="pol-ca-item-head">
                  <span class="pol-ca-num">#${it.num}</span>
                  <div class="pol-ca-lead">${escapeHtml(it.lead)}</div>
                  <div class="pol-card-actions">
                    <button type="button" class="pol-icon-toggle ${starred ? 'active-star' : ''}" data-action="pol-star" data-id="${it.id}" aria-pressed="${starred}">${starred ? '★' : '☆'}</button>
                    <button type="button" class="pol-icon-toggle ${mastered ? 'active-ok' : ''}" data-action="pol-master" data-id="${it.id}" aria-pressed="${mastered}">✓</button>
                  </div>
                </div>
                ${ptsHtml ? `<ul class="pol-ca-points">${ptsHtml}</ul>` : ''}
              </div>
            `;
          }).join('');

          return `
            <details class="card pol-ca-topic" data-topic-id="${escapeHtml(t.id)}" ${isOpen ? 'open' : ''}>
              <summary class="pol-ca-summary">
                <span class="pol-ca-summary-main">
                  <span class="badge-chip ${t.scope === 'domestic' ? 'badge-rose' : 'badge-sky'}">${escapeHtml(t.scopeLabel)}</span>
                  <span class="pol-ca-title">${escapeHtml(t.numCn)}、${escapeHtml(t.title)}</span>
                </span>
                <span class="pol-ca-count">${t.items.length} 条 · P.${t.page}</span>
              </summary>
              <div class="pol-ca-body">${rowsHtml}</div>
            </details>
          `;
        }).join('')
      : '<div class="card pol-empty">当前筛选条件下无匹配时政条目。</div>';

    el.innerHTML = `
      <section class="card pol-toolbar">
        <div class="pol-pill-row">
          <button type="button" class="pill-btn ${state.caScope === 'all' ? 'active' : ''}" data-action="ca-scope" data-val="all">全部时政 (${meta.totalTopics || 25} 专题 · ${meta.totalItems || 269} 条)</button>
          <button type="button" class="pill-btn ${state.caScope === 'domestic' ? 'active' : ''}" data-action="ca-scope" data-val="domestic">国内重点时政 (${meta.domesticTopics || 14} 专题 · ${meta.domesticItems || 197} 条)</button>
          <button type="button" class="pill-btn ${state.caScope === 'intl' ? 'active' : ''}" data-action="ca-scope" data-val="intl">国际重点时政 (${meta.intlTopics || 11} 专题 · ${meta.intlItems || 72} 条)</button>
        </div>
        <div class="pol-filter-row">
          <input type="search" class="pol-search-input" data-action="ca-search" value="${escapeHtml(state.caSearch)}" placeholder="搜索肖重点时政（如 十五五 / 新质生产力 / 人工智能 / 上合 / 金砖）…" aria-label="搜索肖重点时政">
          <div class="pol-toggle-group">
            <button type="button" class="btn btn-sm ${state.caMask ? 'btn-primary' : 'btn-ghost'}" data-action="ca-mask">要点遮罩：${state.caMask ? '开' : '关'}</button>
            <button type="button" class="btn btn-sm btn-ghost" data-action="ca-toggle-all" aria-expanded="${allExpanded ? 'true' : 'false'}">${allExpanded ? '全部收起' : '全部展开'}</button>
            <button type="button" class="btn btn-sm ${state.caStarOnly ? 'btn-primary' : 'btn-ghost'}" data-action="ca-toggle" data-flag="caStarOnly">☆ 重点</button>
            <button type="button" class="btn btn-sm ${state.caHideMastered ? 'btn-primary' : 'btn-ghost'}" data-action="ca-toggle" data-flag="caHideMastered">隐藏已背</button>
          </div>
          <span class="pol-count-note">显示 <strong>${visibleItemsCount}</strong> 条</span>
        </div>
      </section>
      <section class="pol-ca-accordion" aria-label="肖秀荣重点时政专题列表">
        ${topicsHtml}
      </section>
    `;
  }

  function renderTimelinePanel() {
    const el = root.querySelector('#polInnerTimeline');
    const tl = state.data.timeline;
    if (!el) return;
    if (!tl || !Array.isArray(tl.events)) {
      el.innerHTML = '<section class="card pol-empty">史纲与时政时间轴数据暂未加载。</section>';
      return;
    }

    const eras = tl.eras || [];
    const threads = tl.threads || [];
    const threadLabelMap = new Map(threads.map((t) => [t.id, t.label]));
    const allEvents = tl.events || [];
    const kw = state.tlSearch.trim().toLowerCase();

    const filtered = allEvents.filter((ev) => {
      if (state.tlEra !== 'all' && ev.eraId !== state.tlEra) return false;
      if (state.tlThread !== 'all' && !(ev.tags || []).includes(state.tlThread)) return false;
      if (state.tlBoundaryOnly && !ev.isBoundary) return false;
      if (state.tlStarOnly && !store.politicsStarred.has(ev.id)) return false;
      if (state.tlHideMastered && store.politicsMastered.has(ev.id)) return false;
      if (kw) {
        const hay = `${ev.dateLabel} ${ev.location || ''} ${ev.title} ${ev.hat} ${ev.summary} ${ev.confuseWith || ''} ${ev.boundaryLabel || ''}`.toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });

    // 1. Horizontal Era Ribbon (matches user's horizontal dashed-period sketch)
    const ribbonSegmentsHtml = eras
      .map((era) => {
        const active = state.tlEra === era.id;
        const cnt = allEvents.filter((x) => x.eraId === era.id).length;
        return `
          <button
            type="button"
            class="pol-tl-seg ${active ? 'is-active' : ''}"
            data-tone="${escapeHtml(era.tone)}"
            data-action="tl-era"
            data-val="${escapeHtml(era.id)}"
            aria-pressed="${active ? 'true' : 'false'}"
          >
            <span class="pol-tl-seg-name">${escapeHtml(era.name.replace(/战争时期$|革命时期$|建设新时期$|革命与建设时期$|至 2026 时政$/, '').replace(/^中国特色社会主义/, ''))}</span>
            <span class="pol-tl-seg-span">${escapeHtml(era.span)}</span>
            <span class="pol-tl-seg-cnt">${cnt} 节点</span>
          </button>
        `;
      })
      .join('');

    // 2. Anti-confusion Drill Box (Order + Hat Match) inside searchable <details>
    const orderDrills = tl.orderDrills || [];
    const hatDrills = tl.hatDrills || [];
    let drillBodyHtml = '';

    if (state.tlDrillMode === 'order' && orderDrills.length) {
      const cur = orderDrills[state.tlOrderIdx] || orderDrills[0];
      const items = cur.items || [];
      const orderTabs = orderDrills
        .map(
          (d, i) => `
          <button type="button" class="pill-btn ${i === state.tlOrderIdx ? 'active' : ''}" data-action="tl-order-deck" data-idx="${i}">
            排雷组 ${i + 1}
          </button>`
        )
        .join('');

      const isDone = state.tlOrderPicked.length === items.length;
      const isAllRight = isDone && state.tlOrderPicked.every((origIdx, pos) => origIdx === pos);

      const poolHtml = state.tlOrderShuffled
        .map((origIdx) => {
          const item = items[origIdx];
          const chosenPos = state.tlOrderPicked.indexOf(origIdx);
          const isPicked = chosenPos >= 0;
          return `
            <button
              type="button"
              class="pol-tl-ord-btn ${isPicked ? 'is-picked' : ''}"
              data-action="tl-order-pick"
              data-orig="${origIdx}"
              ${isDone ? 'disabled' : ''}
            >
              <span class="pol-tl-ord-seq">${isPicked ? chosenPos + 1 : '○'}</span>
              <span class="pol-tl-ord-txt">${escapeHtml(item.label)}</span>
              ${isDone ? `<span class="pol-tl-ord-date">${escapeHtml(item.date)}</span>` : ''}
            </button>
          `;
        })
        .join('');

      const verdictHtml = isDone
        ? `
          <div class="pol-tl-ord-verdict ${isAllRight ? 'is-ok' : 'is-err'}">
            <strong>${isAllRight ? '✅ 先后顺序全对！这条脉络已经焊死。' : '❌ 顺序有交叉！正确时间链如下：'}</strong>
            <ol class="pol-tl-ord-ans">
              ${items.map((it) => `<li><code>${escapeHtml(it.date)}</code> · ${escapeHtml(it.label)}</li>`).join('')}
            </ol>
            <p class="pol-tl-ord-exp">${escapeHtml(cur.explain)}</p>
          </div>
        `
        : `<p class="pol-tl-ord-progress">已依次选定 <strong>${state.tlOrderPicked.length} / ${items.length}</strong> 个事件（点击已选可撤销，排满 4 项自动核对）</p>`;

      drillBodyHtml = `
        <div class="pol-tl-drill-decks">${orderTabs}</div>
        <div class="pol-tl-drill-prompt">
          <strong>${escapeHtml(cur.title)}</strong>
          <span>${escapeHtml(cur.hint)}</span>
        </div>
        <div class="pol-tl-ord-grid">${poolHtml}</div>
        ${verdictHtml}
        <div class="pol-tl-drill-footer">
          <button type="button" class="btn btn-subtle btn-sm" data-action="tl-order-reset">重洗本组</button>
          <button type="button" class="btn btn-primary btn-sm" data-action="tl-order-next">下一组排序 →</button>
        </div>
      `;
    } else if (hatDrills.length) {
      const cur = hatDrills[state.tlHatIdx] || hatDrills[0];
      const pairs = cur.pairs || [];
      const hatTabs = hatDrills
        .map(
          (d, i) => `
          <button type="button" class="pill-btn ${i === state.tlHatIdx ? 'active' : ''}" data-action="tl-hat-deck" data-idx="${i}">
            配帽组 ${i + 1}
          </button>`
        )
        .join('');
      const allMatched = state.tlHatMatched.size === pairs.length;

      const leftHtml = pairs
        .map((p, idx) => {
          const matched = state.tlHatMatched.has(idx);
          const sel = state.tlHatSelLeft === idx;
          return `
            <button type="button" class="pol-pair-btn ${matched ? 'is-matched' : ''} ${sel ? 'is-selected' : ''}"
              data-action="tl-hat-left" data-idx="${idx}" ${matched ? 'disabled' : ''}>
              ${matched ? '✓ ' : ''}${escapeHtml(p.left)}
            </button>
          `;
        })
        .join('');

      const rightHtml = state.tlHatRightOrder
        .map((origIdx) => {
          const p = pairs[origIdx];
          if (!p) return '';
          const matched = state.tlHatMatched.has(origIdx);
          const wrong = state.tlHatWrongFlash === origIdx;
          return `
            <button type="button" class="pol-pair-btn ${matched ? 'is-matched' : ''} ${wrong ? 'is-wrong' : ''}"
              data-action="tl-hat-right" data-orig="${origIdx}" ${matched ? 'disabled' : ''}>
              ${matched ? '✓ ' : ''}${escapeHtml(p.right)}
            </button>
          `;
        })
        .join('');

      drillBodyHtml = `
        <div class="pol-tl-drill-decks">${hatTabs}</div>
        <div class="pol-tl-drill-prompt">
          <strong>${escapeHtml(cur.title)}</strong>
          <span>先点左侧事件/会议，再点右侧对应的官方帽子（已配对 ${state.tlHatMatched.size} / ${pairs.length}）</span>
        </div>
        <div class="pol-pair-board">
          <div class="pol-pair-col">${leftHtml}</div>
          <div class="pol-pair-col">${rightHtml}</div>
        </div>
        ${allMatched ? '<p class="pol-pair-done">✅ 本组 4 顶官方帽子全部配对正确！</p>' : ''}
        <div class="pol-tl-drill-footer">
          <button type="button" class="btn btn-subtle btn-sm" data-action="tl-hat-reset">重洗本组</button>
        </div>
      `;
    }

    // 3. Thread Filter Pills
    const threadPillsHtml = threads
      .map((th) => {
        const cnt = th.id === 'all' ? allEvents.length : allEvents.filter((x) => (x.tags || []).includes(th.id)).length;
        return `
          <button type="button" class="pill-btn ${state.tlThread === th.id ? 'active' : ''}" data-action="tl-thread" data-val="${escapeHtml(th.id)}">
            ${escapeHtml(th.label)} (${cnt})
          </button>
        `;
      })
      .join('');

    // 4. Era-Banded Vertical Timeline
    const erasToShow = eras
      .map((era) => ({
        era,
        items: filtered.filter((ev) => ev.eraId === era.id),
      }))
      .filter((g) => g.items.length > 0);

    const bandsHtml = erasToShow.length
      ? erasToShow
          .map(({ era, items }, bandIdx) => {
            const pivotCnt = items.filter((x) => x.isBoundary).length;
            const nodesHtml = items
              .map((ev) => {
                const starred = store.politicsStarred.has(ev.id);
                const mastered = store.politicsMastered.has(ev.id);
                const revealed = !state.tlMask || state.tlRevealed.has(ev.id);
                const tagChips = (ev.tags || [])
                  .filter((t) => t !== 'boundary')
                  .slice(0, 3)
                  .map((t) => `<span class="pol-tl-tag pol-tl-tag-${escapeHtml(t)}">${escapeHtml(threadLabelMap.get(t) || t)}</span>`)
                  .join('');

                const hatBlock = revealed
                  ? `<div class="pol-tl-hat">
                       <span class="pol-tl-hat-label">核心意义</span>
                       <span class="pol-tl-hat-text">${escapeHtml(ev.hat)}</span>
                       ${state.tlMask ? `<button type="button" class="pol-tl-remask" data-action="tl-reveal" data-id="${escapeHtml(ev.id)}">收起</button>` : ''}
                     </div>`
                  : `<button type="button" class="pol-tl-mask-btn" data-action="tl-reveal" data-id="${escapeHtml(ev.id)}" aria-label="显示「${escapeHtml(ev.title)}」的核心意义与帽子">
                       <span aria-hidden="true">👁️</span> 点击核对核心意义与官方帽子
                     </button>`;

                return `
                  <article class="pol-tl-node ${ev.isBoundary ? 'is-boundary' : ''} ${mastered ? 'is-mastered' : ''} ${starred ? 'is-starred' : ''}" data-id="${escapeHtml(ev.id)}">
                    <span class="pol-tl-dot" aria-hidden="true"></span>
                    <div class="pol-tl-card">
                      <div class="pol-tl-card-head">
                        <div class="pol-tl-meta-left">
                          <time class="pol-tl-date">${escapeHtml(ev.dateLabel)}</time>
                          ${ev.location ? `<span class="pol-tl-loc">${escapeHtml(ev.location)}</span>` : ''}
                          ${ev.isBoundary ? `<span class="pol-tl-pivot-pill">分界枢纽 · ${escapeHtml(ev.boundaryLabel)}</span>` : ''}
                          ${tagChips}
                        </div>
                        <div class="pol-card-actions">
                          <button type="button" class="pol-icon-toggle ${starred ? 'active-star' : ''}" data-action="pol-star" data-id="${escapeHtml(ev.id)}" aria-pressed="${starred}" aria-label="星标 ${escapeHtml(ev.title)}">${starred ? '★' : '☆'}</button>
                          <button type="button" class="pol-icon-toggle ${mastered ? 'active-ok' : ''}" data-action="pol-master" data-id="${escapeHtml(ev.id)}" aria-pressed="${mastered}" aria-label="标记已熟 ${escapeHtml(ev.title)}">✓</button>
                        </div>
                      </div>
                      <h4 class="pol-tl-title">${escapeHtml(ev.title)}</h4>
                      ${hatBlock}
                      <p class="pol-tl-summary">${escapeHtml(ev.summary)}</p>
                      ${ev.confuseWith ? `<p class="pol-tl-confuse"><strong>防搞反辨析：</strong>${escapeHtml(ev.confuseWith)}</p>` : ''}
                    </div>
                  </article>
                `;
              })
              .join('');

            return `
              <section class="pol-tl-era-band ${bandIdx > 0 ? 'has-divider' : ''}" data-era-id="${escapeHtml(era.id)}" data-tone="${escapeHtml(era.tone)}">
                <header class="pol-tl-era-head">
                  <div class="pol-tl-era-title-row">
                    <span class="pol-tl-era-num">阶段 0${era.index}</span>
                    <h3 class="pol-tl-era-name">${escapeHtml(era.name)}</h3>
                    <span class="pol-tl-era-meta">${items.length} 节点${pivotCnt ? ` · ${pivotCnt} 分界枢纽` : ''}</span>
                  </div>
                  <div class="pol-tl-era-span-row">
                    <span class="pol-tl-era-span">${escapeHtml(era.span)}</span>
                    <span class="pol-tl-era-sub">${escapeHtml(era.subtitle)}</span>
                  </div>
                </header>
                <div class="pol-tl-track">
                  ${nodesHtml}
                </div>
              </section>
            `;
          })
          .join('')
      : '<section class="card pol-empty">当前筛选条件下无匹配历史节点，可切回「全部时期 / 全部脉络」。</section>';

    el.innerHTML = `
      <!-- Top Horizontal 8-Era Ribbon -->
      <section class="card pol-tl-ribbon-card" aria-label="历史分期快速总览">
        <div class="pol-tl-ribbon-head">
          <div class="pol-tl-ribbon-head-left">
            <span class="badge-chip badge-indigo">1840 — 2026 全贯通</span>
            <strong class="pol-tl-ribbon-title">八大历史分期总览（点击任一分期单独聚焦，再点恢复全部）</strong>
          </div>
          ${state.tlEra !== 'all' ? '<button type="button" class="btn btn-subtle btn-sm" data-action="tl-era" data-val="all">恢复全部 8 个时期</button>' : '<span class="pol-tl-legend-note"><i class="pol-tl-legend-dot"></i> 柔和暖金边 = 分界枢纽 / 关键转折会议</span>'}
        </div>
        <div class="pol-tl-ribbon" role="group" aria-label="按历史时期筛选">
          ${ribbonSegmentsHtml}
        </div>
      </section>

      <!-- Collapsible Anti-Confusion Order & Hat Drill -->
      <details id="polTlDrillDetails" class="card pol-tl-drill-card" ${state.tlDrillOpen ? 'open' : ''}>
        <summary class="pol-tl-drill-summary">
          <span class="pol-tl-drill-summary-left">
            <span class="badge-chip badge-amber">⚡ 防搞反快测</span>
            <span>前后顺序排雷（${orderDrills.length} 组）＋ 意义帽子配对（${hatDrills.length} 组）——专治“单点会、串联就混”</span>
          </span>
          <span class="pol-ca-count">点此展开/收起</span>
        </summary>
        <div class="pol-tl-drill-body">
          <div class="pol-tl-drill-switch" role="group" aria-label="切换防搞反训练模式">
            <button type="button" class="btn btn-sm ${state.tlDrillMode === 'order' ? 'btn-primary' : 'btn-ghost'}" data-action="tl-drill-mode" data-val="order">⏱️ 先后排序排雷 (${orderDrills.length} 组)</button>
            <button type="button" class="btn btn-sm ${state.tlDrillMode === 'hat' ? 'btn-primary' : 'btn-ghost'}" data-action="tl-drill-mode" data-val="hat">🏷️ 意义帽子配对 (${hatDrills.length} 组)</button>
          </div>
          ${drillBodyHtml}
        </div>
      </details>

      <!-- Transverse Thread Filters & Search -->
      <section class="card pol-toolbar pol-tl-toolbar">
        <div class="pol-pill-row" role="group" aria-label="按专题脉络筛选">${threadPillsHtml}</div>
        <div class="pol-filter-row">
          <label for="polTlSearchInput" class="visually-hidden">搜索史纲与时政时间轴</label>
          <input id="polTlSearchInput" type="search" class="pol-search-input" data-action="tl-search" value="${escapeHtml(state.tlSearch)}" placeholder="搜年份、会议、著作、土地政策或 2026 时政（如 1935 / 土地 / 遵义 / 五中全会 / APEC）…">
          <div class="pol-toggle-group">
            <button type="button" class="btn btn-sm ${state.tlMask ? 'btn-primary' : 'btn-ghost'}" data-action="tl-mask">意义抽背：${state.tlMask ? '开' : '关'}</button>
            <button type="button" class="btn btn-sm ${state.tlBoundaryOnly ? 'btn-primary' : 'btn-ghost'}" data-action="tl-toggle" data-flag="tlBoundaryOnly">仅分界枢纽</button>
            <button type="button" class="btn btn-sm ${state.tlStarOnly ? 'btn-primary' : 'btn-ghost'}" data-action="tl-toggle" data-flag="tlStarOnly">☆ 重点</button>
            <button type="button" class="btn btn-sm ${state.tlHideMastered ? 'btn-primary' : 'btn-ghost'}" data-action="tl-toggle" data-flag="tlHideMastered">隐藏已熟</button>
          </div>
          <span class="pol-count-note">显示 <strong>${filtered.length}</strong> / ${allEvents.length} 节点</span>
        </div>
      </section>

      <!-- Main Continuous Era-Banded Timeline -->
      <div class="pol-tl-bands-wrap">
        ${bandsHtml}
      </div>
    `;
  }

  function render() {
    if (store.activeSubject !== 'politics') return;
    if (state.loading) {
      renderLoading();
      return;
    }
    if (state.error) {
      root.innerHTML = `<section class="card pol-empty">加载考研政治数据失败：${escapeHtml(state.error)}</section>`;
      return;
    }
    if (!state.loaded) return;

    // Preserve active search input focus/caret if user is typing
    const activeEl = document.activeElement;
    const focusedAction = activeEl?.dataset?.action || null;
    const selStart = typeof activeEl?.selectionStart === 'number' ? activeEl.selectionStart : null;

    root.innerHTML = renderHeroAndShell();
    renderMethodsPanel();
    renderQuizPanel();
    renderKnowledgePanel();
    renderTimelinePanel();
    renderCaPanel();

    if (focusedAction && ['m-search', 'q-search', 'k-search', 'tl-search', 'ca-search'].includes(focusedAction)) {
      const inp = root.querySelector(`[data-action="${focusedAction}"]`);
      if (inp) {
        inp.focus();
        if (selStart !== null) inp.setSelectionRange(selStart, selStart);
      }
    }
  }

  function activateSubTab(tabId, moveFocus = false) {
    state.activeTab = tabId;
    const tabs = [...root.querySelectorAll('.pol-tab[data-pol-tab]')];
    for (const tab of tabs) {
      const sel = tab.dataset.polTab === tabId;
      tab.setAttribute('aria-selected', String(sel));
      tab.tabIndex = sel ? 0 : -1;
      const panel = root.querySelector(`#pol-panel-${tab.dataset.polTab}`);
      if (panel) {
        panel.hidden = sel ? false : 'until-found';
      }
      if (sel) {
        tab.scrollIntoView?.({ block: 'nearest', inline: 'nearest', container: 'nearest' });
        if (moveFocus) tab.focus();
      }
    }
    const labelMap = {
      methods: '墓碑词与 3 秒排雷',
      quiz: '遴选 133 题实战',
      knowledge: '一页纸 100 考点与配对',
      timeline: '史纲与时政时间轴（1840–2026）',
      ca: '肖重点时政 25 专题',
    };
    if (store.activeSubject === 'politics') {
      document.title = `${labelMap[tabId] || '考研政治'} · 考研政治 | 研习台 · Kaoyan Studio`;
    }
  }

  // Find-in-page auto-sync for hidden="until-found" tab panels
  root.addEventListener('beforematch', (e) => {
    const panel = e.target.closest?.('[role="tabpanel"][id^="pol-panel-"]');
    if (!panel) return;
    const tabId = panel.id.replace('pol-panel-', '');
    if (tabId && tabId !== state.activeTab) {
      activateSubTab(tabId, false);
    }
  });

  // Track individual details toggle state for CA topics & Timeline drill
  root.addEventListener('toggle', (e) => {
    const det = e.target;
    if (!(det instanceof HTMLDetailsElement)) return;
    if (det.id === 'polTlDrillDetails') {
      state.tlDrillOpen = det.open;
      return;
    }
    if (!det.classList.contains('pol-ca-topic')) return;
    const tid = det.dataset.topicId;
    if (!tid) return;
    if (det.open) state.caOpenTopics.add(tid);
    else {
      state.caOpenTopics.delete(tid);
      state.caAllOpen = false;
    }
  }, { capture: true });

  // Delegated click interactions
  root.addEventListener('click', (e) => {
    const tabBtn = e.target.closest('.pol-tab[data-pol-tab]');
    if (tabBtn) {
      activateSubTab(tabBtn.dataset.polTab, false);
      return;
    }

    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const action = btn.dataset.action;

    if (action === 'pol-star') {
      const id = btn.dataset.id;
      if (store.politicsStarred.has(id)) store.politicsStarred.delete(id);
      else store.politicsStarred.add(id);
      store.notify('politics-star');
      return;
    }
    if (action === 'pol-master') {
      const id = btn.dataset.id;
      if (store.politicsMastered.has(id)) store.politicsMastered.delete(id);
      else store.politicsMastered.add(id);
      store.notify('politics-master');
      return;
    }

    // Tab 1: Quick Judge & Methods
    if (action === 'qj-pick') {
      const qjList = state.data.methods?.quickJudge || [];
      const cur = qjList[state.qjOrder[state.qjPos] ?? 0];
      if (!cur || state.qjPicked !== null) return;
      const val = btn.dataset.val === 'true';
      state.qjPicked = val;
      if (val === cur.verdict) {
        store.politicsJudgeStats.right += 1;
        store.politicsJudgeStats.streak += 1;
      } else {
        store.politicsJudgeStats.wrong += 1;
        store.politicsJudgeStats.streak = 0;
      }
      store.notify('politics-qj');
      return;
    }
    if (action === 'qj-next') {
      const len = state.qjOrder.length || 1;
      state.qjPos = (state.qjPos + 1) % len;
      state.qjPicked = null;
      renderMethodsPanel();
      return;
    }
    if (action === 'qj-prev') {
      const len = state.qjOrder.length || 1;
      state.qjPos = (state.qjPos - 1 + len) % len;
      state.qjPicked = null;
      renderMethodsPanel();
      return;
    }
    if (action === 'qj-shuffle') {
      const len = (state.data.methods?.quickJudge || []).length;
      state.qjOrder = shuffleIndices(len);
      state.qjPos = 0;
      state.qjPicked = null;
      store.politicsJudgeStats = { right: 0, wrong: 0, streak: 0 };
      store.notify('politics-qj-reset');
      showToast('已洗牌重开 3 秒排雷快判');
      return;
    }
    if (action === 'm-group') {
      state.methodGroup = btn.dataset.val;
      renderMethodsPanel();
      return;
    }
    if (action === 'm-toggle') {
      const flag = btn.dataset.flag;
      state[flag] = !state[flag];
      renderMethodsPanel();
      return;
    }

    // Tab 2: 133 Quiz
    if (action === 'q-chap') {
      state.quizChapter = btn.dataset.val;
      state.quizIdx = 0;
      state.quizPending = new Set();
      renderQuizPanel();
      return;
    }
    if (action === 'q-filter') {
      state.quizFilter = btn.dataset.val;
      state.quizIdx = 0;
      state.quizPending = new Set();
      renderQuizPanel();
      return;
    }
    if (action === 'q-opt') {
      const list = getFilteredQuiz();
      const cur = list[state.quizIdx];
      if (!cur || store.politicsAnswers[cur.id]) return;
      const key = btn.dataset.key;
      if (cur.type === 'single') {
        state.quizPending = new Set([key]);
        // Single choice: submit immediately for crisp flow
        const correct = key === cur.answer;
        store.politicsAnswers[cur.id] = { selected: key, correct };
        if (correct) store.politicsMistakes.delete(cur.id);
        else store.politicsMistakes.add(cur.id);
        state.quizPending = new Set();
        store.notify('politics-quiz');
      } else {
        if (state.quizPending.has(key)) state.quizPending.delete(key);
        else state.quizPending.add(key);
        renderQuizPanel();
      }
      return;
    }
    if (action === 'q-submit') {
      const list = getFilteredQuiz();
      const cur = list[state.quizIdx];
      if (!cur || state.quizPending.size === 0) return;
      const selected = [...state.quizPending].sort().join('');
      const correct = selected === cur.answer;
      store.politicsAnswers[cur.id] = { selected, correct };
      if (correct) store.politicsMistakes.delete(cur.id);
      else store.politicsMistakes.add(cur.id);
      state.quizPending = new Set();
      store.notify('politics-quiz');
      return;
    }
    if (action === 'q-retry') {
      const list = getFilteredQuiz();
      const cur = list[state.quizIdx];
      if (!cur) return;
      delete store.politicsAnswers[cur.id];
      state.quizPending = new Set();
      store.notify('politics-quiz-retry');
      return;
    }
    if (action === 'q-prev') {
      state.quizIdx = Math.max(0, state.quizIdx - 1);
      state.quizPending = new Set();
      renderQuizPanel();
      return;
    }
    if (action === 'q-next') {
      const list = getFilteredQuiz();
      state.quizIdx = Math.min(Math.max(0, list.length - 1), state.quizIdx + 1);
      state.quizPending = new Set();
      renderQuizPanel();
      return;
    }
    if (action === 'q-jump') {
      state.quizIdx = Number(btn.dataset.idx) || 0;
      state.quizPending = new Set();
      renderQuizPanel();
      return;
    }
    if (action === 'q-reset-all') {
      store.politicsAnswers = {};
      store.politicsMistakes = new Set();
      state.quizPending = new Set();
      state.quizIdx = 0;
      store.notify('politics-quiz-clear');
      showToast('已清空 133 题作答与错题记录');
      return;
    }

    // Tab 3: Pair Matcher & 100 Knowledge Points
    if (action === 'pair-deck') {
      resetPairDeck(Number(btn.dataset.idx) || 0);
      renderKnowledgePanel();
      return;
    }
    if (action === 'pair-reset') {
      resetPairDeck(state.pairDeckIdx);
      renderKnowledgePanel();
      return;
    }
    if (action === 'pair-left') {
      state.pairSelLeft = Number(btn.dataset.idx);
      state.pairWrongFlash = null;
      renderKnowledgePanel();
      return;
    }
    if (action === 'pair-right') {
      if (state.pairSelLeft === null) {
        showToast('请先点左侧一条帽子/事件，再点右侧对应结论');
        return;
      }
      const orig = Number(btn.dataset.orig);
      if (orig === state.pairSelLeft) {
        state.pairMatched.add(orig);
        state.pairSelLeft = null;
        state.pairWrongFlash = null;
      } else {
        state.pairWrongFlash = orig;
      }
      renderKnowledgePanel();
      return;
    }
    if (action === 'k-subj') {
      state.kSubject = btn.dataset.val;
      state.kSubTopic = 'all';
      renderKnowledgePanel();
      return;
    }
    if (action === 'k-subt') {
      state.kSubTopic = btn.dataset.val;
      renderKnowledgePanel();
      return;
    }
    if (action === 'k-mask') {
      state.kMask = !state.kMask;
      state.kRevealed = new Set();
      renderKnowledgePanel();
      return;
    }
    if (action === 'k-reveal') {
      if (!state.kMask) return;
      const key = btn.dataset.key;
      if (state.kRevealed.has(key)) state.kRevealed.delete(key);
      else state.kRevealed.add(key);
      renderKnowledgePanel();
      return;
    }
    if (action === 'k-toggle') {
      const flag = btn.dataset.flag;
      state[flag] = !state[flag];
      renderKnowledgePanel();
      return;
    }

    // Tab 4: Timeline (1840-2026)
    if (action === 'tl-era') {
      const val = btn.dataset.val;
      state.tlEra = state.tlEra === val && val !== 'all' ? 'all' : val;
      renderTimelinePanel();
      return;
    }
    if (action === 'tl-thread') {
      state.tlThread = btn.dataset.val;
      renderTimelinePanel();
      return;
    }
    if (action === 'tl-mask') {
      state.tlMask = !state.tlMask;
      state.tlRevealed = new Set();
      renderTimelinePanel();
      return;
    }
    if (action === 'tl-reveal') {
      const id = btn.dataset.id;
      if (id) {
        if (state.tlRevealed.has(id)) state.tlRevealed.delete(id);
        else state.tlRevealed.add(id);
        renderTimelinePanel();
      }
      return;
    }
    if (action === 'tl-toggle') {
      const flag = btn.dataset.flag;
      state[flag] = !state[flag];
      renderTimelinePanel();
      return;
    }
    if (action === 'tl-drill-mode') {
      state.tlDrillMode = btn.dataset.val;
      state.tlDrillOpen = true;
      renderTimelinePanel();
      return;
    }
    if (action === 'tl-order-deck') {
      resetTlOrderDrill(Number(btn.dataset.idx) || 0);
      renderTimelinePanel();
      return;
    }
    if (action === 'tl-order-reset') {
      resetTlOrderDrill(state.tlOrderIdx);
      renderTimelinePanel();
      return;
    }
    if (action === 'tl-order-next') {
      const total = (state.data.timeline?.orderDrills || []).length || 1;
      resetTlOrderDrill((state.tlOrderIdx + 1) % total);
      renderTimelinePanel();
      return;
    }
    if (action === 'tl-order-pick') {
      const orig = Number(btn.dataset.orig);
      const cur = state.data.timeline?.orderDrills?.[state.tlOrderIdx];
      if (!cur || state.tlOrderPicked.length >= (cur.items || []).length) return;
      const pos = state.tlOrderPicked.indexOf(orig);
      if (pos >= 0) {
        state.tlOrderPicked.splice(pos, 1);
      } else {
        state.tlOrderPicked.push(orig);
      }
      renderTimelinePanel();
      return;
    }
    if (action === 'tl-hat-deck') {
      resetTlHatDrill(Number(btn.dataset.idx) || 0);
      renderTimelinePanel();
      return;
    }
    if (action === 'tl-hat-reset') {
      resetTlHatDrill(state.tlHatIdx);
      renderTimelinePanel();
      return;
    }
    if (action === 'tl-hat-left') {
      state.tlHatSelLeft = Number(btn.dataset.idx);
      state.tlHatWrongFlash = null;
      renderTimelinePanel();
      return;
    }
    if (action === 'tl-hat-right') {
      if (state.tlHatSelLeft === null) {
        showToast('请先点左侧事件/会议，再点右侧对应帽子');
        return;
      }
      const orig = Number(btn.dataset.orig);
      if (orig === state.tlHatSelLeft) {
        state.tlHatMatched.add(orig);
        state.tlHatSelLeft = null;
        state.tlHatWrongFlash = null;
      } else {
        state.tlHatWrongFlash = orig;
      }
      renderTimelinePanel();
      return;
    }

    // Tab 5: Current Affairs
    if (action === 'ca-scope') {
      state.caScope = btn.dataset.val;
      renderCaPanel();
      return;
    }
    if (action === 'ca-mask') {
      state.caMask = !state.caMask;
      state.caRevealed = new Set();
      renderCaPanel();
      return;
    }
    if (action === 'ca-reveal') {
      if (!state.caMask) return;
      const key = btn.dataset.key;
      if (state.caRevealed.has(key)) state.caRevealed.delete(key);
      else state.caRevealed.add(key);
      renderCaPanel();
      return;
    }
    if (action === 'ca-toggle-all') {
      const expanded = btn.getAttribute('aria-expanded') === 'true';
      state.caAllOpen = !expanded;
      if (!state.caAllOpen) state.caOpenTopics.clear();
      renderCaPanel();
      return;
    }
    if (action === 'ca-toggle') {
      const flag = btn.dataset.flag;
      state[flag] = !state[flag];
      renderCaPanel();
    }
  });

  // Delegated search inputs
  root.addEventListener('input', (e) => {
    const inp = e.target;
    const action = inp?.dataset?.action;
    if (!action) return;
    if (action === 'm-search') {
      state.methodSearch = inp.value;
      renderMethodsPanel();
    } else if (action === 'q-search') {
      state.quizSearch = inp.value;
      state.quizIdx = 0;
      renderQuizPanel();
    } else if (action === 'k-search') {
      state.kSearch = inp.value;
      renderKnowledgePanel();
    } else if (action === 'tl-search') {
      state.tlSearch = inp.value;
      renderTimelinePanel();
      const restored = root.querySelector('[data-action="tl-search"]');
      if (restored) {
        restored.focus();
        const len = restored.value.length;
        restored.setSelectionRange(len, len);
      }
    } else if (action === 'ca-search') {
      state.caSearch = inp.value;
      renderCaPanel();
    }
  });

  // Keyboard arrow navigation for sub-tabs (tablist)
  root.addEventListener('keydown', (e) => {
    const tablist = e.target.closest('.pol-tablist');
    if (!tablist) return;
    const tabs = [...tablist.querySelectorAll('.pol-tab[data-pol-tab]')];
    const idx = tabs.indexOf(document.activeElement);
    if (idx === -1) return;
    let nextIdx = -1;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = tabs.length - 1;
    if (nextIdx >= 0) {
      e.preventDefault();
      activateSubTab(tabs[nextIdx].dataset.polTab, true);
    }
  });

  return {
    activate() {
      document.title = '考研政治 · 排雷、考点与时政冲刺 | 研习台 · Kaoyan Studio';
      if (!state.loaded) {
        ensureLoaded();
      } else {
        render();
        activateSubTab(state.activeTab, false);
      }
    },
    render,
    getPrintSummary() {
      const map = {
        methods: '导出范围：考研政治 · 73 条解题方法与墓碑词',
        quiz: '导出范围：考研政治 · 133 题遴选单多选实战',
        knowledge: '导出范围：考研政治 · 一页纸 100 核心考点',
        timeline: '导出范围：考研政治 · 1840–2026 史纲与时政时间轴',
        ca: '导出范围：考研政治 · 肖重点时政 25 专题',
      };
      return map[state.activeTab] || '导出科目：考研政治';
    },
  };
}
