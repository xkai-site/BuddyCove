import { parts, packages } from './pipeline.js';
import { issues } from './content.js';
import { chartValue, dataVersion, esc, evidenceBadge, fmt, statDetail, statPreview } from './observability.js';

const main = document.querySelector('main');
const origins = {Session: 'Session Observed', Program: 'Program Reconstructed', Events: 'Event Observed', 'Events × Session': 'Program Reconstructed'};
const colors = ['#287363', '#ac7a35', '#627e9b', '#70854e', '#927388', '#456771', '#a4a392'];
const partLink = (path, chart) => `#pipeline/${path}${chart ? `/${chart}` : ''}`;
const eventNames = {extension: 'Extension Events', sdk: 'AgentSession SDK Events'};
const piSource = 'https://github.com/earendil-works/pi/blob/fb0fe823539f6d04850f6e34748c01f01f212e1f/packages/';
const origin = c => (c.evidence ?? [origins[c.origin]]).map(name => evidenceBadge(name)).join(' ');
const preview = (id, options) => statPreview(research.observability, id, options);
const stats = (id, options) => statDetail(research.observability, id, options);
const routeNodes = new Map(Object.entries(parts).flatMap(([part, p]) =>
  Object.entries(p.nodes).map(([id, node]) => [`${part}/${id}`, node])));
const chartNodes = new Map([...routeNodes].flatMap(([path, node]) => (node.charts ?? []).map(id => [id, path])));
const nodeOrder = [...routeNodes.keys()];
const aliases = {api: 'model', response: 'model'};
let research;
let previous;
let lastPipeline = partLink('context');

function hero(kicker, title, subtitle, aside = '') {
  return `<div class="hero"><div><div class="kicker"><i></i>${kicker}</div><h1 tabindex="-1">${title}</h1><p>${subtitle}</p></div>${aside}</div>`;
}

function scope() {
  return `<aside class="sample" aria-label="语料与机制版本">
    <span class="eyebrow">ARCHIVE / SOURCE BASELINE</span>
    <div><strong>${fmt(research.scope.sessions)}</strong> Sessions <b>·</b> ${fmt(research.scope.sidecars)} 份 Events</div>
    <span>机制参照 Pi 1.7.0</span>
  </aside>`;
}

function abstractPipeline(active, path) {
  const steps = Object.entries(parts).map(([id, part]) => `<li class="abstract-step ${id === 'tools' ? 'optional' : ''}">
    <a class="abstract-link" href="${partLink(id)}" ${active === id && path !== 'control/session' ? 'aria-current="step"' : ''}>
      <span><strong>${part.name}</strong><small>${part.abstract}</small>${preview(`pipeline:${id}`)}</span>
    </a>
    ${id === 'tools' ? `<a class="bypass" href="#pipeline/control/turn">无动作<br>或硬退出 <span aria-hidden="true">↓</span>${preview('branch:tool-bypass', {gap: true})}</a>` : ''}
  </li>`).join('');
  return `<aside class="abstract"><nav aria-labelledby="abstract-title">
    <header><span class="eyebrow">LEVEL 01 / 一次决策迭代</span><h2 id="abstract-title">Abstract Pipeline</h2></header>
    <div class="abstract-body">
      <p class="map-entry">输入 / 已选续行 <span aria-hidden="true">↓</span></p>
      <ol>${steps}</ol>
      <div class="map-exits"><a href="#pipeline/context/loadout"><b aria-hidden="true">↶</b> 可续行 · 回到装配 ${preview('branch:continue', {gap: true})}</a><span><b aria-hidden="true">↓</b> 否则 · 等待新输入 ${preview('branch:idle')}</span></div>
    </div>
    <div class="map-foot"><a class="session-link" href="#pipeline/control/session" ${path === 'control/session' ? 'aria-current="location"' : ''}><small>横切边界</small><strong>Session Lifecycle <span aria-hidden="true">↗</span></strong>${preview('pipeline:session')}</a></div>
  </nav></aside>`;
}

function packageGuide() {
  return `<details class="package-guide"><summary>Package Relationship</summary>
    <p class="package-flow">Coding Agent 创建 Agent Core → Core 反调注入的 <code>streamFn</code> → Coding 的 <code>ModelRuntime</code> 接 AI adapter；异步流沿原路径返回。</p>
    <dl>${Object.values(packages).map(([label, pkg, note]) => `<div><dt>${label} <code>${pkg}</code></dt><dd>${note}</dd></div>`).join('')}</dl>
    <p>Core 订阅、宿主 Hook 和 Provider callback 是不同通道；JSON/RPC 也不等于完整的扩展 Event 日志。</p>
  </details>`;
}

function owners(node) {
  return node.owner.map(id => `<span class="owner owner-${id}" title="${packages[id][1]}">${packages[id][0]}</span>`).join('');
}

function embeddedRows(node, step, item, placement) {
  return node.hooks.filter(hook => (hook[4] ?? 'after') === placement).map(([type, name, note, id]) => {
    const event = type.startsWith('Event');
    return `<a class="inset-row ${event ? 'inset-event' : 'inset-hook'}" href="${partLink(step, `hook/${id}`)}" ${item === id ? 'aria-current="location"' : ''}>
      <span class="inset-role">${event ? 'Event' : 'Hook'}</span><span class="inset-copy"><code title="${esc(name)}">${esc(name)}</code><small title="${esc(note)}">${esc(research.hooks?.[id]?.measure ?? note)}</small></span>${preview(`hook:${id}`)}
    </a>`;
  }).join('');
}

function implementationSteps(part, path, item) {
  const session = path === 'control/session';
  const nodes = session ? {session: parts.control.nodes.session} : parts[part].nodes;
  const links = Object.entries(nodes).map(([id, node]) => {
    const step = `${part}/${id}`;
    const current = step === path ? 'aria-current="step"' : '';
    return `<li class="impl-step ${['codemode', 'recovery', 'session'].includes(id) ? 'side-step' : ''}">
      ${embeddedRows(node, step, item, 'before')}
      <a class="core-step" href="${partLink(step)}" ${current}><span class="impl-mark" aria-hidden="true"></span>
      <span class="step-copy"><strong>${node.title}</strong><small>${node.flow}</small><span class="owners">${owners(node)}</span>${preview(`core:${step}`)}</span></a>
      ${embeddedRows(node, step, item, 'after')}</li>`;
  }).join('');
  const operations = session ? `<div class="operation-steps" aria-label="Session 生命周期操作"><p class="eyebrow">Session 操作 · 非固定顺序</p>${Object.entries(research.operations ?? {}).map(([id, op]) =>
    `<a class="inset-row inset-operation" href="${partLink(path, `operation/${id}`)}" ${item === id ? 'aria-current="location"' : ''}><span class="inset-copy">${esc(op.title)}</span>${preview(`operation:${id}`)}</a>`).join('')}</div>` : '';
  return `<nav class="implementation-steps" aria-label="Pi 实现节点" id="implementation-steps" tabindex="-1"><ol>${links}</ol>${operations}</nav>`;
}

function researchNotes(path) {
  const entries = Object.entries(issues).filter(([, issue]) => issue.nodes.includes(path));
  if (!entries.length) return '';
  return `<section class="related-notes"><h4>关联研究问题与案例</h4>${entries.map(([id, issue]) =>
    `<a class="related" href="#issue/${id}"><span>ISSUE ${issue.n}</span>${issue.title}<b aria-hidden="true">↗</b></a>`).join('')}</section>`;
}

function readNext(path) {
  const index = nodeOrder.indexOf(path);
  const prev = nodeOrder[index - 1];
  const next = nodeOrder[index + 1];
  return `<nav class="reading-order" aria-label="按阅读顺序切换实现节点">
    ${prev ? `<a href="${partLink(prev)}"><small>← 上一节</small>${routeNodes.get(prev).title}</a>` : '<span></span>'}
    ${next ? `<a href="${partLink(next)}"><small>接着读 →</small>${routeNodes.get(next).title}</a>` : '<a href="#issues"><small>接着读 →</small>研究问题索引</a>'}
  </nav>`;
}

function pairedRow(r, series) {
  const tracks = [r.value, r.secondValue].map((value, i) => `<div class="pair-track" aria-label="${esc(series[i])}"><div class="track"><i style="width:${value ?? 0}%;background:${colors[i]}"></i></div><b>${chartValue(value, '%')}</b></div>`);
  return `<li class="pair-row"><strong>${esc(r.label)}</strong><div>${tracks.join('')}</div></li>`;
}

function dataTable(c) {
  const paired = c.kind === 'paired';
  const mixed = c.evidence?.length > 1;
  const columns = paired ? c.series : [c.unit === '%' ? '比例' : '精确值', '样本 / 补充'];
  const unit = paired ? '分子 / 分母' : c.unit;
  const body = c.rows.map(r => {
    const cells = paired ? [r.detail, r.secondDetail] : [fmt(r.value) + (r.value != null && c.unit === '%' ? '%' : ''), r.detail ?? '—'];
    return `<tr><th scope="row">${esc(r.label)}</th>${cells.map(cell => `<td>${esc(cell)}</td>`).join('')}${mixed ? `<td>${evidenceBadge(r.value == null ? 'Unobserved' : r.evidence ?? origins[c.origin])}</td>` : ''}</tr>`;
  });
  return `<div class="table-scroll"><table><caption>精确数据${unit === '按行' ? '' : ` · ${esc(unit)}`}</caption><thead><tr><th scope="col">项目</th>${columns.map(col => `<th scope="col">${esc(col)}</th>`).join('')}${mixed ? '<th scope="col">证据</th>' : ''}</tr></thead><tbody>${body.join('')}</tbody></table></div>`;
}

function chartFigure(c) {
  const composition = c.kind === 'composition';
  const total = c.rows.reduce((sum, r) => sum + (r.value ?? 0), 0);
  const max = c.unit === '%' ? 100 : Math.max(0, ...c.rows.map(r => r.value ?? 0));
  const color = i => colors[i % colors.length];
  const share = v => v == null || !total ? null : v / total * 100;
  const rowKey = (r, i) => `<span class="legend-key" style="--swatch:${color(i)}"></span>${esc(r.label)}`;
  const showRow = (r, i) => composition ? `<li class="comp-row"><span>${rowKey(r, i)}</span><span>${chartValue(r.value, c.unit)}</span><b>${chartValue(share(r.value), '%')}</b></li>` : `<li class="bar-row"><div><span>${esc(r.label)}</span><b>${chartValue(r.value, c.unit)}${r.value == null ? ` ${evidenceBadge('Unobserved', true)}` : r.evidence ? ` ${evidenceBadge(r.evidence, true)}` : ''}</b></div><div class="track"><i style="width:${max ? (r.value ?? 0) / max * 100 : 0}%;background:${color(i)}"></i></div>${r.detail ? `<small>${esc(r.detail)}</small>` : ''}</li>`;
  const stacked = composition && total ? `<div class="stack" aria-hidden="true">${c.rows.map((r, i) => r.value ? `<i style="width:${share(r.value)}%;background:${color(i)}" title="${esc(r.label)} · ${chartValue(share(r.value), '%')}"></i>` : '').join('')}</div>` : '';
  const paired = c.kind === 'paired';
  const seriesKey = paired ? `<div class="series-key">${c.series.map((name, i) => `<span>${rowKey({label: (i ? '下 · ' : '上 · ') + name}, i)}</span>`).join('')}</div>` : '';
  const renderRow = paired ? r => pairedRow(r, c.series) : showRow;
  const listClass = paired ? 'pairs' : composition ? 'comp-list' : 'bars';
  const visible = paired ? 5 : 7;
  return `<figure class="chart" tabindex="-1"><div class="chart-tag"><span class="eyebrow">归档统计</span><span>${origin(c)}</span></div>
    <h4>${esc(c.title)}</h4><p class="chart-desc">${esc(c.description)}</p>
    ${c.kind === 'table' ? dataTable(c) : `${stacked}${composition ? `<p class="epoch">份额分母：${chartValue(total, c.unit)}</p>` : ''}${seriesKey}
      <ul class="${listClass}">${c.rows.slice(0, visible).map(renderRow).join('')}</ul>
      ${c.rows.length > visible ? `<details class="more"><summary>其余 ${c.rows.length - visible} 项</summary><ul class="${listClass}">${c.rows.slice(visible).map((r, i) => renderRow(r, i + visible)).join('')}</ul></details>` : ''}`}
    <details class="chart-method"><summary>统计口径${c.kind === 'table' ? '' : '、精确值'}与来源字段</summary><p>${esc(c.note)}</p>${c.kind === 'table' ? '' : dataTable(c)}<code class="ref">${esc(c.source)}</code></details></figure>`;
}

function observationFigure(path, selected) {
  const {charts} = routeNodes.get(path);
  return `${charts.length > 1 ? `<nav class="lenses" aria-label="本节点的统计视角">${charts.map(id =>
    `<a href="${partLink(path, id)}" ${selected === id ? 'aria-current="true"' : ''}>${esc(research.charts[id].tab)}</a>`).join('')}</nav>` : ''}
    ${chartFigure(research.charts[selected])}`;
}

function eventLinks(refs) {
  return refs.map(ref => {
    const [layer, name] = ref.includes(':') ? ref.split(':') : ['extension', ref];
    return `<a class="api-link" href="#events/${layer}/${name}"><small>${layer === 'sdk' ? 'SDK' : 'Extension'}</small> <code>${esc(name)}</code></a>`;
  }).join('');
}

function relatedEvents(path) {
  const refs = Object.entries(research.events ?? {}).flatMap(([layer, definitions]) =>
    Object.keys(definitions).filter(name => definitions[name].node === path).map(name => `${layer}:${name}`));
  return refs.length ? `<details class="node-events"><summary>本节点的 API 事件</summary><div class="api-links">${eventLinks(refs)}</div></details>` : '';
}

function nodeDetail(path, chart) {
  const node = routeNodes.get(path);
  const [part] = path.split('/');
  const name = parts[part].name;
  return `<article class="node-detail" aria-labelledby="node-title">
    <header class="node-heading" id="node-heading" tabindex="-1">
      <div class="node-location"><span class="eyebrow">Core / ${name}</span>${evidenceBadge('Source Verified')}
        <a href="#implementation-steps" data-jump=".core-step[aria-current]">节点目录 ↑</a></div>
      <h3 id="node-title">${node.title}</h3></header>
    <p class="mechanism">${node.text}</p>
    ${node.observation ? `<p class="mechanism">${node.observation}</p>` : ''}
    ${stats(`core:${path}`, {empty: node.limit})}
    ${path === 'control/turn' ? stats('branch:tool-bypass', {heading: '跳过工具分支 · 相关归档', gap: '未保存完整分支决策；下方仅为归档响应。'}) : ''}
    ${path === 'context/loadout' ? stats('branch:continue', {heading: '续行分支 · 相关归档', gap: '父链只见前驱，不见实际继续、队列交付或 Run 边界。'}) : ''}
    <details class="intervention"><summary>Hooks &amp; Events <small>${node.hooks.length} 项 · 触发点与作用</small></summary>
      <dl>${node.hooks.map(([type, name, note, id]) => `<dt><small>${type}</small> <a href="${partLink(path, `hook/${id}`)}"><code>${name}</code> ↗</a></dt><dd>${note}</dd>`).join('')}</dl></details>
    ${relatedEvents(path)}
    <div class="source-links"><span class="eyebrow">Pi 1.7.0 源码</span>
      <ul>${node.sources.map(([symbol, url]) => `<li><a href="${url}" target="_blank" rel="noreferrer"><code>${symbol}</code> ↗</a></li>`).join('')}</ul></div>
    <p class="coverage-note"><strong>观测边界</strong> ${node.limit}</p>
    ${chart ? `<section class="chart-shell" aria-label="本节点的归档观测">${observationFigure(path, chart)}</section>` : ''}
    ${node.links ? `<ul class="flow-links" aria-label="关联的执行路径">${node.links.map(([to, label]) =>
      `<li><a href="${partLink(to)}"><span aria-hidden="true">↳</span> ${label}</a></li>`).join('')}</ul>` : ''}
    ${researchNotes(path)}
    ${readNext(path)}
    <div class="reading-jumps"><a href="#implementation-steps" data-jump=".core-step[aria-current]">↑ 实现节点</a>
      <a href="#abstract-title" data-jump="${path === 'control/session' ? '.session-link[aria-current]' : '.abstract-link[aria-current]'}">↑ Abstract Pipeline</a></div>
  </article>`;
}

function itemDetail(path, kind, item) {
  const op = kind === 'operation' ? research.operations[item] : undefined;
  const hook = !op && routeNodes.get(path).hooks.find(row => row[3] === item);
  const definition = op ?? research.hooks?.[item];
  const title = op ? esc(op.title) : `<code>${esc(hook[1])}</code>`;
  return `<article class="node-detail inset-detail" aria-labelledby="item-title">
    <header class="node-heading" id="item-heading" tabindex="-1"><a class="detail-back" href="${partLink(path)}">← 返回 ${routeNodes.get(path).title}</a>
      <div class="node-location"><span class="eyebrow">${op ? 'Session 操作' : esc(hook[0])}</span>${evidenceBadge('Source Verified')}</div>
      <h3 id="item-title">${title}</h3></header>
    <p class="mechanism">${esc(op ? op.text : hook[2])}</p>
    ${definition?.measure ? `<p class="mechanism"><strong>应统计：</strong>${esc(definition.measure)}</p>` : ''}
    ${stats(`${kind}:${item}`, {gap: definition?.gap, heading: op ? '操作次数与相关归档' : '触发统计', open: true})}
    ${definition?.collect ? `<p class="coverage-note"><strong>建议采集</strong> ${esc(definition.collect)}</p>` : ''}
    ${definition?.events?.length ? `<div class="api-links" aria-label="对应 API">${eventLinks(definition.events)}</div>` : ''}
    <div class="reading-jumps"><a href="#implementation-steps" data-jump=".inset-row[aria-current]">↑ 返回选中的插入行</a></div>
  </article>`;
}

function eventSwitch(active) {
  return `<nav class="event-switch" aria-label="Pi 事件 API">${Object.entries(eventNames).map(([id, label]) =>
    `<a href="#events/${id}" ${active === id ? 'aria-current="page"' : ''}>${label} <span aria-hidden="true">↗</span></a>`).join('')}</nav>`;
}

function pipelinePage(part, path, chart, kind, item) {
  const session = path === 'control/session';
  const p = parts[part];
  return hero('FIELD GUIDE / HARNESS RESEARCH', 'Harness Explorer', '一次决策如何装配、执行，又如何决定下一步？沿流程读机制，到节点查证据。', scope()) +
    `<div class="explorer">${abstractPipeline(part, path)}
    <section class="implementation" aria-labelledby="part-title">
      <header class="part-heading" id="part-heading" tabindex="-1">
        <div class="part-overline"><span class="eyebrow">CONCRETE PIPELINE / PI 1.7.0</span>${eventSwitch()}</div>
        <h2 id="part-title">${session ? 'Session 生命周期' : p.zh}</h2>
        <dl class="handoff"><div><dt>输入</dt><dd>${session ? '会话操作或待追加条目' : p.input}</dd></div><div><dt>输出</dt><dd>${session ? '活动实例、投影与分支归档' : p.output}</dd></div></dl>
        ${stats(`pipeline:${session ? 'session' : part}`, {heading: '本环节统计口径'})}
      </header>
      ${packageGuide()}
      <div class="implementation-grid">${implementationSteps(part, path, item)}${item ? itemDetail(path, kind, item) : nodeDetail(path, chart)}</div>
    </section></div>`;
}

function finding(key) {
  const f = research.facts;
  switch (key) {
    case 'repeat': {
      const rows = research.charts['context-repeat'].rows;
      return `含重复 ToolResult 的归档前缀占 <strong>${chartValue(rows[0].value, '%')}</strong>（${esc(rows[0].detail)}）；重复后件仅占回执体积代理的 <strong>${chartValue(rows[1].value, '%')}</strong>（${esc(rows[1].detail)}）。${evidenceBadge('Program Reconstructed')}`;
    }
    case 'context': return `<strong>${fmt(f.compactionDecreased)} / ${fmt(f.compactionPairs)}</strong> 对压缩样本的正文代理变小；在 ${fmt(f.compactions)} 条 compaction 记录中，<strong>${fmt(f.compactionLatestUserBeforeCut)}</strong> 条最近的 user 原文在切点之前。 ${evidenceBadge('Program Reconstructed')}`;
    case 'recovery': return `<strong>${fmt(f.zeroTokenFailedAssistants)} / ${fmt(f.failedAssistants)}</strong> 条 error 或 aborted 记录报告零用量。另有 <strong>${fmt(f.omittedErrorEdits)}</strong> 条编辑将错误消息从后续 Context 中排除。 ${evidenceBadge('Session Observed')}`;
    case 'batch': return `仅在 <strong>${fmt(research.scope.sidecars)}</strong> 份局部 Events 中对照：<strong>${fmt(f.eventOrderDiffers)} / ${fmt(f.eventCoveredMulticallBatches)}</strong> 个完整的多调用批次中，end 事件与 Session 写入结果的顺序不同。 ${evidenceBadge('Program Reconstructed')}`;
    case 'codemode': {
      const [display, runtime] = research.charts['code-snapshots'].rows;
      return `展示列表保存 <strong>${fmt(display.value)}</strong> 项，runtime 列表保存 <strong>${fmt(runtime.value)}</strong> 项。两份列表不能相加成执行次数。 ${evidenceBadge('Session Observed')}`;
    }
  }
}
const chips = paths => paths.map(path => `<a class="chip" href="${partLink(path)}">${routeNodes.get(path).title} ↗</a>`).join('');

function issueIndex(filter) {
  const entries = Object.entries(issues).filter(([, d]) => !filter || d.nodes.some(path => path.startsWith(filter + '/')));
  return hero('RESEARCH INDEX　/　问题索引', 'Research Issues', '从一个可核对的现象出发，区分已经看见的事实与仍待解释的问题。') +
    `<div class="filters"><span>关联环节</span><nav aria-label="按环节筛选问题">${[['', '全部'], ...Object.entries(parts).map(([id, p]) => [id, p.zh])].map(([id, label]) => `<a href="#issues${id ? '/' + id : ''}" ${id === filter ? 'aria-current="true"' : ''}>${label}</a>`).join('')}</nav></div>
    <span class="eyebrow result-count">${entries.length} 个待答问题</span><div class="issue-index">${entries.map(([id, d]) => `<article><div class="issue-id">ISSUE <b>${d.n}</b></div><div><span class="topic">${d.tag}</span><h2><a href="#issue/${id}">${d.title}</a></h2><p>${finding(id)}</p><div class="chips">${chips(d.nodes)}</div></div><a class="round-link" aria-label="打开问题 ${d.n}" href="#issue/${id}">↗</a></article>`).join('')}</div>`;
}

function orderExample() {
  return `<figure class="order-example"><figcaption>四个调用的两种行序 <small>同一批次，按各自记录从左到右读</small></figcaption>${[['end 事件', 'CDAB'], ['Session 结果', 'ABCD']].map(([label, order]) => `<div><span>${label}</span>${[...order].map(letter => `<b class="slot-${letter}">${letter}</b>`).join('')}</div>`).join('')}</figure>`;
}

function issuePage(id) {
  const d = issues[id];
  return `<a class="breadcrumb" href="#issues">← 全部研究问题</a><article class="issue-detail"><div class="kicker"><i></i>RESEARCH ISSUE　/　${d.n}</div><h1 tabindex="-1">${d.title}</h1><div class="chips">${chips(d.nodes)}</div>
    <div class="issue-columns"><div><section class="observation"><span class="eyebrow">观察 / ${d.tag}</span><p>${finding(id)}</p><a href="${partLink(chartNodes.get(d.chart), d.chart)}">回到实现节点与观测 →</a></section>
    <section class="issue-text"><h2>为什么值得追问</h2><p>${d.question}</p><h2>仍缺什么证据</h2><p>${d.limit}</p></section></div>
    <section class="evidence"><h2 class="rail-title"><span class="index-tick"></span>证据坐标 <small>EVIDENCE</small></h2>${d.cases.map(([uuid, loc, note, lines]) => `<div class="case"><b>${loc}</b><code>${uuid}</code><p>${note}</p>
      ${lines ? `<details><summary>本例回查命令（仅元数据）</summary>
        <code class="locate">python3 benchmark/scripts/session_census.py --locate ${uuid} --lines ${lines}</code></details>` : ''}
      </div>`).join('')}${id === 'batch' ? orderExample() : ''}
    <details><summary>统计字段与仓库出处</summary><p>统计字段：</p><code class="ref">${d.fields}</code><p>原研究：</p>${['issues/README.md#' + id, ...d.references].map(path => `<code class="ref">benchmark/${path}</code>`).join('')}<p>在 anton 仓库根运行各案例的定位命令（行号从 1 起），不打印正文。</p></details></section></div></article>`;
}

function eventsPage(layer, name) {
  const entries = research.events?.[layer] ?? {};
  const groups = Map.groupBy(Object.entries(entries), ([, event]) => event.group);
  const definition = entries[name];
  const peer = layer === 'extension' ? 'sdk' : 'extension';
  const api = layer === 'extension'
    ? 'pi.on(...) 订阅 Coding Agent 的扩展边界；有些 handler 可介入，普通通知不解释返回值。'
    : 'AgentSession.subscribe(...) 观察 Core 转发及宿主状态；不等待 listener 返回的 Promise，也没有返回决策协议；同步抛错仍可中断分发。JSON / RPC 的增量视图可裁剪。';
  const section = [...groups].map(([group, items]) => `<section class="event-group"><h2>${esc(group)}</h2><ul>${items.map(([id, event]) =>
    `<li><a href="#events/${layer}/${id}" ${name === id ? 'aria-current="location"' : ''}><code>${esc(id)}</code>${evidenceBadge(event.runtimeEvidence, true)}</a></li>`).join('')}</ul></section>`).join('');
  const detail = definition ? `<article class="event-detail" aria-labelledby="event-title">
    <header class="node-heading" id="event-heading" tabindex="-1"><div class="node-location"><span class="eyebrow">${eventNames[layer]} / ${esc(definition.group)}</span>${evidenceBadge(definition.evidence)}</div>
      <h2 id="event-title"><code>${esc(name)}</code></h2></header>
    <dl class="event-contract"><div><dt>实际触发</dt><dd>${esc(definition.trigger)}</dd></div><div><dt>是否介入</dt><dd>${esc(definition.effect)}</dd></div><div><dt>事件字段</dt><dd>${esc(definition.payload)}</dd></div></dl>
    ${stats(`event:${layer}/${name}`, {heading: '触发统计与关联证据', open: true, gap: `此 API 触发次数／覆盖不可重建。${definition.gap}`})}
    <p class="coverage-note"><strong>建议采集</strong> ${esc(definition.collect)}</p>
    <div class="api-links"><a class="api-link" href="${esc(definition.source)}" target="_blank" rel="noreferrer">触发源码 ↗</a>
      <a class="api-link" href="${partLink(definition.node)}">对应执行节点 ↗</a>
      ${research.events?.[peer]?.[name] ? `<a class="api-link" href="#events/${peer}/${name}">同名但不同层：${eventNames[peer]} ↗</a>` : ''}
      <a class="api-link" href="#events/${layer}">返回本 API 事件目录 ↑</a></div></article>` : '';
  const contract = layer === 'extension' ? 'coding-agent/docs/extensions.md#events' : 'coding-agent/src/core/agent-session.ts#L202-L254';
  return hero('PI 1.7.0 / API BOUNDARIES', eventNames[layer], api) +
    `<div class="event-toolbar"><a class="detail-back" href="${lastPipeline}">← 返回执行回路</a>${eventSwitch(layer)}</div>
    <p class="event-intro">${fmt(Object.keys(entries).length)} 项源码契约（非触发次数） · ${evidenceBadge('Source Verified')} <a class="api-link" href="${piSource}${contract}" target="_blank" rel="noreferrer">官方 API ↗</a><br>同名事件不共享计数；相关 Session 条目和第三方 sidecar 不代替指定 API 的真实派发。</p>
    ${detail}<div class="event-groups">${section}</div>`;
}

function sourcesPage() {
  const s = research.scope;
  return hero('EVIDENCE GUIDE　/　观测指南', '数据口径', '同一个执行环节可以留下不同记录。先分清证据来自哪一层，再解读数字。') +
    `<section class="source-intro"><span class="eyebrow">归档范围</span><p><b>${fmt(s.sessions)}</b> 份 v3 Session，<b>${fmt(s.assistants)}</b> 条 assistant 记录，以及 <b>${fmt(s.sidecars)}</b> 份第三方 Events 文件。全树物理条目各计一次；上下文按锚点父链重建。v3 是文件格式，Pi 1.7.0 是机制参照，不是所有样本的运行版本。</p></section>
    <p class="epoch">${dataVersion(research.observability)}</p>
    <div class="source-grid">${[
      ['Source Verified', '源码确认机制与契约，不证明历史触发过。'],
      ['Session Observed', '消息块、stopReason、ToolResult、自报 usage 与耗时直接来自物理条目。缺失与报告为零不同。'],
      ['Program Reconstructed', '沿 parentId 选分支、按锚重建、确定性配对或按事件行序统计，不是线上请求或 token。'],
      ['Event Observed', '仅指第三方 sidecar 中确有记录的行和字段。无法核实 API 发射层，不外推全库。'],
      ['LLM Inferred', '模型推断不是实际观测。本 Explorer 不发布由模型估计的次数、体积或成功率。'],
      ['Unobserved', '没有可验证的运行证据，不计为零。典型缺口：真实发送、重试尝试、完整的 Run / Turn / settled。'],
    ].map(([tag, desc]) => `<section><h2>${evidenceBadge(tag)}</h2><p>${desc}</p></section>`).join('')}</div>
    <section class="source-files"><h2>研究产物与复跑</h2><p>图表口径可在每张图下展开。以下是仓库内的出处；浏览器只接收经过筛选的聚合值与已审阅的案例坐标。</p><dl>${[
      ['benchmark/analysis/harness-stats.json', 'harness_stats.py · 归档前缀、压缩、响应、工具与父链转移'],
      ['benchmark/analysis/census.json', 'session_census.py · 物理条目、编辑、切点与字段覆盖'],
      ['benchmark/analysis/event-join.json', 'event_join.py · 小样本事件与 Session 调用配对'],
      ['benchmark/analysis/tool-stats.json', 'tool_study.py · 归档 Call/Result 父链配对与同参可比后件'],
      ['benchmark/observations/pi-observability.md', 'Anton 验收：观测矩阵、档案缺口与运行时采集建议'],
      ['benchmark/analysis/harness-pipeline.md', 'Pi 1.7.0 的机制、接口与源码定位'],
      ['benchmark/analysis/pi-harness-hooks-events.md', 'Hook、Event、SDK、Session Entry 的源码与时序对照'],
      ['benchmark/observations/codemode-audit.md', 'Code Mode 字段覆盖、历史版本线索与真实反例'],
      ['benchmark/issues/README.md', '五个 Harness 问题；前三轮 Task 问题留在原研究归档'],
    ].map(([path, desc]) => `<div><dt><code>${path}</code></dt><dd>${desc}</dd></div>`).join('')}</dl><p>复跑入口：<code>benchmark/analysis/README.md</code>。更新统计后在仓库根运行 <code>python3 web/export_data.py</code>，然后刷新浏览器。</p><a class="text-link" href="research.json">查看本页使用的聚合 JSON ↗</a></section>`;
}

function resolveRoute(hash) {
  const [view, id, node, chart, ...extra] = (hash.slice(1) || 'pipeline/context').split('/');
  const part = Object.hasOwn(aliases, id) ? aliases[id] : id;
  const path = `${part}/${node}`;
  if (view === 'pipeline' && extra.length === 1 && routeNodes.has(path)) {
    const [item] = extra;
    if ((chart === 'hook' && routeNodes.get(path).hooks.some(row => row[3] === item)) ||
        (chart === 'operation' && path === 'control/session' && Object.hasOwn(research.operations ?? {}, item))) {
      return {view, part, path, kind: chart, item, nodeSelected: true};
    }
  }
  if (view === 'events' && !chart && !extra.length && (id == null || Object.hasOwn(eventNames, id))) {
    const layer = id ?? 'extension';
    if (!node || Object.hasOwn(research.events?.[layer] ?? {}, node)) return {view, layer, name: node};
  }
  if (!extra.length && view === 'pipeline' && (!part || Object.hasOwn(parts, part))) {
    // 旧图表深链接跟随机制迁移，不保留重复页面。
    const oldPath = chartNodes.get(node);
    const legacyChart = !chart && oldPath && (oldPath.startsWith(part + '/') ||
      (part === 'context' && node === 'context-compaction'));
    const active = part || 'context';
    const defaultNode = id === 'response' ? 'commit' : Object.keys(parts[active].nodes)[0];
    const path = legacyChart ? oldPath : `${active}/${node || defaultNode}`;
    const selected = legacyChart ? node : chart || undefined;
    const detail = routeNodes.get(path);
    if (detail && (!selected || detail.charts?.includes(selected))) {
      return {view, part: path.split('/')[0], path, chart: selected, nodeSelected: Boolean(node || id === 'response')};
    }
  } else if (!extra.length && !node && !chart && view === 'issues' && (!part || Object.hasOwn(parts, part))) {
    return {view, filter: part || ''};
  } else if (!extra.length && !node && !chart && view === 'issue' && Object.hasOwn(issues, id)) {
    return {view, id};
  } else if (!id && !node && !chart && !extra.length && view === 'sources') {
    return {view};
  }
  return {view: 'missing'};
}

function focusReading(selector, block = 'nearest') {
  const el = main.querySelector(selector);
  el.focus({preventScroll: true});
  el.scrollIntoView({block});
}

function render() {
  const route = resolveRoute(location.hash);
  const {view, part, path, chart, kind, item} = route;
  if (view === 'pipeline') {
    const selected = chart ?? routeNodes.get(path).charts?.[0];
    lastPipeline = partLink(route.nodeSelected ? path : part, item ? `${kind}/${item}` : chart);
    const sameStage = previous?.part === part && (previous.path === 'control/session') === (path === 'control/session');
    if (previous?.path === path && !previous.item && !item && previous.chart !== chart) {
      // 在同一节点切图时保留 Hooks 等已展开的研究内容。
      const shell = main.querySelector('.chart-shell');
      shell.innerHTML = observationFigure(path, selected);
      focusReading(shell.querySelector('.lenses') ? '.lenses [aria-current]' : '.chart');
    } else {
      if (sameStage && (previous.path !== path || previous.item || item)) {
        main.querySelector('.node-detail').outerHTML = item ? itemDetail(path, kind, item) : nodeDetail(path, selected);
        main.querySelector('.implementation-steps').outerHTML = implementationSteps(part, path, item);
      } else {
        main.innerHTML = pipelinePage(part, path, selected, kind, item);
      }
      if (item) focusReading('#item-heading', 'start');
      else if (chart) focusReading('.chart', 'start');
      else if (route.nodeSelected) {
        focusReading('#node-heading', previous && matchMedia('(min-width: 1081px)').matches ? 'nearest' : 'start');
      } else if (previous) focusReading('#part-heading');
    }
    document.title = `${path === 'control/session' ? 'Session Lifecycle' : parts[part].name} · Harness Explorer`;
  } else {
    if (view === 'issues') {
      main.innerHTML = issueIndex(route.filter);
      document.title = 'Research Issues · Harness Explorer';
    } else if (view === 'issue') {
      main.innerHTML = issuePage(route.id);
      document.title = `Issue ${issues[route.id].n} · Harness Explorer`;
    } else if (view === 'events') {
      main.innerHTML = eventsPage(route.layer, route.name);
      document.title = `${route.name ? route.name + ' · ' : ''}${eventNames[route.layer]} · Harness Explorer`;
    } else if (view === 'sources') {
      main.innerHTML = sourcesPage();
      document.title = '数据口径 · Harness Explorer';
    } else {
      main.innerHTML = '<h1 tabindex="-1">未找到这个研究视图</h1><p><a href="#pipeline/context">返回执行回路 →</a></p>';
      document.title = '未找到视图 · Harness Explorer';
    }
    if (view === 'events' && route.name) focusReading('#event-heading', 'start');
    else if (view === 'issues' && previous?.view === 'issues') focusReading('.filters [aria-current]');
    else if (previous) {
      main.querySelector('h1').focus({preventScroll: true});
      window.scrollTo(0, 0);
    }
  }
  for (const a of document.querySelectorAll('.mast nav a')) {
    const primaryView = {issue: 'issues', events: 'pipeline'}[view] ?? view;
    if (a.dataset.view === primaryView) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
    if (a.dataset.view === 'pipeline') a.href = lastPipeline;
  }
  previous = route;
}

main.addEventListener('click', event => {
  const link = event.target.closest('a');
  if (!link || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  if (link.dataset.jump) {
    event.preventDefault();
    focusReading(link.dataset.jump, 'center');
  } else if (link.matches('.abstract-link, .session-link') && link.hash === (location.hash || partLink('context'))) {
    event.preventDefault();
    focusReading('#part-heading', 'start');
  } else if (link.matches('.implementation-steps a[aria-current]') && link.hash === location.hash) {
    event.preventDefault();
    focusReading(link.matches('.inset-row') ? '#item-heading' : '#node-heading', 'start');
  }
});

document.querySelector('#skip').addEventListener('click', event => {
  event.preventDefault();
  main.focus();
});
try {
  const response = await fetch('research.json', {cache: 'no-cache'});
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  research = await response.json();
  render();
  window.addEventListener('hashchange', render);
} catch (error) {
  console.error(error);
  main.innerHTML = '<h1>未能加载研究数据</h1><p>请从本机 HTTP 服务访问。若已启动服务，请重新运行 <code>python3 web/export_data.py</code> 后刷新。</p>';
}
