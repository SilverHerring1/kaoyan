import { escapeHtml, showToast } from './app.js';

const AI_CONFIG_KEY = 'kaoyan_ai_grader_config_v1';

export const PRESET_MODELS = [
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen (4H · 免费推荐)', supportsThinkingLevel: true },
  { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash (免费备选)', supportsThinkingLevel: true },
  { id: 'gemini-3.6-flash', label: 'Gemini 3.6 Flash (免费备选)', supportsThinkingLevel: true },
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite (轻量高额度)', supportsThinkingLevel: false },
  { id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash-Lite (轻量高额度)', supportsThinkingLevel: false },
];

const DEFAULT_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

export function loadAiConfig() {
  try {
    const raw = localStorage.getItem(AI_CONFIG_KEY);
    if (!raw) {
      return {
        apiKey: '',
        model: 'gemini-4-hydrogen',
        customModel: '',
        thinkingLevel: 'LOW',
        baseUrl: '',
      };
    }
    const p = JSON.parse(raw);
    return {
      apiKey: typeof p.apiKey === 'string' ? p.apiKey.trim() : '',
      model: typeof p.model === 'string' && p.model ? p.model : 'gemini-4-hydrogen',
      customModel: typeof p.customModel === 'string' ? p.customModel.trim() : '',
      thinkingLevel: ['LOW', 'MEDIUM', 'HIGH'].includes(p.thinkingLevel) ? p.thinkingLevel : 'LOW',
      baseUrl: typeof p.baseUrl === 'string' ? p.baseUrl.trim().replace(/\/+$/, '') : '',
    };
  } catch {
    return {
      apiKey: '',
      model: 'gemini-4-hydrogen',
      customModel: '',
      thinkingLevel: 'LOW',
      baseUrl: '',
    };
  }
}

export function saveAiConfig(cfg) {
  const clean = {
    apiKey: String(cfg.apiKey || '').trim(),
    model: String(cfg.model || 'gemini-4-hydrogen').trim() || 'gemini-4-hydrogen',
    customModel: String(cfg.customModel || '').trim(),
    thinkingLevel: ['LOW', 'MEDIUM', 'HIGH'].includes(cfg.thinkingLevel) ? cfg.thinkingLevel : 'LOW',
    baseUrl: String(cfg.baseUrl || '').trim().replace(/\/+$/, ''),
  };
  localStorage.setItem(AI_CONFIG_KEY, JSON.stringify(clean));
  return clean;
}

export function clearAiApiKey() {
  const cur = loadAiConfig();
  cur.apiKey = '';
  return saveAiConfig(cur);
}

export function getEffectiveModel(cfg = loadAiConfig()) {
  if (cfg.model === '__custom__') {
    return cfg.customModel || 'gemini-4-hydrogen';
  }
  return cfg.model || 'gemini-4-hydrogen';
}

export function getModelLabel(modelId) {
  const hit = PRESET_MODELS.find((m) => m.id === modelId);
  return hit ? hit.label.split('(')[0].trim() : modelId;
}

export function hasAiApiKey() {
  return Boolean(loadAiConfig().apiKey);
}

function getEndpointUrl(cfg, modelId) {
  const base = cfg.baseUrl || DEFAULT_BASE_URL;
  return `${base}/models/${encodeURIComponent(modelId)}:generateContent`;
}

function normalizeHalfStep(val, max = 2) {
  const num = Number(val);
  if (!Number.isFinite(num)) return 0;
  const clamped = Math.max(0, Math.min(max, num));
  return Math.round(clamped * 2) / 2;
}

function extractTextFromGeminiResponse(data) {
  const parts = data?.candidates?.[0]?.content?.parts;
  if (!Array.isArray(parts) || !parts.length) return '';
  // Skip thought parts if returned alongside final answer
  const answerParts = parts.filter((p) => !p.thought && typeof p.text === 'string');
  const pool = answerParts.length ? answerParts : parts.filter((p) => typeof p.text === 'string');
  // Join directly without inserting '\n' so JSON strings split across parts stay valid
  return pool.map((p) => p.text).join('').trim();
}

function escapeControlChar(code) {
  if (code === 0x0a) return '\\n';
  if (code === 0x0d) return '\\r';
  if (code === 0x09) return '\\t';
  if (code === 0x08) return '\\b';
  if (code === 0x0c) return '\\f';
  return `\\u${code.toString(16).padStart(4, '0')}`;
}

function escapeControlCharsInJsonStrings(input) {
  let out = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    const code = input.charCodeAt(i);
    if (inString) {
      if (escaped) {
        if (code < 0x20) {
          out += `\\${escapeControlChar(code)}`;
        } else {
          out += ch;
        }
        escaped = false;
      } else if (ch === '"') {
        inString = false;
        out += ch;
      } else if (ch === '\\') {
        escaped = true;
        out += ch;
      } else if (code < 0x20) {
        out += escapeControlChar(code);
      } else {
        out += ch;
      }
    } else if (ch === '"') {
      inString = true;
      out += ch;
    } else if (code < 0x20 && ch !== '\n' && ch !== '\r' && ch !== '\t') {
      out += ' ';
    } else {
      out += ch;
    }
  }
  return out;
}

function tryParseJsonCandidate(candidate) {
  if (!candidate) return null;
  try {
    return JSON.parse(candidate);
  } catch {
    try {
      return JSON.parse(escapeControlCharsInJsonStrings(candidate));
    } catch {
      return null;
    }
  }
}

function parseJsonSafely(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed) throw new Error('模型返回内容为空，请重试');

  const candidates = [trimmed];
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) {
    candidates.push(fenced[1].trim());
  }
  const start = trimmed.indexOf('{');
  const end = trimmed.lastIndexOf('}');
  if (start >= 0 && end > start) {
    candidates.push(trimmed.slice(start, end + 1));
  }

  for (const cand of candidates) {
    const parsed = tryParseJsonCandidate(cand);
    if (parsed !== null && typeof parsed === 'object') {
      return parsed;
    }
  }
  throw new Error('模型未返回合法 JSON 格式，请重试一次');
}

function formatHttpError(status, bodyText) {
  let detail = '';
  try {
    const parsed = JSON.parse(bodyText);
    detail = parsed?.error?.message || '';
  } catch {
    detail = bodyText?.slice(0, 140) || '';
  }
  if (status === 400) {
    if (/API_KEY_INVALID|API key not valid/i.test(detail)) {
      return 'API Key 无效（400）：请检查是否复制完整或有多余空格。';
    }
    return `请求参数错误（400）：${detail || '请检查模型名称或网络设置'}`;
  }
  if (status === 403) {
    return '请求被拒（403）：请确认代理节点位于支持 Gemini API 的地区（如美/日/新），或检查 API Key 权限。';
  }
  if (status === 404) {
    return `所选模型暂不可用（404）：请在「AI 打分设置」切换其他免费模型或填写最新模型 ID。${detail ? `（${detail}）` : ''}`;
  }
  if (status === 429) {
    return '触发免费层频率/当日额度限制（429）：请稍等 30 秒再试，或在设置中切换至 Flash-Lite 备选模型。';
  }
  return `接口请求失败（HTTP ${status}）：${detail || '请稍后重试'}`;
}

async function callGeminiJson(cfg, payload, allowThinkingRetry = true) {
  const modelId = getEffectiveModel(cfg);
  const url = getEndpointUrl(cfg, modelId);

  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': cfg.apiKey,
      },
      body: JSON.stringify(payload),
    });
  } catch {
    throw new Error('网络连接失败：无法访问 Gemini 接口，请确认代理连通性或在设置里填写自定义反代地址。');
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    // Fallback once if a specific model rejects thinkingConfig
    if (res.status === 400 && allowThinkingRetry && payload.generationConfig?.thinkingConfig) {
      const retryPayload = {
        ...payload,
        generationConfig: { ...payload.generationConfig },
      };
      delete retryPayload.generationConfig.thinkingConfig;
      return callGeminiJson(cfg, retryPayload, false);
    }
    throw new Error(formatHttpError(res.status, errText));
  }

  const data = await res.json();
  const blockReason = data?.promptFeedback?.blockReason;
  if (blockReason) {
    throw new Error(`请求被安全策略拦截（${blockReason}）`);
  }
  return extractTextFromGeminiResponse(data);
}

/**
 * Grade a Kaoyan English I translation on the official 0..2.0 (0.5-step) rubric.
 */
export async function gradeTranslation({
  english,
  userTranslation,
  reference = '',
  rubric = [],
  context = '',
}) {
  const cfg = loadAiConfig();
  if (!cfg.apiKey) {
    const err = new Error('尚未配置 Gemini 免费 API Key，请先点击「AI 打分设置」填入本机 Key。');
    err.code = 'NO_KEY';
    throw err;
  }

  const cleanUser = String(userTranslation || '').trim();
  if (!cleanUser) {
    throw new Error('请先输入你的中文试译，再点击打分。');
  }

  const cleanEn = String(english || '').trim();
  if (!cleanEn) {
    throw new Error('缺少英文原句，请先粘贴或选择要翻译的英文句子。');
  }

  const modelId = getEffectiveModel(cfg);
  const preset = PRESET_MODELS.find((m) => m.id === modelId);
  const useThinking = preset ? preset.supportsThinkingLevel : /^gemini-[34]/i.test(modelId);

  const rubricBlock = Array.isArray(rubric) && rubric.length
    ? rubric.map((r, i) => `  ${i + 1}. [${r.chunk}] (${r.points ?? 0.5}分): ${r.key}`).join('\n')
    : '  （未指定固定意群：请你先自动按考研英一标准将该句拆分为 4 个 0.5 分采分意群，再逐群判分）';

  const systemInstruction = [
    '你是资深考研英语（一）翻译阅卷专家（满分 2 分/句，按 4 个意群 × 0.5 分踩点给分，总分只能取 0 / 0.5 / 1 / 1.5 / 2）。',
    '评判原则：',
    '1. 严守考研英一实战标准：看重核心结构、逻辑关系、关键实词与修饰语是否准确到位，不要求与参考译文字面完全一致；用合理的上位概括词替代极偏生词且意思顺畅时应酌情给分，但漏译关键修饰词、主被动/指代错位、中式拗口长定语必须扣 0.5 分并点明原因。',
    '2. 润色版（polished）必须「基于考生的原译文做最小改动」，让考生一眼看懂怎么改就能拿满分，不要直接重写成完全无关的译文。',
    '3. 所有点评用简明直接的中文，严格只输出符合指定 JSON 结构的对象。',
  ].join('\n');

  const userPrompt = [
    context ? `【上下文语境】\n${context}\n` : '',
    `【英文原句】\n${cleanEn}`,
    reference ? `\n【参考译文】\n${reference}` : '',
    `\n【官方/预设采分点（共 2.0 分）】\n${rubricBlock}`,
    `\n【考生中文试译】\n${cleanUser}`,
    '\n请严格返回以下 JSON 格式（不要输出任何额外文字）：',
    '{',
    '  "score": 1.5,',
    '  "maxScore": 2.0,',
    '  "summary": "一句话总评（25-50字，先肯定译对的地方，再点出最核心扣分点）",',
    '  "rubricBreakdown": [',
    '    { "chunk": "意群/短语", "earned": 0.5, "possible": 0.5, "status": "pass", "comment": "简评（15字内）" }',
    '  ],',
    '  "issues": [',
    '    { "type": "漏译|错译|语序生硬|指代不清|搭配不当", "detail": "指出具体词句与改法" }',
    '  ],',
    '  "polished": "基于考生译文最小改动后的满分考场中文"',
    '}',
  ]
    .filter(Boolean)
    .join('\n');

  const generationConfig = {
    temperature: 0.2,
    responseMimeType: 'application/json',
  };
  if (useThinking) {
    generationConfig.thinkingConfig = {
      thinkingLevel: cfg.thinkingLevel || 'LOW',
    };
  }

  const payload = {
    systemInstruction: { parts: [{ text: systemInstruction }] },
    contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
    generationConfig,
  };

  const rawText = await callGeminiJson(cfg, payload);
  const parsed = parseJsonSafely(rawText);

  const breakdown = Array.isArray(parsed.rubricBreakdown)
    ? parsed.rubricBreakdown.slice(0, 6).map((item) => {
        const possible = normalizeHalfStep(item?.possible ?? 0.5, 2);
        const earned = normalizeHalfStep(item?.earned ?? 0, possible || 0.5);
        const status =
          item?.status === 'pass' || item?.status === 'partial' || item?.status === 'miss'
            ? item.status
            : earned >= possible && possible > 0
              ? 'pass'
              : earned > 0
                ? 'partial'
                : 'miss';
        return {
          chunk: String(item?.chunk || '').trim(),
          earned,
          possible: possible || 0.5,
          status,
          comment: String(item?.comment || '').trim(),
        };
      })
    : [];

  const issues = Array.isArray(parsed.issues)
    ? parsed.issues
        .filter((x) => x && String(x.detail || '').trim())
        .slice(0, 6)
        .map((x) => ({
          type: String(x.type || '改进建议').trim(),
          detail: String(x.detail || '').trim(),
        }))
    : [];

  return {
    score: normalizeHalfStep(parsed.score, 2),
    maxScore: 2,
    summary: String(parsed.summary || '已完成采分点评估。').trim(),
    rubricBreakdown: breakdown,
    issues,
    polished: String(parsed.polished || '').trim(),
    model: modelId,
    gradedAt: new Date().toISOString(),
    draftSnapshot: cleanUser,
  };
}

export async function testAiConnection(overrideCfg = null) {
  const cfg = overrideCfg ? { ...loadAiConfig(), ...overrideCfg } : loadAiConfig();
  if (!cfg.apiKey) {
    throw new Error('请先填入 Gemini API Key 再测试连接');
  }
  const modelId = getEffectiveModel(cfg);
  const preset = PRESET_MODELS.find((m) => m.id === modelId);
  const useThinking = preset ? preset.supportsThinkingLevel : /^gemini-[34]/i.test(modelId);

  const generationConfig = {
    temperature: 0,
    maxOutputTokens: 256,
    responseMimeType: 'application/json',
  };
  if (useThinking) {
    generationConfig.thinkingConfig = { thinkingLevel: 'LOW' };
  }

  const payload = {
    contents: [{ role: 'user', parts: [{ text: 'Return JSON: {"ok": true, "msg": "ready"}' }] }],
    generationConfig,
  };

  const t0 = performance.now();
  const raw = await callGeminiJson(cfg, payload);
  const ms = Math.round(performance.now() - t0);
  parseJsonSafely(raw);
  return { ok: true, model: modelId, latencyMs: ms };
}

/**
 * Shared HTML renderer for a 2.0-point Kaoyan translation grade card.
 */
export function renderGradeResultHtml(grade) {
  if (!grade || typeof grade !== 'object') return '';
  const score = Number(grade.score ?? 0);
  const maxScore = Number(grade.maxScore ?? 2);
  const tierCls =
    score >= 1.5 ? 'ai-tier-high' : score >= 1.0 ? 'ai-tier-mid' : 'ai-tier-low';
  const tierLabel =
    score >= 2 ? '满分档' : score >= 1.5 ? '高分档' : score >= 1.0 ? '及格稳分' : '需重点修正';

  const breakdownHtml = (grade.rubricBreakdown || []).length
    ? `
      <ul class="ai-rubric-list">
        ${grade.rubricBreakdown
          .map((item) => {
            const stCls =
              item.status === 'pass'
                ? 'is-pass'
                : item.status === 'partial'
                  ? 'is-partial'
                  : 'is-miss';
            const icon = item.status === 'pass' ? '✅' : item.status === 'partial' ? '⚠️' : '❌';
            return `
              <li class="ai-rubric-item ${stCls}">
                <span class="ai-rubric-badge"><span aria-hidden="true">${icon}</span> ${item.earned.toFixed(1)}/${item.possible.toFixed(1)}</span>
                <span class="ai-rubric-chunk" lang="en">${escapeHtml(item.chunk)}</span>
                <span class="ai-rubric-comment">${escapeHtml(item.comment)}</span>
              </li>
            `;
          })
          .join('')}
      </ul>
    `
    : '';

  const issuesHtml = (grade.issues || []).length
    ? `
      <div class="ai-issues-box">
        <h5>扣分与改进清单</h5>
        <ul>
          ${grade.issues
            .map(
              (iss) => `
                <li>
                  <span class="ai-issue-tag">${escapeHtml(iss.type)}</span>
                  <span>${escapeHtml(iss.detail)}</span>
                </li>
              `
            )
            .join('')}
        </ul>
      </div>
    `
    : '<p class="ai-no-issues">未发现明显错译或漏译，表达流畅自然！</p>';

  const polishedHtml = grade.polished
    ? `
      <div class="ai-polished-box">
        <h5>最小改动润色版（基于你的试译）</h5>
        <p>${escapeHtml(grade.polished)}</p>
      </div>
    `
    : '';

  const timeStr = grade.gradedAt ? new Date(grade.gradedAt).toLocaleString('zh-CN', { hour12: false }) : '';

  return `
    <div class="ai-grade-card ${tierCls}" role="region" aria-label="AI 翻译评分结果">
      <div class="ai-grade-head">
        <div class="ai-score-badge">
          <strong>${score.toFixed(1)}</strong>
          <span>/ ${maxScore.toFixed(1)} 分</span>
        </div>
        <div class="ai-grade-head-meta">
          <div class="ai-grade-pills">
            <span class="ai-tier-chip">${tierLabel}</span>
            <span class="ai-model-chip">${escapeHtml(getModelLabel(grade.model || 'gemini-4-hydrogen'))}</span>
            ${timeStr ? `<span class="ai-time-chip">${escapeHtml(timeStr)}</span>` : ''}
          </div>
          <p class="ai-grade-summary">${escapeHtml(grade.summary || '')}</p>
        </div>
      </div>
      ${breakdownHtml}
      ${issuesHtml}
      ${polishedHtml}
    </div>
  `;
}

/**
 * Initialize the native <dialog id="aiSettingsDialog"> controller (modern-web-guidance dialog compliant).
 */
export function initAiSettingsDialog(onConfigChange) {
  const dialog = document.getElementById('aiSettingsDialog');
  if (!dialog) {
    return { open() {} };
  }

  const keyInput = document.getElementById('aiApiKeyInput');
  const toggleKeyBtn = document.getElementById('aiToggleKeyBtn');
  const modelSelect = document.getElementById('aiModelSelect');
  const customModelRow = document.getElementById('aiCustomModelRow');
  const customModelInput = document.getElementById('aiCustomModelInput');
  const thinkingSelect = document.getElementById('aiThinkingSelect');
  const baseUrlInput = document.getElementById('aiBaseUrlInput');
  const testBtn = document.getElementById('aiTestConnBtn');
  const clearBtn = document.getElementById('aiClearKeyBtn');
  const saveBtn = document.getElementById('aiSaveCfgBtn');
  const statusEl = document.getElementById('aiTestStatus');

  // Populate model dropdown
  if (modelSelect) {
    modelSelect.innerHTML = [
      ...PRESET_MODELS.map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.label)}</option>`),
      '<option value="__custom__">自定义模型 ID…</option>',
    ].join('');
  }

  function syncCustomRow() {
    if (!customModelRow || !modelSelect) return;
    customModelRow.hidden = modelSelect.value !== '__custom__';
  }

  function hydrateForm() {
    const cfg = loadAiConfig();
    if (keyInput) {
      keyInput.value = cfg.apiKey;
      keyInput.type = 'password';
    }
    if (toggleKeyBtn) toggleKeyBtn.textContent = '显示';
    if (modelSelect) {
      const isPreset = PRESET_MODELS.some((m) => m.id === cfg.model);
      modelSelect.value = isPreset ? cfg.model : '__custom__';
    }
    if (customModelInput) {
      customModelInput.value = cfg.model === '__custom__' ? cfg.customModel : '';
    }
    if (thinkingSelect) thinkingSelect.value = cfg.thinkingLevel || 'LOW';
    if (baseUrlInput) baseUrlInput.value = cfg.baseUrl || '';
    if (statusEl) {
      statusEl.textContent = cfg.apiKey
        ? `当前已配置本机 Key · 模型：${getEffectiveModel(cfg)}`
        : '尚未填写 Key：所有配置仅存在当前浏览器 localStorage，不会上传至任何服务器。';
      statusEl.className = 'ai-dialog-status';
    }
    syncCustomRow();
  }

  function readFormDraft() {
    return {
      apiKey: keyInput?.value || '',
      model: modelSelect?.value || 'gemini-4-hydrogen',
      customModel: customModelInput?.value || '',
      thinkingLevel: thinkingSelect?.value || 'LOW',
      baseUrl: baseUrlInput?.value || '',
    };
  }

  modelSelect?.addEventListener('change', syncCustomRow);

  toggleKeyBtn?.addEventListener('click', () => {
    if (!keyInput) return;
    const reveal = keyInput.type === 'password';
    keyInput.type = reveal ? 'text' : 'password';
    toggleKeyBtn.textContent = reveal ? '隐藏' : '显示';
  });

  saveBtn?.addEventListener('click', () => {
    const saved = saveAiConfig(readFormDraft());
    showToast(saved.apiKey ? `已保存本机 AI 设置（${getEffectiveModel(saved)}）` : '已保存设置（尚未填入 API Key）');
    if (onConfigChange) onConfigChange(saved);
    dialog.close('saved');
  });

  clearBtn?.addEventListener('click', () => {
    const cleared = clearAiApiKey();
    hydrateForm();
    if (statusEl) {
      statusEl.textContent = '已清除本机保存的 API Key。';
      statusEl.className = 'ai-dialog-status';
    }
    showToast('已清除本机 API Key');
    if (onConfigChange) onConfigChange(cleared);
  });

  testBtn?.addEventListener('click', async () => {
    const draft = readFormDraft();
    if (!draft.apiKey.trim()) {
      if (statusEl) {
        statusEl.textContent = '请先粘贴你的免费 Gemini API Key，再点击测试连接。';
        statusEl.className = 'ai-dialog-status is-err';
      }
      keyInput?.focus();
      return;
    }
    testBtn.disabled = true;
    const prevText = testBtn.textContent;
    testBtn.textContent = '测试中…';
    if (statusEl) {
      statusEl.textContent = `正在测试连接 ${getEffectiveModel(draft)}…`;
      statusEl.className = 'ai-dialog-status';
    }
    try {
      const res = await testAiConnection(draft);
      saveAiConfig(draft);
      if (statusEl) {
        statusEl.textContent = `✅ 连接成功！模型 ${res.model} 正常响应（耗时 ${res.latencyMs}ms），配置已自动保存。`;
        statusEl.className = 'ai-dialog-status is-ok';
      }
      if (onConfigChange) onConfigChange(loadAiConfig());
    } catch (err) {
      if (statusEl) {
        statusEl.textContent = `❌ ${err.message || '连接测试失败'}`;
        statusEl.className = 'ai-dialog-status is-err';
      }
    } finally {
      testBtn.disabled = false;
      testBtn.textContent = prevText;
    }
  });

  // Progressive fallback for browsers lacking native closedby="any" (modern-web-guidance: dialog)
  if (!('closedBy' in HTMLDialogElement.prototype)) {
    const outside = (e) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    dialog.addEventListener('pointerdown', (e) => {
      pressedOutside = outside(e);
    });
    dialog.addEventListener('pointerup', (e) => {
      if (pressedOutside && outside(e)) dialog.close();
    });
  }

  dialog.addEventListener('close', () => {
    dialog.returnValue = '';
  });

  function open() {
    hydrateForm();
    if (!dialog.open) dialog.showModal();
  }

  return { open };
}
