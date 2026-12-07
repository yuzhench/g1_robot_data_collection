'use strict';
// Progress board for g1_robot_data_collection.
// Data: docs/tasks.json in the repository. Read through the GitHub API (falls back to the copy served with the page);
// edits are kept in this browser (localStorage) until "Publish" writes them back with the visitor's GitHub token.

const OWNER = 'yuzhench', REPO = 'g1_robot_data_collection', BRANCH = 'main', PATH = 'docs/tasks.json';
const API = `https://api.github.com/repos/${OWNER}/${REPO}/contents/${PATH}`;
const DRAFT_KEY = 'g1dc:draft:v1', NAME_KEY = 'g1dc:name';
const STATUS = [['todo', 'Not started'], ['doing', 'In progress'], ['blocked', 'Blocked'], ['done', 'Done']];
const STATUS_LABEL = Object.fromEntries(STATUS);
const { merge, changedSteps, clone, same } = TaskMerge;

let base = null;      // the version this page started from (as on GitHub)
let doc = null;       // base + this browser's edits
let token = '';       // kept in memory only
let sourceNote = '';
let openIds = null;   // expanded steps
let editing = null;   // step being edited in the dialog ({step, isNew})

// ---------- small helpers ----------
const $ = (s) => document.querySelector(s);
function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'value') el.value = v;
    else if (k === 'checked' || k === 'selected') el[k] = !!v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false || kid === '') continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function inline(s) {
  return esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
}
function md(s) {
  return (s || '').trim().split(/\n\s*\n/).map((block) => {
    const lines = block.split('\n');
    if (lines.every((l) => /^\s*-\s+/.test(l))) return '<ul>' + lines.map((l) => '<li>' + inline(l.replace(/^\s*-\s+/, '')) + '</li>').join('') + '</ul>';
    return '<p>' + lines.map(inline).join('<br>') + '</p>';
  }).join('');
}
function today() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
const uid = () => Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
const myName = () => ($('#me').value || '').trim();
const b64dec = (s) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, '')), (c) => c.charCodeAt(0)));
function b64enc(s) {
  const b = new TextEncoder().encode(s); let bin = '';
  for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(bin);
}

// two clicks to delete: the first arms the button for three seconds
function deleteButton(onConfirm) {
  const b = h('button', { class: 'x', type: 'button', title: 'Delete' }, '×');
  let armed = null;
  b.addEventListener('click', () => {
    if (armed) { clearTimeout(armed); onConfirm(); return; }
    b.textContent = 'Click again to delete'; b.classList.add('armed');
    armed = setTimeout(() => { armed = null; b.textContent = '×'; b.classList.remove('armed'); }, 3000);
  });
  return b;
}

function notice(text, kind = 'info') {
  const n = $('#notice');
  n.className = 'notice ' + kind; n.hidden = false;
  n.replaceChildren(h('span', {}, text), h('button', { class: 'x', type: 'button', onclick: () => { n.hidden = true; } }, '×'));
}
function setBusy(on) { for (const b of document.querySelectorAll('.tools button')) b.disabled = on; }

// ---------- GitHub ----------
function headers(t) {
  const hd = { Accept: 'application/vnd.github+json' };
  if (t) hd.Authorization = 'Bearer ' + t;
  return hd;
}
async function fetchRemote() {
  const r = await fetch(API + '?ref=' + BRANCH + '&t=' + Date.now(), { headers: headers(token), cache: 'no-store' });
  if (!r.ok) throw Error('GitHub returned ' + r.status);
  const j = await r.json();
  let content = j.content;
  if (!content) { // files over 1 MB come without content
    const raw = await fetch(j.git_url, { headers: headers(token) });
    content = (await raw.json()).content;
  }
  return { sha: j.sha, data: JSON.parse(b64dec(content)) };
}
function putError(status) {
  return ({
    401: 'the token is invalid or has expired',
    403: 'this token cannot write (you must be a collaborator on the repository; a classic token needs the public_repo scope)',
    404: 'this token cannot see the repository (only the owner can use a fine-grained token; collaborators need a classic token)',
    409: 'someone else published at the same moment; click Publish again',
    422: 'GitHub refused the write',
  })[status] || ('GitHub returned ' + status);
}
async function checkToken(t) {
  const r = await fetch(`https://api.github.com/repos/${OWNER}/${REPO}`, { headers: headers(t), cache: 'no-store' });
  if (r.status === 401) throw Error('The token is invalid or has expired');
  if (!r.ok) throw Error('This token cannot read the repository (GitHub returned ' + r.status + ')');
  const j = await r.json();
  if (!j.permissions || !j.permissions.push) throw Error('The GitHub account of this token cannot write to the repository yet. Ask yuzhen to add you as a collaborator');
}

// ---------- local draft ----------
function saveDraft() {
  if (same(doc, base)) localStorage.removeItem(DRAFT_KEY);
  else localStorage.setItem(DRAFT_KEY, JSON.stringify({ base, doc, savedAt: new Date().toISOString() }));
}
function readDraft() {
  try { return JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null'); } catch { return null; }
}

// ---------- load / publish ----------
async function load() {
  setBusy(true);
  try {
    let remote;
    try {
      remote = await fetchRemote();
      sourceNote = 'the latest version on GitHub';
    } catch (e) {
      const r = await fetch('tasks.json', { cache: 'no-store' });
      if (!r.ok) throw Error('cannot read the task file (' + r.status + ')');
      remote = { sha: null, data: await r.json() };
      sourceNote = 'the copy served with this page (GitHub unreachable: ' + e.message + '; this copy can lag the latest by a minute or two)';
    }
    base = remote.data;
    const draft = readDraft();
    if (draft && !same(draft.doc, draft.base)) {
      if (same(draft.base, base)) doc = draft.doc;
      else {
        const { result, conflicts } = merge(draft.base, draft.doc, base);
        doc = result;
        notice('Someone published since you last opened this page; your unpublished changes have been merged onto the latest version. ' +
          (conflicts.length ? 'Both of you changed these, your version is kept for now: ' + conflicts.join('; ') : ''), conflicts.length ? 'warn' : 'info');
      }
    } else doc = clone(base);
    const first = !openIds;
    if (first) openIds = new Set(doc.steps.filter((s) => s.status === 'doing' || s.status === 'blocked' || s === doc.steps.find((x) => x.status !== 'done')).map((s) => s.id));
    const linked = decodeURIComponent(location.hash.slice(1));   // e.g. index.html#s1 opens step 1
    if (first && linked && doc.steps.some((s) => s.id === linked)) openIds.add(linked);
    saveDraft();
    render();
    if (first && linked && document.getElementById(linked)) document.getElementById(linked).scrollIntoView();
  } catch (e) {
    $('#steps').replaceChildren(h('p', { class: 'loading' }, 'Loading failed: ' + e.message));
  } finally { setBusy(false); }
}

async function publish() {
  const name = myName();
  if (!name) { $('#me').focus(); notice('Enter your name at the top right before publishing.', 'warn'); return; }
  if (!token) { openSettings('Publishing needs a GitHub token.'); return; }
  const changed = changedSteps(base, doc);
  if (!changed.length) { notice('There are no changes to publish.'); return; }
  setBusy(true);
  try {
    for (let attempt = 1; ; attempt++) {
      const remote = await fetchRemote();
      const { result: out, conflicts } = same(remote.data, base) ? { result: clone(doc), conflicts: [] } : merge(base, doc, remote.data);
      const ids = new Set(changed);
      for (const s of out.steps) if (ids.has(s.id)) s.updated = { by: name, at: today() };
      const titles = out.steps.filter((s) => ids.has(s.id)).map((s) => s.title).join('; ');
      const res = await fetch(API, {
        method: 'PUT',
        headers: { ...headers(token), 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: ('Progress update (' + name + '): ' + titles).slice(0, 200), content: b64enc(JSON.stringify(out, null, 2) + '\n'), sha: remote.sha, branch: BRANCH }),
      });
      if (res.status === 409 && attempt < 3) continue;
      if (!res.ok) throw Error(putError(res.status));
      base = out; doc = clone(out);
      saveDraft(); render();
      notice('Published. Others see it when they reload the page. ' + (conflicts.length ? 'Someone else also changed these, your version was used: ' + conflicts.join('; ') : ''), conflicts.length ? 'warn' : 'ok');
      return;
    }
  } catch (e) {
    notice('Publishing failed: ' + e.message + '. Your changes are still saved in this browser.', 'error');
  } finally { setBusy(false); }
}

// ---------- editing ----------
function edit(id, fn) {
  const step = doc.steps.find((x) => x.id === id);
  fn(step);
  saveDraft(); render();
}

function openSettings(msg) {
  $('#settings-msg').textContent = msg || '';
  $('#token').value = token;
  $('#settings').showModal();
}

function openEditor(step, isNew) {
  editing = { step: clone(step), isNew };
  $('#editor-h').textContent = isNew ? 'Add a step' : 'Edit this step';
  $('#ed-title').value = step.title;
  $('#ed-desc').value = step.desc;
  $('#ed-repos').replaceChildren(...doc.project.repos.map((r) =>
    h('label', { class: 'check' }, h('input', { type: 'checkbox', value: r.id, checked: step.repos.includes(r.id) }), r.name)));
  $('#editor').returnValue = '';   // Escape keeps the previous returnValue otherwise
  $('#editor').showModal();
}
function closeEditor() {
  const dlg = $('#editor');
  if (dlg.returnValue === 'save' && editing) {
    const title = $('#ed-title').value.trim() || '(untitled)';
    const desc = $('#ed-desc').value;
    const repos = [...document.querySelectorAll('#ed-repos input:checked')].map((i) => i.value);
    if (editing.isNew) {
      doc.steps.push({ ...editing.step, title, desc, repos });
      openIds.add(editing.step.id);
      saveDraft(); render();
    } else edit(editing.step.id, (s) => { s.title = title; s.desc = desc; s.repos = repos; });
  }
  editing = null;
}
function newStep() {
  openEditor({ id: 's' + uid(), title: '', status: 'todo', owner: '', due: '', repos: [], desc: '', images: [], refs: [], checklist: [], notes: [], updated: { by: '', at: '' } }, true);
}

// ---------- rendering ----------
function render() {
  const P = doc.project;
  document.title = P.title + ' · Progress';
  $('#title').textContent = P.title;
  $('#intro').innerHTML = md(P.intro);
  $('#repos').replaceChildren(...P.repos.map((r) =>
    h('a', { class: 'repo', href: r.url, target: '_blank', rel: 'noopener' },
      h('span', { class: 'repo-name' }, r.name), h('span', { class: 'vis' }, r.visibility), h('span', { class: 'repo-desc' }, r.desc))));

  const n = doc.steps.length, done = doc.steps.filter((s) => s.status === 'done').length;
  $('#progress-text').textContent = `${done} / ${n} steps done`;
  $('#progress-bar').style.width = (n ? (100 * done) / n : 0) + '%';

  const people = new Set([myName()]);
  for (const s of doc.steps) { people.add(s.owner); people.add(s.updated && s.updated.by); for (const x of s.notes) people.add(x.who); }
  $('#people').replaceChildren(...[...people].filter(Boolean).sort().map((p) => h('option', { value: p })));

  const next = doc.steps.find((s) => s.status !== 'done');
  const changed = new Set(changedSteps(base, doc));
  $('#steps').replaceChildren(...doc.steps.map((s, i) => stepCard(s, i, s === next, changed.has(s.id))),
    h('button', { class: 'add-step', type: 'button', onclick: newStep }, '+ Add a step'));

  const c = changed.size;
  $('#publish').textContent = c ? `Publish (${c} step${c > 1 ? 's' : ''} changed)` : 'Publish';
  $('#publish').classList.toggle('primary', c > 0);
  $('#discard').hidden = c === 0;
  $('#source').textContent = 'Loaded from ' + sourceNote + (c ? ' · this browser has unpublished changes' : '');
}

function stepCard(s, i, isNext, isChanged) {
  const repoMap = Object.fromEntries(doc.project.repos.map((r) => [r.id, r]));
  const total = s.checklist.length, ticked = s.checklist.filter((c) => c.done).length;
  const isOpen = openIds.has(s.id);
  const late = s.status !== 'done' && s.due && s.due < today();
  const head = h('button', {
    class: 'step-head', type: 'button', 'aria-expanded': String(isOpen),
    onclick: () => { isOpen ? openIds.delete(s.id) : openIds.add(s.id); render(); },
  },
    h('span', { class: 'num' }, s.status === 'done' ? '✓' : String(i + 1)),
    h('span', { class: 'head-main' },
      h('span', { class: 'step-title' }, s.title),
      h('span', { class: 'meta' },
        h('span', { class: 'pill st-' + s.status }, STATUS_LABEL[s.status] || s.status),
        isNext && h('span', { class: 'pill next' }, 'Next'),
        isChanged && h('span', { class: 'pill local' }, 'Unpublished'),
        s.repos.map((id) => repoMap[id] && h('span', { class: 'tag' }, repoMap[id].name)),
        s.owner && h('span', { class: 'who' }, 'Owner: ' + s.owner),
        s.due && h('span', { class: 'due' + (late ? ' late' : '') }, (late ? 'Overdue since ' : 'Due ') + s.due),
        total > 0 && h('span', { class: 'count' }, `Checklist ${ticked}/${total}`))),
    h('span', { class: 'chev' }, isOpen ? '▴' : '▾'));
  const card = h('article', { class: 'step st-' + s.status + (isNext ? ' is-next' : ''), id: s.id }, head);
  if (isOpen) card.append(stepBody(s));
  return card;
}

function stepBody(s) {
  const body = h('div', { class: 'step-body' });

  body.append(h('div', { class: 'controls' },
    h('label', {}, 'Status',
      h('select', { onchange: (e) => edit(s.id, (x) => { x.status = e.target.value; }) },
        STATUS.map(([v, l]) => h('option', { value: v, selected: v === s.status }, l)))),
    h('label', {}, 'Owner', h('input', { type: 'text', value: s.owner, placeholder: 'who', list: 'people', onchange: (e) => edit(s.id, (x) => { x.owner = e.target.value.trim(); }) })),
    h('label', {}, 'Due', h('input', { type: 'date', value: s.due, onchange: (e) => edit(s.id, (x) => { x.due = e.target.value; }) })),
    h('button', { class: 'ghost', type: 'button', onclick: () => openEditor(s, false) }, 'Edit title and description')));

  if (s.desc) body.append(h('div', { class: 'desc', html: md(s.desc) }));
  for (const im of s.images || []) {
    body.append(h('figure', {},
      h('a', { href: im.src, target: '_blank' }, h('img', { src: im.src, alt: im.caption || '', loading: 'lazy' })),
      im.caption && h('figcaption', {}, im.caption)));
  }
  if (s.refs && s.refs.length) {
    body.append(h('div', { class: 'refs' }, h('h3', {}, 'References'),
      h('ul', {}, s.refs.map((r) => h('li', {}, h('a', { href: r.url, target: '_blank', rel: 'noopener' }, r.text))))));
  }

  // done criteria
  const addItem = h('input', { type: 'text', placeholder: 'Add a done criterion, press Enter' });
  const add = () => {
    const text = addItem.value.trim(); if (!text) return;
    edit(s.id, (x) => x.checklist.push({ id: 'c' + uid(), text, done: false }));
  };
  addItem.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
  body.append(h('div', { class: 'section' }, h('h3', {}, 'Done when'),
    h('ul', { class: 'checklist' }, s.checklist.map((c) => h('li', { class: c.done ? 'done' : '' },
      h('label', {},
        h('input', { type: 'checkbox', checked: c.done, onchange: (e) => edit(s.id, (x) => { x.checklist.find((y) => y.id === c.id).done = e.target.checked; }) }),
        h('span', {}, c.text)),
      deleteButton(() => edit(s.id, (x) => { x.checklist = x.checklist.filter((y) => y.id !== c.id); }))))),
    h('div', { class: 'add-row' }, addItem, h('button', { type: 'button', onclick: add }, 'Add'))));

  // progress notes, newest first
  const noteBox = h('textarea', { rows: 2, placeholder: 'Progress note: what you did, where you are stuck, what comes next' });
  const addNote = () => {
    const text = noteBox.value.trim(); if (!text) return;
    const who = myName();
    if (!who) { $('#me').focus(); notice('Enter your name at the top right before writing a note.', 'warn'); return; }
    edit(s.id, (x) => x.notes.push({ id: 'n' + uid(), who, at: today(), text }));
  };
  const notes = [...s.notes].reverse();
  body.append(h('div', { class: 'section' }, h('h3', {}, 'Progress notes'),
    h('div', { class: 'add-row' }, noteBox, h('button', { type: 'button', onclick: addNote }, 'Save note')),
    notes.length ? h('ul', { class: 'notes' }, notes.map((n) => h('li', {},
      h('div', { class: 'note-meta' }, h('strong', {}, n.who), ' · ' + n.at,
        deleteButton(() => edit(s.id, (x) => { x.notes = x.notes.filter((y) => y.id !== n.id); }))),
      h('div', { class: 'note-text', html: md(n.text) }))))
      : h('p', { class: 'empty' }, 'No progress notes yet.')));

  if (s.updated && s.updated.at) body.append(h('p', { class: 'updated' }, 'Last published change: ' + (s.updated.by || '?') + ' · ' + s.updated.at));
  return body;
}

// ---------- wiring ----------
$('#me').value = localStorage.getItem(NAME_KEY) || '';
$('#me').addEventListener('change', () => { localStorage.setItem(NAME_KEY, myName()); render(); });
$('#refresh').addEventListener('click', load);
$('#publish').addEventListener('click', publish);
$('#settings-btn').addEventListener('click', () => openSettings(''));
$('#discard').addEventListener('click', (() => {
  let armed = null;
  return (e) => {
    const b = e.currentTarget;
    if (!armed) { b.textContent = 'Click again to discard'; armed = setTimeout(() => { armed = null; b.textContent = 'Discard local changes'; }, 3000); return; }
    clearTimeout(armed); armed = null; b.textContent = 'Discard local changes';
    doc = clone(base); saveDraft(); render(); notice('Discarded the unpublished changes in this browser.');
  };
})());
$('#editor').addEventListener('close', closeEditor);
$('#token-save').addEventListener('click', async (e) => {
  e.preventDefault();
  const t = $('#token').value.trim();
  if (!t) { $('#settings-msg').textContent = 'Paste a token first.'; return; }
  $('#settings-msg').textContent = 'Checking the token…';
  try { await checkToken(t); token = t; $('#settings').close(); notice('The token works; you can publish now. It is kept only in this page and must be entered again after a reload.', 'ok'); }
  catch (err) { $('#settings-msg').textContent = err.message; }
});
$('#token-clear').addEventListener('click', () => { token = ''; $('#token').value = ''; $('#settings-msg').textContent = 'Cleared.'; });

load();
