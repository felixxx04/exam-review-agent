// Exercise the shipped script with real Python routes, no socket or model.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tmpdir } = require('node:os');
const { execFileSync } = require('node:child_process');
const { JSDOM } = require('../../frontend/node_modules/jsdom');
const { computeAccessibleName } = require('../../frontend/node_modules/dom-accessibility-api');

const demo = path.resolve(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(demo, 'static', name), 'utf8');
const tmp = fs.mkdtempSync(path.join(tmpdir(), 'demo-test-'));
const statePath = path.join(tmp, 'state.json');
function route(url, options) {
  return JSON.parse(execFileSync('python3', ['-B', '-c', [
    'import serve, json, sys',
    'print(json.dumps(serve.handle_api(*json.loads(sys.argv[1]))))',
  ].join('\n'), JSON.stringify([options.method || 'GET', url, JSON.parse(options.body || '{}')])], {
    cwd: demo,
    stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...process.env, MODELSCOPE_TOKEN: '', DEMO_STATE_FILE: statePath },
  }));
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
  const [status, data] = fail ? [503, { error: 'offline' }] : route(url, request.options);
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
  assert.equal(JSON.parse(fs.readFileSync(statePath)).exam_date, '2027-01-18');
  assert.equal(win.getComputedStyle(select('#assistant-panel')).display, 'none');
  select('#diagnostic-form button').click();
  assert.equal(requests.length, 0);
  select('input[value=A]').click();
  await click('#diagnostic-form button', '/api/diagnostic/answer', true);
  assert.match(select('#evidence-panel').textContent, /页码范围 1–5/);
  assert(select('.evidence-details'));
  await click('#open-task', '/api/review/task', true);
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
  assert.match(select('#report-content').textContent, /误拒 6 条/);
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
  win.close();
  win = new JSDOM(read('report.html'), { runScripts: 'outside-only' }).window;
  win.fetch = async () => ({ json: async () => route('/api/report', {})[1] });
  win.eval(select('script').textContent);
  await tick();
  assert.match(select('#report-content').textContent, /阶段 2 可答样本误拒 6 条/);
  assert.match(select('#report-content').textContent, /阶段 7.*误拒 0\/32/);
  console.log('PHASE7_DOM_FLOW_OK');
}
run().finally(() => {
  win?.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});
