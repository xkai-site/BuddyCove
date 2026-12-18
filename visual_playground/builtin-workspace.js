'use strict';

async function workspaceRequest(url, options) {
  let response;
  try {
    response = await fetch(url, options);
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new Error('无法连接本机服务，请检查 Visual Playground 是否正在运行。');
  }
  if (!response.ok) {
    const message = response.headers.get('content-type')?.includes('application/json')
      ? (await response.json()).error : null;
    throw new Error(message || `本机服务请求失败（${response.status}）。`);
  }
  return response;
}

function connectBuiltinWorkspace(showWorkspace, reportError) {
  const button = document.getElementById('open-builtin');
  let pending;
  // 双击 HTML 或普通静态预览仍可独立导入文件，不扫描本地会话。
  if (location.hostname === '127.0.0.1' || location.hostname === 'localhost') {
    fetch('api/status').then(async response => {
      if (response.ok && (await response.json()).connected) button.hidden = false;
    }).catch(() => { /* 静态预览没有工作区服务。 */ });
  }

  button.addEventListener('click', async () => {
    button.disabled = true;
    pending = new AbortController();
    try {
      const response = await workspaceRequest('api/workspace', { signal: pending.signal });
      const projects = await response.json();
      if (!projects.length) throw new Error('data/sessions 下没有包含 .jsonl 的项目。');
      for (const project of projects) {
        project.builtin = true;
        for (const file of project.files) {
          const query = new URLSearchParams({ project: project.name, file: file.name });
          file.text = async () => (await workspaceRequest(`api/session?${query}`)).text();
        }
      }
      showWorkspace('data/sessions', projects);
    } catch (error) {
      if (error.name !== 'AbortError') reportError(`无法打开 data/sessions：${error.message}`);
    } finally {
      pending = null;
      button.disabled = false;
    }
  });
  return () => pending?.abort();
}

function createNoteEditor() {
  const open = document.getElementById('open-note');
  const dialog = document.getElementById('note-dialog');
  const input = document.getElementById('note-text');
  const status = document.getElementById('note-status');
  const save = document.getElementById('save-note');
  const cancel = document.getElementById('cancel-note');
  let session;
  let editing;
  let previous;

  const changed = () => input.value !== previous.replace(/\r\n?/g, '\n');
  function close() {
    if (cancel.disabled || (changed() && !confirm('放弃未保存的笔记？'))) return;
    dialog.close();
  }

  open.addEventListener('click', async () => {
    // 在弹窗打开期间固定目标，不能让后台完成的 Session 切换改变保存位置。
    const target = { ...session };
    editing = target;
    document.getElementById('note-session').textContent = target.name;
    input.value = '';
    previous = '';
    input.readOnly = true;
    save.disabled = true;
    status.textContent = '正在读取…';
    dialog.showModal();
    try {
      const response = await workspaceRequest(target.url);
      const { text } = await response.json();
      if (editing !== target) return;
      input.value = text;
      previous = text;
      input.readOnly = false;
      status.textContent = '';
    } catch (error) {
      if (editing === target) status.textContent = error.message;
    }
  });
  input.addEventListener('input', () => {
    save.disabled = !changed();
    status.textContent = !input.value.trim() && previous ? '保存后将删除这条笔记。' : '';
  });
  save.addEventListener('click', async () => {
    input.readOnly = true;
    save.disabled = true;
    cancel.disabled = true;
    status.textContent = '正在保存…';
    try {
      await workspaceRequest(editing.url, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ previous, text: input.value }),
      });
      dialog.close();
    } catch (error) {
      status.textContent = error.message;
      save.disabled = false;
    } finally {
      input.readOnly = false;
      cancel.disabled = false;
    }
  });
  cancel.addEventListener('click', close);
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    close();
  });
  dialog.addEventListener('close', () => {
    editing = null;
    input.value = '';
  });
  window.addEventListener('beforeunload', event => {
    if (dialog.open && changed()) event.preventDefault();
  });

  return {
    setSession(project, file, id) {
      open.hidden = !project;
      if (!project) return;
      open.disabled = typeof id !== 'string' || !id;
      open.title = open.disabled ? '会话头缺少 Session ID' : '';
      session = { name: `${project}/${file}`, url: `api/note?${new URLSearchParams({ project, id })}` };
    },
  };
}
