import { escapeHtml, showToast, speakText } from './app.js';
import {
  getEffectiveModel,
  getModelLabel,
  gradeTranslation,
  hasAiApiKey,
  loadAiConfig,
  renderGradeResultHtml,
} from './ai-grader.js';

export function initTranslationView(store, callbacks) {
  const root = document.getElementById('panel-translation');
  if (!root) {
    return { render() {}, refreshAiStatus() {} };
  }

  const state = {
    activeExamId: '2026', // '2026' | '2025' | '2024' | '2023' | 'free'
    onlyUnperfect: false,
    gradingIds: new Set(),
    errors: {},
    freeEn: '',
    freeRef: '',
    freeDraft: '',
    freeGrading: false,
    freeError: '',
  };

  function getExams() {
    return store.translationData?.exams || [];
  }

  function getActiveExam() {
    const exams = getExams();
    return exams.find((e) => e.id === state.activeExamId) || exams[0] || null;
  }

  function computeExamStats(exam) {
    if (!exam) return { graded: 0, total: 0, scoreSum: 0, maxSum: 0 };
    const items = exam.sentences || [];
    let graded = 0;
    let scoreSum = 0;
    for (const s of items) {
      const g = store.translationGrades[s.id];
      if (g && typeof g.score === 'number') {
        graded += 1;
        scoreSum += g.score;
      }
    }
    return {
      graded,
      total: items.length,
      scoreSum: Math.round(scoreSum * 2) / 2,
      maxSum: items.length * 2,
    };
  }

  function computeGlobalStats() {
    const exams = getExams();
    let total = 0;
    let graded = 0;
    let sum = 0;
    for (const ex of exams) {
      for (const s of ex.sentences || []) {
        total += 1;
        const g = store.translationGrades[s.id];
        if (g && typeof g.score === 'number') {
          graded += 1;
          sum += g.score;
        }
      }
    }
    return {
      total,
      graded,
      avg: graded ? (sum / graded).toFixed(2) : '--',
    };
  }

  function renderPassageParagraph(para) {
    // Highlight (46) ... underlined segments cleanly if marked in passage
    const raw = escapeHtml(para.text || '');
    if (!Array.isArray(para.highlights) || !para.highlights.length) {
      return `<p lang="en">${raw}</p>`;
    }
    let html = raw;
    for (const hl of para.highlights) {
      const escapedHl = escapeHtml(hl.text);
      if (escapedHl && html.includes(escapedHl)) {
        html = html.replace(
          escapedHl,
          `<mark class="tr-passage-mark" data-qnum="${escapeHtml(hl.num)}"><span class="tr-passage-qnum">(${escapeHtml(hl.num)})</span> ${escapedHl}</mark>`
        );
      }
    }
    return `<p lang="en">${html}</p>`;
  }

  function renderSentenceCard(exam, item) {
    const draftVal = store.drafts[item.id] || '';
    const grade = store.translationGrades[item.id] || null;
    const isBusy = state.gradingIds.has(item.id);
    const errMsg = state.errors[item.id] || '';
    const modelLabel = getModelLabel(getEffectiveModel(loadAiConfig()));

    const scorePill = grade
      ? `<span class="tr-score-pill ${grade.score >= 1.5 ? 'is-high' : grade.score >= 1 ? 'is-mid' : 'is-low'}">已评 ${Number(grade.score).toFixed(1)} / 2.0</span>`
      : '<span class="tr-score-pill is-pending">待批改</span>';

    const skillTags = (item.skills || [])
      .map((t) => `<span class="badge-chip badge-sky">${escapeHtml(t)}</span>`)
      .join('');

    const vocabHintsHtml = (item.vocabTips || [])
      .map(
        (v) => `
          <li>
            <strong lang="en">${escapeHtml(v.term)}</strong>：${escapeHtml(v.meaning)}
            ${v.fallback ? `<span class="tr-fallback-tip">考场兜底：${escapeHtml(v.fallback)}</span>` : ''}
          </li>
        `
      )
      .join('');

    const rubricListHtml = (item.rubric || [])
      .map(
        (r, i) => `
          <li>
            <span class="tr-rubric-pt">${Number(r.points ?? 0.5).toFixed(1)} 分</span>
            <span class="tr-rubric-en" lang="en">${i + 1}. ${escapeHtml(r.chunk)}</span>
            <span class="tr-rubric-cn">→ ${escapeHtml(r.key)}</span>
          </li>
        `
      )
      .join('');

    return `
      <article class="card tr-card" data-tr-id="${escapeHtml(item.id)}">
        <div class="tr-card-head">
          <div class="tr-card-tags">
            <span class="badge-chip badge-indigo">${escapeHtml(exam.year)} 年 · 第 ${item.num} 题</span>
            ${scorePill}
            ${skillTags}
          </div>
          <button type="button" class="btn btn-subtle btn-sm" data-tr-action="speak" data-id="${escapeHtml(item.id)}" aria-label="朗读英文原句">
            🔊 朗读
          </button>
        </div>

        <blockquote class="tr-en-quote" lang="en">${escapeHtml(item.english)}</blockquote>

        <details class="tr-hint-details">
          <summary>生词保分 &amp; 句子结构提示（卡壳时再点开）</summary>
          <div class="tr-hint-body">
            ${item.structure ? `<p class="tr-structure-line"><strong>结构拆解：</strong>${escapeHtml(item.structure)}</p>` : ''}
            ${vocabHintsHtml ? `<ul class="tr-vocab-tips">${vocabHintsHtml}</ul>` : ''}
          </div>
        </details>

        <div class="tr-draft-area">
          <label for="trDraft-${escapeHtml(item.id)}">你的中文试译（自动保存）</label>
          <textarea
            id="trDraft-${escapeHtml(item.id)}"
            class="tr-textarea"
            rows="3"
            data-tr-draft="${escapeHtml(item.id)}"
            placeholder="先按主干 + 拆长定语顺出中文，再点下方按钮让 ${escapeHtml(modelLabel)} 按 0.5 分意群判分…"
          >${escapeHtml(draftVal)}</textarea>
          <div class="tr-actions-row">
            <button
              type="button"
              class="btn btn-primary"
              data-tr-action="grade"
              data-id="${escapeHtml(item.id)}"
              ${isBusy ? 'disabled' : ''}
            >
              ${isBusy ? `⏳ ${escapeHtml(modelLabel)} 正在按采分点判分…` : `⚡ ${escapeHtml(modelLabel)} 按采分点打分`}
            </button>
            <button type="button" class="btn btn-subtle btn-sm" data-tr-action="clear-draft" data-id="${escapeHtml(item.id)}">清空草稿</button>
            ${grade ? `<button type="button" class="btn btn-ghost btn-sm" data-tr-action="clear-grade" data-id="${escapeHtml(item.id)}">清除评分</button>` : ''}
          </div>
          ${errMsg ? `<p class="tr-error-banner" role="alert">${escapeHtml(errMsg)}</p>` : ''}
        </div>

        ${grade ? renderGradeResultHtml(grade) : ''}

        <details class="translation-details tr-ref-details">
          <summary>展开参考译文 &amp; 4 个 0.5 分采分点</summary>
          <div class="tr-ref-body">
            <div class="tr-ref-col">
              <h4>参考译文（考场顺句版）</h4>
              <p>${escapeHtml(item.reference)}</p>
              ${item.pitfall ? `<p class="tr-pitfall"><strong>易扣分点：</strong>${escapeHtml(item.pitfall)}</p>` : ''}
            </div>
            <div class="tr-rubric-col">
              <h4>2.0 分采分点拆分（4 × 0.5 分）</h4>
              <ul class="tr-rubric-guide">${rubricListHtml}</ul>
            </div>
          </div>
        </details>
      </article>
    `;
  }

  function renderFreePanel() {
    const modelLabel = getModelLabel(getEffectiveModel(loadAiConfig()));
    const history = Array.isArray(store.freeTranslationHistory) ? store.freeTranslationHistory : [];

    const historyHtml = history.length
      ? `
        <section class="tr-free-history">
          <div class="tr-free-history-head">
            <h3>最近自由练习批改记录（本机保存最近 ${history.length} 条）</h3>
            <button type="button" class="btn btn-danger-ghost btn-sm" data-tr-action="clear-free-history">清空记录</button>
          </div>
          <div class="tr-free-history-list">
            ${history
              .map(
                (rec) => `
                  <article class="card tr-free-rec">
                    <p class="tr-free-rec-en" lang="en">${escapeHtml(rec.english)}</p>
                    <p class="tr-free-rec-draft"><strong>你的试译：</strong>${escapeHtml(rec.userTranslation)}</p>
                    ${renderGradeResultHtml(rec.grade)}
                  </article>
                `
              )
              .join('')}
          </div>
        </section>
      `
      : '';

    return `
      <section class="card tr-free-card">
        <div class="tr-free-head">
          <div>
            <span class="badge-chip badge-purple">✍️ 自由粘贴任意句</span>
            <h3 class="tr-free-title">贴任意考研真题 / 模拟题 / 外刊长难句，4H 自动拆 4 个采分意群并打分</h3>
          </div>
        </div>
        <div class="tr-free-grid">
          <div class="tr-field">
            <label for="trFreeEn">英文原句（必填）</label>
            <textarea id="trFreeEn" class="tr-textarea" rows="3" data-free-field="freeEn" lang="en" placeholder="粘贴英文长难句，例如真题第 46–50 题或外刊难句…">${escapeHtml(state.freeEn)}</textarea>
          </div>
          <div class="tr-field">
            <label for="trFreeDraft">你的中文试译（必填）</label>
            <textarea id="trFreeDraft" class="tr-textarea" rows="3" data-free-field="freeDraft" placeholder="写下你的中文翻译…">${escapeHtml(state.freeDraft)}</textarea>
          </div>
          <details class="tr-free-opt">
            <summary>选填：附带参考译文或上下文语境（让判分更贴合原题）</summary>
            <div class="tr-field">
              <label for="trFreeRef">参考译文 / 语境补充</label>
              <textarea id="trFreeRef" class="tr-textarea" rows="2" data-free-field="freeRef" placeholder="不填也没关系，4H 会自动按考研英一标准拆意群判分">${escapeHtml(state.freeRef)}</textarea>
            </div>
          </details>
        </div>
        <div class="tr-actions-row">
          <button type="button" class="btn btn-primary" data-tr-action="grade-free" ${state.freeGrading ? 'disabled' : ''}>
            ${state.freeGrading ? `⏳ ${escapeHtml(modelLabel)} 正在拆意群判分…` : `⚡ ${escapeHtml(modelLabel)} 自动拆采分点打分`}
          </button>
          <button type="button" class="btn btn-subtle btn-sm" data-tr-action="clear-free-inputs">清空输入</button>
        </div>
        ${state.freeError ? `<p class="tr-error-banner" role="alert">${escapeHtml(state.freeError)}</p>` : ''}
      </section>
      ${historyHtml}
    `;
  }

  function render() {
    const exams = getExams();
    if (!exams.length) {
      root.innerHTML = '<section class="card empty-state"><p class="empty-title">真题翻译题库暂未加载</p></section>';
      return;
    }

    const cfg = loadAiConfig();
    const modelId = getEffectiveModel(cfg);
    const keyReady = hasAiApiKey();
    const gStats = computeGlobalStats();
    const activeExam = state.activeExamId === 'free' ? null : getActiveExam();
    const exStats = activeExam ? computeExamStats(activeExam) : null;

    const examPills = [
      ...exams.map((ex) => {
        const st = computeExamStats(ex);
        const active = state.activeExamId === ex.id;
        return `
          <button type="button" class="pill-btn ${active ? 'active' : ''}" data-tr-exam="${escapeHtml(ex.id)}">
            ${escapeHtml(ex.year)} 真题 · ${escapeHtml(ex.shortTopic)}
            <span class="tr-pill-sub">${st.graded}/${st.total}</span>
          </button>
        `;
      }),
      `<button type="button" class="pill-btn ${state.activeExamId === 'free' ? 'active' : ''}" data-tr-exam="free">✍️ 自由粘贴任意句</button>`,
    ].join('');

    let bodyHtml = '';
    if (state.activeExamId === 'free') {
      bodyHtml = renderFreePanel();
    } else if (activeExam) {
      const visibleItems = (activeExam.sentences || []).filter((item) => {
        if (!state.onlyUnperfect) return true;
        const g = store.translationGrades[item.id];
        return !g || Number(g.score) < 2;
      });

      const passageHtml = (activeExam.passage || []).length
        ? `
          <details class="card tr-passage-card">
            <summary class="tr-passage-summary">
              <span>📖 展开 ${escapeHtml(activeExam.year)} 年完整语篇原文（含划线位置还原考场上下文）</span>
              <span class="tr-passage-meta">${escapeHtml(activeExam.topic)}</span>
            </summary>
            <div class="tr-passage-body">
              ${activeExam.passage.map(renderPassageParagraph).join('')}
            </div>
          </details>
        `
        : '';

      const cardsHtml = visibleItems.length
        ? visibleItems.map((it) => renderSentenceCard(activeExam, it)).join('')
        : '<section class="card empty-state"><p class="empty-title">本套卷全部 5 句均已拿到 2.0 满分！</p><p class="empty-desc">关闭「只看未满分」可复看全部评分卡，或切换下一年真题继续练手。</p></section>';

      bodyHtml = `
        <section class="card tr-exam-banner">
          <div class="tr-exam-banner-main">
            <div>
              <span class="badge-chip badge-emerald">${escapeHtml(activeExam.year)} 年考研英语（一）Part C</span>
              <h3 class="tr-exam-title">${escapeHtml(activeExam.topic)}</h3>
              <p class="tr-exam-bg">${escapeHtml(activeExam.background)}</p>
            </div>
            <div class="tr-exam-score-box">
              <span>本套已评总分</span>
              <strong>${exStats.scoreSum.toFixed(1)} <small>/ ${exStats.maxSum.toFixed(1)} 分</small></strong>
              <span class="tr-exam-score-sub">已完成 ${exStats.graded} / ${exStats.total} 句</span>
            </div>
          </div>
        </section>
        ${passageHtml}
        <div class="tr-cards-stack">${cardsHtml}</div>
      `;
    }

    root.innerHTML = `
      <div class="panel-body">
        <section class="card tr-hero">
          <div class="tr-hero-top">
            <div>
              <div class="tr-eyebrow">
                <span class="badge-chip badge-indigo">英一翻译 · 0.5 分采分点实战</span>
                <span class="tr-eyebrow-meta">收录 2023–2026 四套真题（已避开你的 20–22 模考卷）＋ 自由粘贴打分</span>
              </div>
              <h2 class="tr-hero-title">考研英语一 · 真题翻译与 4H 采分点打分工坊</h2>
            </div>
            <div class="tr-ai-status-bar">
              <span class="tr-ai-pill ${keyReady ? 'is-ready' : 'is-unconfigured'}">
                <span aria-hidden="true">${keyReady ? '●' : '○'}</span>
                ${keyReady ? `已就绪 · ${escapeHtml(getModelLabel(modelId))}` : '未配置免费 Gemini Key'}
              </span>
              <button type="button" class="btn ${keyReady ? 'btn-subtle' : 'btn-primary'} btn-sm" data-tr-action="open-ai-settings">
                ⚙️ AI 打分设置
              </button>
            </div>
          </div>

          <div class="tr-hero-stats">
            <div class="tr-stat-pill"><span>四套已批改</span><strong>${gStats.graded} / ${gStats.total} 句</strong></div>
            <div class="tr-stat-pill"><span>平均单句得分</span><strong>${gStats.avg} / 2.0</strong></div>
            <div class="tr-stat-pill tr-stat-tip"><span>顺句四铁律</span><strong>长定语后拆 · 被动转主动 · 名词化动词 · 绝不漏修饰词</strong></div>
          </div>
        </section>

        <section class="card tr-toolbar no-print">
          <div class="tr-pill-row">${examPills}</div>
          ${
            state.activeExamId !== 'free'
              ? `
                <div class="tr-toolbar-right">
                  <button type="button" class="btn btn-sm ${state.onlyUnperfect ? 'btn-primary' : 'btn-ghost'}" data-tr-action="toggle-unperfect">
                    ${state.onlyUnperfect ? '✓ 仅看未满分/未批改' : '仅看未满分/未批改'}
                  </button>
                </div>
              `
              : ''
          }
        </section>

        ${bodyHtml}
      </div>
    `;
  }

  async function handleGradeExamItem(id) {
    const exam = getActiveExam();
    const item = exam?.sentences?.find((s) => s.id === id);
    if (!item) return;

    const draft = String(store.drafts[id] || '').trim();
    if (!draft) {
      state.errors[id] = '请先输入你的中文试译，再点击打分。';
      render();
      return;
    }
    if (!hasAiApiKey()) {
      showToast('请先在弹窗中填入免费 Gemini API Key（仅存在本机）');
      callbacks?.openAiSettings?.();
      return;
    }

    delete state.errors[id];
    state.gradingIds.add(id);
    render();

    try {
      const res = await gradeTranslation({
        english: item.english,
        userTranslation: draft,
        reference: item.reference,
        rubric: item.rubric,
        context: `${exam.year}年考研英语一翻译（主题：${exam.topic}）——${exam.background}`,
      });
      store.translationGrades[id] = res;
      store.notify('translation-grade');
      showToast(`第 ${item.num} 题判分完成：${res.score.toFixed(1)} / 2.0 分`);
    } catch (err) {
      if (err?.code === 'NO_KEY') {
        callbacks?.openAiSettings?.();
      }
      state.errors[id] = err?.message || '打分失败，请稍后重试。';
      render();
    } finally {
      state.gradingIds.delete(id);
      render();
    }
  }

  async function handleGradeFree() {
    const en = state.freeEn.trim();
    const draft = state.freeDraft.trim();
    if (!en || !draft) {
      state.freeError = '请同时填写「英文原句」和「你的中文试译」。';
      render();
      return;
    }
    if (!hasAiApiKey()) {
      showToast('请先在弹窗中填入免费 Gemini API Key（仅存在本机）');
      callbacks?.openAiSettings?.();
      return;
    }

    state.freeError = '';
    state.freeGrading = true;
    render();

    try {
      const res = await gradeTranslation({
        english: en,
        userTranslation: draft,
        reference: state.freeRef.trim(),
        rubric: [],
      });
      if (!Array.isArray(store.freeTranslationHistory)) {
        store.freeTranslationHistory = [];
      }
      store.freeTranslationHistory.unshift({
        id: `free-${Date.now()}`,
        english: en,
        userTranslation: draft,
        grade: res,
      });
      store.freeTranslationHistory = store.freeTranslationHistory.slice(0, 12);
      store.notify('free-translation-grade');
      showToast(`自由句判分完成：${res.score.toFixed(1)} / 2.0 分`);
    } catch (err) {
      if (err?.code === 'NO_KEY') {
        callbacks?.openAiSettings?.();
      }
      state.freeError = err?.message || '打分失败，请稍后重试。';
      render();
    } finally {
      state.freeGrading = false;
      render();
    }
  }

  root.addEventListener('click', (e) => {
    const examBtn = e.target.closest('button[data-tr-exam]');
    if (examBtn) {
      state.activeExamId = examBtn.dataset.trExam;
      render();
      return;
    }

    const actBtn = e.target.closest('button[data-tr-action]');
    if (!actBtn) return;
    const action = actBtn.dataset.trAction;
    const id = actBtn.dataset.id;

    if (action === 'open-ai-settings') {
      callbacks?.openAiSettings?.();
    } else if (action === 'toggle-unperfect') {
      state.onlyUnperfect = !state.onlyUnperfect;
      render();
    } else if (action === 'speak') {
      const ex = getActiveExam();
      const it = ex?.sentences?.find((s) => s.id === id);
      if (it) speakText(it.english, 0.92);
    } else if (action === 'grade') {
      handleGradeExamItem(id);
    } else if (action === 'clear-draft') {
      delete store.drafts[id];
      delete state.errors[id];
      store.save();
      render();
      showToast('已清空本句草稿');
    } else if (action === 'clear-grade') {
      delete store.translationGrades[id];
      store.notify('translation-grade-clear');
      showToast('已清除本句评分');
    } else if (action === 'grade-free') {
      handleGradeFree();
    } else if (action === 'clear-free-inputs') {
      state.freeEn = '';
      state.freeRef = '';
      state.freeDraft = '';
      state.freeError = '';
      render();
    } else if (action === 'clear-free-history') {
      store.freeTranslationHistory = [];
      store.notify('free-translation-clear');
      showToast('已清空自由练习记录');
    }
  });

  root.addEventListener('input', (e) => {
    const draftEl = e.target.closest('textarea[data-tr-draft]');
    if (draftEl) {
      store.drafts[draftEl.dataset.trDraft] = draftEl.value;
      store.save();
      return;
    }
    const freeEl = e.target.closest('textarea[data-free-field]');
    if (freeEl) {
      state[freeEl.dataset.freeField] = freeEl.value;
    }
  });

  return {
    render,
    refreshAiStatus: render,
  };
}
