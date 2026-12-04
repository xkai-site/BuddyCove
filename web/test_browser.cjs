// 只验收静态 Explorer；不访问源码链接或历史 Session。
const assert = require('node:assert/strict');
const {join} = require('node:path');
const {chromium} = require('playwright-core');

const base = process.env.EXPLORER_URL ?? 'http://127.0.0.1:8765/';
const screenshotDir = process.env.EXPLORER_SCREENSHOTS;

async function testExplorer(browser) {
  const {parts, packages} = await import('./public/pipeline.js');
  const {issues} = await import('./public/content.js');
  const page = await browser.newPage({viewport: {width: 1366, height: 900}, locale: 'zh-CN'});
  page.setDefaultTimeout(4000);
  const errors = [];
  const externalRequests = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('request', request => { if (!request.url().startsWith(base)) externalRequests.push(request.url()); });
  const {charts} = await (await page.request.get(base + 'research.json')).json();
  const announced = async (selector, text) => {
    await page.locator(selector).filter({hasText: text}).waitFor();
    assert.equal(await page.locator(selector).textContent(), text);
  };
  const gotoHash = async path => page.goto(base + '#' + path);
  const screenshot = async name => {
    if (screenshotDir) await page.screenshot({path: join(screenshotDir, name)});
  };

  await page.goto(base);
  await announced('#node-title', parts.context.nodes.input.title);
  assert.equal(await page.locator('.abstract-link').count(), 4);
  await screenshot('explorer-desktop.png');
  await page.locator('.package-guide summary').click();
  assert.match(await page.locator('.package-guide[open] .package-flow').textContent(), /Agent Core.*streamFn.*ModelRuntime.*AI adapter/);
  await page.locator('.package-guide summary').click();
  const seenNodes = new Set();
  const seenCharts = new Set();
  for (const [part, spec] of Object.entries(parts)) {
    await page.locator(`.abstract-link[href="#pipeline/${part}"]`).click();
    await announced('#part-title', spec.zh);
    assert.equal(await page.locator('.abstract-link[aria-current]').getAttribute('href'), '#pipeline/' + part);
    assert.equal(await page.locator('.implementation-steps li').count(), Object.keys(spec.nodes).length);
    for (const [id, node] of Object.entries(spec.nodes)) {
      const path = `${part}/${id}`;
      const link = `#pipeline/${path}`;
      seenNodes.add(path);
      const step = page.locator(`.impl-step a[href="${link}"]`);
      if (await step.getAttribute('aria-current') === null) await step.click();
      await announced('#node-title', node.title);
      assert.equal(await page.locator('.impl-step a[aria-current]').getAttribute('href'), link);
      assert.deepEqual(await page.locator('.impl-step a[aria-current] .owner').allTextContents(), node.owner.map(owner => packages[owner][0]));
      assert.equal(await page.locator('.source-links a[href*="/blob/fb0fe823"]').count(), node.sources.length);
      assert.match(await page.locator('.coverage-note').textContent(), /观测边界/);
      await page.locator('.intervention summary').press('Enter');
      assert.equal(await page.locator('.intervention dd:visible').count(), node.hooks.length);
      if (!node.charts) assert.equal(await page.locator('.chart').count(), 0);
      for (const chart of node.charts ?? []) {
        assert.ok(!seenCharts.has(chart), `${chart} 映射到多个实现节点`);
        seenCharts.add(chart);
        const {title, kind, rows, source} = charts[chart];
        if (node.charts.length > 1) {
          const tab = page.locator(`.lenses a[href="${link}/${chart}"]`);
          if (await tab.getAttribute('aria-current') === null) await tab.click();
        }
        await announced('.chart h4', title);
        assert.equal(await page.locator('.intervention[open]').count(), 1);
        await page.locator('.chart-method summary').click();
        assert.equal(await page.locator('.chart tbody tr:visible').count(), rows.length);
        assert.equal(await page.locator('.chart-method code:visible').textContent(), source);
        if (kind === 'paired') {
          assert.equal(await page.locator('.chart tbody tr:first-child td').first().textContent(), rows[0].detail);
        }
      }
    }
  }
  assert.deepEqual([...seenCharts].sort(), Object.keys(charts).sort());
  for (const part of Object.values(parts)) {
    for (const node of Object.values(part.nodes)) {
      for (const [path] of node.links ?? []) assert.ok(seenNodes.has(path), path);
    }
  }
  for (const [id, issue] of Object.entries(issues)) {
    assert.ok(issue.nodes.every(path => seenNodes.has(path)));
    await gotoHash(`issue/${id}`);
    await announced('.issue-detail h1', issue.title);
    const caseCommands = page.locator('.case details summary');
    assert.equal(await caseCommands.count(), issue.cases.filter(([, , , lines]) => lines).length);
    await caseCommands.first().click();
    assert.match(await page.locator('.evidence .locate:visible').textContent(), /session_census\.py --locate \S+ --lines /);
    await page.locator('.observation a').click();
    await announced('.chart h4', charts[issue.chart].title);
    await page.goBack();
    await announced('.issue-detail h1', issue.title);
  }
  await gotoHash('issues');
  await page.locator('.filters a[href="#issues/tools"]').click();
  await page.locator('.filters a[href="#issues/tools"][aria-current]').waitFor();
  assert.equal(await page.locator('.issue-index article').count(), 3);

  for (const [path, chart] of [
    ['api/api-coverage', 'api-coverage'], ['response/response-width', 'response-width'],
    ['tools/tools-profile', 'tools-profile'], ['context/context-compaction', 'context-compaction'],
  ]) {
    await gotoHash(`pipeline/${path}`);
    await announced('.chart h4', charts[chart].title);
  }
  await gotoHash('pipeline/context/transform');
  await announced('#node-title', parts.context.nodes.transform.title);
  assert.match(await page.locator('.coverage-note').textContent(), /最终请求体/);
  await page.locator('.reading-order a').last().click();
  await announced('#node-title', parts.model.nodes.invocation.title);
  await page.locator('.bypass').click();
  await announced('#node-title', parts.control.nodes.turn.title);
  await page.locator('.map-exits a').click();
  await announced('#node-title', parts.context.nodes.loadout.title);

  await gotoHash('pipeline/tools/codemode');
  await announced('#node-title', parts.tools.nodes.codemode.title);
  await page.locator('.intervention summary').click();
  assert.match(await page.locator('.intervention[open]').textContent(), /parentToolCallId/);
  await page.evaluate(() => window.scrollTo(0, 0));
  await screenshot('explorer-codemode.png');
  await page.locator('.related[href="#issue/codemode"]').click();
  await announced('.issue-detail h1', issues.codemode.title);
  await page.goBack();
  await announced('#node-title', parts.tools.nodes.codemode.title);
  await page.locator('.lenses a[href$="/code-months"]').click();
  await announced('.chart h4', charts['code-months'].title);
  assert.equal(await page.locator('.pairs li').last().locator('b').first().textContent(), '未测');
  assert.equal(await page.locator('.pairs li').first().locator('b').first().textContent(), '0%');
  await page.locator('.lenses a[href$="/code-output"]').click();
  await announced('.chart h4', charts['code-output'].title);
  assert.match(await page.locator('.chart tbody tr').last().textContent(), /未测.*0 \/ 84 条有 usage/);

  await page.setViewportSize({width: 390, height: 844});
  await page.goto(base);
  await announced('#node-title', parts.context.nodes.input.title);
  await screenshot('explorer-mobile.png');
  await page.locator('.abstract-link[href="#pipeline/tools"]').click();
  await page.locator('.impl-step a[href$="/codemode"]').click();
  await announced('#node-title', parts.tools.nodes.codemode.title);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'node-heading');
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  await screenshot('explorer-mobile-codemode.png');
  await page.setViewportSize({width: 320, height: 740});
  await page.locator('.lenses a[href$="/code-output"]').click();
  await announced('.chart h4', charts['code-output'].title);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
  await page.locator('.chart h4').scrollIntoViewIfNeeded();
  await screenshot('explorer-mobile-chart.png');
  await page.locator('[data-jump=".abstract-link[aria-current]"]').click();
  assert.equal(await page.locator('.abstract-link[aria-current]:focus').count(), 1);
  await gotoHash('sources');
  await announced('h1', '数据口径');
  assert.equal(await page.locator('a[href="research.json"]').count(), 1);
  await gotoHash('pipeline/no-such-Part');
  await announced('h1', '未找到这个研究视图');
  assert.deepEqual(errors, []);
  assert.deepEqual(externalRequests, []);
  await page.close();
  console.log(`已验证 ${seenNodes.size} 个实现节点、${seenCharts.size} 张图表和 ${Object.keys(issues).length} 个问题；含桌面与移动端。`);
}

async function testObservability(browser) {
  const {parts} = await import('./public/pipeline.js');
  const page = await browser.newPage({viewport: {width: 1366, height: 900}, locale: 'zh-CN'});
  page.setDefaultTimeout(4000);
  const errors = [];
  const externalRequests = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('request', request => { if (!request.url().startsWith(base)) externalRequests.push(request.url()); });
  const data = await (await page.request.get(base + 'research.json')).json();
  const {events, hooks, operations, observability} = data;
  const go = path => page.goto(base + '#' + path);
  const screenshot = async name => {
    if (screenshotDir) await page.screenshot({path: join(screenshotDir, name)});
  };
  await go('pipeline/context');
  await page.locator('#node-title').waitFor();
  assert.doesNotMatch(await page.locator('main').innerText(), /\bPart\s+0\d/i);
  assert.equal(await page.locator('.abstract .stats-preview').count(), 8);
  assert.equal(await page.locator('.core-step .stats-preview').count(), 4);
  const xs = await page.locator('.core-step').evaluateAll(nodes => nodes.map(node => node.offsetLeft));
  assert.equal(new Set(xs).size, 1);
  await page.locator('#part-heading .stat-detail summary').press('Enter');
  assert.match(await page.locator('#part-heading .stat-detail[open]').textContent(), /分母.*范围.*算法.*限制/s);
  const seenHooks = new Set();
  for (const [part, spec] of Object.entries(parts)) {
    assert.ok(`pipeline:${part}` in observability.entities);
    for (const [node, definition] of Object.entries(spec.nodes)) {
      const path = `${part}/${node}`;
      assert.ok(`core:${path}` in observability.entities);
      for (const [, , , id] of definition.hooks) {
        seenHooks.add(id);
        await go(`pipeline/${path}/hook/${id}`);
        await page.locator(`.inset-row[href$="/hook/${id}"][aria-current]`).waitFor();
        assert.match(await page.locator('.inset-detail .stat-gap').textContent(), /Unobserved/);
      }
    }
  }
  assert.deepEqual([...seenHooks].sort(), Object.keys(hooks).sort());
  await go('pipeline/tools/execute/hook/before-tool');
  await page.locator('#item-title').waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.id), 'item-heading');
  await screenshot('explorer-hook.png');
  await page.getByRole('link', {name: /Extension tool_call/}).press('Enter');
  await page.locator('#event-title').waitFor();
  assert.equal(await page.locator('#event-title').textContent(), 'tool_call');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'event-heading');
  await page.getByRole('link', {name: '返回执行回路'}).click();
  await page.locator('#item-title').waitFor();
  assert.equal(await page.locator('#item-title').textContent(), 'beforeToolCall → tool_call');
  await page.locator('.inset-detail .detail-back').click();
  assert.equal(await page.locator('#node-title').textContent(), parts.tools.nodes.execute.title);

  for (const [layer, definitions] of Object.entries(events)) {
    await go(`events/${layer}`);
    assert.equal(await page.locator('.event-group li').count(), Object.keys(definitions).length);
    for (const [id, definition] of Object.entries(definitions)) {
      await go(`events/${layer}/${id}`);
      assert.equal(await page.locator('#event-title').textContent(), id);
      assert.ok((await page.locator('.event-contract').textContent()).includes(definition.trigger));
      assert.match(await page.locator('.event-detail .stat-gap').textContent(), /Unobserved/);
      assert.equal(await page.locator('.event-detail a[href*="/blob/fb0fe823"]').getAttribute('href'), definition.source);
    }
  }
  await go('events/extension/message_end');
  assert.match(await page.locator('.event-detail .metric-list').textContent(), /sidecar message_end.*247.*Event Observed/s);
  await page.getByRole('link', {name: /同名但不同层：AgentSession SDK Events/}).click();
  await page.locator('.event-detail .node-location').filter({hasText: 'AgentSession SDK Events'}).waitFor();
  assert.match(await page.locator('.event-contract').textContent(), /不提供替换结果/);
  await screenshot('explorer-sdk-event.png');
  await go('pipeline/tools/results');
  await page.locator('.node-detail .stat-detail summary').press('Enter');
  assert.match(await page.locator('.node-detail .metric-list').textContent(), /同参可比后件结果不同\s*423 \/ 783/);

  await page.setViewportSize({width: 320, height: 740});
  await page.locator('.session-link').press('Enter');
  await page.locator('#part-title').filter({hasText: 'Session 生命周期'}).waitFor();
  assert.equal(await page.locator('.operation-steps a').count(), Object.keys(operations).length);
  for (const id of Object.keys(operations)) {
    await page.locator(`.inset-operation[href$="/operation/${id}"]`).press('Enter');
    await page.locator('#item-title').filter({hasText: operations[id].title}).waitFor();
    assert.match(await page.locator('.inset-detail .stat-gap').textContent(), /Unobserved/);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
  }
  await go('pipeline/control/session/operation/compact');
  assert.match(await page.locator('.inset-detail .metric-list').textContent(), /107 \/ 107.*-752\.55 kB/s);
  await screenshot('explorer-mobile-lifecycle.png');
  await go('events/extension/summarization_retry_scheduled');
  await page.locator('h1').filter({hasText: '未找到'}).waitFor();
  await go('events/sdk/summarization_retry_scheduled');
  await page.locator('#event-title').waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);

  // 目录和交互不依赖统计面有没有匹配的样本。
  await page.route('**/research.json', route => route.fulfill({json: {...data, observability: undefined}}));
  await page.reload();
  await page.locator('#event-title').waitFor();
  assert.match(await page.locator('.event-detail .stat-gap').textContent(), /Unobserved/);
  await go('pipeline/context/projection');
  assert.equal(await page.locator('.core-step[aria-current] .proof-unknown').textContent(), 'Unobserved');
  await page.locator('.node-detail .stat-detail summary').press('Enter');
  assert.match(await page.locator('.node-detail .stat-gap').textContent(), /Unobserved/);
  assert.deepEqual(errors, []);
  assert.deepEqual(externalRequests, []);
  await page.close();
  console.log(`已验证 ${seenHooks.size} 个插入行、${Object.keys(events.extension).length}/${Object.keys(events.sdk).length} 个分层事件、${Object.keys(operations).length} 个生命周期操作；含键盘与缺失统计。`);
}

(async () => {
  const browser = await chromium.launch();
  try {
    await testExplorer(browser);
    await testObservability(browser);
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
