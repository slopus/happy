// Group tests only use members of the selected synthetic workspace. The caller
// discards the detached layout on every invalid operation.
const id = '[a-z][a-z0-9]{0,63}';
const prefix = '/v0/sidebar/';
const patterns = [
  ['POST', 'splits', 'split'], ['PATCH', `splits/${id}`, 'splitUpdate'], ['DELETE', `splits/${id}`, 'splitDelete'],
  ['POST', 'folders', 'folder'], ['PATCH', `folders/${id}`, 'rename'], ['DELETE', `folders/${id}`, 'ungroup'],
  ['POST', `folders/${id}/items/move`, 'into'], ['POST', `folders/${id}/items/remove`, 'out'],
  ['DELETE', `widgets/${id}`, 'widgetDelete'],
].map(([method, path, action]) => [new RegExp(`^${method} ${prefix}${path}$`), action]);

export function groupRoute(path) { return patterns.find(([test]) => test.test(path))?.[1]; }
// Detach a visible leaf while preserving its sibling's slot and section.
export function detach(layout, spaceId, item) {
  const pair = layout.splits.find(s => s.spaceId === spaceId && s.items.includes(item));
  if (pair) {
    const anchor = layout.entries.find(e => e.item === `split:${pair.id}` && e.spaceId === spaceId);
    if (!anchor) return false;
    anchor.item = pair.items.find(value => value !== item);
    layout.splits.splice(layout.splits.indexOf(pair), 1);
    return true;
  }
  const group = layout.folders.find(f => f.items.includes(item));
  if (!group || !layout.entries.some(e => e.spaceId === spaceId && e.item === `folder:${group.id}`)) return false;
  group.items.splice(group.items.indexOf(item), 1);
  group.revision++;
  return true;
}

const done = { changed: true };
const same = { changed: false };
const key = i => `a${String(i).padStart(6, '0')}`;
const generated = (kind, revision) => kind + String(revision + 1).padStart(23, '0');
const member = item => typeof item === 'string' && /^(?:task|agent|channel|bot):[a-z][a-z0-9]*$/.test(item);

function replaceGroup(layout, kind, group, bucket) {
  if (!group) return same;
  const i = layout.entries.findIndex(e => e.item === `${kind}:${group.id}`);
  if (i < 0) return;
  const old = layout.entries[i];
  layout.entries.splice(i, 1, ...group.items.map(item => ({ ...old, item })));
  bucket.splice(bucket.indexOf(group), 1);
  return done;
}

// Keep order keys in the same relative order after a group grows or shrinks.
function renumber(layout) {
  const counters = new Map();
  for (const entry of layout.entries) {
    const group = `${entry.spaceId}/${entry.widgetId}`;
    const i = counters.get(group) ?? 0;
    counters.set(group, i + 1);
    entry.orderKey = key(i);
  }
}

function split(layout, action, body, target) {
  const { entries, splits } = layout;
  const { item, onto, side, spaceId, items, ratio } = body;
  if (action === 'split') {
    if (!(member(item) && member(onto)) || item === onto || !['leading', 'trailing'].includes(side)) return;
    const locate = key => entries.find(e => e.spaceId === spaceId && e.item === key);
    const a = locate(item), b = locate(onto);
    if (!b || (!a && !detach(layout, spaceId, item))) return;
    const id = generated('s', layout.revision);
    if (a) entries.splice(entries.indexOf(a), 1);
    b.item = `split:${id}`;
    splits.push({ id, spaceId, ratio: 0.5, items: side === 'leading' ? [item, onto] : [onto, item] });
    return { changed: true, splitId: id };
  }
  const pair = splits.find(s => s.id === target);
  if (action === 'splitDelete') return replaceGroup(layout, 'split', pair, splits);
  if (!pair || (ratio !== undefined && (!Number.isFinite(ratio) || ratio < 0.2 || ratio > 0.8))) return;
  if (items !== undefined && (!Array.isArray(items) || items.length !== 2 || !pair.items.every(key => items.includes(key)))) return;
  if ((ratio ?? pair.ratio) === pair.ratio && (!items || items[0] === pair.items[0])) return same;
  pair.items = items ?? pair.items;
  pair.ratio = ratio ?? pair.ratio;
  return done;
}

function folder(layout, action, body, target, userId) {
  const { entries, spaces, folders } = layout;
  const { item, spaceId, items = [], name = 'Folder', afterItem } = body;
  if (['folder', 'rename'].includes(action) && (typeof name !== 'string' || !name.trim() || [...name.trim()].length > 64 || /\p{Cc}/u.test(name.trim()))) return;
  if (action === 'folder') {
    const space = spaces.find(s => s.id === spaceId);
    if (!space || !Array.isArray(items) || items.length > 96 || !items.every(member) || new Set(items).size !== items.length) return;
    const leaves = items.map(value => entries.find(e => e.item === value && e.spaceId === spaceId));
    if (leaves.some(e => !e)) return;
    const id = generated('f', layout.revision);
    const anchor = leaves[0];
    const slot = space.widgets.find(w => w.id === anchor?.widgetId);
    const replacement = { spaceId, widgetId: null, item: `folder:${id}`, orderKey: '' };
    if (anchor && (!slot || slot.kind === 'list')) {
      Object.assign(replacement, { widgetId: anchor.widgetId, orderKey: anchor.orderKey });
      entries.splice(entries.indexOf(anchor), 0, replacement);
    } else entries.unshift(replacement);
    layout.entries = entries.filter(e => !leaves.includes(e));
    folders.push({ id, name: name.trim(), items, avatar: null, createdBy: userId, revision: 1, shared: false });
    return { changed: true, folderId: id };
  }
  const record = folders.find(f => f.id === target);
  if (action === 'ungroup') return replaceGroup(layout, 'folder', record, folders);
  if (!record) return { status: 404, code: 'not_found' };
  if (action === 'rename') {
    if (record.name === name.trim()) return same;
    record.name = name.trim();
    record.revision++;
    return done;
  }
  if (!member(item)) return;
  const index = record.items.indexOf(item);
  if (action === 'out') {
    if (index < 0) return same;
    const i = entries.findIndex(e => e.spaceId === spaceId && e.item === `folder:${target}`);
    if (spaceId && i < 0) return;
    record.items.splice(index, 1);
    if (spaceId) entries.splice(i + 1, 0, { ...entries[i], item });
  } else {
    if (index >= 0) {
      if (afterItem === undefined || (record.items[index - 1] ?? null) === afterItem) return same;
      record.items.splice(index, 1);
    } else {
      if (record.items.length >= 96) return { status: 409, code: 'too_many_pinned' };
      const source = entries.find(e => (!spaceId || e.spaceId === spaceId) && e.item === item);
      const prior = folders.find(f => f.items.includes(item));
      if (!source && !prior && !detach(layout, spaceId, item)) return;
      if (source && spaceId) entries.splice(entries.indexOf(source), 1);
      if (prior) { prior.items.splice(prior.items.indexOf(item), 1); prior.revision++; }
    }
    if (afterItem !== undefined && afterItem !== null && !record.items.includes(afterItem)) return { status: 409, code: 'conflict' };
    const pos = afterItem === undefined ? record.items.length : afterItem === null ? 0 : record.items.indexOf(afterItem) + 1;
    record.items.splice(pos, 0, item);
  }
  record.revision++;
  return done;
}

export function editGroup(layout, action, path, body, userId) {
  const target = path.split('/')[4];
  let result;
  if (action === 'widgetDelete') {
    const space = layout.spaces.find(s => s.widgets.some(w => w.id === target));
    if (!space) return same;
    space.widgets.splice(space.widgets.findIndex(w => w.id === target), 1);
    const moved = layout.entries.filter(e => e.spaceId === space.id && e.widgetId === target);
    layout.entries = [...moved, ...layout.entries.filter(e => !moved.includes(e))];
    for (const e of moved) e.widgetId = null;
    result = done;
  } else if (action.startsWith('split')) result = split(layout, action, body, target);
  else result = folder(layout, action, body, target, userId);
  if (result?.changed) renumber(layout);
  return result;
}
