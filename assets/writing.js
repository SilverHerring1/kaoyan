import { escapeHtml, showToast, speakText } from './app.js';

// ============================================================================
// Copy Button Utility (modern-web-guidance: copy-button)
// - Uses Invoker Commands (`command="--copy"` + `commandfor="<id>"`) with
//   single-path fallback when `CommandEvent` is unavailable.
// - Async Clipboard API with last-resort `execCommand` fallback.
// - Live region bubble sits outside the button and toggles via opacity.
// ============================================================================
const copyTimers = new WeakMap();
let lastCopyAnnounced = '';
let copyHandlersBound = false;

function legacyCopy(text) {
  const previousFocus = document.activeElement;
  const field = Object.assign(document.createElement('textarea'), { value: text });
  field.setAttribute('readonly', '');
  field.style.cssText = 'position:fixed;inset-block-start:0;opacity:0';
  document.body.append(field);
  field.select();
  try {
    return document.execCommand('copy');
  } finally {
    field.remove();
    previousFocus?.focus({ preventScroll: true });
  }
}

function reportCopy(button, ok) {
  const tip = button.nextElementSibling;
  clearTimeout(copyTimers.get(button));
  button.removeAttribute('data-copied');
  button.removeAttribute('data-failed');
  let message = ok ? '已复制' : '复制失败';
  if (message === lastCopyAnnounced) message += '\u00A0';
  lastCopyAnnounced = message;

  if (tip) tip.textContent = '';
  void button.offsetWidth;
  button.setAttribute(ok ? 'data-copied' : 'data-failed', '');
  if (tip) {
    requestAnimationFrame(() => {
      tip.textContent = message;
    });
  }
  copyTimers.set(
    button,
    setTimeout(() => {
      button.removeAttribute('data-copied');
      button.removeAttribute('data-failed');
      if (tip) tip.textContent = '';
    }, 2000)
  );
}

async function performCopy(button, target) {
  const text = target.matches('input, textarea') ? target.value : target.innerText.trim();
  await copyPlainText(button, text);
}

async function copyPlainText(button, text) {
  const clean = String(text || '').trim();
  if (!clean) return;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(clean);
    } else if (!legacyCopy(clean)) {
      throw new Error('Copy failed');
    }
    reportCopy(button, true);
  } catch {
    if (legacyCopy(clean)) {
      reportCopy(button, true);
    } else {
      reportCopy(button, false);
    }
  }
}

function ensureCopyCommandHandler() {
  if (copyHandlersBound) return;
  copyHandlersBound = true;
  if ('CommandEvent' in window) {
    document.addEventListener(
      'command',
      (event) => {
        if (event.command === '--copy' && event.source && event.target) {
          performCopy(event.source, event.target);
        }
      },
      true
    );
  } else {
    document.addEventListener('click', (event) => {
      if (event.defaultPrevented) return;
      const button = event.target.closest('button[command="--copy"]');
      if (!button) return;
      const targetId = button.getAttribute('commandfor');
      const target = targetId ? document.getElementById(targetId) : null;
      if (target) performCopy(button, target);
    });
  }
}

// ============================================================================
// Polite Error Announcer & Post-Interaction Validation Helpers
// (modern-web-guidance: validate-input-after-interaction)
// ============================================================================
let politeAnnouncer = null;
let announceTimer = 0;

function announcePolite(msg) {
  if (!politeAnnouncer) {
    politeAnnouncer = document.createElement('div');
    politeAnnouncer.setAttribute('aria-live', 'polite');
    politeAnnouncer.className = 'visually-hidden';
    document.body.append(politeAnnouncer);
  }
  clearTimeout(announceTimer);
  politeAnnouncer.textContent = '';
  announceTimer = setTimeout(() => {
    politeAnnouncer.textContent = msg;
  }, 250);
}

function linkErrorDesc(inputEl, errorId, shown) {
  const ids = (inputEl.getAttribute('aria-describedby') || '')
    .split(/\s+/)
    .filter((id) => id && id !== errorId);
  if (shown) ids.push(errorId);
  if (ids.length) inputEl.setAttribute('aria-describedby', ids.join(' '));
  else inputEl.removeAttribute('aria-describedby');
}

function normalizeAnswer(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[“”"'`.,;:!?—–-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function countEnglishWords(text) {
  const clean = String(text || '').replace(/\{[^}]+\}/g, 'slot');
  const matches = clean.match(/[A-Za-z0-9]+(?:[-'][A-Za-z0-9]+)*/g);
  return matches ? matches.length : 0;
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// ============================================================================
// Slot Resolution & Rendering Helpers
// ============================================================================
function resolveTemplateText(template, fillMap, useExample) {
  if (!useExample) return template;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, key) => {
    return fillMap && Object.prototype.hasOwnProperty.call(fillMap, key) && fillMap[key]
      ? fillMap[key]
      : match;
  });
}

function renderTemplateHtml(template, fillMap, useExample, highlightSlots = true) {
  const parts = [];
  const regex = /\{([a-zA-Z0-9_]+)\}/g;
  let lastIdx = 0;
  let m;
  while ((m = regex.exec(template)) !== null) {
    if (m.index > lastIdx) {
      parts.push(escapeHtml(template.slice(lastIdx, m.index)));
    }
    const key = m[1];
    const filled = useExample && fillMap?.[key] ? fillMap[key] : `{${key}}`;
    if (highlightSlots) {
      const cls = useExample && fillMap?.[key] ? 'writing-slot is-filled' : 'writing-slot is-placeholder';
      parts.push(`<span class="${cls}" title="可替换槽位：${escapeHtml(key)}">${escapeHtml(filled)}</span>`);
    } else {
      parts.push(escapeHtml(filled));
    }
    lastIdx = m.index + m[0].length;
  }
  if (lastIdx < template.length) {
    parts.push(escapeHtml(template.slice(lastIdx)));
  }
  return parts.join('');
}

function renderInlineClozeHtml(sentence, resolvedText, savedAnswers, checkedMap) {
  const blanks = sentence.blanks || [];
  if (!blanks.length) {
    return escapeHtml(resolvedText);
  }
  // Find non-overlapping occurrences of each blank in order
  let cursor = 0;
  const segments = [];
  blanks.forEach((blank, bIdx) => {
    const re = new RegExp(escapeRegExp(blank), 'i');
    const rest = resolvedText.slice(cursor);
    const match = re.exec(rest);
    if (!match) return;
    const start = cursor + match.index;
    const matchedText = match[0];
    if (start > cursor) {
      segments.push({ type: 'text', value: resolvedText.slice(cursor, start) });
    }
    segments.push({ type: 'blank', index: bIdx, expected: matchedText });
    cursor = start + matchedText.length;
  });
  if (cursor < resolvedText.length) {
    segments.push({ type: 'text', value: resolvedText.slice(cursor) });
  }

  return segments
    .map((seg) => {
      if (seg.type === 'text') return escapeHtml(seg.value);
      const key = `${sentence.id}::${seg.index}`;
      const val = savedAnswers.get(key) || '';
      const status = checkedMap.get(key); // undefined | 'correct' | 'wrong'
      const widthCh = Math.max(8, Math.min(28, seg.expected.length + 3));
      const stateClass = status === 'correct' ? 'is-correct' : status === 'wrong' ? 'is-wrong' : '';
      const ariaInvalid = status === 'wrong' ? 'true' : 'false';
      const errId = `err-${sentence.id}-${seg.index}`;
      const descAttr = status === 'wrong' ? `aria-describedby="${errId}"` : '';
      const badge =
        status === 'correct'
          ? `<span class="cloze-mark is-ok" aria-label="正确">✓</span>`
          : status === 'wrong'
            ? `<span id="${errId}" class="cloze-mark is-err"><span role="img" aria-label="错误">✕</span> 应为 ${escapeHtml(seg.expected)}</span>`
            : '';
      return `<span class="cloze-wrap"><input type="text" class="cloze-input ${stateClass}" style="width:${widthCh}ch" data-cloze-sid="${escapeHtml(sentence.id)}" data-cloze-idx="${seg.index}" data-expected="${escapeHtml(seg.expected)}" value="${escapeHtml(val)}" autocomplete="off" spellcheck="false" aria-label="第 ${seg.index + 1} 处核心骨架填空" aria-invalid="${ariaInvalid}" ${descAttr} placeholder="输入骨架词组...">${badge}</span>`;
    })
    .join('');
}

// ============================================================================
// Main View Initializer
// ============================================================================
export function initWritingView(store) {
  ensureCopyCommandHandler();

  const panel = document.getElementById('panel-writing');
  if (!panel) return { render() {} };

  const state = {
    subMode: 'big', // 'big' | 'small' | 'models' | 'topics'
    drillLevel: 'L0', // 'L0' | 'L1' | 'L2'
    useExample: true,
    useAlt: false,
    showClicheDiff: false,
    // Big Essay selections
    bigOpeningId: 'chart_dual',
    bigRoute: 'trend', // 'trend' | 'personal'
    bigFrameIds: ['big-r-clause', 'big-r-inversion', 'big-r-contrast'],
    bigPersonalFrameIds: ['big-p-neg', 'big-p-pos', 'big-p-ex'],
    bigControversy: false,
    bigDimIds: ['society', 'tech'],
    bigMeasureIds: ['policy', 'industry'],
    // Small Essay selections
    smallGenreId: 'letter_passive',
    smallClusterIds: ['event_info', 'event_flow', 'event_gain'],
    // Models filter
    modelFilter: 'all', // 'all' | 'big' | 'small'
    // 2027 Writing Topic Words state
    topicTier: 'core', // 'core' | 'signature' | 'life' | 'deprioritized' | 'all'
    topicCategory: 'all', // 'all' | 'society' | 'education' | 'development' | 'daily' | 'quality'
    topicPriority: 'all', // 'all' | 'high' | 'hot'
    topicSearch: '',
    topicMaskMode: 'off', // 'off' | 'en' | 'cn'
    topicHideMastered: false,
    topicStarOnly: false,
    topicRevealed: new Set(),
    topicHistoryOpen: false,
    bigSigDrawerOpen: false,
    // Transient typing drill answers (never trigger red before interaction)
    clozeValues: new Map(), // `${sid}::${idx}` -> user input
    clozeStatus: new Map(), // `${sid}::${idx}` -> 'correct' | 'wrong'
    dictationValues: new Map(), // sid -> user textarea
    dictationResult: new Map(), // sid -> { score, missing, revealed }
  };

  function getWritingData() {
    return store.writingData;
  }

  function getTopicData() {
    return store.writingTopicData;
  }

  function getDynamicBigFills(data) {
    const dims = (data.big.dimensions || []).filter((d) => state.bigDimIds.includes(d.id));
    const d1 = dims[0] || data.big.dimensions[0];
    const d2 = dims[1] || d1;
    return {
      driver_clause: d1.driverClause,
      dim_benefit: d1.benefitPhrase,
      dim_benefit_1: d1.benefitPhrase,
      dim_benefit_2: d2.benefitPhrase,
      policy_goal: d1.measurePhrase,
      inst_goal: d2.measurePhrase,
      media_goal: d1.benefitPhrase,
      personal_goal: d2.measurePhrase,
    };
  }

  function getActiveBigSentences(data) {
    const opening = data.big.openings.find((o) => o.id === state.bigOpeningId) || data.big.openings[0];
    const dynFills = getDynamicBigFills(data);

    const p1 = opening.sentences.map((s) => ({
      sentence: s,
      fills: s.exampleFill,
      group: '第一段 · 切题与数据/画面/材料描述',
    }));

    if (state.bigRoute === 'personal' && data.big.personalRoute) {
      const pr = data.big.personalRoute;
      const pFrames = pr.frames.filter((f) => state.bigPersonalFrameIds.includes(f.id));
      const p2List = [
        { sentence: pr.transition, fills: pr.transition.exampleFill || {}, group: '第二段 · 图画哲理与个人思辨' },
        ...pFrames.map((f) => ({
          sentence: f,
          fills: f.exampleFill || {},
          group: '第二段 · 图画哲理与个人思辨',
        })),
      ];
      const p3 = [
        { sentence: pr.ending.summary, fills: pr.ending.summary.exampleFill || {}, group: '第三段 · 平衡收束与个人展望' },
        { sentence: pr.ending.action, fills: pr.ending.action.exampleFill || {}, group: '第三段 · 平衡收束与个人展望' },
        { sentence: pr.ending.outlook, fills: pr.ending.outlook.exampleFill || {}, group: '第三段 · 平衡收束与个人展望' },
      ];
      return { opening, p1, p2: p2List, p3 };
    }

    const frames = data.big.reasonFrames.filter((f) => state.bigFrameIds.includes(f.id));
    const measures = data.big.ending.measures.filter((m) => state.bigMeasureIds.includes(m.id)).map((m) => m.sentence);

    const p2List = [
      { sentence: data.big.reasonTransition, fills: {}, group: '第二段 · 原因分析（社会图表趋势线）' },
    ];
    if (state.bigControversy) {
      p2List.push({
        sentence: data.big.controversyBlock,
        fills: { ...data.big.controversyBlock.exampleFill },
        group: '第二段 · 争议双面权衡',
      });
    }
    frames.forEach((f) => {
      p2List.push({
        sentence: f,
        fills: { ...f.exampleFill, ...dynFills },
        group: '第二段 · 原因分析（社会图表趋势线）',
      });
    });

    const p3 = [
      { sentence: data.big.ending.summary, fills: data.big.ending.summary.exampleFill, group: '第三段 · 总结、措施与展望' },
      ...measures.map((m) => ({
        sentence: m,
        fills: { ...m.exampleFill, ...dynFills },
        group: '第三段 · 总结、措施与展望',
      })),
      { sentence: data.big.ending.outlook, fills: data.big.ending.outlook.exampleFill, group: '第三段 · 总结、措施与展望' },
    ];

    return { opening, p1, p2: p2List, p3 };
  }

  function getActiveSmallParts(data) {
    const genre = data.small.genres.find((g) => g.id === state.smallGenreId) || data.small.genres[0];
    const overrides = genre.exampleOverrides || {};
    const allowedClusters = data.small.bodyClusters.filter((c) => c.forGenres.includes(genre.id));
    let selectedClusters = allowedClusters.filter((c) => state.smallClusterIds.includes(c.id));
    if (!selectedClusters.length && allowedClusters.length) {
      selectedClusters = allowedClusters.slice(0, 2);
      state.smallClusterIds = selectedClusters.map((c) => c.id);
    }
    const openingItems = genre.opening.map((o) => ({
      sentence: o,
      fills: { ...(o.exampleFill || {}), ...overrides },
    }));
    const bodySentences = [];
    for (const c of selectedClusters) {
      for (const s of c.sentences) {
        bodySentences.push({
          sentence: s,
          clusterLabel: c.label,
          fills: { ...(s.exampleFill || {}), ...overrides },
        });
      }
    }
    const closingFills = { ...(genre.closing.exampleFill || {}), ...overrides };
    const openFills = Object.assign({}, ...openingItems.map((x) => x.fills), overrides);
    const headerResolved = resolveTemplateText(genre.header, openFills, state.useExample);
    return { genre, allowedClusters, selectedClusters, openingItems, bodySentences, closingFills, headerResolved };
  }

  function getSentenceText(sentence, fills) {
    const raw = state.useAlt && sentence.alt ? sentence.alt : sentence.primary;
    return resolveTemplateText(raw, fills, state.useExample);
  }

  function renderSentenceCard(sentence, fills, badgeText = '') {
    const mastered = store.writingMastered.has(sentence.id);
    const rawTemplate = state.useAlt && sentence.alt ? sentence.alt : sentence.primary;
    const resolvedPlain = resolveTemplateText(rawTemplate, fills, state.useExample);

    let bodyHtml = '';
    if (state.drillLevel === 'L0') {
      bodyHtml = `
        <p class="writing-en-line" lang="en">${renderTemplateHtml(rawTemplate, fills, state.useExample, true)}</p>
        <p class="writing-cn-line">${escapeHtml(sentence.cn)}</p>
      `;
    } else if (state.drillLevel === 'L1') {
      // L1 cloze works on primary template so blanks always match verbatim
      const clozeSource = resolveTemplateText(sentence.primary, fills, state.useExample);
      bodyHtml = `
        <div class="writing-cloze-line" lang="en">${renderInlineClozeHtml(sentence, clozeSource, state.clozeValues, state.clozeStatus)}</div>
        <p class="writing-cn-line">${escapeHtml(sentence.cn)}</p>
        <div class="writing-drill-actions">
          <button type="button" class="btn btn-sm btn-solid" data-action="check-cloze" data-sid="${escapeHtml(sentence.id)}">核对本句</button>
          <button type="button" class="btn btn-sm btn-ghost" data-action="peek-cloze" data-sid="${escapeHtml(sentence.id)}">填入答案</button>
          <button type="button" class="btn btn-sm btn-ghost" data-action="clear-cloze" data-sid="${escapeHtml(sentence.id)}">重置挖空</button>
        </div>
      `;
    } else {
      const val = state.dictationValues.get(sentence.id) || '';
      const res = state.dictationResult.get(sentence.id);
      const errId = `dict-err-${sentence.id}`;
      const isErr = res && res.score < 80;
      bodyHtml = `
        <div class="writing-dictation-cue">
          <span class="badge-chip badge-sky">中文提示</span>
          <span>${escapeHtml(sentence.cn)}</span>
        </div>
        <div class="writing-dictation-hints">
          核心骨架提示：${(sentence.blanks || []).map((b) => `<code>${escapeHtml(b.slice(0, 3))}...</code>`).join(' · ')}
        </div>
        <label for="dict-${escapeHtml(sentence.id)}" class="visually-hidden">根据中文提示默写英文整句</label>
        <textarea
          id="dict-${escapeHtml(sentence.id)}"
          class="writing-dictation-input ${res ? (isErr ? 'is-wrong' : 'is-correct') : ''}"
          rows="2"
          data-dict-sid="${escapeHtml(sentence.id)}"
          aria-invalid="${isErr ? 'true' : 'false'}"
          ${isErr ? `aria-describedby="${errId}"` : ''}
          placeholder="在此默写完整英文句子，完成后点击「核对默写」..."
        >${escapeHtml(val)}</textarea>
        <div class="writing-drill-actions">
          <button type="button" class="btn btn-sm btn-solid" data-action="check-dictation" data-sid="${escapeHtml(sentence.id)}">核对默写</button>
          <button type="button" class="btn btn-sm btn-ghost" data-action="reveal-dictation" data-sid="${escapeHtml(sentence.id)}">查看参考句</button>
        </div>
        ${res ? `
          <div id="${errId}" class="writing-dict-feedback ${isErr ? 'is-err' : 'is-ok'}">
            ${res.revealed
              ? `<strong>参考脱模句：</strong><span lang="en">${escapeHtml(resolvedPlain)}</span>`
              : `<span role="img" aria-label="${isErr ? '需完善' : '达标'}">${isErr ? '✕' : '✓'}</span> 关键词命中率 <strong>${res.score}%</strong>${res.missing.length ? `（漏词：${escapeHtml(res.missing.slice(0, 6).join(', '))}）` : '，结构与核心词已全部覆盖！'}<div class="writing-dict-ref"><strong>参考句：</strong><span lang="en">${escapeHtml(resolvedPlain)}</span></div>`
            }
          </div>
        ` : ''}
      `;
    }

    return `
      <article class="writing-sentence-card ${mastered ? 'is-mastered' : ''}" data-sentence-id="${escapeHtml(sentence.id)}">
        <div class="writing-sc-head">
          <div class="writing-sc-meta">
            <span class="writing-sc-label">${escapeHtml(sentence.label)}</span>
            ${badgeText ? `<span class="badge-chip badge-indigo">${escapeHtml(badgeText)}</span>` : ''}
          </div>
          <div class="writing-sc-tools">
            <button type="button" class="icon-btn" data-action="speak-sentence" data-text="${escapeHtml(resolvedPlain)}" aria-label="朗读本句">
              <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                <path stroke-linecap="round" stroke-linejoin="round" d="M15.536 8.464a5 5 0 010 7.072m2.828-9.9a9 9 0 010 12.728M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z"/>
              </svg>
            </button>
            <button type="button" class="btn btn-xs ${mastered ? 'btn-mastered-on' : 'btn-ghost'}" data-action="toggle-master" data-sid="${escapeHtml(sentence.id)}" aria-pressed="${mastered}">
              ${mastered ? '✓ 已背会' : '标记已背'}
            </button>
          </div>
        </div>
        ${bodyHtml}
        ${state.showClicheDiff && (sentence.sourceOriginal || sentence.clicheAvoided) ? `
          <div class="writing-cliche-note">
            ${sentence.sourceOriginal ? `
              <div class="writing-orig-block">
                <div class="writing-orig-head">
                  <span class="writing-orig-tag">AI 归来原句</span>
                  ${sentence.sourceRef ? `<span class="writing-orig-ref">${escapeHtml(sentence.sourceRef)}</span>` : ''}
                </div>
                <p class="writing-orig-text">${escapeHtml(sentence.sourceOriginal)}</p>
              </div>
            ` : ''}
            ${sentence.clicheAvoided ? `
              <div class="writing-diff-line">
                <strong>脱模改了哪些：</strong>${escapeHtml(sentence.clicheAvoided)}
              </div>
            ` : ''}
          </div>
        ` : ''}
        ${sentence.tip && state.drillLevel === 'L0' ? `
          <div class="writing-tip-line">考场用法：${escapeHtml(sentence.tip)}</div>
        ` : ''}
      </article>
    `;
  }

  function renderBigWorkspace(data) {
    const { opening, p1, p2, p3 } = getActiveBigSentences(data);
    const p1Text = p1.map((x) => getSentenceText(x.sentence, x.fills)).join(' ');
    const p2Text = p2.map((x) => getSentenceText(x.sentence, x.fills)).join(' ');
    const p3Text = p3.map((x) => getSentenceText(x.sentence, x.fills)).join(' ');
    const fullText = [p1Text, p2Text, p3Text].filter(Boolean).join('\n\n');
    const words = countEnglishWords(fullText);
    const [minW, maxW] = data.big.targetRange || [160, 200];
    const wordStatus = words >= minW && words <= maxW + 12 ? 'ok' : words < minW ? 'low' : 'high';
    const wordHint = wordStatus === 'ok' ? '字数黄金区间' : wordStatus === 'low' ? `建议再增约 ${minW - words} 词` : `略偏长，可精简至 ${maxW} 词内`;

    const activeDims = data.big.dimensions.filter((d) => state.bigDimIds.includes(d.id));
    const sigItems = (getTopicData()?.items || []).filter((it) => it.tier === 'signature');
    const sigGroups = new Map();
    for (const it of sigItems) {
      if (!sigGroups.has(it.subtheme)) sigGroups.set(it.subtheme, []);
      sigGroups.get(it.subtheme).push(it);
    }

    return `
      <div class="writing-grid">
        <div class="writing-builder-col">
          <!-- Step 1: Opening Mode -->
          <section class="card writing-step-card">
            <div class="writing-step-head">
              <span class="writing-step-num">1</span>
              <div>
                <h3 class="writing-step-title">切换第一段题型（仅换首段，二三段全题型通用）</h3>
                <p class="writing-step-sub">${escapeHtml(opening.examHint)}</p>
              </div>
            </div>
            <div class="module-filter-bar" role="group" aria-label="大作文首段题型选择">
              ${data.big.openings
                .map(
                  (op) => `
                  <button type="button" class="module-pill" data-big-opening="${escapeHtml(op.id)}" aria-pressed="${state.bigOpeningId === op.id}">
                    <span>${escapeHtml(op.label)}</span>
                    <span class="count-badge">${escapeHtml(op.badge)}</span>
                  </button>`
                )
                .join('')}
            </div>
            <div class="writing-sentence-list">
              ${p1.map((x) => renderSentenceCard(x.sentence, x.fills, opening.label)).join('')}
            </div>
          </section>

          <!-- Step 2: Dual Route (Social Chart Trend vs Personal Philosophy) -->
          <section class="card writing-step-card">
            <div class="writing-step-head">
              <span class="writing-step-num">2</span>
              <div>
                <h3 class="writing-step-title">切换二三段路线并组合第二段论证（已融合尖塔 / 足球跨界词）</h3>
                <p class="writing-step-sub">图表/社会热点选「趋势因果线」，图画漫画/人生心态选「个人思辨线」——点击第一步题型时会自动联动，也可随时手动互切。</p>
              </div>
            </div>

            <div class="writing-sublabel">选择二三段逻辑路线：</div>
            <div class="module-filter-bar" role="group" aria-label="大作文二三段路线切换">
              <button type="button" class="module-pill" data-big-route="trend" aria-pressed="${state.bigRoute === 'trend'}">
                <span>📊 社会图表 · 趋势因果线</span>
                <span class="count-badge">图表 / AI / 民生</span>
              </button>
              <button type="button" class="module-pill" data-big-route="personal" aria-pressed="${state.bigRoute === 'personal'}">
                <span>🎨 图画哲理 · 个人思辨线</span>
                <span class="count-badge">漫画 / 心态 / 成长</span>
              </button>
            </div>

            ${state.bigRoute === 'personal' && data.big.personalRoute ? `
              <div class="writing-sublabel">勾选个人思辨论证块（当前已选 ${state.bigPersonalFrameIds.length} 条 · 写宏观题时请取消足球微例证）：</div>
              <div class="module-filter-bar" role="group" aria-label="个人思辨论证引擎选择">
                ${data.big.personalRoute.frames
                  .map(
                    (f) => `
                    <button type="button" class="module-pill" data-big-pframe="${escapeHtml(f.id)}" aria-pressed="${state.bigPersonalFrameIds.includes(f.id)}">
                      <span>${escapeHtml(f.label.replace(/^个人引擎 \d+ · /, ''))}</span>
                    </button>`
                  )
                  .join('')}
              </div>
            ` : `
              <div class="writing-sublabel">选择论证引擎（建议勾选 2–3 条，当前已选 ${state.bigFrameIds.length} 条）：</div>
              <div class="module-filter-bar" role="group" aria-label="第二段论证引擎选择">
                ${data.big.reasonFrames
                  .map(
                    (f) => `
                    <button type="button" class="module-pill" data-big-frame="${escapeHtml(f.id)}" aria-pressed="${state.bigFrameIds.includes(f.id)}">
                      <span>${escapeHtml(f.label.replace(/^论证引擎 \d+ · /, ''))}</span>
                    </button>`
                  )
                  .join('')}
                <button type="button" class="module-pill" data-action="toggle-controversy" aria-pressed="${state.bigControversy}">
                  <span>+ 争议双面权衡</span>
                </button>
              </div>

              <div class="writing-sublabel">注入六大万能维度（选 1–2 个，实时替换句中驱动力与收益槽位）：</div>
              <div class="module-filter-bar" role="group" aria-label="六大万能维度语料选择">
                ${data.big.dimensions
                  .map(
                    (d) => `
                    <button type="button" class="module-pill" data-big-dim="${escapeHtml(d.id)}" aria-pressed="${state.bigDimIds.includes(d.id)}">
                      <span>${escapeHtml(d.label)}</span>
                    </button>`
                  )
                  .join('')}
              </div>

              <details class="writing-vocab-drawer">
                <summary class="disclosure-summary">
                  <span class="disclosure-title">
                    <span class="badge-chip badge-emerald">语料库</span>
                    展开当前已选维度高频防拼错词组（${activeDims.map((d) => d.short).join(' + ')}）
                  </span>
                  <span class="disclosure-chevron" aria-hidden="true"></span>
                </summary>
                <div class="writing-dim-vocab-grid">
                  ${activeDims
                    .map(
                      (d) => `
                      <div class="writing-dim-box">
                        <div class="writing-dim-title">${escapeHtml(d.label)}</div>
                        <ul class="writing-dim-chips">
                          ${d.vocab.map((v) => `<li><strong lang="en">${escapeHtml(v.en)}</strong><span>${escapeHtml(v.cn)}</span></li>`).join('')}
                        </ul>
                      </div>`
                    )
                    .join('')}
                </div>
              </details>
            `}

            ${sigItems.length ? `
              <details id="writingBigSigDrawer" class="writing-vocab-drawer is-signature" ${state.bigSigDrawerOpen ? 'open' : ''}>
                <summary class="disclosure-summary">
                  <span class="disclosure-title">
                    <span class="badge-chip badge-violet">防雷同大招</span>
                    展开专属地道表达（尖塔 17 ＋ 足球 6 ＋ 实况/皇室 12 ＋ 歌词/名著 16 · 共 ${sigItems.length} 条附批注）
                  </span>
                  <span class="disclosure-chevron" aria-hidden="true"></span>
                </summary>
                <div class="writing-sig-drawer-body">
                  <p class="writing-sig-intro">全部为不生僻、拼写稳的原生外刊级表达与灵感金句：<strong>「全题型通用」</strong>图画与图表题皆可用；<strong>「足球案例 / 歌词与名著金句」</strong>每篇只自然点睛 1 句（不报歌名、不硬塞纯宏观图表），高级感立现。</p>
                  <div class="writing-sig-groups">
                    ${[...sigGroups.entries()]
                      .map(
                        ([subtheme, list]) => `
                        <div class="writing-dim-box is-signature">
                          <div class="writing-dim-title is-signature">${escapeHtml(subtheme)}（${list.length} 条）</div>
                          <ul class="writing-sig-list">
                            ${list
                              .map(
                                (it) => `
                                <li class="writing-sig-item">
                                  <div class="writing-sig-head">
                                    <strong class="writing-sig-en" lang="en">${escapeHtml(it.en)}</strong>
                                    <div class="writing-sig-mini-acts">
                                      <button type="button" class="wt-act-btn" data-action="speak-sentence" data-text="${escapeHtml(it.en)}" aria-label="朗读 ${escapeHtml(it.en)}"><span aria-hidden="true">🔊</span></button>
                                      <span class="copy wt-copy-wrap">
                                        <button type="button" class="wt-act-btn" data-action="wt-copy" data-text="${escapeHtml(it.en)}" aria-label="复制 ${escapeHtml(it.en)}"><span aria-hidden="true">📋</span></button>
                                        <span class="copy-tip" role="status"></span>
                                      </span>
                                    </div>
                                  </div>
                                  <div class="writing-sig-cn">${escapeHtml(it.cn)}</div>
                                  <div class="writing-sig-note">${escapeHtml(it.note)}</div>
                                </li>`
                              )
                              .join('')}
                          </ul>
                        </div>`
                      )
                      .join('')}
                  </div>
                  <div class="writing-sig-foot">
                    <button type="button" class="btn btn-xs btn-accent-soft" data-action="jump-signature-topics">
                      去「27 主题词预测」遮罩默写 / 星标打卡 →
                    </button>
                  </div>
                </div>
              </details>
            ` : ''}

            <div class="writing-sentence-list">
              ${p2.map((x) => renderSentenceCard(x.sentence, x.fills)).join('')}
            </div>
          </section>

          <!-- Step 3: Ending & Stakeholder Measures / Personal Resolution -->
          <section class="card writing-step-card">
            <div class="writing-step-head">
              <span class="writing-step-num">3</span>
              <div>
                <h3 class="writing-step-title">${state.bigRoute === 'personal' ? '第三段个人收束与展望（平衡 / 精神支柱 ＋ 乐观行动 ＋ 干净倒装）' : '组合第三段收束与措施（4 选 2 角度，零中式空话）'}</h3>
                <p class="writing-step-sub">${state.bigRoute === 'personal' ? '无多余 But、全复数防冠词错，自然收束在 strike a delicate balance 与 forge ahead。' : '长远远见总结 + 双主体措施 + 务实展望，彻底淘汰撞车尾句。'}</p>
              </div>
            </div>
            ${state.bigRoute === 'trend' ? `
              <div class="module-filter-bar" role="group" aria-label="第三段措施主体选择">
                ${data.big.ending.measures
                  .map(
                    (m) => `
                    <button type="button" class="module-pill" data-big-measure="${escapeHtml(m.id)}" aria-pressed="${state.bigMeasureIds.includes(m.id)}">
                      <span>${escapeHtml(m.label)}</span>
                    </button>`
                  )
                  .join('')}
              </div>
            ` : ''}
            <div class="writing-sentence-list">
              ${p3.map((x) => renderSentenceCard(x.sentence, x.fills)).join('')}
            </div>
          </section>
        </div>

        <!-- Sticky Live Preview Column -->
        <aside class="writing-preview-col">
          <section class="card writing-preview-card">
            <div class="writing-preview-head">
              <div>
                <div class="writing-preview-kicker">实时拼装成篇预览 · 方案 A 脱模版</div>
                <h3 class="writing-preview-title">英语一大作文（Part B · 20 分）</h3>
              </div>
              <div class="writing-word-pill is-${wordStatus}">
                <strong>${words} 词</strong>
                <span>${wordHint}</span>
              </div>
            </div>

            <div class="writing-preview-actions">
              <span class="copy">
                <button type="button" class="btn btn-sm btn-solid copy-button" command="--copy" commandfor="writingBigPreviewBody">
                  <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                    <path stroke-linecap="round" stroke-linejoin="round" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"/>
                  </svg>
                  <span>复制全文</span>
                </button>
                <span class="copy-tip" role="status"></span>
              </span>
              <button type="button" class="btn btn-sm btn-ghost" data-action="speak-sentence" data-text="${escapeHtml(fullText)}">
                <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M15.536 8.464a5 5 0 010 7.072m2.828-9.9a9 9 0 010 12.728M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z"/>
                </svg>
                <span>整篇朗读</span>
              </button>
            </div>

            <div id="writingBigPreviewBody" class="writing-preview-prose" lang="en">
              <p>${p1.map((x) => renderTemplateHtml(state.useAlt && x.sentence.alt ? x.sentence.alt : x.sentence.primary, x.fills, state.useExample, true)).join(' ')}</p>
              <p>${p2.map((x) => renderTemplateHtml(state.useAlt && x.sentence.alt ? x.sentence.alt : x.sentence.primary, x.fills, state.useExample, true)).join(' ')}</p>
              <p>${p3.map((x) => renderTemplateHtml(state.useAlt && x.sentence.alt ? x.sentence.alt : x.sentence.primary, x.fills, state.useExample, true)).join(' ')}</p>
            </div>

            <div class="writing-preview-legend">
              <span><i class="legend-dot is-filled"></i> 彩色高亮：可随考题替换的主题/数据/维度槽位</span>
              <span><i class="legend-dot is-bone"></i> 深色正文：全题型复用脱模骨架</span>
            </div>
          </section>
        </aside>
      </div>
    `;
  }

  function renderSmallWorkspace(data) {
    const { genre, allowedClusters, openingItems, bodySentences, closingFills, headerResolved } = getActiveSmallParts(data);
    const p1Text = openingItems.map((x) => getSentenceText(x.sentence, x.fills)).join(' ');
    const p2Text = bodySentences.map((x) => getSentenceText(x.sentence, x.fills)).join(' ');
    const p3Text = getSentenceText(genre.closing, closingFills);
    const bodyOnlyText = [p1Text, p2Text, p3Text].filter(Boolean).join('\n\n');
    const fullText = [headerResolved, p1Text, p2Text, p3Text, genre.footer].filter(Boolean).join('\n\n');
    const words = countEnglishWords(bodyOnlyText);
    const [minW, maxW] = data.small.targetRange || [90, 125];
    const wordStatus = words >= minW && words <= maxW ? 'ok' : words < minW ? 'low' : 'high';
    const wordHint = wordStatus === 'ok' ? '正文约 100 词达标' : wordStatus === 'low' ? `可再选 1 句功能块` : `略偏长，建议精简为 1–2 块`;
    const letterGenres = data.small.genres.filter((g) => g.group !== 'non_letter');
    const nonLetterGenres = data.small.genres.filter((g) => g.group === 'non_letter');

    return `
      <!-- Salutation & Format Decision Quick Guide -->
      <details class="card disclosure-card writing-salutation-card">
        <summary class="disclosure-summary">
          <span class="disclosure-title">
            <span class="badge-chip badge-amber">格式红线</span>
            小作文 ${data.small.salutations.length} 类称呼 / 表头 / 落款速查决策表（错格式直接掉档！）
          </span>
          <span class="disclosure-chevron" aria-hidden="true"></span>
        </summary>
        <div class="writing-salutation-grid">
          ${data.small.salutations
            .map(
              (s) => `
              <div class="writing-sal-item">
                <div class="writing-sal-case">${escapeHtml(s.case)}</div>
                <div class="writing-sal-rule"><strong>称呼/格式：</strong>${escapeHtml(s.rule)}</div>
                <div class="writing-sal-sign"><strong>落款：</strong>${escapeHtml(s.signoff)}</div>
                <div class="writing-sal-ex">真题示例：${escapeHtml(s.example)}</div>
              </div>`
            )
            .join('')}
        </div>
      </details>

      <div class="writing-grid">
        <div class="writing-builder-col">
          <!-- Step 1: Scene-Native Blueprint Picker -->
          <section class="card writing-step-card">
            <div class="writing-step-head">
              <span class="writing-step-num">1</span>
              <div>
                <h3 class="writing-step-title">第一步：按考题场景直选蓝图（${letterGenres.length} 类书信 ＋ ${nonLetterGenres.length} 类非书信）</h3>
                <p class="writing-step-sub">${escapeHtml(genre.examHint)}</p>
              </div>
            </div>
            <div class="writing-sublabel">书信 ${letterGenres.length} 大高频场景（点选即联动首尾与语域，不再尴尬套头）：</div>
            <div class="module-filter-bar" role="group" aria-label="小作文书信场景切换">
              ${letterGenres
                .map(
                  (g) => `
                  <button type="button" class="module-pill" data-small-genre="${escapeHtml(g.id)}" aria-pressed="${state.smallGenreId === g.id}">
                    <span>${escapeHtml(g.label)}</span>
                    <span class="count-badge">${escapeHtml(g.badge)}</span>
                  </button>`
                )
                .join('')}
            </div>
            ${nonLetterGenres.length ? `
              <div class="writing-sublabel">非书信 ${nonLetterGenres.length} 件套（表头与落款格式红线）：</div>
              <div class="module-filter-bar" role="group" aria-label="小作文非书信体裁切换">
                ${nonLetterGenres
                  .map(
                    (g) => `
                    <button type="button" class="module-pill" data-small-genre="${escapeHtml(g.id)}" aria-pressed="${state.smallGenreId === g.id}">
                      <span>${escapeHtml(g.label)}</span>
                      <span class="count-badge">${escapeHtml(g.badge)}</span>
                    </button>`
                  )
                  .join('')}
              </div>
            ` : ''}

            <div class="writing-sentence-list">
              ${openingItems.map((x) => renderSentenceCard(x.sentence, x.fills, '首段')).join('')}
            </div>
          </section>

          <!-- Step 2: Tone-Compatible Body Clusters -->
          <section class="card writing-step-card">
            <div class="writing-step-head">
              <span class="writing-step-num">2</span>
              <div>
                <h3 class="writing-step-title">第二步：中段自然推进（默认已配齐本场景通顺正文，复合题按需增删）</h3>
                <p class="writing-step-sub">下方仅列出与当前场景语气兼容的功能模块——默认勾选即成一篇 ~100 词自然真信；遇到“道歉+建议 / 建议+咨询”等复合题再多勾 1 块即可。</p>
              </div>
            </div>
            <div class="module-filter-bar" role="group" aria-label="小作文第二段功能句选择">
              ${allowedClusters
                .map(
                  (c) => `
                  <button type="button" class="module-pill" data-small-cluster="${escapeHtml(c.id)}" aria-pressed="${state.smallClusterIds.includes(c.id)}">
                    <span>${escapeHtml(c.label)}</span>
                  </button>`
                )
                .join('')}
            </div>

            <div class="writing-sentence-list">
              ${bodySentences.map((x) => renderSentenceCard(x.sentence, x.fills, x.clusterLabel)).join('')}
              ${renderSentenceCard(genre.closing, closingFills, '尾段收束')}
            </div>
          </section>
        </div>

        <!-- Sticky Live Preview -->
        <aside class="writing-preview-col">
          <section class="card writing-preview-card">
            <div class="writing-preview-head">
              <div>
                <div class="writing-preview-kicker">实时格式化成篇 · ${escapeHtml(genre.label)}</div>
                <h3 class="writing-preview-title">英语一小作文（Part A · 10 分）</h3>
              </div>
              <div class="writing-word-pill is-${wordStatus}">
                <strong>${words} 词</strong>
                <span>${wordHint}</span>
              </div>
            </div>

            <div class="writing-preview-actions">
              <span class="copy">
                <button type="button" class="btn btn-sm btn-solid copy-button" command="--copy" commandfor="writingSmallPreviewBody">
                  <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                    <path stroke-linecap="round" stroke-linejoin="round" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"/>
                  </svg>
                  <span>复制全文</span>
                </button>
                <span class="copy-tip" role="status"></span>
              </span>
              <button type="button" class="btn btn-sm btn-ghost" data-action="speak-sentence" data-text="${escapeHtml(bodyOnlyText)}">
                <svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M15.536 8.464a5 5 0 010 7.072m2.828-9.9a9 9 0 010 12.728M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z"/>
                </svg>
                <span>朗读正文</span>
              </button>
            </div>

            <div id="writingSmallPreviewBody" class="writing-preview-prose is-letter" lang="en">
              <div class="writing-letter-header">${escapeHtml(headerResolved).replace(/\n/g, '<br>')}</div>
              <p>${openingItems.map((x) => renderTemplateHtml(state.useAlt && x.sentence.alt ? x.sentence.alt : x.sentence.primary, x.fills, state.useExample, true)).join(' ')}</p>
              <p>${bodySentences.map((x) => renderTemplateHtml(state.useAlt && x.sentence.alt ? x.sentence.alt : x.sentence.primary, x.fills, state.useExample, true)).join(' ')}</p>
              <p>${renderTemplateHtml(state.useAlt && genre.closing.alt ? genre.closing.alt : genre.closing.primary, closingFills, state.useExample, true)}</p>
              ${genre.footer ? `<div class="writing-letter-footer">${escapeHtml(genre.footer).replace(/\n/g, '<br>')}</div>` : ''}
            </div>
          </section>
        </aside>
      </div>
    `;
  }

  function renderModelsWorkspace(data) {
    const filtered = (data.models || []).filter((m) =>
      state.modelFilter === 'all' ? true : m.category === state.modelFilter
    );
    return `
      <section class="card writing-models-bar">
        <div class="module-filter-bar" role="group" aria-label="范文类型筛选">
          <button type="button" class="module-pill" data-model-filter="all" aria-pressed="${state.modelFilter === 'all'}">
            <span>全部真题脱模范文</span>
            <span class="count-badge">${data.models.length}</span>
          </button>
          <button type="button" class="module-pill" data-model-filter="big" aria-pressed="${state.modelFilter === 'big'}">
            <span>英语一大作文</span>
            <span class="count-badge">${data.models.filter((m) => m.category === 'big').length}</span>
          </button>
          <button type="button" class="module-pill" data-model-filter="small" aria-pressed="${state.modelFilter === 'small'}">
            <span>英语一小作文</span>
            <span class="count-badge">${data.models.filter((m) => m.category === 'small').length}</span>
          </button>
        </div>
      </section>

      <div class="writing-models-list">
        ${filtered
          .map((m, idx) => {
            const targetId = `writingModelBody-${m.id}`;
            const plain = m.paragraphs.join('\n\n');
            return `
              <details class="card writing-model-card" ${idx === 0 ? 'open' : ''}>
                <summary class="disclosure-summary writing-model-summary">
                  <span class="disclosure-title">
                    <span class="badge-chip ${m.category === 'big' ? 'badge-indigo' : 'badge-emerald'}">${escapeHtml(m.year)}</span>
                    <span class="badge-chip badge-sky">${escapeHtml(m.genre)}</span>
                    <strong>${escapeHtml(m.title)}</strong>
                    <span class="writing-model-wc">${m.wordCount} 词（目标 ${escapeHtml(m.targetWords)}）</span>
                  </span>
                  <span class="disclosure-chevron" aria-hidden="true"></span>
                </summary>
                <div class="writing-model-content">
                  <div class="writing-model-tags">
                    ${m.slotsUsed.map((t) => `<span class="writing-slot-tag">${escapeHtml(t)}</span>`).join('')}
                  </div>
                  <div class="writing-preview-actions">
                    <span class="copy">
                      <button type="button" class="btn btn-sm btn-solid copy-button" command="--copy" commandfor="${escapeHtml(targetId)}">
                        <span>复制范文</span>
                      </button>
                      <span class="copy-tip" role="status"></span>
                    </span>
                    <button type="button" class="btn btn-sm btn-ghost" data-action="speak-sentence" data-text="${escapeHtml(plain)}">
                      <span>朗读范文</span>
                    </button>
                  </div>
                  <div id="${escapeHtml(targetId)}" class="writing-preview-prose ${m.category === 'small' ? 'is-letter' : ''}" lang="en">
                    ${m.paragraphs.map((p) => `<p>${escapeHtml(p).replace(/\n/g, '<br>')}</p>`).join('')}
                  </div>
                  <div class="writing-cliche-note">
                    <strong>防雷同脱模点评：</strong>${escapeHtml(m.deTemplateNotes)}
                  </div>
                </div>
              </details>
            `;
          })
          .join('')}
      </div>
    `;
  }

  // ============================================================================
  // 2027 Writing Topic Words Workspace (206 core + 78 life + 14 deprioritized)
  // ============================================================================
  function getFilteredTopicItems(tData) {
    const items = tData?.items || [];
    const q = state.topicSearch.trim().toLowerCase();
    return items.filter((item) => {
      if (state.topicTier !== 'all' && item.tier !== state.topicTier) return false;
      if (state.topicTier === 'core' && state.topicCategory !== 'all' && item.categoryId !== state.topicCategory) {
        return false;
      }
      if (state.topicTier === 'core') {
        if (state.topicPriority === 'high' && item.priority !== 'high') return false;
        if (state.topicPriority === 'hot' && item.priority !== 'high' && item.priority !== 'medium') return false;
      }
      if (state.topicHideMastered && store.writingTopicMastered.has(item.id)) return false;
      if (state.topicStarOnly && !store.writingTopicStarred.has(item.id)) return false;
      if (q) {
        const hay = `${item.en} ${item.cn} ${item.subtheme} ${item.category} ${item.note || ''} ${item.hypernym || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function getPriorityBadgeHtml(priority) {
    if (priority === 'signature') {
      return '<span class="wt-prio-badge is-signature"><span aria-hidden="true">🎯</span> 专属防雷同大招</span>';
    }
    if (priority === 'high') {
      return '<span class="wt-prio-badge is-high"><span aria-hidden="true">🔥</span> 27 首推优先</span>';
    }
    if (priority === 'medium') {
      return '<span class="wt-prio-badge is-medium"><span aria-hidden="true">⭐</span> 27 次推重点</span>';
    }
    if (priority === 'life') {
      return '<span class="wt-prio-badge is-life"><span aria-hidden="true">🧩</span> 图表混眼熟</span>';
    }
    if (priority === 'low') {
      return '<span class="wt-prio-badge is-low"><span aria-hidden="true">⬇️</span> 24–26 降频参考</span>';
    }
    return '<span class="wt-prio-badge is-normal">必背核心</span>';
  }

  function renderTopicsResultsHtml(tData) {
    const filtered = getFilteredTopicItems(tData);
    if (!filtered.length) {
      return `
        <section class="card empty-state wt-empty">
          <p class="empty-title">当前筛选条件下暂无主题词</p>
          <p class="empty-desc">
            ${state.topicHideMastered
              ? '该分类下的词条已全部标为「已掌握」！可关闭「隐藏已熟基础词」复盘，或切换其他主题分类。'
              : '可尝试清空搜索词，或切回「全部五大类 / 全部核心」。'}
          </p>
        </section>
      `;
    }

    const groups = new Map();
    for (const item of filtered) {
      const key = `${item.tier}::${item.category}::${item.subtheme}`;
      if (!groups.has(key)) {
        groups.set(key, {
          tier: item.tier,
          category: item.category,
          subtheme: item.subtheme,
          priority: item.priority,
          hypernym: item.hypernym || '',
          items: [],
        });
      }
      groups.get(key).items.push(item);
    }

    return [...groups.values()]
      .map((grp) => {
        const masteredInGroup = grp.items.filter((it) => store.writingTopicMastered.has(it.id)).length;
        const cardsHtml = grp.items
          .map((item) => {
            const isMastered = store.writingTopicMastered.has(item.id);
            const isStarred = store.writingTopicStarred.has(item.id);
            const isRevealed = state.topicRevealed.has(item.id);
            const maskEn = state.topicMaskMode === 'en' && !isRevealed;
            const maskCn = state.topicMaskMode === 'cn' && !isRevealed;

            const enBlock = maskEn
              ? `<button type="button" class="wt-mask-btn" data-action="wt-reveal" data-tid="${escapeHtml(item.id)}" aria-label="显示「${escapeHtml(item.cn)}」对应的英文表达">
                   <span aria-hidden="true">👁️</span> 点击核对英文（默写自测）
                 </button>`
              : `<div class="wt-en-row">
                   <span class="wt-en" lang="en">${escapeHtml(item.en)}</span>
                   ${state.topicMaskMode === 'en' ? `<button type="button" class="wt-remask-btn" data-action="wt-reveal" data-tid="${escapeHtml(item.id)}" aria-label="重新遮住 ${escapeHtml(item.en)}">收起</button>` : ''}
                 </div>`;

            const cnBlock = maskCn
              ? `<button type="button" class="wt-mask-btn is-cn" data-action="wt-reveal" data-tid="${escapeHtml(item.id)}" aria-label="显示 ${escapeHtml(item.en)} 的中文释义">
                   <span aria-hidden="true">👁️</span> 点击查看中文释义
                 </button>`
              : `<div class="wt-cn-row">
                   <span class="wt-cn">${escapeHtml(item.cn)}</span>
                   ${state.topicMaskMode === 'cn' ? `<button type="button" class="wt-remask-btn" data-action="wt-reveal" data-tid="${escapeHtml(item.id)}" aria-label="重新遮住中文释义">收起</button>` : ''}
                 </div>`;

            return `
              <article class="wt-card ${isMastered ? 'is-mastered' : ''} ${isStarred ? 'is-starred' : ''} ${item.tier === 'deprioritized' ? 'is-depri' : ''} ${item.tier === 'signature' ? 'is-signature' : ''}" data-tid="${escapeHtml(item.id)}">
                <div class="wt-card-body">
                  ${enBlock}
                  ${cnBlock}
                  ${item.note ? `<p class="wt-card-note">${escapeHtml(item.note)}</p>` : ''}
                </div>
                <div class="wt-card-actions">
                  <button type="button" class="wt-act-btn" data-action="speak-sentence" data-text="${escapeHtml(item.en)}" aria-label="朗读 ${escapeHtml(item.en)}">
                    <span aria-hidden="true">🔊</span>
                  </button>
                  <span class="copy wt-copy-wrap">
                    <button type="button" class="wt-act-btn" data-action="wt-copy" data-text="${escapeHtml(item.en)}" aria-label="复制 ${escapeHtml(item.en)}">
                      <span aria-hidden="true">📋</span>
                    </button>
                    <span class="copy-tip" role="status"></span>
                  </span>
                  <button type="button" class="wt-act-btn ${isStarred ? 'is-star-on' : ''}" data-action="wt-star" data-tid="${escapeHtml(item.id)}" aria-pressed="${isStarred}" aria-label="${isStarred ? '取消星标' : '标为重点'} ${escapeHtml(item.en)}">
                    <span aria-hidden="true">${isStarred ? '★' : '☆'}</span>
                  </button>
                  <button type="button" class="wt-master-btn ${isMastered ? 'is-on' : ''}" data-action="wt-master" data-tid="${escapeHtml(item.id)}" aria-pressed="${isMastered}" aria-label="${isMastered ? '取消已掌握' : '标记已掌握'} ${escapeHtml(item.en)}">
                    ${isMastered ? '✓ 已熟' : '标熟'}
                  </button>
                </div>
              </article>
            `;
          })
          .join('');

        return `
          <section class="card wt-group-card">
            <div class="wt-group-head">
              <div class="wt-group-title-row">
                <span class="badge-chip ${grp.tier === 'signature' ? 'badge-violet' : grp.tier === 'life' ? 'badge-sky' : grp.tier === 'deprioritized' ? 'badge-amber' : 'badge-indigo'}">${escapeHtml(grp.category)}</span>
                <h4 class="wt-group-title">${escapeHtml(grp.subtheme)}</h4>
                ${getPriorityBadgeHtml(grp.priority)}
              </div>
              <span class="wt-group-count">已熟 ${masteredInGroup} / ${grp.items.length}</span>
            </div>
            ${grp.hypernym ? `<p class="wt-hypernym-bar"><strong>考场上位词兜底：</strong><span lang="en">${escapeHtml(grp.hypernym)}</span></p>` : ''}
            <div class="wt-grid">${cardsHtml}</div>
          </section>
        `;
      })
      .join('');
  }

  function updateTopicsResultsOnly(tData) {
    const resultsEl = document.getElementById('writingTopicsResults');
    const countEl = document.getElementById('wt27ResultCount');
    if (resultsEl) {
      resultsEl.innerHTML = renderTopicsResultsHtml(tData);
    }
    if (countEl) {
      countEl.textContent = String(getFilteredTopicItems(tData).length);
    }
  }

  function renderTopicsWorkspace(tData) {
    if (!tData || !Array.isArray(tData.items)) {
      return '<section class="card empty-state"><p class="empty-title">27 主题词预测数据暂未加载</p></section>';
    }
    const m = tData.meta || {};
    const allItems = tData.items;
    const coreItems = allItems.filter((x) => x.tier === 'core');
    const sigItems = allItems.filter((x) => x.tier === 'signature');
    const coreMastered = coreItems.filter((x) => store.writingTopicMastered.has(x.id)).length;
    const sigMastered = sigItems.filter((x) => store.writingTopicMastered.has(x.id)).length;
    const totalMastered = allItems.filter((x) => store.writingTopicMastered.has(x.id)).length;
    const totalStarred = allItems.filter((x) => store.writingTopicStarred.has(x.id)).length;
    const corePct = coreItems.length ? Math.round((coreMastered / coreItems.length) * 100) : 0;
    const filteredCount = getFilteredTopicItems(tData).length;

    const historyRows = (tData.examHistory || [])
      .map(
        (h) => `
          <tr>
            <th scope="row">${escapeHtml(h.year)}</th>
            <td><span class="wt-hist-cat">${escapeHtml(h.en1Cat)}</span></td>
            <td>${escapeHtml(h.en1Topic)}</td>
            <td><span class="wt-hist-cat">${escapeHtml(h.en2Cat)}</span></td>
            <td>${escapeHtml(h.en2Topic)}</td>
          </tr>
        `
      )
      .join('');

    return `
      <!-- 2027 Priority Strategy Overview -->
      <section class="card wt-strategy-card">
        <div class="wt-strategy-top">
          <div>
            <div class="wt-strategy-eyebrow">
              <span class="badge-chip badge-indigo">27 考研精准预测 · AI 归来</span>
              <span class="badge-chip badge-emerald">必背核心已熟 ${coreMastered} / ${coreItems.length}（${corePct}%）</span>
              ${sigItems.length ? `<span class="badge-chip badge-violet">防雷同大招已熟 ${sigMastered} / ${sigItems.length}</span>` : ''}
              <span class="badge-chip badge-sky">全表已熟 ${totalMastered} / ${allItems.length} · 星标 ${totalStarred}</span>
            </div>
            <h3 class="wt-strategy-title">27 考研英语作文主题词与专属防雷同大招（206 必背核心 ＋ ${sigItems.length} 防雷同大招 ＋ 78 生活图表 ＋ 14 降频）</h3>
          </div>
        </div>
        <div class="wt-strategy-grid">
          <div class="wt-strat-box is-high">
            <div class="wt-strat-label"><span aria-hidden="true">🔥</span> 27 首推优先（${m.highPriorityCount || 36} 词）</div>
            <p>${escapeHtml(m.priorityGuidance?.top || '')}</p>
          </div>
          <div class="wt-strat-box is-med">
            <div class="wt-strat-label"><span aria-hidden="true">⭐</span> 27 次推重点（${m.mediumPriorityCount || 41} 词）</div>
            <p>${escapeHtml(m.priorityGuidance?.secondary || '')}</p>
          </div>
          <div class="wt-strat-box is-low">
            <div class="wt-strat-label"><span aria-hidden="true">⬇️</span> 24–26 已考降频（${m.deprioritizedCount || 14} 词）</div>
            <p>${escapeHtml(m.priorityGuidance?.deprioritized || '')}</p>
          </div>
        </div>

        <details id="wt27HistoryDetails" class="wt-history-details" ${state.topicHistoryOpen ? 'open' : ''}>
          <summary class="disclosure-summary">
            <span class="disclosure-title">
              <span class="badge-chip badge-sky">命题概率</span>
              展开 2010–2026 英一 / 英二大作文真题五大类分布统计（17 年）
            </span>
            <span class="disclosure-chevron" aria-hidden="true"></span>
          </summary>
          <div class="wt-history-table-wrap">
            <table class="wt-history-table">
              <caption>2010–2026 年考研英语（一）与英语（二）大作文主题分类与主题词统计</caption>
              <thead>
                <tr>
                  <th scope="col">年份</th>
                  <th scope="col">英语一分类</th>
                  <th scope="col">英语一主题词</th>
                  <th scope="col">英语二分类</th>
                  <th scope="col">英语二主题词</th>
                </tr>
              </thead>
              <tbody>${historyRows}</tbody>
            </table>
          </div>
        </details>
      </section>

      <!-- Tier, Category, Priority & Self-Test Toolbar -->
      <section class="card wt-toolbar-card">
        <div class="wt-filter-row">
          <div class="module-filter-bar" role="group" aria-label="主题词层级切换">
            <button type="button" class="module-pill" data-wt-tier="core" aria-pressed="${state.topicTier === 'core'}">
              <span>必背核心词</span>
              <span class="count-badge">${m.coreCount || 206}</span>
            </button>
            <button type="button" class="module-pill" data-wt-tier="signature" aria-pressed="${state.topicTier === 'signature'}">
              <span>防雷同大招</span>
              <span class="count-badge">${m.signatureCount || 51}</span>
            </button>
            <button type="button" class="module-pill" data-wt-tier="life" aria-pressed="${state.topicTier === 'life'}">
              <span>生活化图表补充</span>
              <span class="count-badge">${m.lifeCount || 78}</span>
            </button>
            <button type="button" class="module-pill" data-wt-tier="deprioritized" aria-pressed="${state.topicTier === 'deprioritized'}">
              <span>近年降频提示</span>
              <span class="count-badge">${m.deprioritizedCount || 14}</span>
            </button>
            <button type="button" class="module-pill" data-wt-tier="all" aria-pressed="${state.topicTier === 'all'}">
              <span>全部词表</span>
              <span class="count-badge">${m.totalItems || 349}</span>
            </button>
          </div>
        </div>

        ${state.topicTier === 'core' ? `
          <div class="wt-subfilter-row">
            <div class="wt-pill-cluster" role="group" aria-label="五大主题分类筛选">
              <button type="button" class="subgroup-pill" data-wt-cat="all" aria-pressed="${state.topicCategory === 'all'}">全部五大类</button>
              ${(tData.categories || [])
                .map(
                  (c) => `
                  <button type="button" class="subgroup-pill" data-wt-cat="${escapeHtml(c.id)}" aria-pressed="${state.topicCategory === c.id}">
                    ${escapeHtml(c.label)} (${c.count})
                  </button>`
                )
                .join('')}
            </div>
            <div class="wt-pill-cluster" role="group" aria-label="27 优先级筛选">
              <button type="button" class="btn btn-xs ${state.topicPriority === 'all' ? 'btn-solid' : 'btn-ghost'}" data-wt-prio="all" aria-pressed="${state.topicPriority === 'all'}">全部核心</button>
              <button type="button" class="btn btn-xs ${state.topicPriority === 'high' ? 'btn-solid' : 'btn-ghost'}" data-wt-prio="high" aria-pressed="${state.topicPriority === 'high'}">🔥 仅 27 首推 (${m.highPriorityCount || 36})</button>
              <button type="button" class="btn btn-xs ${state.topicPriority === 'hot' ? 'btn-solid' : 'btn-ghost'}" data-wt-prio="hot" aria-pressed="${state.topicPriority === 'hot'}">🔥+⭐ 27 热点 (${(m.highPriorityCount || 36) + (m.mediumPriorityCount || 41)})</button>
            </div>
          </div>
        ` : ''}

        ${state.topicTier === 'signature' ? `
          <p class="wt-tier-banner is-signature">
            <strong>浙江防雷同大招用法：</strong>${escapeHtml(m.signatureUsageTip || '')}
          </p>
        ` : ''}

        ${state.topicTier === 'life' ? `
          <p class="wt-tier-banner">
            <strong>考场保分用法：</strong>${escapeHtml(m.lifeUsageTip || '')}
          </p>
        ` : ''}

        ${state.topicTier === 'deprioritized' ? `
          <p class="wt-tier-banner is-amber">
            <strong>降频说明：</strong>以下 14 词建议混个眼熟、理解含义，但冲刺阶段背诵优先级低于核心表；若考题直接命中对应场景仍可正常调用。
          </p>
        ` : ''}

        <div class="wt-controls-row">
          <div class="wt-search-box">
            <label for="wt27SearchInput" class="visually-hidden">搜索 27 作文主题词（中英文或细分场景）</label>
            <input
              id="wt27SearchInput"
              type="search"
              class="wt-search-input"
              value="${escapeHtml(state.topicSearch)}"
              placeholder="搜英文、中文、出处或场景（如 Avicii / 加州旅馆 / 小王子 / pinpoint / 曼联 / 续航）…"
              autocomplete="off"
            />
            <span class="wt-count-pill">显示 <strong id="wt27ResultCount">${filteredCount}</strong> 词</span>
          </div>

          <div class="wt-mode-controls">
            <div class="writing-seg-group" role="group" aria-label="自测遮罩模式">
              <button type="button" class="btn btn-xs ${state.topicMaskMode === 'off' ? 'btn-solid' : 'btn-ghost'}" data-wt-mask="off" aria-pressed="${state.topicMaskMode === 'off'}">全显</button>
              <button type="button" class="btn btn-xs ${state.topicMaskMode === 'en' ? 'btn-solid' : 'btn-ghost'}" data-wt-mask="en" aria-pressed="${state.topicMaskMode === 'en'}">看中默英</button>
              <button type="button" class="btn btn-xs ${state.topicMaskMode === 'cn' ? 'btn-solid' : 'btn-ghost'}" data-wt-mask="cn" aria-pressed="${state.topicMaskMode === 'cn'}">看英默中</button>
            </div>
            <button type="button" class="btn btn-xs ${state.topicHideMastered ? 'btn-accent-soft' : 'btn-ghost'}" data-action="wt-toggle-hide-mastered" aria-pressed="${state.topicHideMastered}">
              ${state.topicHideMastered ? '✓ 已隐藏熟词' : '隐藏已熟基础词'}
            </button>
            <button type="button" class="btn btn-xs ${state.topicStarOnly ? 'btn-accent-soft' : 'btn-ghost'}" data-action="wt-toggle-star-only" aria-pressed="${state.topicStarOnly}">
              ${state.topicStarOnly ? '★ 仅看星标' : '☆ 仅看星标'}
            </button>
          </div>
        </div>
      </section>

      <div id="writingTopicsResults" class="wt-groups-stack">
        ${renderTopicsResultsHtml(tData)}
      </div>
    `;
  }

  function validateClozeInput(inputEl, announce = false) {
    const sid = inputEl.dataset.clozeSid;
    const idx = inputEl.dataset.clozeIdx;
    const expected = inputEl.dataset.expected || '';
    const key = `${sid}::${idx}`;
    const raw = inputEl.value;
    state.clozeValues.set(key, raw);

    if (!raw.trim()) {
      state.clozeStatus.delete(key);
      inputEl.classList.remove('is-correct', 'is-wrong');
      inputEl.setAttribute('aria-invalid', 'false');
      return null;
    }

    const ok = normalizeAnswer(raw) === normalizeAnswer(expected);
    state.clozeStatus.set(key, ok ? 'correct' : 'wrong');
    inputEl.classList.toggle('is-correct', ok);
    inputEl.classList.toggle('is-wrong', !ok);
    inputEl.setAttribute('aria-invalid', ok ? 'false' : 'true');

    const wrap = inputEl.closest('.cloze-wrap');
    const errId = `err-${sid}-${idx}`;
    if (wrap) {
      let mark = wrap.querySelector('.cloze-mark');
      if (!mark) {
        mark = document.createElement('span');
        wrap.appendChild(mark);
      }
      if (ok) {
        mark.id = '';
        mark.className = 'cloze-mark is-ok';
        mark.setAttribute('aria-label', '正确');
        mark.textContent = '✓';
        linkErrorDesc(inputEl, errId, false);
      } else {
        mark.id = errId;
        mark.className = 'cloze-mark is-err';
        mark.removeAttribute('aria-label');
        mark.innerHTML = `<span role="img" aria-label="错误">✕</span> 应为 ${escapeHtml(expected)}`;
        linkErrorDesc(inputEl, errId, true);
        if (announce) announcePolite(`填写有误，正确骨架词组为 ${expected}`);
      }
    }
    return ok;
  }

  function render() {
    const data = getWritingData();
    if (!data) {
      panel.innerHTML = `<div class="panel-body"><section class="card empty-state"><p class="empty-title">写作工坊数据加载中...</p></section></div>`;
      return;
    }

    const totalTrainable = data.meta?.totalTrainableSentences || 79;
    const tabCountEl = document.getElementById('tabWritingCount');
    if (tabCountEl) tabCountEl.textContent = String(totalTrainable);
    const masteredCount = store.writingMastered.size;
    const pct = totalTrainable ? Math.min(100, Math.round((masteredCount / totalTrainable) * 100)) : 0;
    const tData = getTopicData();
    const topicTotal = tData?.meta?.totalItems || 349;
    const topicMastered = store.writingTopicMastered?.size || 0;

    panel.innerHTML = `
      <div class="panel-body">
        <!-- Workshop Hero & Mode Switcher -->
        <section class="card writing-hero-card">
          <div class="writing-hero-top">
            <div>
              <div class="writing-hero-badges">
                <span class="badge-chip badge-indigo">${escapeHtml(data.meta.style)}</span>
                <span class="badge-chip badge-emerald">骨架已背 ${masteredCount} / ${totalTrainable} 句（${pct}%）</span>
                ${tData ? `<span class="badge-chip badge-sky">27 主题词已熟 ${topicMastered} / ${topicTotal}</span>` : ''}
              </div>
              <h2 class="writing-hero-title">考研英语一 · 防雷同脱模写作工坊</h2>
              <p class="writing-hero-desc">保留高性价比最大公约数骨架（不增背诵量），彻底铲除万人撞车套话，改用拼写友好的 <em>Guardian / Economist</em> 自然外刊句式，支持实时积木拼装、字数监控、三档打字默写与 27 主题词精准预测速刷。</p>
            </div>
            <div class="writing-progress-box">
              <div class="writing-progress-label">骨架句掌握度 <strong>${pct}%</strong></div>
              <div class="progress-track" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100" aria-label="写作模板掌握进度">
                <div class="progress-fill" style="width:${pct}%"></div>
              </div>
            </div>
          </div>

          <div class="writing-toolbar">
            <div class="module-filter-bar" role="group" aria-label="写作工坊子模式切换">
              <button type="button" class="module-pill" data-sub-mode="big" aria-pressed="${state.subMode === 'big'}">
                <span>大作文组装工坊</span>
                <span class="count-badge">20 分</span>
              </button>
              <button type="button" class="module-pill" data-sub-mode="small" aria-pressed="${state.subMode === 'small'}">
                <span>小作文决策工坊</span>
                <span class="count-badge">10 分</span>
              </button>
              <button type="button" class="module-pill" data-sub-mode="models" aria-pressed="${state.subMode === 'models'}">
                <span>近年真题套写对照</span>
                <span class="count-badge">${data.models.length} 篇</span>
              </button>
              <button type="button" class="module-pill" data-sub-mode="topics" aria-pressed="${state.subMode === 'topics'}">
                <span>27 主题词预测</span>
                <span class="count-badge">${topicTotal} 词</span>
              </button>
            </div>

            ${(state.subMode === 'big' || state.subMode === 'small') ? `
              <div class="writing-drill-bar">
                <div class="writing-seg-group" role="group" aria-label="三档背诵默写强度">
                  <button type="button" class="btn btn-xs ${state.drillLevel === 'L0' ? 'btn-solid' : 'btn-ghost'}" data-drill-level="L0" aria-pressed="${state.drillLevel === 'L0'}">L0 原文熟读</button>
                  <button type="button" class="btn btn-xs ${state.drillLevel === 'L1' ? 'btn-solid' : 'btn-ghost'}" data-drill-level="L1" aria-pressed="${state.drillLevel === 'L1'}">L1 骨架挖空打字</button>
                  <button type="button" class="btn btn-xs ${state.drillLevel === 'L2' ? 'btn-solid' : 'btn-ghost'}" data-drill-level="L2" aria-pressed="${state.drillLevel === 'L2'}">L2 中文整句默写</button>
                </div>
                <div class="writing-toggle-group">
                  <button type="button" class="btn btn-xs ${state.useExample ? 'btn-accent-soft' : 'btn-ghost'}" data-action="toggle-example" aria-pressed="${state.useExample}">
                    ${state.useExample ? '当前：范例代入' : '当前：纯槽位骨架'}
                  </button>
                  <button type="button" class="btn btn-xs ${state.useAlt ? 'btn-accent-soft' : 'btn-ghost'}" data-action="toggle-alt" aria-pressed="${state.useAlt}">
                    ${state.useAlt ? '句式：备选替换版' : '句式：专属主推版'}
                  </button>
                  <button type="button" class="btn btn-xs ${state.showClicheDiff ? 'btn-accent-soft' : 'btn-ghost'}" data-action="toggle-cliche" aria-pressed="${state.showClicheDiff}">
                    原句 / 防雷同对照
                  </button>
                </div>
              </div>
            ` : ''}
          </div>
        </section>

        ${state.subMode === 'big'
          ? renderBigWorkspace(data)
          : state.subMode === 'small'
            ? renderSmallWorkspace(data)
            : state.subMode === 'models'
              ? renderModelsWorkspace(data)
              : renderTopicsWorkspace(tData)}
      </div>
    `;
  }

  // Event delegation (single listener on panel — zero duplicate bindings)
  panel.addEventListener('click', (e) => {
    const data = getWritingData();
    if (!data) return;

    const subBtn = e.target.closest('[data-sub-mode]');
    if (subBtn) {
      state.subMode = subBtn.dataset.subMode;
      render();
      return;
    }

    const drillBtn = e.target.closest('[data-drill-level]');
    if (drillBtn) {
      state.drillLevel = drillBtn.dataset.drillLevel;
      render();
      return;
    }

    const openBtn = e.target.closest('[data-big-opening]');
    if (openBtn) {
      const nextOpening = openBtn.dataset.bigOpening;
      state.bigOpeningId = nextOpening;
      if (nextOpening === 'picture' && state.bigRoute !== 'personal') {
        state.bigRoute = 'personal';
        showToast('已同步切换至「图画哲理·个人思辨线」，二三段可随时互切');
      } else if (nextOpening.startsWith('chart_') && state.bigRoute !== 'trend') {
        state.bigRoute = 'trend';
      }
      render();
      return;
    }

    const routeBtn = e.target.closest('[data-big-route]');
    if (routeBtn) {
      state.bigRoute = routeBtn.dataset.bigRoute;
      render();
      return;
    }

    const pFrameBtn = e.target.closest('[data-big-pframe]');
    if (pFrameBtn) {
      const id = pFrameBtn.dataset.bigPframe;
      if (state.bigPersonalFrameIds.includes(id)) {
        if (state.bigPersonalFrameIds.length > 1) {
          state.bigPersonalFrameIds = state.bigPersonalFrameIds.filter((x) => x !== id);
        } else {
          showToast('第二段至少保留 1 条个人论证块');
        }
      } else {
        state.bigPersonalFrameIds = [...state.bigPersonalFrameIds, id];
      }
      render();
      return;
    }

    const frameBtn = e.target.closest('[data-big-frame]');
    if (frameBtn) {
      const id = frameBtn.dataset.bigFrame;
      if (state.bigFrameIds.includes(id)) {
        if (state.bigFrameIds.length > 1) {
          state.bigFrameIds = state.bigFrameIds.filter((x) => x !== id);
        } else {
          showToast('第二段至少保留 1 条论证引擎');
        }
      } else {
        state.bigFrameIds = [...state.bigFrameIds, id];
      }
      render();
      return;
    }

    const dimBtn = e.target.closest('[data-big-dim]');
    if (dimBtn) {
      const id = dimBtn.dataset.bigDim;
      if (state.bigDimIds.includes(id)) {
        if (state.bigDimIds.length > 1) {
          state.bigDimIds = state.bigDimIds.filter((x) => x !== id);
        } else {
          showToast('至少保留 1 个核心维度语料');
        }
      } else {
        // Keep up to 2 active dimensions for crisp slot injection
        state.bigDimIds = state.bigDimIds.length >= 2 ? [state.bigDimIds[1], id] : [...state.bigDimIds, id];
      }
      render();
      return;
    }

    const measureBtn = e.target.closest('[data-big-measure]');
    if (measureBtn) {
      const id = measureBtn.dataset.bigMeasure;
      if (state.bigMeasureIds.includes(id)) {
        if (state.bigMeasureIds.length > 1) {
          state.bigMeasureIds = state.bigMeasureIds.filter((x) => x !== id);
        } else {
          showToast('第三段至少保留 1 个措施主体');
        }
      } else {
        state.bigMeasureIds = [...state.bigMeasureIds, id];
      }
      render();
      return;
    }

    const genreBtn = e.target.closest('[data-small-genre]');
    if (genreBtn) {
      const gid = genreBtn.dataset.smallGenre;
      state.smallGenreId = gid;
      const g = data.small.genres.find((x) => x.id === gid);
      if (g?.defaultClusters) state.smallClusterIds = [...g.defaultClusters];
      render();
      return;
    }

    const clusterBtn = e.target.closest('[data-small-cluster]');
    if (clusterBtn) {
      const cid = clusterBtn.dataset.smallCluster;
      if (state.smallClusterIds.includes(cid)) {
        if (state.smallClusterIds.length > 1) {
          state.smallClusterIds = state.smallClusterIds.filter((x) => x !== cid);
        } else {
          showToast('小作文正文至少保留 1 个功能块');
        }
      } else {
        state.smallClusterIds = [...state.smallClusterIds, cid];
      }
      render();
      return;
    }

    const mfBtn = e.target.closest('[data-model-filter]');
    if (mfBtn) {
      state.modelFilter = mfBtn.dataset.modelFilter;
      render();
      return;
    }

    const wtTierBtn = e.target.closest('[data-wt-tier]');
    if (wtTierBtn) {
      state.topicTier = wtTierBtn.dataset.wtTier;
      state.topicCategory = 'all';
      state.topicPriority = 'all';
      render();
      return;
    }

    const wtCatBtn = e.target.closest('[data-wt-cat]');
    if (wtCatBtn) {
      state.topicCategory = wtCatBtn.dataset.wtCat;
      render();
      return;
    }

    const wtPrioBtn = e.target.closest('[data-wt-prio]');
    if (wtPrioBtn) {
      state.topicPriority = wtPrioBtn.dataset.wtPrio;
      render();
      return;
    }

    const wtMaskBtn = e.target.closest('[data-wt-mask]');
    if (wtMaskBtn) {
      state.topicMaskMode = wtMaskBtn.dataset.wtMask;
      state.topicRevealed.clear();
      render();
      return;
    }

    const actBtn = e.target.closest('[data-action]');
    if (!actBtn) return;
    const action = actBtn.dataset.action;

    if (action === 'jump-signature-topics') {
      state.subMode = 'topics';
      state.topicTier = 'signature';
      state.topicCategory = 'all';
      state.topicPriority = 'all';
      render();
      document.getElementById('writingTopicsResults')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    if (action === 'wt-toggle-hide-mastered') {
      state.topicHideMastered = !state.topicHideMastered;
      render();
      return;
    }
    if (action === 'wt-toggle-star-only') {
      state.topicStarOnly = !state.topicStarOnly;
      render();
      return;
    }
    if (action === 'wt-reveal') {
      const tid = actBtn.dataset.tid;
      if (tid) {
        if (state.topicRevealed.has(tid)) state.topicRevealed.delete(tid);
        else state.topicRevealed.add(tid);
        updateTopicsResultsOnly(getTopicData());
      }
      return;
    }
    if (action === 'wt-copy') {
      copyPlainText(actBtn, actBtn.dataset.text || '');
      return;
    }
    if (action === 'wt-master') {
      const tid = actBtn.dataset.tid;
      if (tid) store.toggleWritingTopicMastered(tid);
      return;
    }
    if (action === 'wt-star') {
      const tid = actBtn.dataset.tid;
      if (tid) store.toggleWritingTopicStarred(tid);
      return;
    }

    if (action === 'toggle-example') {
      state.useExample = !state.useExample;
      render();
    } else if (action === 'toggle-alt') {
      state.useAlt = !state.useAlt;
      render();
    } else if (action === 'toggle-cliche') {
      state.showClicheDiff = !state.showClicheDiff;
      render();
    } else if (action === 'toggle-controversy') {
      state.bigControversy = !state.bigControversy;
      render();
    } else if (action === 'speak-sentence') {
      const text = actBtn.dataset.text || '';
      if (text) speakText(text);
    } else if (action === 'toggle-master') {
      const sid = actBtn.dataset.sid;
      if (sid) store.toggleWritingMastered(sid);
    } else if (action === 'check-cloze') {
      const sid = actBtn.dataset.sid;
      const card = panel.querySelector(`.writing-sentence-card[data-sentence-id="${CSS.escape(sid)}"]`);
      if (!card) return;
      const inputs = [...card.querySelectorAll('.cloze-input')];
      let okCount = 0;
      let firstWrong = null;
      for (const inp of inputs) {
        if (!inp.value.trim()) {
          // Explicit check click counts as submit attempt: mark empty blank wrong
          const key = `${inp.dataset.clozeSid}::${inp.dataset.clozeIdx}`;
          state.clozeValues.set(key, '');
          state.clozeStatus.set(key, 'wrong');
          inp.classList.add('is-wrong');
          inp.classList.remove('is-correct');
          inp.setAttribute('aria-invalid', 'true');
          const wrap = inp.closest('.cloze-wrap');
          const errId = `err-${inp.dataset.clozeSid}-${inp.dataset.clozeIdx}`;
          if (wrap) {
            let mark = wrap.querySelector('.cloze-mark');
            if (!mark) {
              mark = document.createElement('span');
              wrap.appendChild(mark);
            }
            mark.id = errId;
            mark.className = 'cloze-mark is-err';
            mark.innerHTML = `<span role="img" aria-label="错误">✕</span> 应为 ${escapeHtml(inp.dataset.expected || '')}`;
            linkErrorDesc(inp, errId, true);
          }
          if (!firstWrong) firstWrong = inp;
          continue;
        }
        const ok = validateClozeInput(inp, false);
        if (ok) okCount += 1;
        else if (!firstWrong) firstWrong = inp;
      }
      if (okCount === inputs.length && inputs.length > 0) {
        showToast('本句核心骨架全部拼写正确！');
        announcePolite('本句核心骨架全部拼写正确');
      } else {
        if (firstWrong) firstWrong.focus();
        announcePolite(`本句答对 ${okCount} / ${inputs.length} 处，请核对标红骨架词组`);
      }
    } else if (action === 'peek-cloze') {
      const sid = actBtn.dataset.sid;
      const card = panel.querySelector(`.writing-sentence-card[data-sentence-id="${CSS.escape(sid)}"]`);
      if (!card) return;
      for (const inp of card.querySelectorAll('.cloze-input')) {
        const key = `${inp.dataset.clozeSid}::${inp.dataset.clozeIdx}`;
        const exp = inp.dataset.expected || '';
        inp.value = exp;
        state.clozeValues.set(key, exp);
        validateClozeInput(inp, false);
      }
    } else if (action === 'clear-cloze') {
      const sid = actBtn.dataset.sid;
      const card = panel.querySelector(`.writing-sentence-card[data-sentence-id="${CSS.escape(sid)}"]`);
      if (!card) return;
      for (const inp of card.querySelectorAll('.cloze-input')) {
        const key = `${inp.dataset.clozeSid}::${inp.dataset.clozeIdx}`;
        state.clozeValues.delete(key);
        state.clozeStatus.delete(key);
      }
      render();
    } else if (action === 'check-dictation' || action === 'reveal-dictation') {
      const sid = actBtn.dataset.sid;
      const card = panel.querySelector(`.writing-sentence-card[data-sentence-id="${CSS.escape(sid)}"]`);
      const ta = card?.querySelector('.writing-dictation-input');
      const userVal = ta ? ta.value : '';
      state.dictationValues.set(sid, userVal);

      if (action === 'reveal-dictation') {
        state.dictationResult.set(sid, { score: 100, missing: [], revealed: true });
        render();
        return;
      }

      // Compute keyword coverage against the sentence's resolved primary text
      const refText = card?.querySelector('[data-action="speak-sentence"]')?.dataset.text || '';
      const stopWords = new Set(['the', 'a', 'an', 'of', 'in', 'to', 'and', 'for', 'on', 'at', 'is', 'are', 'that', 'this', 'with', 'as', 'by', 'be']);
      const refTokens = normalizeAnswer(refText)
        .split(' ')
        .filter((w) => w.length >= 3 && !stopWords.has(w));
      const uniqueRef = [...new Set(refTokens)];
      const userSet = new Set(normalizeAnswer(userVal).split(' ').filter(Boolean));
      const hit = uniqueRef.filter((w) => userSet.has(w));
      const missing = uniqueRef.filter((w) => !userSet.has(w));
      const score = uniqueRef.length ? Math.round((hit.length / uniqueRef.length) * 100) : 0;
      state.dictationResult.set(sid, { score, missing, revealed: false });
      announcePolite(`默写关键词命中率 ${score}%`);
      render();
    }
  });

  // Post-interaction validation on blur & Enter (never premature red errors while typing!)
  panel.addEventListener(
    'blur',
    (e) => {
      if (e.target.matches('.cloze-input')) {
        validateClozeInput(e.target, true);
      } else if (e.target.matches('.writing-dictation-input')) {
        state.dictationValues.set(e.target.dataset.dictSid, e.target.value);
      }
    },
    true
  );

  panel.addEventListener('input', (e) => {
    if (e.target.id === 'wt27SearchInput') {
      state.topicSearch = e.target.value;
      updateTopicsResultsOnly(getTopicData());
      return;
    }
    if (e.target.matches('.cloze-input')) {
      const key = `${e.target.dataset.clozeSid}::${e.target.dataset.clozeIdx}`;
      state.clozeValues.set(key, e.target.value);
      // Graceful recovery: clear error immediately if the user fixes it while editing
      if (state.clozeStatus.get(key) === 'wrong') {
        if (normalizeAnswer(e.target.value) === normalizeAnswer(e.target.dataset.expected || '')) {
          validateClozeInput(e.target, false);
        }
      }
    } else if (e.target.matches('.writing-dictation-input')) {
      state.dictationValues.set(e.target.dataset.dictSid, e.target.value);
    }
  });

  panel.addEventListener(
    'toggle',
    (e) => {
      if (e.target && e.target.id === 'wt27HistoryDetails') {
        state.topicHistoryOpen = Boolean(e.target.open);
      } else if (e.target && e.target.id === 'writingBigSigDrawer') {
        state.bigSigDrawerOpen = Boolean(e.target.open);
      }
    },
    true
  );

  panel.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.matches('.cloze-input')) {
      e.preventDefault();
      validateClozeInput(e.target, true);
    }
  });

  return { render };
}
