// Exercise the shipped script with real Python routes, no socket or model.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { JSDOM } = require('../../frontend/node_modules/jsdom');
const { computeAccessibleName } = require('../../frontend/node_modules/dom-accessibility-api');

const demo = path.resolve(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(demo, 'static', name), 'utf8');
const worker = spawn('python3', ['-u', '-B', '-c', [
  'import serve, json, os, sys',
  'for line in sys.stdin:',
  '  method, path, payload = json.loads(line)',
  '  serve.SESSION_LOCAL.session_id = "ui-test-session"',
  '  if path == "/api/course/upload":',
  '    result = serve.accept_uploads("ui-test-session", [(f["name"], f["text"].encode()) for f in payload["__upload"]])',
  '  else:',
  '    if path == "/api/diagnostic/generate":',
  '      os.environ["MODELSCOPE_TOKEN"] = "ui-test-token"',
  '      chunk = serve.SESSION_CHUNKS["ui-test-session"][0]',
  '      question = {"question":"Hive 分区字段使用哪个子句？","options":["A. partitioned by","B. order by","C. group by","D. where"],"correct_answer":"A","knowledge_point":"Hive 分区","chunk_id":chunk["chunk_id"],"source":chunk["source"],"slides":chunk["slides"]}',
  '      serve.model_chat = lambda messages, max_tokens=900: json.dumps({"questions":[question]}, ensure_ascii=False)',
  '    if path == "/api/ask": os.environ["MODELSCOPE_TOKEN"] = ""',
  '    result = serve.handle_api(method, path, payload)',
  '  print(json.dumps(result, ensure_ascii=False), flush=True)',
].join('\n')], {
  cwd: demo,
  stdio: ['pipe', 'pipe', 'inherit'],
  env: { ...process.env, MODELSCOPE_TOKEN: '', DEMO_ACCESS_CODE: '' },
});
let workerBuffer = '';
const waiting = [];
worker.stdout.on('data', (chunk) => {
  workerBuffer += chunk.toString();
  let newline;
  while ((newline = workerBuffer.indexOf('\n')) >= 0) {
    const line = workerBuffer.slice(0, newline);
    workerBuffer = workerBuffer.slice(newline + 1);
    waiting.shift()?.(JSON.parse(line));
  }
});
function route(url, options = {}) {
  return new Promise((resolve) => {
    waiting.push(resolve);
    let payload = JSON.parse(typeof options.body === 'string' ? options.body || '{}' : '{}');
    if (options.body instanceof win.FormData) {
      payload = { __upload: [...options.body.entries()].filter(([name]) => name === 'files').map(([, file]) => ({
        name: file.name,
        text: 'Hive 分区表通过 partitioned by 声明分区字段。',
      })) };
    }
    worker.stdin.write(`${JSON.stringify([options.method || 'GET', url, payload])}\n`);
  });
}

let win;
let requests = [];
const select = (selector) => win.document.querySelector(selector);
const tick = () => new Promise((resolve) => setImmediate(resolve));
function boot() {
  win?.close();
  win = new JSDOM(read('index.html'), { runScripts: 'outside-only' }).window;
  const style = win.document.createElement('style');
  style.textContent = read('style.css');
  win.document.head.append(style);
  // jsdom does not implement the native modal presentation.
  select('dialog').showModal = function () { this.open = true; };
  select('dialog').close = function () { this.open = false; };
  win.fetch = (url, options) => new Promise((resolve) => requests.push({ url, options, resolve }));
  win.eval(read('app.js'));
}

function names() {
  for (const control of win.document.querySelectorAll('button, input, textarea, select')) {
    assert(computeAccessibleName(control).trim(), control.outerHTML);
  }
}

async function respond(url, fail = false, change = (data) => data) {
  assert.equal(requests.length, 1, url);
  const request = requests.shift();
  assert.equal(request.url, url);
  const [status, data] = fail ? [503, { error: 'offline' }] : await route(url, request.options);
  request.resolve({ ok: status === 200, json: async () => change(data) });
  await tick();
  assert.equal(select('button:disabled, input:disabled, [aria-busy="true"]'), null);
  names();
}

async function click(selector, url, tryFailure = false) {
  const button = select(selector);
  assert(button, selector);
  const label = button.textContent;
  for (const fail of tryFailure ? [true, false] : [false]) {
    button.click();
    assert.equal(button.getAttribute('aria-busy'), 'true');
    assert.notEqual(button.textContent, label);
    assert(button.disabled);
    // Simulate both repeated activation and an explicit form submit event.
    button.click();
    button.form?.dispatchEvent(new win.Event('submit', { cancelable: true }));
    select('#reset-button').click();
    await respond(url, fail);
    if (fail) {
      assert.equal(select(selector).textContent, label);
      assert.match(select(url === '/api/ask' ? '#ask-result' : '#toast').textContent, /重试/);
    }
  }
}

async function run() {
  boot();
  await respond('/api/state', true);
  await click('#load-state', '/api/state');
  assert.equal(select('#home-hero h1').nextElementSibling.firstElementChild, select('#start-diagnostic'));
  assert.equal(win.getComputedStyle(select('#start-diagnostic')).minHeight, '46px');
  assert.equal(select('#ask-mode').textContent, '检索摘录模式 · 未接生成模型');
  assert.equal(select('#ask-input').labels[0].htmlFor, 'ask-input');
  select('#exam-date').value = '2027-01-18';
  await click('#start-diagnostic', '/api/diagnostic/start', true);
  assert.equal(select('.progress-track').getAttribute('aria-valuenow'), '1');
  assert.equal(select('.progress-track div').style.getPropertyValue('--from'), '0');
  assert.equal((await route('/api/state'))[1].exam_date, '2027-01-18');
  assert.equal(win.getComputedStyle(select('#assistant-panel')).display, 'none');
  select('#diagnostic-form button').click();
  assert.equal(requests.length, 0);
  select('input[value=A]').click();
  await click('#diagnostic-form button', '/api/diagnostic/answer', true);
  assert.match(select('#evidence-panel').textContent, /页码范围 1–5/);
  assert(select('.evidence-details'));
  await click('#open-task', '/api/review/task', true);
  assert.equal(select('.step[aria-current="step"]').dataset.step, 'task');
  assert.equal(win.document.querySelectorAll('.task-section').length, 3);
  await click('#start-retest', '/api/review/start-retest', true);
  boot();
  await respond('/api/state');
  select('#retest-form button').click();
  assert.equal(requests.length, 0);
  select('input[value=A]').click();
  await click('#retest-form button', '/api/review/retest', true);
  assert.match(select('#app').textContent, /待复习/);
  await click('#retry-retest', '/api/review/start-retest', true);
  select('input[value=B]').click();
  await click('#retest-form button', '/api/review/retest');
  assert.equal(select('.mastery-status').textContent, '已掌握');
  await click('#view-report', '/api/report', true);
  assert(select('dialog').open);
  assert.match(select('#report-content').textContent, /双课程无依据正确拒答7\/10/);
  assert.match(select('#report-content').textContent, /跨课程拒答4\/5/);
  select('#close-report').click();
  assert(!select('dialog').open);
  select('#ask-input').value = '有名管道适合什么关系的进程？';
  await click('#ask-form button', '/api/ask', true);
  assert.match(select('.ask-answer').textContent, /^有名管道允许无亲缘关系/);
  assert.match(select('.ask-answer + .ask-citation').textContent, /4-进程通信与进程同步.pptx · 页码范围 1–5/);
  const samples = JSON.parse(fs.readFileSync(path.join(demo, '../eval/retrieval_eval.json')));
  select('#ask-input').value = samples.find((s) => s.id === 'RETR-11').question;
  await click('#ask-form button', '/api/ask');
  assert.match(select('.ask-citation').textContent, /第 26 页/);
  select('#ask-input').value = samples.find((s) => s.id === 'RETR-26').question;
  await click('#ask-form button', '/api/ask');
  assert.equal(select('details.ask-citation').open, false);
  select('#ask-input').value = '量子纠缠的 Bell 不等式是什么？';
  await click('#ask-form button', '/api/ask');
  assert.match(select('#ask-result').textContent, /无依据拒答/);
  assert(!select('.ask-citation'));
  await click('#reset-inline', '/api/reset', true);
  assert.equal(select('#ask-input').value, '');
  assert.equal(win.getComputedStyle(select('#home-hero')).display, 'block');
  await click('#start-diagnostic', '/api/diagnostic/start');
  select('input[value=A]').click();
  await click('#diagnostic-form button', '/api/diagnostic/answer');
  await click('#continue-diagnostic', '/api/diagnostic/next', true);
  assert.equal(select('.progress-track').getAttribute('aria-valuenow'), '2');
  assert.equal(select('.progress-track div').style.getPropertyValue('--from'), '0.05');
  await click('#finish-diagnostic', '/api/diagnostic/finish', true);
  await click('#reset-button', '/api/reset');
  // Also check the free-text controls, including the unused diagnostic variant.
  for (const phase of ['diagnostic', 'retest']) {
    boot();
    await respond('/api/state', false, (state) => ({
      ...state, phase, current_question: { id: 'text', question: '测试题' }, retest: { question: '测试题' },
    }));
    assert(select('input.text-answer'));
  }
  boot();
  await respond('/api/state', false, (state) => ({ ...state, generation_enabled: true }));
  assert.match(select('#ask-mode').textContent, /已配置生成模型/);
  for (const notice of ['生成回答 · 测试模型', '检索摘录 · 本次生成未成功']) {
    select('#ask-input').value = '有名管道适合什么关系的进程？';
    select('#ask-form button').click();
    await respond('/api/ask', false, (data) => ({ ...data, notice }));
    assert.equal(select('#ask-result strong').textContent, notice);
    assert(!select('#ask-result').textContent.includes('未接生成模型'));
  }
  await route('/api/reset', { method: 'POST', body: '{}' });
  boot();
  await respond('/api/state');
  const uploadInput = select('#course-files-input');
  Object.defineProperty(uploadInput, 'files', {
    configurable: true,
    value: [new win.File(['Hive 分区表通过 partitioned by 声明分区字段。'], 'hive-notes.txt', { type: 'text/plain' })],
  });
  select('#upload-form').dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
  await respond('/api/course/upload');
  assert.match(select('.coverage-summary').textContent, /1 个文件 · 1 个块/);
  assert.match(select('#course-words').textContent, /字/);
  select('#start-diagnostic').click();
  await respond('/api/diagnostic/generate');
  assert.match(select('.generated-questions').textContent, /来源可核验/);
  assert.match(select('.custom-source').textContent, /hive-notes.txt.*行 1/);
  select('input[name="answer-CUSTOM-01"][value="A"]').click();
  select('.custom-submit').click();
  await respond('/api/diagnostic/custom-answer');
  assert.match(select('.custom-feedback').textContent, /回答正确/);
  select('#ask-input').value = 'Hive 分区表怎样声明分区字段？';
  await click('#ask-form button', '/api/ask');
  assert.match(select('.ask-citation').textContent, /hive-notes.txt/);
  win.close();
  win = new JSDOM(read('report.html'), { runScripts: 'outside-only' }).window;
  win.fetch = async () => {
    const result = await route('/api/report', {});
    return { json: async () => result[1] };
  };
  win.eval(select('script').textContent);
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.match(select('#report-content').textContent, /阶段 8 双课程拒答/);
  assert.match(select('#report-content').textContent, /阶段 7.*误拒 0\/32/);
  console.log('PHASE8_DOM_FLOW_OK');
}
run().finally(() => {
  win?.close();
  worker.kill();
});
