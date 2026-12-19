const assert = require('node:assert/strict');
const { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } = require('node:fs');
const { createPlaygroundServer } = require('./serve.cjs');
const net = require('node:net');
const { tmpdir } = require('node:os');
const { basename, dirname, join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright-core');
const { parsePiSession, recordedNestedCalls } = require('./session-jsonl');

const sessionPath = process.env.PLAYGROUND_SESSION_PATH ?? join(__dirname, '..', 'test.jsonl');
const htmlPath = join(__dirname, '..', 'pi-session-2026-12-11T02-30-27-687Z_01a262f0-0867-744c-92fd-7350e10a3240.html');
const indexPath = join(__dirname, 'index.html');

function checkSample(source, compareExport) {
  const session = parsePiSession(source);
  if (compareExport) {
    const html = readFileSync(htmlPath, 'utf8');
    const payload = html.match(/<script id="session-data"[^>]*>([\s\S]*?)<\/script>/);
    assert.ok(payload, '官方 HTML 缺少内嵌会话数据');
    const exported = JSON.parse(Buffer.from(payload[1], 'base64').toString('utf8'));
    assert.deepEqual(session.header.raw, exported.header);
    assert.deepEqual(session.entries.map(entry => entry.raw), exported.entries);
    assert.deepEqual(session.leaves.map(entry => entry.id), [exported.leafId]);
  }
  assert.equal(session.entries.length, 28);
  assert.equal(session.entries.filter(entry => entry.parent).length, 27);
  assert.deepEqual(session.leaves.map(entry => entry.id), ['5dcd418b']);
  const calls = session.entries.flatMap(entry => entry.calls);
  assert.equal(calls.length, 10);
  assert.ok(calls.every(call => call.results.length === 1 && call.results[0].raw.message.toolCallId === call.block.id));
  const errors = calls.flatMap(call => call.results).filter(entry => entry.raw.message.isError);
  assert.equal(errors.length, 2);
  const codemode = calls.find(call => call.block.name === 'codemode');
  const nested = recordedNestedCalls(codemode.results[0]);
  assert.equal(nested.complete, true);
  assert.deepEqual(nested.calls.map(child => [child.name, child.status]), Array(4).fill(['read', 'ok']));
  return { session, codemode, errors };
}

// 分叉、多调用、未匹配返回、已知引用和不完整记录都从原生字段构造，不依赖示例顺序。
function branchingSession() {
  const call = (id, name) => ({ type: 'toolCall', id, name, arguments: {} });
  const message = (id, parentId, role, fields = {}) => ({ type: 'message', id, parentId, message: { role, ...fields } });
  return [
    { type: 'session', id: 'branch-test', version: 3 },
    message('root', null, 'user', { content: [
      { type: 'text', text: '第一段\n\n```js\nconst n = 1;\n```' },
      { type: 'image', mimeType: 'image/gif', data: 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7' },
      { type: 'text', text: '最后一段' },
    ] }),
    message('left', 'root', 'assistant', { stopReason: 'toolUse', content: [
      { type: 'thinking', thinking: '可见思考' },
      call('same', 'read'),
      { type: 'text', text: '正文' },
      { type: 'thinking', thinking: '', redacted: true },
      call('two', 'bash'),
    ] }),
    message('bash-return', 'left', 'toolResult', { toolCallId: 'two', toolName: 'bash', isError: false }),
    message('right', 'root', 'assistant', { content: [call('same', 'codemode'), call('no-return', 'edit')] }),
    { type: 'model_change', id: 'state', parentId: 'right', modelId: 'test-model' },
    message('right-return', 'state', 'toolResult', {
      toolCallId: 'same', toolName: 'codemode', nestedCalls: {
        complete: false, calls: [{ name: 'read', status: 'unfinished', argumentsBytes: 100 }],
      },
    }),
    message('left-return', 'bash-return', 'toolResult', { toolCallId: 'same', toolName: 'read' }),
    message('no-origin', 'root', 'toolResult', { toolCallId: 'same', toolName: 'read' }),
    { type: 'compaction', id: 'compact', parentId: 'right-return', firstKeptEntryId: 'right',
      summary: '压缩摘要正文', tokensBefore: 48000,
      systemMessage: { role: 'system', content: '压缩后的系统指令' },
    },
    { type: 'extension_unknown', id: 'unlinked', parentId: 'missing' },
  ].map(record => JSON.stringify(record)).join('\n');
}

function sessionView(page) {
  const track = page.locator('#overview-track');
  return {
    track,
    clickBlock: index => track.locator('.overview-block').nth(index - 1).click(),
    step: id => page.locator(`#branch-diagram .step[data-entry-id="${id}"]`),
    branchSelect: page.locator('#branch-select'),
    segmentIds: () => page.locator('#branch-diagram .step').evaluateAll(nodes => nodes.map(node => node.dataset.entryId)),
    rawJSON: async raw => {
      await page.locator('#raw-record > summary').click();
      await page.waitForFunction(() => document.getElementById('original').textContent !== '');
      assert.deepEqual(JSON.parse(await page.locator('#original').textContent()), raw);
    },
    screenshot: name => process.env.PLAYGROUND_SCREENSHOTS && page.screenshot({
      path: join(process.env.PLAYGROUND_SCREENSHOTS, `pi-${name}.png`), timeout: 15000,
    }),
  };
}

async function checkSampleBrowser(page, httpUrl, evidence) {
  const { track, clickBlock, step, branchSelect, segmentIds, rawJSON, screenshot } = sessionView(page);
  const markStyle = id => step(id).locator('.glyph').evaluate(mark => {
    const { backgroundColor, backgroundImage, borderRadius, borderTopWidth, transform } = getComputedStyle(mark);
    return { backgroundColor, backgroundImage, borderRadius, borderTopWidth, transform };
  });
  const { session, codemode } = evidence;
  const codemodeResult = codemode.results[0];
  await page.goto(httpUrl);
  await page.locator('#session-file').setInputFiles(sessionPath);
  await page.locator('#workspace').waitFor();
  assert.equal(await page.locator('#tree-panel, #diagram-key, #session-header, .reader-head').count(), 0);
  assert.ok(await branchSelect.isHidden());
  assert.equal(await page.locator('#branch-label').textContent(), basename(sessionPath));
  assert.ok(await page.locator('#reader').isHidden());
  const blocks = track.locator('.overview-block');
  const execution = session.entries.filter(entry => entry.role === 'assistant' || entry.role === 'toolResult');
  assert.equal(await blocks.count(), 6);
  const assistant = track.locator('.overview-block[data-segment="Assistant"]');
  const palette = {
    System: 'rgb(91, 100, 109)',
    User: 'rgb(40, 100, 154)',
    Assistant: 'rgb(36, 107, 76)',
  };
  for (const [role, fill] of Object.entries(palette)) {
    assert.equal(await track.locator(`.overview-block[data-segment="${role}"]`).first().evaluate(node => getComputedStyle(node).backgroundColor), fill);
  }
  assert.deepEqual(await segmentIds(), []);
  await screenshot('structure');
  await assistant.click();
  assert.deepEqual(await segmentIds(), execution.map(entry => entry.id));
  assert.equal(await page.locator('.spine-edge').count(), 20);
  assert.equal(await page.locator('.tool-node').count(), 10);
  assert.equal(new Set(await page.locator('.tool-node').evaluateAll(nodes => nodes.map(node => node.style.top))).size, 1);
  assert.deepEqual(await page.locator('.return-edge').evaluateAll(nodes => nodes.map(node => node.dataset.targetId)),
    session.entries.filter(entry => entry.origin).map(entry => entry.id));
  const ordinary = await markStyle(codemode.entry.id);
  assert.equal(ordinary.borderRadius, '50%');
  const returned = await markStyle(codemodeResult.id);
  assert.notEqual(returned.borderTopWidth, ordinary.borderTopWidth);
  assert.notEqual((await markStyle(evidence.errors[0].id)).backgroundImage, returned.backgroundImage);
  await screenshot('expanded');
  const user = session.entries.find(entry => entry.role === 'user');
  await track.locator('.overview-block[data-segment="User"]').click();
  assert.deepEqual(await segmentIds(), []);
  assert.equal(await page.locator('.reading-text').textContent(), user.raw.message.content[0].text);
  assert.ok(await page.locator('.reading-text').isVisible());
  assert.equal(await page.getByText('父条目', { exact: true }).count(), 0);
  assert.ok(await page.locator('#record-source').isHidden());
  await screenshot('read-user');
  await rawJSON(user.raw);
  assert.ok(await page.locator('#record-source').isVisible());
  await page.locator('#record-title').press('Escape');
  assert.ok(await page.locator('#reader').isHidden());
  assert.ok(await track.evaluate(node => node === document.activeElement));
  const system = session.entries.find(entry => entry.role === 'system');
  await clickBlock(1);
  assert.deepEqual(await segmentIds(), session.entries.slice(0, 2).map(entry => entry.id));
  assert.deepEqual(await page.locator('.step-title').allTextContents(), ['model_change', 'thinking_level_change']);
  assert.deepEqual(await page.locator('.step-note').allTextContents(), ['gpt-6.2-sol', 'high']);
  assert.ok(await page.locator('.step-title').evaluateAll(nodes => nodes.every(node => node.scrollWidth <= node.clientWidth)));
  assert.equal(await page.locator('.spine-edge').count(), 1);
  assert.equal(await page.locator('.named-step .glyph').count(), 0);
  await clickBlock(2);
  assert.equal(await page.locator('.step-title').textContent(), 'custom');
  assert.equal(await page.locator('.step-note').textContent(), 'plannotator');
  await clickBlock(3);
  assert.deepEqual(await segmentIds(), session.entries.slice(3, 5).map(entry => entry.id));
  assert.deepEqual(await page.locator('.step-note').allTextContents(), ['gpt-6.2-sol', '8 提示词段，+9 工具']);
  await screenshot('system');
  await step(system.id).click();
  assert.equal(await step(system.id).getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await page.locator('.tool-declarations code').allTextContents(),
    system.raw.message.toolsAdded.map(tool => tool.name));
  assert.deepEqual(await page.locator('#record-content summary').allTextContents(),
    Object.keys(system.raw.message.sections).map(name => `提示词段：${name}`));
  await step(system.id).click();
  assert.ok(await page.locator('#reader').isHidden());
  assert.equal(await page.locator(':focus').getAttribute('data-entry-id'), system.id);

  await assistant.click();
  const codemodeTool = page.locator(`.tool-node[data-entry-id="${codemode.entry.id}"]`);
  assert.equal(await codemodeTool.locator('.nested-count').textContent(), '4');
  await codemodeTool.click();
  assert.equal(await codemodeTool.getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('.flow-tool').textContent(), 'codemode');
  assert.equal(await page.locator('.nested-item').count(), 4);
  await page.locator('.nested-item summary').first().click();
  const childArgs = page.locator('.nested-item .payload').first();
  await childArgs.waitFor();
  assert.deepEqual(JSON.parse(await childArgs.textContent()), recordedNestedCalls(codemodeResult).calls[0].arguments);
  await page.locator('.nested-item summary').first().click();
  await screenshot('codemode');
  await page.locator('.returns .record-link').click();
  assert.equal(await page.locator('#record-title').textContent(), 'toolResult');
  assert.equal(await page.locator('#branch-diagram .step[aria-pressed="true"]').getAttribute('data-entry-id'), codemodeResult.id);
  await rawJSON(codemodeResult.raw);
  await page.locator('#record-title').press('Escape');
  assert.equal(await page.locator(':focus').getAttribute('data-entry-id'), codemodeResult.id);
  assert.ok(await page.locator('#reader').isHidden());
  await step(evidence.errors[0].id).click();
  assert.equal(await page.locator('.returns .error').textContent(), '错误');

  await page.setViewportSize({ width: 360, height: 780 });
  await clickBlock(3);
  const systemScroll = page.locator('#diagram-scroll');
  assert.ok(await systemScroll.evaluate(node => node.scrollWidth > node.clientWidth));
  await step(system.id).click();
  assert.ok(await systemScroll.evaluate(node => node.scrollLeft > 0));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await assistant.click();
  await codemodeTool.click();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await screenshot('mobile');
}

async function checkBrowser(browser, httpUrl, evidence) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 850 }, hasTouch: true });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  if (evidence) await checkSampleBrowser(page, httpUrl, evidence);
  const { track, clickBlock, step, branchSelect, segmentIds, rawJSON, screenshot } = sessionView(page);
  await page.goto(pathToFileURL(indexPath).href);
  await page.locator('#workspace-import-note').waitFor();
  assert.ok(await page.locator('#workspace').isHidden());
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.locator('.workspace-head').getByRole('button', { name: '打开 JSONL' }).click(),
  ]);
  const branches = branchingSession();
  await chooser.setFiles({ name: 'branches.jsonl', mimeType: 'application/x-ndjson', buffer: Buffer.from(branches) });
  await page.getByText('branches.jsonl', { exact: true }).waitFor();
  assert.ok(await page.locator('#workspace').isVisible());
  assert.ok(await page.locator('#load-status').isHidden());
  await page.locator('#session-file').setInputFiles({
    name: 'invalid.jsonl', mimeType: 'application/x-ndjson', buffer: Buffer.from('{'),
  });
  await page.getByRole('status').filter({ hasText: /无法打开「invalid\.jsonl」：第 1 行不是有效的 JSON/ }).waitFor();
  assert.equal(await track.locator('.overview-block').count(), 1, '打开失败不清空当前会话');
  assert.deepEqual(await branchSelect.locator('option').evaluateAll(options => options.map(option => option.value)),
    ['left-return', 'no-origin', 'compact', 'unlinked']);
  assert.equal(await branchSelect.inputValue(), 'unlinked');
  assert.deepEqual(await segmentIds(), []);
  assert.equal(await track.locator('.overview-block').getAttribute('data-segment'), 'Other');
  await track.click();
  assert.deepEqual(await segmentIds(), ['unlinked']);
  assert.equal(await page.locator('#record-title').textContent(), 'extension_unknown');
  await rawJSON(parsePiSession(branches).byId.get('unlinked').raw);
  await branchSelect.selectOption('left-return');
  assert.ok(await page.locator('#reader').isHidden());
  assert.deepEqual(await segmentIds(), []);
  assert.deepEqual(await track.locator('.overview-block').evaluateAll(nodes => nodes.map(node => node.dataset.segment)),
    ['User', 'Assistant']);
  await clickBlock(1);
  const blocks = page.locator('#record-content :is(.reading-text, .reading-image)');
  assert.deepEqual(await blocks.evaluateAll(nodes => nodes.map(node => node.tagName)), ['DIV', 'IMG', 'DIV']);
  assert.deepEqual(await page.locator('.reading-text').allTextContents(), ['第一段\n\n```js\nconst n = 1;\n```', '最后一段']);
  await page.waitForFunction(() => document.querySelector('.reading-image')?.naturalWidth === 1);
  const assistant = track.locator('.overview-block[data-segment="Assistant"]');
  await assistant.hover();
  assert.deepEqual(await page.locator('.overview-preview-meta span').allTextContents(), ['#2–#4', 'Assistant', '3 条记录']);
  await assistant.click();
  assert.deepEqual(await segmentIds(), ['left', 'bash-return', 'left-return']);
  assert.ok(await page.locator('#reader').isHidden());
  await assistant.click({ position: { x: 4, y: 20 } });
  assert.deepEqual(await segmentIds(), ['left', 'bash-return', 'left-return']);
  const diagramScroll = page.locator('#diagram-scroll');
  assert.ok(await diagramScroll.evaluate(node =>
    node.scrollWidth === node.clientWidth && node.offsetHeight === node.clientHeight + 2 * node.clientTop));
  await screenshot('overview-assistant');
  await step('left').click();
  assert.match(await page.locator('#record-meta').textContent(), /stopReason: toolUse/);
  const response = page.locator('#record-content');
  assert.deepEqual(await response.locator('.block-label').allTextContents(),
    ['思考记录', '工具调用', '文本', '思考记录', '工具调用']);
  assert.ok(await response.getByText('可见思考', { exact: true }).isVisible());
  assert.ok(await response.getByText('正文', { exact: true }).isVisible());
  assert.ok(await response.getByText('已隐去', { exact: true }).isVisible());
  assert.ok(await response.locator('.block-label, .flow-tool').evaluateAll(nodes =>
    nodes.every(node => getComputedStyle(node).fontWeight === '400')));
  assert.equal(await page.locator('.tool-node').count(), 2);
  assert.equal(new Set(await page.locator('.tool-node').evaluateAll(nodes => nodes.map(node => node.style.top))).size, 2);
  assert.deepEqual(await page.locator('.return-edge').evaluateAll(nodes => nodes.map(node => node.dataset.targetId)),
    ['left-return', 'bash-return']);
  assert.deepEqual(await page.locator('.flow-tool').allTextContents(), ['read', 'bash']);
  assert.match(await page.locator('.exchange').first().locator('.returns').textContent(), /#8 toolResult/);
  await branchSelect.selectOption('compact');
  assert.deepEqual(await track.locator('.overview-block').evaluateAll(nodes => nodes.map(node => node.dataset.segment)),
    ['User', 'Assistant', 'System', 'Assistant', 'Compaction']);
  await clickBlock(2);
  assert.deepEqual(await segmentIds(), ['right']);
  assert.ok(await page.locator('#reader').isHidden());
  await step('right').click();
  assert.equal(await page.locator('.return-edge').count(), 0);
  assert.match(await page.locator('.tool-node').first().getAttribute('title'), /返回不在本段/);
  assert.equal(await page.locator('.tool-node.unpaired span').textContent(), 'edit');
  assert.match(await page.locator('.exchange').first().locator('.returns').textContent(), /#7 toolResult/);
  assert.equal(await page.locator('.missing-result').textContent(), '未找到匹配的返回');
  assert.equal(await page.locator('.nested .unknown').first().textContent(), '记录不完整');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.locator('.exchange').first().locator('.returns .record-link').click();
  assert.deepEqual(await segmentIds(), ['right-return']);
  assert.equal(await page.locator('#record-title').textContent(), 'toolResult');
  await branchSelect.selectOption('no-origin');
  assert.ok(await track.locator('.overview-playhead').isHidden());
  await clickBlock(2);
  assert.deepEqual(await segmentIds(), ['no-origin']);
  assert.equal(await page.locator('.return-edge').count(), 0);
  assert.match(await page.locator('#record-content').textContent(), /未找到可确认的调用来源/);
  await branchSelect.selectOption('compact');
  const compaction = track.locator('.overview-block[data-segment="Compaction"]');
  assert.equal(await compaction.evaluate(node => getComputedStyle(node).backgroundColor), 'rgb(243, 112, 33)');
  await compaction.click();
  assert.deepEqual(await segmentIds(), ['compact']);
  assert.equal(await step('compact').locator('.step-title').textContent(), 'compaction');
  assert.equal(await step('compact').locator('.step-note').textContent(), '压缩前 48000 tokens');
  assert.equal(await step('compact').evaluate(node => getComputedStyle(node).backgroundColor), 'rgb(243, 112, 33)');
  await screenshot('compaction');
  await page.getByText('摘要', { exact: true }).click();
  await page.locator('#record-content').getByText('压缩摘要正文').waitFor();
  await page.getByText('压缩后的系统提示词与工具').click();
  await page.getByText('系统提示词', { exact: true }).click();
  await page.getByText('压缩后的系统指令').waitFor();
  const retention = page.getByText('本次原文保留：', { exact: true }).locator('..');
  assert.ok(await retention.getByText('起（含），到本次压缩前', { exact: true }).isVisible());
  const retainedLink = retention.getByRole('button', { name: '#5 assistant' });
  const compactRaw = parsePiSession(branches).byId.get('compact').raw;
  await screenshot('compaction-detail');
  await rawJSON(compactRaw);
  await retainedLink.click();
  assert.equal(await step('right').getAttribute('aria-pressed'), 'true');
  assert.ok(await page.locator('.retained-target #record-position').getByText('第 5 行').isVisible());
  const returnLink = page.getByRole('button', { name: '← 返回 Compaction #10' });
  await screenshot('retained-target');
  await returnLink.click();
  assert.equal(await step('compact').getAttribute('aria-pressed'), 'true');
  assert.ok(await returnLink.isHidden());
  assert.ok(await retainedLink.evaluate(node => node === document.activeElement));
  assert.ok(await page.locator('#record-content').getByText('压缩摘要正文', { exact: true }).isVisible());
  assert.ok(await page.getByText('压缩后的系统指令', { exact: true }).isVisible());
  assert.ok(await page.locator('#original').isVisible());
  assert.deepEqual(JSON.parse(await page.locator('#original').textContent()), compactRaw);

  const behaviors = [
    { type: 'session', id: 'system-test', version: 3 },
    { type: 'message', id: 'prompt', parentId: null, message: {
      role: 'system', content: [{ type: 'text', text: '额外指令' }],
      sections: { rules: null }, toolsRemoved: [{ name: 'write' }],
    } },
    { type: 'custom_message', id: 'injected', parentId: 'prompt', customType: 'extension', content: '注入的内容' },
    { type: 'context_edit', id: 'replacement', parentId: 'injected', targetId: 'injected', replacement: '新内容' },
    { type: 'context_edit', id: 'omission', parentId: 'replacement', targetId: 'injected', replacement: null },
    { type: 'branch_summary', id: 'summarized', parentId: 'omission', fromId: 'injected', summary: '离开分支的摘要' },
    { type: 'compaction', id: 'boundary', parentId: 'summarized', firstKeptEntryId: 'boundary', summary: '压缩摘要' },
    { type: 'compaction', id: 'next-boundary', parentId: 'boundary', firstKeptEntryId: 'boundary', summary: '再次压缩' },
    { type: 'thinking_level_change', id: 'thinking', parentId: 'next-boundary', thinkingLevel: 'low' },
    { type: 'custom', id: 'extension-state', parentId: 'thinking', customType: 'workspace' },
    { type: 'label', id: 'annotation', parentId: 'extension-state', label: '标记' },
    { type: 'message', id: 'user-first', parentId: 'annotation', message: { role: 'user', content: '第一条消息' } },
    { type: 'message', id: 'user-second', parentId: 'user-first', message: { role: 'user', content: '第二条消息' } },
    { type: 'usage', id: 'usage', parentId: 'user-second' },
  ].map(entry => JSON.stringify(entry)).join('\n');
  await page.locator('#session-file').setInputFiles({
    name: 'system.jsonl', mimeType: 'application/x-ndjson', buffer: Buffer.from(behaviors),
  });
  await page.getByText('system.jsonl', { exact: true }).waitFor();
  const groupedBlocks = track.locator('.overview-block');
  assert.deepEqual(await groupedBlocks.evaluateAll(nodes => nodes.map(node => [node.dataset.segment, Number(node.style.flexGrow)])),
    [['System', 5], ['Compaction', 2], ['System', 1], ['Other', 2], ['User', 1], ['User', 1], ['Other', 1]]);
  assert.deepEqual(await segmentIds(), []);
  await groupedBlocks.nth(0).hover();
  assert.deepEqual(await page.locator('.overview-preview-meta span').allTextContents(), ['#1–#5', 'System', '5 条记录']);
  await clickBlock(1);
  assert.ok(await page.locator('#reader').isHidden());
  assert.deepEqual(await page.locator('.step-note').allTextContents(),
    ['1 提示词段，−1 工具', 'extension', '替换模型上下文内容', '从模型上下文移除', '来自 injected']);
  await step('prompt').click();
  assert.equal(await page.locator('.tool-declarations code').textContent(), 'write');
  assert.ok(await page.getByText('移除提示词段：rules').isVisible());
  await page.getByText('系统提示词', { exact: true }).click();
  await page.locator('#record-content').getByText('额外指令', { exact: true }).waitFor();
  await step('replacement').click();
  await page.getByText('替换内容', { exact: true }).click();
  await page.locator('#record-content').getByText('新内容', { exact: true }).waitFor();
  await page.getByText('目标条目').locator('..').getByRole('button').click();
  assert.equal(await page.locator('#record-title').textContent(), 'custom_message');
  await clickBlock(2);
  assert.deepEqual(await segmentIds(), ['boundary', 'next-boundary']);
  assert.ok(await page.locator('#reader').isHidden());
  await step('boundary').click();
  assert.ok(await page.getByText('不保留压缩前的原文', { exact: true }).isVisible());
  assert.equal(await retention.getByRole('button').count(), 0);
  await step('next-boundary').click();
  assert.equal(await retention.getByRole('button').textContent(), '#7 compaction');
  await page.locator('#record-title').press('Escape');
  assert.ok(await track.locator('.overview-playhead').isVisible());
  await track.press('ArrowRight');
  assert.deepEqual(await segmentIds(), ['thinking']);
  await track.press('ArrowRight');
  assert.deepEqual(await segmentIds(), ['extension-state', 'annotation']);
  assert.ok(await page.locator('#reader').isHidden());
  await step('annotation').click();
  assert.equal(await page.locator('#record-title').textContent(), 'label');
  await track.press('ArrowRight');
  assert.deepEqual(await segmentIds(), []);
  assert.equal(await page.locator('.reading-text').textContent(), '第一条消息');
  await track.press('ArrowRight');
  assert.equal(await page.locator('.reading-text').textContent(), '第二条消息');

  // 长 Assistant 区段只占一块，点击前不绘制里面的执行节点。
  const longBranch = [
    { type: 'session', id: 'long-test', version: 3 },
    { type: 'model_change', id: 'prelude', parentId: null, modelId: 'test-model' },
    ...Array.from({ length: 2500 }, (_, i) => ({
      type: 'message', id: `response-${i}`, parentId: i ? `response-${i - 1}` : 'prelude',
      message: { role: 'assistant', content: [] },
    })),
  ].map(entry => JSON.stringify(entry)).join('\n');
  await page.locator('#session-file').setInputFiles({
    name: 'long.jsonl', mimeType: 'application/x-ndjson', buffer: Buffer.from(longBranch),
  });
  await page.getByText('long.jsonl', { exact: true }).waitFor();
  assert.equal(await track.locator('.overview-block').count(), 2);
  assert.deepEqual(await segmentIds(), []);
  assert.ok(await branchSelect.isHidden());
  await clickBlock(1);
  assert.deepEqual(await segmentIds(), ['prelude']);
  assert.equal(await step('prelude').locator('.step-note').textContent(), 'test-model');
  await clickBlock(2);
  const ids = await segmentIds();
  assert.equal(ids.length, 2500);
  assert.equal(ids.at(-1), 'response-2499');
  assert.ok(await page.locator('#reader').isHidden());
  assert.equal(await diagramScroll.evaluate(node => node.offsetHeight - node.clientHeight - 2 * node.clientTop), 11);
  await diagramScroll.focus();
  assert.equal(await diagramScroll.evaluate(node => getComputedStyle(node, '::-webkit-scrollbar-thumb').backgroundColor), 'rgb(62, 100, 79)');
  await screenshot('overview-assistant-scroll');
  const { x, y, height } = await diagramScroll.boundingBox();
  await page.mouse.move(x + 6, y + height - 7);
  await page.mouse.down();
  await page.mouse.move(x + 60, y + height - 7, { steps: 8 });
  await page.mouse.up();
  await page.waitForFunction(() => document.getElementById('diagram-scroll').scrollLeft > 0);
  await step('response-2499').click();
  assert.equal(await page.locator('#record-position').textContent(), '第 2502 行');
  await checkOverview(page);
  assert.deepEqual(errors, []);
  await page.close();
}

async function checkOverview(page) {
  const { track, clickBlock, screenshot } = sessionView(page);
  const blocks = track.locator('.overview-block');
  const bins = track.locator('.overview-bin');
  const preview = page.locator('#overview-preview');
  const playhead = track.locator('.overview-playhead');
  const panel = page.locator('#session-overview');
  const count = 180;
  const roles = ['System', 'User', 'Assistant', 'Compaction', 'Other'];
  const timestamp = '2026-01-01T00:00:00.000Z';
  const header = { type: 'session', id: 'overview-test', version: 3 };
  const records = Array.from({ length: count }, (_, index) => {
    const base = { id: `event-${index}`, parentId: index ? `event-${index - 1}` : null, timestamp };
    const label = `事件 ${index + 1} 的预览`;
    if (index % 5 === 0) return { ...base, type: 'model_change', modelId: label };
    if (index % 5 === 3) return { ...base, type: 'compaction', summary: label };
    if (index % 5 === 4) return { ...base, type: 'label', label };
    const role = index % 5 === 1 ? 'user' : 'assistant';
    return { ...base, type: 'message', message: { role, content: [{ type: 'text', text: label + '\n正文' }] } };
  });
  const load = async (name, entries) => {
    await page.locator('#session-file').setInputFiles({ name, mimeType: 'application/x-ndjson',
      buffer: Buffer.from([header, ...entries].map(record => JSON.stringify(record)).join('\n')) });
    await page.getByText(name, { exact: true }).waitFor();
  };
  const showPosition = async index => {
    assert.equal(await page.locator('#record-position').textContent(), `第 ${index + 1} 行`);
    assert.ok(await playhead.isVisible());
    const { x } = await point(index);
    const trackBounds = await track.boundingBox();
    assert.ok(Math.abs(await playhead.evaluate(marker => parseFloat(marker.style.getPropertyValue('--position')))
      - (x - trackBounds.x)) < 0.1);
  };
  const assertNoOverflow = async () => {
    assert.ok(await panel.evaluate(node => node.scrollWidth <= node.clientWidth));
    assert.ok(await track.evaluate(node => node.scrollWidth === node.clientWidth && node.scrollLeft === 0));
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  };
  const point = async index => {
    await track.scrollIntoViewIfNeeded();
    return track.locator('[data-start]').evaluateAll((columns, index) => {
      const column = columns.find(node => Number(node.dataset.start) < index && index <= Number(node.dataset.end));
      const start = Number(column.dataset.start);
      const { x, y, width, height } = column.getBoundingClientRect();
      return { x: x + width * (index - start - 0.5) / (Number(column.dataset.end) - start), y: y + height / 2 };
    }, index);
  };

  await load('empty.jsonl', []);
  assert.ok(await panel.isHidden());
  assert.ok(await page.locator('#empty-diagram').isVisible());
  assert.ok(await page.locator('#reader').isHidden());
  await page.setViewportSize({ width: 1280, height: 850 });
  const assistantRun = Array.from({ length: 3 }, (_, i) => ({
    ...records[2], id: `tail-${i}`, parentId: i ? `tail-${i - 1}` : records[5].id,
  }));
  await load('sparse.jsonl', [...records.slice(0, 6), ...assistantRun]);
  const visibleLabels = track.locator('.overview-label:visible');
  const expectedLabels = ['System', 'User', 'Assistant', 'Compaction', 'Other', 'System', 'Assistant'];
  assert.deepEqual(await visibleLabels.allTextContents(), expectedLabels);
  await page.setViewportSize({ width: 320, height: 740 });
  await visibleLabels.first().waitFor({ state: 'hidden' });
  const assistantLabels = blocks.and(track.locator('[data-segment="Assistant"]')).locator('.overview-label');
  assert.deepEqual(await assistantLabels.evaluateAll(labels => labels.map(label => label.offsetWidth < label.parentElement.clientWidth)),
    [false, true], '同一角色的两个块宽度不同，但都隐藏标签');
  assert.equal(await visibleLabels.count(), 0);
  await assertNoOverflow();
  await page.setViewportSize({ width: 1280, height: 850 });
  await visibleLabels.first().waitFor();
  assert.deepEqual(await visibleLabels.allTextContents(), expectedLabels);
  assert.equal(await panel.locator('button').count(), 1, '概览只保留轨道本身');
  assert.equal(await panel.locator('input, output').count(), 0);
  const fill = index => blocks.nth(index).evaluate(node => getComputedStyle(node).backgroundColor);
  assert.equal(await fill(0), 'rgb(91, 100, 109)');
  assert.equal(await fill(4), 'rgb(153, 60, 104)');
  assert.ok(await playhead.isHidden());
  const userPoint = await point(2);
  await page.mouse.move(userPoint.x, userPoint.y);
  assert.deepEqual(await preview.locator('.overview-preview-meta span').allTextContents(), ['#2', 'user', 'message', timestamp]);
  assert.equal(await preview.locator('.overview-preview-text').textContent(), '事件 2 的预览 正文');
  await page.keyboard.press('Escape');
  assert.ok(await preview.isHidden());
  await page.mouse.click(userPoint.x, userPoint.y);
  await showPosition(2);
  assert.match(await page.locator('.reading-text').textContent(), /事件 2 的预览/);
  await track.press('ArrowLeft');
  await showPosition(1);
  await track.press('ArrowRight');
  await showPosition(2);
  await assertNoOverflow();
  await screenshot('overview-sparse');

  await load('dense.jsonl', records);
  assert.equal(await blocks.count(), count);
  assert.deepEqual(await blocks.evaluateAll(nodes => nodes.map(node => node.dataset.segment)), records.map((_, i) => roles[i % 5]));
  await clickBlock(114);
  await showPosition(114);
  assert.equal(await page.locator('#record-title').textContent(), 'compaction');
  await assertNoOverflow();
  await panel.evaluate(node => { node.style.maxWidth = '280px'; });
  await bins.first().waitFor();
  await showPosition(114);
  await assertNoOverflow();
  await panel.evaluate(node => { node.style.removeProperty('max-width'); });
  await blocks.last().waitFor();

  await page.setViewportSize({ width: 320, height: 740 });
  await bins.first().waitFor();
  const columns = await bins.count();
  assert.ok(columns > 1 && columns < count);
  assert.deepEqual(await bins.evaluateAll(nodes => nodes.map(bin => Array.from(bin.children, lane => lane.dataset.segment))),
    Array.from({ length: columns }, (_, column) => [...new Set(rolesForBin(column))]));
  function rolesForBin(column) {
    const start = Math.ceil(column * count / columns);
    const end = Math.ceil((column + 1) * count / columns);
    return records.slice(start, end).map((_, i) => roles[(start + i) % 5]);
  }
  await showPosition(114);
  await assertNoOverflow();
  const lastBinStart = Number(await bins.last().getAttribute('data-start'));
  for (const index of [lastBinStart + 1, count]) {
    const { x, y } = await point(index);
    await page.mouse.move(x, y);
    assert.equal(await preview.locator('.overview-preview-meta span').first().textContent(), `#${index}`);
    await assertNoOverflow();
    await page.mouse.click(x, y);
    await showPosition(index);
  }
  await track.press('ArrowLeft');
  await showPosition(count - 1);
  await track.press('Home');
  await showPosition(1);
  await track.press('End');
  await showPosition(count);
  const first = await point(1);
  await page.touchscreen.tap(first.x, first.y);
  await showPosition(1);
  await track.press('ArrowRight');
  await showPosition(2);
  assert.ok(await page.locator('#diagram-scroll').isHidden());
  await screenshot('overview-dense-mobile');
  await page.setViewportSize({ width: 1280, height: 850 });
  await blocks.last().waitFor();
  assert.equal(await blocks.count(), count);
  await showPosition(2);
  await assertNoOverflow();
}

async function waitForSession(page, name) {
  await page.waitForFunction(name => document.title === `${name} — Pi Agent Visual Playground`
    && !document.getElementById('workspace').hidden, name);
  assert.equal(await page.locator('#branch-label').isHidden(), name.includes('/'));
}

async function checkWorkspace(browser) {
  const directory = mkdtempSync(join(tmpdir(), 'playground-workspace-'));
  const page = await browser.newPage({ viewport: { width: 360, height: 780 }, hasTouch: true });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const source = branchingSession();
  function fixture(relativePath, modified, content = source) {
    const path = join(directory, relativePath);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
    utimesSync(path, modified, modified);
  }
  try {
    fixture('root.jsonl', 400);
    fixture('Alpha/a-older.jsonl', 100);
    fixture('Alpha/z-newer.JSONL', 300);
    fixture('Alpha/slow.jsonl', 50);
    fixture('Alpha/media/ignored.jsonl', 500);
    fixture('Beta/z-newer.JSONL', 200);
    fixture('Broken/invalid.jsonl', 300, '{');
    fixture('Broken/recovery.jsonl', 200);
    fixture('Notes/readme.txt', 500);
    await page.addInitScript(() => {
      window.showDirectoryPicker = () => {
        throw new DOMException('由于此文件夹包含系统文件，无法将其打开', 'AbortError');
      };
      const originalStream = File.prototype.stream;
      window.filesRead = [];
      File.prototype.stream = function () {
        window.filesRead.push(this.name);
        const stream = originalStream.call(this);
        if (this.name !== 'slow.jsonl') return stream;
        return stream.pipeThrough(new TransformStream({
          async flush() {
            await new Promise(resolve => { window.finishSlowRead = resolve; });
            window.slowReadFinished = true;
          },
        }));
      };
    });
    await page.goto(pathToFileURL(indexPath).href);
    assert.ok(await page.locator('#open-builtin').isHidden());
    assert.match(await page.locator('#workspace-import-note').textContent(), /可能显示「上传」.*只读取本地文件/);
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByRole('button', { name: '打开工作区' }).click(),
    ]);
    await chooser.setFiles(directory);
    const project = page.getByRole('combobox', { name: '项目', exact: true });
    const session = page.getByRole('combobox', { name: 'Session', exact: true });
    const status = page.locator('#load-status');
    const loaded = name => waitForSession(page, name);
    const search = async (picker, query) => {
      await picker.fill(query);
      await picker.press('Enter');
    };
    await loaded('Alpha/z-newer.JSONL');
    assert.equal(await project.inputValue(), 'Alpha');
    assert.equal(await session.inputValue(), 'z-newer.JSONL');
    assert.deepEqual(await page.evaluate(() => window.filesRead), ['z-newer.JSONL'], '只读取选中的 Session');
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth === window.innerWidth));

    await project.focus();
    assert.deepEqual(await page.getByRole('listbox', { name: '项目' }).getByRole('option').allTextContents(), ['Alpha', 'Beta', 'Broken']);
    await project.fill('不存在');
    await page.getByText('没有匹配的项目。').waitFor();
    await project.press('Escape');
    assert.equal(await project.inputValue(), 'Alpha');
    await project.press('Tab');
    assert.equal(await session.getAttribute('aria-expanded'), 'true');
    assert.deepEqual(await page.getByRole('listbox', { name: 'Session' }).getByRole('option').allTextContents(),
      ['z-newer.JSONL', 'a-older.jsonl', 'slow.jsonl']);
    await session.press('ArrowDown');
    await session.press('Enter');
    await loaded('Alpha/a-older.jsonl');
    const { branchSelect, clickBlock, screenshot } = sessionView(page);
    await screenshot('workspace-mobile');
    await branchSelect.selectOption('left-return');
    await clickBlock(1);
    assert.ok(await page.locator('#reader').isVisible());

    await search(project, 'BETA');
    await loaded('Beta/z-newer.JSONL');
    assert.equal(await branchSelect.inputValue(), 'unlinked');
    assert.ok(await page.locator('#reader').isHidden());
    await search(project, 'alpha');
    await loaded('Alpha/a-older.jsonl');

    await search(session, 'slow');
    await page.waitForFunction(() => window.finishSlowRead);
    assert.ok(await page.locator('#workspace').isHidden(), '加载中不能继续操作旧会话');
    assert.equal(await session.inputValue(), 'slow.jsonl');
    assert.match(await status.textContent(), /正在打开.*slow/);
    await search(session, 'newer');
    await loaded('Alpha/z-newer.JSONL');
    await page.evaluate(() => window.finishSlowRead());
    await page.waitForFunction(() => window.slowReadFinished);
    assert.equal(await page.locator('#branch-label').textContent(), 'Alpha/z-newer.JSONL');
    assert.ok(await status.isHidden());

    await search(project, 'broken');
    await status.getByText(/无法打开「Broken\/invalid\.jsonl」/).waitFor();
    assert.equal(await page.locator('#branch-label').textContent(), 'Alpha/z-newer.JSONL');
    assert.equal(await session.inputValue(), '');
    await session.tap();
    await page.getByRole('option', { name: 'recovery.jsonl' }).tap();
    await loaded('Broken/recovery.jsonl');

    await page.locator('#workspace-directory').setInputFiles(join(directory, 'Alpha', 'media'));
    await status.getByText(/未找到项目/).waitFor();
    assert.equal(await project.inputValue(), 'Broken');
    await loaded('Broken/recovery.jsonl');
    await page.locator('#session-file').setInputFiles({ name: 'standalone.jsonl', mimeType: 'application/x-ndjson', buffer: Buffer.from(source) });
    await loaded('standalone.jsonl');
    assert.equal(await session.inputValue(), '');
    await search(project, 'broken');
    await loaded('Broken/recovery.jsonl');
    await page.setViewportSize({ width: 1280, height: 850 });
    await project.click();
    await screenshot('workspace-desktop');
    await page.reload();
    await page.locator('#workspace-browser').waitFor({ state: 'hidden' });
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
    rmSync(directory, { recursive: true, force: true });
  }
}

async function checkBuiltinWorkspace(browser, url, root) {
  const page = await browser.newPage({ viewport: { width: 360, height: 780 } });
  page.setDefaultTimeout(5000);
  const requests = [];
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    if (request.resourceType() === 'fetch') requests.push(new URL(request.url()).pathname);
  });
  // 模拟 ssh -L：转发 TCP 字节，不改写浏览器发送的 Host 和 Origin。
  const tunnel = net.createServer(client => {
    const upstream = net.connect(Number(new URL(url).port), '127.0.0.1');
    client.on('error', () => upstream.destroy());
    upstream.on('error', () => client.destroy());
    client.pipe(upstream).pipe(client);
  });
  const builtin = page.locator('#open-builtin');
  const editor = page.locator('#note-editor');
  const input = page.locator('#note-text');
  const save = page.locator('#save-note');
  const loaded = name => waitForSession(page, name);
  async function editNote(expected, text) {
    await page.locator('#note-text:not([readonly])').waitFor();
    assert.equal(await input.inputValue(), expected);
    await input.fill(text);
    assert.equal(await save.textContent(), text.trim() ? '保存' : '已阅');
    await save.click();
    await page.locator('#note-text:not([readonly])').waitFor();
    assert.ok(await save.isDisabled());
  }
  try {
    await new Promise(resolve => tunnel.listen(0, '127.0.0.1', resolve));
    const forwarded = new URL(url);
    forwarded.port = tunnel.address().port;
    const localhost = new URL(forwarded);
    localhost.hostname = 'localhost';
    const response = await page.goto(localhost.href);
    assert.equal(response.status(), 200, 'SSH 转发端口可以不同于服务监听端口');
    await builtin.waitFor();
    assert.deepEqual(requests, ['/visual_playground/api/status'], '连接检查不读取会话');
    await builtin.click();
    await page.locator('#load-status').getByText(/未找到目录或文件/).waitFor();
    const project = join(root, 'A #中文');
    const file = join(project, 'new & one.JSONL');
    const notes = join(project, 'session-notes.json');
    const source = branchingSession();
    mkdirSync(join(project, 'nested'), { recursive: true });
    mkdirSync(join(root, 'Beta'));
    writeFileSync(join(root, 'ignored.jsonl'), source);
    writeFileSync(join(project, 'nested', 'ignored.jsonl'), source);
    const large = '多字节记录'.repeat(20000);
    const extra = { type: 'message', id: 'large', message: { role: 'user', content: large } };
    writeFileSync(join(project, 'old.jsonl'), source.replace('branch-test', 'another') + '\r\n' + JSON.stringify(extra));
    writeFileSync(join(root, 'Beta', 'same-id.jsonl'), source);
    writeFileSync(file, source);
    utimesSync(join(project, 'old.jsonl'), 100, 100);
    await builtin.click();
    await loaded('A #中文/new & one.JSONL');
    assert.equal(await page.locator('#workspace-name').textContent(), 'data/sessions');
    assert.equal(requests.filter(path => path.endsWith('/session')).length, 1);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth === window.innerWidth));
    assert.equal(await page.locator('dialog').count(), 0);
    await editNote('', '');
    assert.deepEqual(JSON.parse(readFileSync(notes, 'utf8')), { 'branch-test': '' });
    const conflict = await page.request.put(new URL('api/note?project=A+%23中文&id=branch-test', forwarded).href, {
      headers: { Origin: forwarded.origin }, data: { previous: '', previousReviewed: false, text: '过时的草稿' },
    });
    assert.equal(conflict.status(), 409, '区分未阅和空笔记已阅的并发修改');
    await editNote('', '初稿\n第二行');
    await editNote('初稿\n第二行', '修订');
    const session = page.locator('#session-search');
    await session.click();
    assert.deepEqual(await page.locator('#session-options [role="option"] span:first-child').allTextContents(),
      ['new & one.JSONL', 'old.jsonl']);
    assert.deepEqual(await page.locator('#session-options .picker-badge:visible').allTextContents(), ['有笔记']);
    await session.fill('old');
    await session.press('Enter');
    await loaded('A #中文/old.jsonl');
    assert.ok(await session.evaluate(node => node.selectionStart === node.selectionEnd), '选择后不全选文件名');
    await page.locator('#overview-track').click();
    assert.equal(await page.locator('.reading-text').textContent(), large, '跨块 UTF-8 和末行无换行符');
    await editNote('', '另一条');
    assert.deepEqual(JSON.parse(readFileSync(notes, 'utf8')), { 'branch-test': '修订', another: '另一条' });
    await editNote('另一条', '   ');
    assert.equal(JSON.parse(readFileSync(notes, 'utf8')).another, '');
    const projectPicker = page.locator('#project-search');
    await projectPicker.fill('beta');
    await projectPicker.press('Enter');
    await loaded('Beta/same-id.jsonl');
    await editNote('', '不同项目');
    await page.goto(url);
    await builtin.click();
    await loaded('A #中文/new & one.JSONL');
    await page.locator('#note-text:not([readonly])').waitFor();
    await session.click();
    await page.locator('#session-options .picker-badge.read').waitFor();
    assert.deepEqual(await page.locator('#session-options .picker-badge:visible').allTextContents(), ['有笔记', '已阅']);
    await session.press('Escape');
    assert.equal(await input.inputValue(), '修订');
    await input.fill('草稿');
    await session.fill('old');
    await session.press('Enter');
    await loaded('A #中文/old.jsonl');
    await page.locator('#note-text:not([readonly])').waitFor();
    assert.equal(await input.inputValue(), '');
    assert.equal(await save.textContent(), '已阅');
    assert.ok(await save.isDisabled());

    // 在服务端请求尚未返回时切换，旧图和旧笔记必须一起退出可操作区。
    let release;
    const delayed = new Promise(resolve => { release = resolve; });
    await page.route('**/api/session?*', async route => {
      await delayed;
      await route.continue();
    }, { times: 1 });
    const request = page.waitForRequest('**/api/session?*');
    await session.fill('new');
    await session.press('Enter');
    await request;
    assert.ok(await page.locator('#workspace').isHidden());
    assert.ok(await editor.isHidden());
    assert.ok(await page.locator('#load-status.loading').isVisible());
    await session.fill('old');
    await session.press('Enter');
    await loaded('A #中文/old.jsonl');
    release();
    await page.locator('#note-text:not([readonly])').waitFor();
    assert.equal(await input.inputValue(), '');
    await session.fill('new');
    await session.press('Enter');
    await loaded('A #中文/new & one.JSONL');
    assert.equal(await input.inputValue(), '草稿', '切换回来恢复未提交的笔记');
    writeFileSync(notes, JSON.stringify({ 'branch-test': '外部更新' }));
    await save.click();
    await page.locator('#note-status').getByText(/已被修改/).waitFor();
    assert.equal(await input.inputValue(), '草稿');
    assert.equal(JSON.parse(readFileSync(notes, 'utf8'))['branch-test'], '外部更新');
    writeFileSync(notes, '{');
    await page.locator('#reset-note').click();
    await page.locator('#note-status').getByText(/格式异常/).waitFor();
    assert.ok(await save.isDisabled());
    await page.keyboard.press('Escape');
    assert.equal(readFileSync(notes, 'utf8'), '{');
    assert.equal(readFileSync(file, 'utf8'), source);

    const before = requests.length;
    await page.locator('#session-file').setInputFiles(file);
    await loaded('new & one.JSONL');
    assert.ok(await editor.isHidden());
    await page.locator('#workspace-directory').setInputFiles(root);
    await loaded('A #中文/new & one.JSONL');
    assert.ok(await editor.isHidden());
    assert.equal(requests.length, before, '手动导入不访问本机服务');
    assert.deepEqual(errors, []);

    const api = new URL('api/', url);
    const get = path => page.request.get(new URL(path, api).href);
    assert.equal((await get('session?project=..&file=ignored.jsonl')).status(), 404);
    assert.equal((await get('session?project=Beta&file=../ignored.jsonl')).status(), 404);
    assert.equal((await get('session?project=Beta&file=session-notes.json')).status(), 404);
    assert.equal((await get('/data/sessions/ignored.jsonl')).status(), 404);
    const wrongHost = await page.request.get(url, { headers: { Host: `example.org:${api.port}` } });
    assert.equal(wrongHost.status(), 403);
    for (const origin of [localhost.origin, api.origin]) {
      const mixedOrigin = await page.request.get(forwarded.href, { headers: { Origin: origin } });
      assert.equal(mixedOrigin.status(), 403, '不同主机名或不同端口仍然跨源');
    }
    const forbidden = await page.request.put(new URL('note?project=Beta&id=branch-test', api).href, {
      headers: { Origin: 'https://example.org' }, data: { previous: '不同项目', text: '' },
    });
    assert.equal(forbidden.status(), 403);
  } finally {
    tunnel.close();
    await page.close();
  }
}

(async () => {
  const syntheticOnly = process.argv.includes('--synthetic-only');
  const compareExport = !syntheticOnly && !process.argv.includes('--jsonl-only');
  if (!compareExport) console.log('跳过官方 HTML 对照。');
  const source = syntheticOnly ? null : readFileSync(sessionPath, 'utf8');
  const evidence = source ? checkSample(source, compareExport) : null;
  const directory = mkdtempSync(join(tmpdir(), 'playground-server-'));
  const root = join(directory, 'sessions');
  const server = createPlaygroundServer(root);
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH,
    ignoreDefaultArgs: ['--hide-scrollbars'],
  });
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${server.address().port}/visual_playground/index.html`;
    await checkBrowser(browser, url, evidence);
    await checkWorkspace(browser);
    await checkBuiltinWorkspace(browser, url, root);
    console.log(`通过：${compareExport ? '官方导出核对、' : ''}空白启动、工作区只读导入、跨端口转发、内置工作区与笔记、Session 切换、Session Overview、System 行为、Compaction 跳转与恢复、Assistant 块顺序、按需渲染、工具配对、Codemode、分支切换、导入提示和窄屏。`);
  } finally {
    server.close();
    rmSync(directory, { recursive: true, force: true });
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
