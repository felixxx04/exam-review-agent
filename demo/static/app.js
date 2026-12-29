(() => {
  const app = document.querySelector('#app');
  const evidencePanel = document.querySelector('#evidence-panel');
  const citationCount = document.querySelector('#citation-count');
  const askForm = document.querySelector('#ask-form');
  const askInput = document.querySelector('#ask-input');
  const askResult = document.querySelector('#ask-result');
  const resetButton = document.querySelector('#reset-button');
  const reportButton = document.querySelector('#report-button');
  const reportDialog = document.querySelector('#report-dialog');
  const reportContent = document.querySelector('#report-content');
  const closeReport = document.querySelector('#close-report');
  const homeHero = document.querySelector('#home-hero');
  const assistantPanel = document.querySelector('#assistant-panel');
  const modelBadge = document.querySelector('#model-badge');
  const toast = document.querySelector('#toast');
  const startButton = document.querySelector('#start-diagnostic');
  const startHint = document.querySelector('#start-hint');
  let state = null;
  let previousQuestion = null;
  const askMode = document.querySelector('#ask-mode');
  const askHint = askResult.textContent;
  let pending = false;
  let toastTimer = null;

  const escapeHtml = (value) => String(value ?? '').replace(/[&<>'"]/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;'
  })[char]);
  const escapeRegExp = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const api = async (path, options = {}) => {
    const isForm = options.body instanceof FormData;
    const headers = { ...(isForm ? {} : { 'Content-Type': 'application/json' }), ...(options.headers || {}) };
    const response = await fetch(path, {
      headers,
      signal: AbortSignal.timeout(45000),
      ...options,
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || `请求失败 ${response.status}`);
    return data;
  };
  const post = (path, payload = {}) => api(path, { method: 'POST', body: JSON.stringify(payload) });
  const stateFrom = (response) => response?.state || response;
  const showToast = (message) => {
    toast.textContent = message;
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('show'), 2600);
  };
  // One request at a time, including keyboard submits and duplicate reset buttons.
  async function runAction(button, loadingText, action, errorTarget = toast) {
    if (pending) return;
    pending = true;
    const idleText = button.textContent;
    const controls = document.querySelectorAll('.app-shell button:enabled, .app-shell input:enabled');
    controls.forEach((control) => { control.disabled = true; });
    button.setAttribute('aria-busy', 'true');
    button.textContent = loadingText;
    try {
      await action();
    } catch (error) {
      const message = error.message === 'no_seeded_task'
        ? '这题还没有预置复习任务，可以继续下一题。'
        : (!error.message || /^[A-Za-z0-9_ -]+$/.test(error.message)
          ? '请求未完成，请重试。'
          : error.message);
      if (errorTarget === toast) showToast(message);
      else errorTarget.textContent = message;
    } finally {
      button.textContent = idleText;
      button.removeAttribute('aria-busy');
      controls.forEach((control) => { control.disabled = false; });
      pending = false;
    }
  }
  function changeState(button, path, payload, loadingText, success) {
    return runAction(button, loadingText, async () => {
      const result = await post(path, payload);
      state = stateFrom(result);
      if (path === '/api/reset') {
        askForm.reset();
        askResult.textContent = askHint;
      }
      render();
      if (success) showToast(typeof success === 'function' ? success(result) : success);
    });
  }
  function bindStep(selector, path, loadingText, success) {
    const button = document.querySelector(selector);
    button.addEventListener('click', () => changeState(button, path, {}, loadingText, success));
  }
  function bindAnswer(formId, name, path, payload, success) {
    const form = document.querySelector(formId);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      if (pending) return;
      const answer = new FormData(form).get(name)?.trim();
      if (!answer) { showToast('先选择或输入一个答案'); return; }
      changeState(form.querySelector('[type="submit"]'), path, { ...payload, answer }, '提交中…', success);
    });
  }
  const formatSlides = (slides) => {
    if (/^(第\s*\d+\s*页|段落\s*\d+|行\s*\d+)/.test(String(slides ?? ''))) return String(slides);
    const [start, end] = String(slides ?? '').split(/[-–]/);
    return end && start !== end ? `页码范围 ${start}–${end}` : `第 ${start} 页`;
  };
  const highlightKeywords = (value, keywords = []) => {
    const terms = [...new Set([
      ...keywords,
      '无名管道', '有名管道', '共享内存', '信号量', '自旋锁', '互斥锁', '条件变量',
      '消息队列', 'pthread_join', '僵尸态', '停止态', '父进程', '子进程', '同步'
    ])].filter(Boolean).sort((a, b) => b.length - a.length);
    let output = escapeHtml(value || '').replace(/\n/g, '<br>');
    terms.forEach((term) => {
      output = output.replace(
        new RegExp(`(${escapeRegExp(escapeHtml(term))})`, 'g'),
        '<mark>$1</mark>'
      );
    });
    return output;
  };

  function stepFor(phase) {
    if (phase === 'task') return 'task';
    if (['mastery', 'retest', 'retest_failed'].includes(phase)) return 'retest';
    return 'diagnostic';
  }
  function updateStepper() {
    const active = stepFor(state?.phase);
    const order = ['diagnostic', 'task', 'retest'];
    document.querySelectorAll('.step').forEach((node) => {
      const step = node.dataset.step;
      if (step === active) node.setAttribute('aria-current', 'step');
      else node.removeAttribute('aria-current');
      node.classList.toggle('active', step === active);
      node.classList.toggle('done', order.indexOf(step) < order.indexOf(active));
    });
  }
  function renderEvidence() {
    const evidence = state?.active_mistake?.evidence || state?.task;
    if (!evidence) {
      citationCount.textContent = '0 条';
      evidencePanel.className = 'evidence-empty';
      evidencePanel.textContent = '答错后，这里会展示对应课件文件、页码和摘录。';
      return;
    }
    citationCount.textContent = '1 条';
    evidencePanel.className = '';
    const keyExcerpt = evidence.key_excerpt || evidence.excerpt || '暂无可展示摘录';
    const fullText = evidence.full_text || evidence.excerpt || keyExcerpt;
    evidencePanel.innerHTML = `<div class="evidence-item">
      <div class="evidence-source">${escapeHtml(evidence.source || '')}</div>
      <div class="evidence-page">${escapeHtml(formatSlides(evidence.slides || ''))}</div>
      <p class="evidence-key">${highlightKeywords(keyExcerpt, evidence.keywords)}</p>
      <details class="evidence-details"><summary>展开课件原文</summary><div class="evidence-full">${escapeHtml(fullText)}</div></details>
    </div>`;
  }
  function renderHome() {
    previousQuestion = 0;
    const custom = state.course_mode === 'custom';
    const coverage = state.custom_course;
    startButton.textContent = custom ? '生成课件诊断题' : '开始诊断';
    startHint.textContent = custom
      ? (state.generation_enabled ? '由生成模型基于课件块生成并附来源' : '未配置生成模型时无法生成，课件问答检索仍可用')
      : '约 15 分钟 · 20 道题 · 可重置';
    document.querySelector('#course-name').textContent = custom ? '自有课程' : '操作系统原理';
    document.querySelector('#brand-course').textContent = custom ? '自有课程 · 会话内' : '操作系统原理';
    askResult.textContent = custom
      ? '仅检索当前会话上传的课件块，回答会附文件与页或块来源。'
      : askHint;
    document.querySelector('#course-files').textContent = custom
      ? `${coverage?.file_count || 0} 个文件` : '15 个预置课件块';
    document.querySelector('#course-blocks').textContent = custom ? String(coverage?.chunk_count || 0) : '15';
    document.querySelector('#course-words').textContent = custom ? `${coverage?.word_count || 0} 字` : '样例资料';
    document.querySelector('#access-status').textContent = `访问模式：${state.access_mode || '公开演示'}`;
    const customQuestions = state.custom_questions || [];
    const questionCards = customQuestions.map((question, index) => {
      const previous = state.custom_answers?.find((answer) => answer.question_id === question.id);
      return `<article class="custom-question"><div class="question-meta"><span>课件诊断 ${index + 1} / ${customQuestions.length}</span><span>${escapeHtml(question.knowledge_point)}</span></div><h3>${escapeHtml(question.question)}</h3><div class="option-list">${question.options.map((option) => {
        const value = /^[A-D]\./.test(option) ? option.charAt(0) : option;
        return `<label class="option"><input type="radio" name="answer-${escapeHtml(question.id)}" value="${escapeHtml(value)}" ${previous?.answer === value ? 'checked' : ''}><span>${escapeHtml(option)}</span></label>`;
      }).join('')}</div><p class="custom-source">依据 · ${escapeHtml(question.source)} · ${escapeHtml(formatSlides(question.slides))} · ${escapeHtml(question.chunk_id)}</p><button class="secondary-button custom-submit" data-question="${escapeHtml(question.id)}">核对答案</button><p class="custom-feedback" role="status">${previous ? (previous.correct ? '上次回答正确。' : '上次回答未正确。') : ''}</p></article>`;
    }).join('');
    app.innerHTML = `<div class="home-controls">
      <span class="eyebrow">课程资料</span>
      <h2>选择课程与导入课件</h2>
      <div class="setting-grid">
        <div class="field"><label for="course-select">课程资料</label><select id="course-select" class="select-field"><option value="sample" ${custom ? '' : 'selected'}>操作系统原理 · 预置样例课</option><option value="custom" ${custom ? 'selected' : ''} ${coverage ? '' : 'disabled'}>自有课程${coverage ? ` · ${coverage.file_count} 个文件` : ''}</option></select></div>
        <div class="field"><label for="exam-date">考试日期</label><input id="exam-date" type="date" value="${escapeHtml(state.exam_date)}"></div>
      </div>
      <form id="upload-form" class="upload-box"><label for="course-files-input">导入自己的课件</label><input id="course-files-input" name="files" type="file" accept=".pptx,.docx,.txt,.md,.pdf" multiple><div class="muted-copy">支持 PPTX / DOCX / TXT / MD · 单文件 ≤ 8 MiB · 总计 ≤ 12 MiB。PDF 暂不支持。</div><button class="secondary-button" type="submit">上传并建立课程索引</button></form>
      ${custom ? `<section class="coverage-summary"><strong>资料覆盖范围</strong><p>${escapeHtml((coverage?.files || []).join('、'))}</p><span>${coverage?.file_count || 0} 个文件 · ${coverage?.chunk_count || 0} 个块 · ${coverage?.word_count || 0} 字</span></section>` : '<p class="muted-copy">预置样例课保留 20 道诊断题与定向复习闭环。导入自有课件后可生成带来源块的诊断题，并围绕上传资料检索问答。</p>'}
      <p class="muted-copy">${custom ? '上传内容仅保留在当前会话内存中。可随时切回预置样例课。' : '可以先做一题，答错后直接进入定向复习，也可以完成全部 20 道诊断题。'}</p>
      <div class="promise-grid"><div class="promise"><strong>答案回到页码</strong><span>每个结论附课件文件和页码。</span></div><div class="promise"><strong>资料不足会拒答</strong><span>没有依据时直接说明。</span></div><div class="promise"><strong>答错改变下一步</strong><span>可能错因 → 复习任务 → 新题复测。</span></div></div>
      ${customQuestions.length ? `<section class="generated-questions"><div class="section-heading"><div><span class="eyebrow">来源可核验</span><h2>课件诊断题</h2></div></div>${questionCards}</section>` : ''}
    </div>`;
    document.querySelector('#course-select').addEventListener('change', async (event) => {
      try { state = stateFrom(await post('/api/course/select', { mode: event.target.value })); render(); }
      catch (error) { showToast(error.message); }
    });
    document.querySelector('#upload-form').addEventListener('submit', async (event) => {
      event.preventDefault();
      const input = document.querySelector('#course-files-input');
      if (!input.files.length) { showToast('先选择至少一个课件文件'); return; }
      await runAction(event.currentTarget.querySelector('button'), '解析并索引中…', async () => {
        const form = new FormData();
        [...input.files].forEach((file) => form.append('files', file, file.name));
        const result = await api('/api/course/upload', { method: 'POST', body: form });
        state = result.state;
        render();
        showToast(`已导入 ${result.course.file_count} 个文件，生成 ${result.course.chunk_count} 个课件块`);
      });
    });
    document.querySelectorAll('.custom-submit').forEach((button) => button.addEventListener('click', async () => {
      const id = button.dataset.question;
      const selected = [...document.querySelectorAll('input[type="radio"]')].find((input) => input.name === `answer-${id}` && input.checked);
      if (!selected) { showToast('先选择一个答案'); return; }
      await runAction(button, '核对中…', async () => {
        const result = await post('/api/diagnostic/custom-answer', { question_id: id, answer: selected.value });
        const answer = { question_id: id, answer: selected.value, correct: result.correct };
        state.custom_answers = [...(state.custom_answers || []).filter((item) => item.question_id !== id), answer];
        button.nextElementSibling.textContent = result.correct
          ? `回答正确 · 答案 ${result.correct_answer} · 来源 ${result.evidence.source} · ${formatSlides(result.evidence.slides)}`
          : `回答未正确 · 正确答案 ${result.correct_answer} · 来源 ${result.evidence.source} · ${formatSlides(result.evidence.slides)}`;
        citationCount.textContent = '1 条';
        evidencePanel.className = '';
        evidencePanel.innerHTML = `<div class="evidence-item"><div class="evidence-source">${escapeHtml(result.evidence.source)}</div><div class="evidence-page">${escapeHtml(formatSlides(result.evidence.slides))}</div><p class="evidence-key">${escapeHtml(result.evidence.excerpt)}</p></div>`;
      });
    }));
  }
  function renderQuestion(question) {
    if (!question) { renderDiagnosticComplete(); return; }
    const answered = state.answers?.find((item) => item.question_id === question.id);
    const progress = Math.max(1, Math.min(state.diagnostic_total, state.diagnostic_index + (answered ? 0 : 1)));
    const optionHtml = question.options?.length
      ? `<div class="option-list">${question.options.map((option) => {
        const value = /^[A-D]\./.test(option) ? option.charAt(0) : option;
        return `<label class="option"><input type="radio" name="diagnostic-answer" value="${escapeHtml(value)}" ${answered?.answer === value ? 'checked' : ''}><span>${escapeHtml(option)}</span></label>`;
      }).join('')}</div>`
      : `<input class="text-answer" aria-label="诊断答案" name="diagnostic-answer" placeholder="输入你的答案" value="${escapeHtml(answered?.answer || '')}">`;
    const total = state.diagnostic_total;
    const from = previousQuestion ?? progress;
    app.innerHTML = `<div class="question-meta"><span>诊断题 <span class="question-index">${progress}</span> / ${total}</span><span>${escapeHtml(question.knowledge_point)}</span></div>
      <div class="progress-track" role="progressbar" aria-label="诊断题序" aria-valuenow="${progress}" aria-valuemax="${total}">
        <div style="--from:${from / total};transform:scaleX(${progress / total})"></div>
      </div>
      <h2 class="question-title">${escapeHtml(question.question)}</h2><form id="diagnostic-form">${optionHtml}<div class="action-row"><button class="primary-button" type="submit">提交答案</button><button class="secondary-button" type="button" id="finish-diagnostic">查看当前诊断结果</button></div></form>`;
    previousQuestion = progress;
    bindAnswer('#diagnostic-form', 'diagnostic-answer', '/api/diagnostic/answer', { question_id: question.id },
      (result) => result.correct ? '答对了，继续下一题' : '已记录这次错误，查看可能错因');
    bindStep('#finish-diagnostic', '/api/diagnostic/finish', '保存中…', '已保留当前诊断结果');
  }
  function renderDiagnosticResult() {
    const mistake = state.active_mistake;
    if (!mistake) { renderDiagnosticComplete(); return; }
    const correctAnswer = mistake.correct_answer || '';
    app.innerHTML = `<span class="eyebrow">诊断结果 · ${escapeHtml(mistake?.knowledge_point || '')}</span><h2>这题答错了，先确认可能的错因。</h2><div class="result-card"><h3>可能错因 · ${escapeHtml(mistake?.possible_error_cause || '概念混淆')}</h3><p>这是基于题目和样例标注的可能原因，允许你在真实复习中修正。</p><p><strong>你的答案</strong> ${escapeHtml(mistake?.wrong_answer || '')}　<strong>课件答案</strong> ${escapeHtml(correctAnswer)}</p></div><div class="action-row"><button id="open-task" class="primary-button">进入定向复习</button><button id="continue-diagnostic" class="secondary-button">继续下一题</button></div><p class="muted-copy" style="margin-top:16px">右侧页注已定位到 ${escapeHtml(mistake?.evidence?.source || '')} · ${escapeHtml(formatSlides(mistake?.evidence?.slides || ''))}。</p>`;
    bindStep('#open-task', '/api/review/task', '加载中…', '已打开定向复习任务');
    bindStep('#continue-diagnostic', '/api/diagnostic/next', '加载中…');
  }
  function renderDiagnosticComplete() {
    const correctCount = (state.answers || []).filter((item) => item.correct).length;
    app.innerHTML = `<span class="eyebrow">诊断完成</span><h2>诊断卷已完成，下一步是针对薄弱点复习。</h2><div class="result-card success"><h3>当前记录 · ${correctCount} / ${state.diagnostic_total}</h3><p>本 Demo 只在复测通过后更新掌握状态。你可以打开评测报告，或重置样例重新走一遍路径。</p></div><div class="action-row"><button id="view-report" class="primary-button">查看评测报告</button><button id="reset-inline" class="secondary-button">重置样例</button></div>`;
    document.querySelector('#view-report').addEventListener('click', openReport);
    document.querySelector('#reset-inline').addEventListener('click', resetDemo);
  }
  function renderTask() {
    const task = state.task || {};
    const steps = task.steps?.length ? task.steps : [task.action || '按课件依据完成复习动作。'];
    app.innerHTML = `<span class="eyebrow">定向复习 · ${escapeHtml(task.possible_error_cause || '')}</span><h2>把刚才的错误，变成一个可执行动作。</h2><div class="task-card">
      <section class="task-section"><h3>学习目标</h3><p>${escapeHtml(task.learning_goal || '能用自己的话说明这个知识点的关键判断。')}</p></section>
      <section class="task-section"><h3>执行步骤</h3><ol>${steps.map((step) => `<li>${escapeHtml(step)}</li>`).join('')}</ol></section>
      <section class="task-section"><h3>完成标准</h3><p>${escapeHtml(task.completion_standard || '能独立回答新题，并让回答与课件依据保持一致。')}</p></section>
      <div class="task-source">课件依据见右侧 · ${escapeHtml(task.source || '')} · ${escapeHtml(formatSlides(task.slides || ''))}</div>
    </div><div class="action-row" style="margin-top:20px"><button id="start-retest" class="primary-button">开始新题复测</button><span class="muted-copy">复测通过后才更新掌握状态</span></div>`;
    bindStep('#start-retest', '/api/review/start-retest', '加载中…', '已进入新题复测');
  }
  function renderRetest() {
    const retest = state.retest || {};
    const options = retest.options || [];
    const optionHtml = options.length
      ? `<div class="option-list">${options.map((option) => `<label class="option"><input type="radio" name="retest-answer" value="${escapeHtml(option.charAt(0))}"><span>${escapeHtml(option)}</span></label>`).join('')}</div>`
      : `<input class="text-answer" aria-label="复测答案" name="retest-answer" placeholder="输入复测答案">`;
    app.innerHTML = `<span class="eyebrow">新题复测 · ${escapeHtml(retest.knowledge_point || '')}</span><h2>${escapeHtml(retest.question || '')}</h2><form id="retest-form">${optionHtml}<div class="action-row"><button class="primary-button" type="submit">提交复测</button></div></form>`;
    bindAnswer('#retest-form', 'retest-answer', '/api/review/retest', {},
      (result) => result.passed ? '复测通过，掌握状态已更新' : '复测未通过，保持待复习');
  }
  function renderMastery() {
    const kp = state.active_mistake?.knowledge_point || '';
    app.innerHTML = `<span class="eyebrow">掌握状态更新</span><h2>这次复测已完成。</h2><div class="mastery-card"><div class="mastery-status">已掌握</div><p class="mastery-change">${escapeHtml(kp)} 已从待复习更新为已掌握。</p><p>状态变化来自这次新题复测通过。之后仍可在间隔复习中再次检验，原错题和页码证据会保留。</p></div><div class="action-row"><button id="view-report" class="primary-button">查看评测报告</button><button id="reset-inline" class="secondary-button">重置并再演示一次</button></div>`;
    document.querySelector('#view-report').addEventListener('click', openReport);
    document.querySelector('#reset-inline').addEventListener('click', resetDemo);
  }
  function renderRetestFailed() {
    app.innerHTML = `<span class="eyebrow">复测结果</span><h2>这次还没有掌握，状态保持待复习。</h2><div class="result-card"><h3>继续保留任务</h3><p>答错不会把知识点标记为已掌握。可以再次复测，或先回到定向复习。</p></div><div class="action-row"><button id="retry-retest" class="primary-button">再次复测</button><button id="reset-inline" class="secondary-button">重置样例</button></div>`;
    bindStep('#retry-retest', '/api/review/start-retest', '加载中…');
    document.querySelector('#reset-inline').addEventListener('click', resetDemo);
  }
  function render() {
    const phase = state?.phase || 'home';
    homeHero.classList.toggle('hidden', phase !== 'home');
    assistantPanel.classList.toggle('assistant-hidden', ['diagnostic', 'diagnostic_result'].includes(phase));
    updateStepper();
    renderEvidence();
    modelBadge.classList.toggle('ready', Boolean(state?.generation_enabled));
    modelBadge.textContent = state.generation_enabled ? '已配置生成模型' : '检索摘录模式';
    askMode.textContent = state.generation_enabled
      ? '已配置生成模型 · 每条结果标明生成回答或检索摘录'
      : '检索摘录模式 · 未接生成模型';
    if (phase === 'home') renderHome();
    else if (phase === 'diagnostic') renderQuestion(state.current_question);
    else if (phase === 'diagnostic_result') renderDiagnosticResult();
    else if (phase === 'task') renderTask();
    else if (phase === 'retest') renderRetest();
    else if (phase === 'mastery') renderMastery();
    else if (phase === 'retest_failed') renderRetestFailed();
    else if (phase === 'diagnostic_complete') renderDiagnosticComplete();
    else renderHome();
  }
  function resetDemo(event) {
    changeState(event.currentTarget, '/api/reset', {}, '重置中…', '当前会话已重置');
  }
  function openReport(event) {
    runAction(event.currentTarget, '加载中…', async () => {
      const report = await api('/api/report');
      reportContent.innerHTML = `<div class="report-risk-callout"><strong>风险提示</strong><span>${escapeHtml(report.risk_highlight || '可答样本误拒 6 条。')}</span></div><p class="report-boundary">${escapeHtml(report.sample_boundary || '')}</p><table class="report-table"><thead><tr><th>指标</th><th>实测值</th><th>门槛</th><th>结论</th></tr></thead><tbody>${report.metrics.map((item) => `<tr><td>${escapeHtml(item.name)}</td><td>${escapeHtml(item.value)}</td><td>${escapeHtml(item.threshold)}</td><td class="${item.result === '通过' ? 'report-pass' : 'report-risk'}">${escapeHtml(item.result)}</td></tr>`).join('')}</tbody></table><ul class="report-notes">${report.notes.map((note) => `<li>${escapeHtml(note)}</li>`).join('')}</ul>`;
      reportDialog.showModal();
    });
  }
  function citationHtml(citation, index) {
    const source = `${escapeHtml(citation.source)} · ${escapeHtml(formatSlides(citation.slides))}`;
    const excerpt = `<blockquote>${escapeHtml(citation.excerpt)}</blockquote>`;
    return index === 0
      ? `<div class="ask-citation"><div class="evidence-source">课件原文 · ${source}</div>${excerpt}</div>`
      : `<details class="ask-citation"><summary>补充依据 · ${source}</summary>${excerpt}</details>`;
  }
  askForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const question = askInput.value.trim();
    if (!question) { showToast('请输入问题'); return; }
    runAction(askForm.querySelector('button'), '检索中…', async () => {
      askResult.textContent = '正在检索课件依据…';
      const result = await post('/api/ask', { question });
      askResult.innerHTML = `<strong class="evidence-source">${escapeHtml(result.notice)}</strong>
        <p class="ask-answer">${escapeHtml(result.answer)}</p>
        ${result.citations.map(citationHtml).join('')}`;
    }, askResult);
  });
  document.querySelector('#start-diagnostic').addEventListener('click', (event) => {
    if (state?.course_mode === 'custom') {
      runAction(event.currentTarget, '生成中…', async () => {
        const result = await post('/api/diagnostic/generate');
        state.custom_questions = result.questions;
        state.custom_answers = [];
        render();
        showToast(`已生成 ${result.total} 道带课件来源的诊断题`);
      });
      return;
    }
    const exam_date = document.querySelector('#exam-date').value;
    changeState(event.currentTarget, '/api/diagnostic/start', { exam_date }, '开始中…', '诊断已开始');
  });
  resetButton.addEventListener('click', resetDemo);
  reportButton.addEventListener('click', openReport);
  closeReport.addEventListener('click', () => reportDialog.close());
  reportDialog.addEventListener('click', (event) => { if (event.target === reportDialog) reportDialog.close(); });
  const loadButton = document.querySelector('#load-state');
  const loadState = () => runAction(loadButton, '加载中…', async () => {
    state = await api('/api/state');
    render();
  });
  loadButton.addEventListener('click', loadState);
  loadState();
})();
