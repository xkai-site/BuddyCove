const number = new Intl.NumberFormat('zh-CN', {maximumFractionDigits: 2});
export const fmt = n => n == null ? '未测' : number.format(n);
export const esc = text => String(text).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));

export function chartValue(value, unit) {
  if (value == null) return '未测';
  if (unit === '%' && value > 0 && value < 0.01) return '&lt;0.01%';
  if (unit === 'B') {
    for (const [size, label] of [[1e9, 'GB'], [1e6, 'MB'], [1e3, 'kB']]) {
      if (Math.abs(value) >= size) return `${fmt(value / size)} ${label}`;
    }
  }
  if (unit === 'ms' && value >= 1000) return `${fmt(value / 1000)} s`;
  return `${fmt(value)}${unit === '%' ? '%' : ' ' + esc(unit)}`;
}

const evidenceStyle = {
  'Source Verified': ['Source', 'source'],
  'Session Observed': ['Session', 'session'],
  'Event Observed': ['Event', 'event'],
  'Program Reconstructed': ['Program', 'program'],
  'LLM Inferred': ['LLM', 'inferred'],
  Unobserved: ['Unobserved', 'unknown'],
};

export function evidenceBadge(evidence, compact = false) {
  const [short, style] = evidenceStyle[evidence];
  return `<span class="proof proof-${style}"${compact ? ` title="${evidence}"` : ''}>${compact && short !== evidence ? `${short}<span class="sr-only"> · ${evidence}</span>` : evidence}</span>`;
}

const unavailable = '此样本没有对应观测；不以相关条目代替。';

function metrics(data, entity) {
  return (data?.entities?.[entity] ?? []).map(key => data.metrics?.[key]).filter(Boolean);
}

function metricValue(m) {
  if (m.value == null) return '';
  if (m.ratio) return `${fmt(m.value)} / ${fmt(m.denominator.value)}`;
  return chartValue(m.value, m.unit);
}

export function statPreview(data, entity, {gap = false} = {}) {
  const [metric] = metrics(data, entity);
  if (!metric || gap) return `<span class="stats-preview">${evidenceBadge('Unobserved', true)}</span>`;
  return `<span class="stats-preview">${esc(metric.label)}${metric.value == null ? '' : ` <b>${metricValue(metric)}</b>`} ${evidenceBadge(metric.evidence, true)}</span>`;
}

export function dataVersion(data) {
  const scope = data?.scope;
  return scope ? `<span>条目时间（UTC） <time datetime="${esc(scope.entryDates[0])}">${esc(scope.entryDates[0].slice(0, 10))}</time> – <time datetime="${esc(scope.entryDates[1])}">${esc(scope.entryDates[1].slice(0, 10))}</time></span> · <span>归档 SHA-256 <code title="${esc(scope.fingerprint)}">${esc(scope.fingerprint.slice(0, 12))}</code></span>` : '未加载统计版本';
}

export function statDetail(data, entity, {gap, empty = unavailable, heading = '统计口径', open = false} = {}) {
  const sample = metrics(data, entity);
  return `<details class="stat-detail"${open ? ' open' : ''}><summary>${heading}</summary>
    ${gap || !sample.length ? `<p class="stat-gap">${evidenceBadge('Unobserved')} ${esc(gap ?? empty)}</p>` : ''}
    ${sample.length ? `<dl class="metric-list">${sample.map(m => `<div><dt>${esc(m.label)}${m.value == null ? '' : ` <b>${metricValue(m)}</b>`} ${evidenceBadge(m.evidence)}</dt>
      <dd><span>单位：${esc(m.unit)} · 分母 / 样本：${fmt(m.denominator.value)} ${esc(m.denominator.unit)}</span><span>范围：${esc(m.coverage)}</span>
      <span>算法：${esc(m.derivation)}</span><span>限制：${esc(m.limitation)}</span><code>${esc(m.source)}</code></dd></div>`).join('')}</dl>
      <p class="epoch">${dataVersion(data)}</p>` : ''}</details>`;
}
