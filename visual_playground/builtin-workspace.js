'use strict';

async function workspaceRequest(url, options) {
  let response;
  try {
    response = await fetch(url, options);
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new Error('无法连接 Visual Playground，请检查服务和端口转发。');
  }
  if (!response.ok) {
    const message = response.headers.get('content-type')?.includes('application/json')
      ? (await response.json()).error : null;
    throw new Error(message || `工作区服务请求失败（${response.status}）。`);
  }
  return response;
}

function connectBuiltinWorkspace(onOpen) {
  const button = document.getElementById('open-builtin');
  // 双击 HTML 或普通静态预览仍可独立导入文件，不扫描本地会话。
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname)) return;
  fetch('api/status').then(async response => {
    if (response.ok && (await response.json()).connected) button.hidden = false;
  }).catch(() => { /* 静态预览没有工作区服务。 */ });
  button.addEventListener('click', onOpen);
}

async function readBuiltinWorkspace(signal) {
  const response = await workspaceRequest('api/workspace', { signal });
  const projects = await response.json();
  if (!projects.length) throw new Error('data/sessions 下没有包含 .jsonl 的项目。');
  for (const project of projects) {
    project.builtin = true;
    project.reviews = new Map(Object.entries(project.reviews ?? {}));
  }
  return projects;
}

async function builtinSessionBody(project, file, signal) {
  const query = new URLSearchParams({ project: project.name, file: file.name });
  const response = await workspaceRequest(`api/session?${query}`, { signal });
  return response.body;
}

async function loadReviewIds(project, signal) {
  const query = new URLSearchParams({ project: project.name });
  const response = await workspaceRequest(`api/session-ids?${query}`, { signal });
  const ids = await response.json();
  for (const file of project.files) file.id ??= ids[file.name];
  project.indexed = true;
}

function createNoteEditor(onReview) {
  const editor = document.getElementById('note-editor');
  const input = document.getElementById('note-text');
  const status = document.getElementById('note-status');
  const save = document.getElementById('save-note');
  const reset = document.getElementById('reset-note');
  // 切换时保留未提交的内容和原版本，避免丢失草稿或写到另一条会话。
  const drafts = new Map();
  let current;

  function changed() {
    if (!current.text.trim()) return Boolean(current.previous);
    return current.text !== (current.previous ?? '').replace(/\r\n?/g, '\n');
  }

  function render() {
    const { text, previous, saving, error } = current;
    const hasText = Boolean(text.trim());
    const dirty = changed();
    const ready = previous !== undefined && !saving;
    input.readOnly = !ready;
    save.textContent = hasText ? (dirty ? '保存' : '已保存') : '已阅';
    save.disabled = !ready || (hasText ? !dirty : previous === '');
    reset.hidden = saving || (!error && !dirty);
    reset.textContent = error ? '重新读取' : '撤销';
    if (error) status.textContent = error;
    else if (saving) status.textContent = '正在保存…';
    else if (!ready) status.textContent = '正在读取…';
    else if (!hasText && previous) status.textContent = '提交后仅保留已阅标记。';
    else status.textContent = dirty ? '未保存' : '';
  }

  async function setSession(project, id) {
    editor.hidden = !project;
    current = null;
    if (!project) return;
    if (typeof id !== 'string' || !id) {
      input.value = '';
      current = { text: '', error: '会话头缺少 Session ID' };
      render();
      reset.hidden = true;
      return;
    }
    const url = `api/note?${new URLSearchParams({ project, id })}`;
    const target = drafts.get(url) ?? { project, id, url, text: '' };
    current = target;
    input.value = target.text;
    render();
    if (drafts.has(url)) return;
    try {
      const response = await workspaceRequest(url);
      const { text, reviewed } = await response.json();
      if (current !== target) return;
      target.previous = reviewed ? text : null;
      input.value = text;
      target.text = input.value;
      onReview(project, id, target.previous);
    } catch (error) {
      if (current !== target) return;
      target.error = error.message;
    }
    render();
  }

  input.addEventListener('input', () => {
    current.text = input.value;
    if (changed()) drafts.set(current.url, current);
    else drafts.delete(current.url);
    render();
  });
  reset.addEventListener('click', () => {
    drafts.delete(current.url);
    setSession(current.project, current.id);
  });
  save.addEventListener('click', async () => {
    const target = current;
    const { url, previous } = target;
    const text = target.text.trim() ? target.text : '';
    target.saving = true;
    target.error = '';
    drafts.set(url, target);
    render();
    try {
      await workspaceRequest(url, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ previous: previous ?? '', previousReviewed: previous !== null, text }),
      });
      target.previous = text;
      target.text = text;
      drafts.delete(url);
      onReview(target.project, target.id, text);
    } catch (error) {
      target.error = error.message;
    } finally {
      target.saving = false;
      if (current === target) {
        input.value = target.text;
        render();
      }
    }
  });
  window.addEventListener('beforeunload', event => {
    if (drafts.size) event.preventDefault();
  });

  return { setSession };
}
