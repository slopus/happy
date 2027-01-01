import { detach, editGroup, groupRoute } from './groups.mjs';

// Only accept items already present in the member's synthetic sidebar.
export function layoutRoute(path) {
  if (path === 'POST /v0/sidebar/entries/move') return 'move';
  if (path === 'POST /v0/sidebar/entries/remove') return 'remove';
  if (/^PATCH \/v0\/sidebar\/widgets\/[a-z][a-z0-9]*$/.test(path)) return 'reorder';
  if (/^POST \/v0\/sidebar\/spaces\/[a-z][a-z0-9]*\/widgets$/.test(path)) return 'create';
  return groupRoute(path);
}

const missing = { status: 404, code: 'not_found' };
const anchor = { status: 409, code: 'conflict' };

function order(rows) {
  rows.forEach((row, index) => { row.orderKey = `a${String(index).padStart(6, '0')}`; });
}

function insert(rows, row, field, after) {
  if (after === undefined) rows.push(row);
  else if (after === null) rows.unshift(row);
  else {
    const at = rows.findIndex(item => item[field] === after);
    if (at === -1) return false;
    rows.splice(at + 1, 0, row);
  }
  return true;
}

// The caller passes a detached copy. Rejected writes never alter the next snapshot.
function editEntries(layout, action, path, body) {
  const { item, spaceId, widgetId, afterItem, afterWidgetId, kind } = body;
  const { spaces, entries, hidden } = layout;
  const target = path.split('/').at(-1);
  let created;
  if (action === 'create' || action === 'reorder') {
    const space = action === 'create' ? spaces.find(s => s.id === path.split('/').at(-2))
      : spaces.find(s => s.widgets.some(w => w.id === target));
    if (!space) return missing;
    const widgets = space.widgets;
    let widget;
    if (action === 'create') {
      if (!['avatars', 'icons', 'list'].includes(kind)) return;
      if (widgets.length >= 16) return { status: 409, code: 'too_many_widgets' };
      created = `w${String(layout.revision + 1).padStart(23, '0')}`;
      widget = { id: created, kind };
    } else {
      const at = widgets.findIndex(w => w.id === target);
      if ((widgets[at - 1]?.id ?? null) === (afterWidgetId ?? null)) return { changed: false };
      [widget] = widgets.splice(at, 1);
    }
    if (!insert(widgets, widget, 'id', action === 'create' ? afterWidgetId : afterWidgetId ?? null)) return anchor;
    order(widgets);
  } else {
    const space = spaces.find(s => s.id === spaceId);
    if (!space) return missing;
    let at = entries.findIndex(e => e.item === item && e.spaceId === spaceId);
    if (at < 0) {
      const i = hidden.findIndex(row => row.spaceId === spaceId && row.item === item);
      if (i >= 0) {
        if (action === 'remove') return { changed: false };
        hidden.splice(i, 1);
      } else if (!detach(layout, spaceId, item)) return missing;
      at = entries.push({ item, spaceId }) - 1;
    }
    const entry = entries[at];
    if (action === 'remove') {
      entries.splice(at, 1);
      hidden.push({ spaceId, item });
    } else {
      const widget = space.widgets.find(w => w.id === widgetId);
      if (widgetId === undefined) return;
      if (widgetId !== null && !widget) return missing;
      const members = entries.filter(e => e.spaceId === spaceId && e.widgetId === widgetId);
      const current = members.indexOf(entry);
      if (current >= 0) {
        if (afterItem === undefined || (members[current - 1]?.item ?? null) === afterItem) return { changed: false };
        members.splice(current, 1);
      } else if (widget?.kind === 'avatars' && members.length >= 3) return { status: 400, code: 'too_many_avatars' };
      entry.widgetId = widgetId;
      if (!insert(members, entry, 'item', widgetId === null && afterItem === undefined ? null : afterItem)) return anchor;
      order(members);
    }
  }
  return { changed: true, widgetId: created };
}

export function editLayout(layout, action, path, body, userId) {
  const result = ['create', 'reorder', 'move', 'remove'].includes(action)
    ? editEntries(layout, action, path, body) : editGroup(layout, action, path, body, userId);
  if (!result?.changed) return result;
  const { spaces, entries } = layout;
  for (const space of spaces) {
    for (const w of space.widgets) {
      const items = entries.filter(e => e.spaceId === space.id && e.widgetId === w.id);
      if (w.kind !== 'list' && items.some(e => /^(folder|split):/.test(e.item))) return { status: 400, code: 'not_a_list' };
      const count = items.reduce((n, e) => n + (e.item.startsWith('split:') ? 2 : 1), 0);
      if (w.kind === 'avatars' && count > 3) return { status: 400, code: 'too_many_avatars' };
      if (count > 96) return { status: 409, code: 'too_many_pinned' };
    }
  }
  const rank = new Map();
  for (const space of spaces) {
    for (const w of [...space.widgets, { id: null }]) rank.set(`${space.id}/${w.id}`, rank.size);
  }
  const group = e => rank.get(`${e.spaceId}/${e.widgetId}`);
  entries.sort((a, b) => group(a) - group(b) || a.orderKey.localeCompare(b.orderKey));
  layout.revision++;
  return result;
}
