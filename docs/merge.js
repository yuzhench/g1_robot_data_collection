// Field-level three-way merge for tasks.json.
// base = the version this browser started from, local = this browser's edits, remote = the latest on GitHub.
// Whatever this browser changed relative to base is applied onto remote; everything else stays as remote has it.
// A field that both sides changed to different values takes this browser's value and is reported in `conflicts`.
(function (root) {
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  const byId = (list) => Object.fromEntries((list || []).map((x) => [x.id, x]));

  const STEP_FIELDS = ['title', 'desc', 'status', 'owner', 'due', 'repos'];
  const FIELD_LABEL = { title: 'title', desc: 'description', status: 'status', owner: 'owner', due: 'due date', repos: 'repositories', text: 'text', done: 'tick' };

  function mergeFields(b, l, r, fields, where, conflicts) {
    for (const f of fields) {
      if (same(l[f], b[f])) continue;                       // not changed here
      if (!same(r[f], b[f]) && !same(r[f], l[f])) conflicts.push(where + ' · ' + FIELD_LABEL[f]);
      r[f] = clone(l[f]);
    }
  }

  function mergeList(bList, lList, rStep, key, fields, where, conflicts) {
    const B = byId(bList), L = byId(lList);
    rStep[key] = (rStep[key] || []).filter((x) => !(B[x.id] && !L[x.id])); // deleted here
    const R = byId(rStep[key]);
    for (const li of lList || []) {
      if (!B[li.id]) { if (!R[li.id]) rStep[key].push(clone(li)); continue; } // added here
      if (R[li.id]) mergeFields(B[li.id], li, R[li.id], fields, where, conflicts); // edited here
    }
  }

  function stepChanged(b, l) {
    const strip = (s) => { const c = clone(s); delete c.updated; return c; };
    return !b || !same(strip(b), strip(l));
  }

  function merge(base, local, remote) {
    const out = clone(remote), conflicts = [];
    const B = byId(base.steps), R = byId(out.steps);
    for (const ls of local.steps) {
      const bs = B[ls.id], rs = R[ls.id];
      if (!bs) { if (!rs) out.steps.push(clone(ls)); continue; }  // new step
      if (!rs) continue;                                          // removed on GitHub: keep it removed
      if (!stepChanged(bs, ls)) continue;
      const where = '"' + ls.title + '"';
      mergeFields(bs, ls, rs, STEP_FIELDS, where, conflicts);
      mergeList(bs.checklist, ls.checklist, rs, 'checklist', ['text', 'done'], where + ' done criteria', conflicts);
      mergeList(bs.notes, ls.notes, rs, 'notes', ['text'], where + ' progress notes', conflicts);
      rs.updated = clone(ls.updated);
    }
    return { result: out, conflicts };
  }

  // ids of steps that differ between two versions (new steps included)
  function changedSteps(base, local) {
    const B = byId(base.steps);
    return local.steps.filter((s) => stepChanged(B[s.id], s)).map((s) => s.id);
  }

  const api = { merge, changedSteps, clone, same };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TaskMerge = api;
})(this);
