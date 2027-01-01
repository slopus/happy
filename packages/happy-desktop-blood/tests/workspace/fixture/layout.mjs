// Only accept items already present in the member's synthetic sidebar.
export function layoutRoute(path) {
  if (path === 'POST /v0/sidebar/entries/move') return 'move';
  if (path === 'POST /v0/sidebar/entries/remove') return 'remove';
  if (/^PATCH \/v0\/sidebar\/widgets\/[a-z][a-z0-9]*$/.test(path)) return 'reorder';
  if (/^POST \/v0\/sidebar\/spaces\/[a-z][a-z0-9]*\/widgets$/.test(path)) return 'create';
}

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
export function editLayout(layout, action, path, body) {
  const { item, spaceId, widgetId, afterItem, afterWidgetId, kind } = body;
  const { spaces, entries, hidden } = layout;
  const target = path.split('/').at(-1);
  let created;
  if (action === 'create' || action === 'reorder') {
    const space = action === 'create' ? spaces.find(s => s.id === path.split('/').at(-2))
      : spaces.find(s => s.widgets.some(w => w.id === target));
    if (!space) return;
    const widgets = space.widgets;
    let widget;
    if (action === 'create') {
      if (!['avatars', 'icons', 'list'].includes(kind)) return;
      created = `w${String(layout.revision + 1).padStart(23, '0')}`;
      widget = { id: created, kind };
    } else {
      const at = widgets.findIndex(w => w.id === target);
      if ((widgets[at - 1]?.id ?? null) === (afterWidgetId ?? null)) return { changed: false };
      [widget] = widgets.splice(at, 1);
    }
    if (!insert(widgets, widget, 'id', action === 'create' ? afterWidgetId : afterWidgetId ?? null)) return;
    order(widgets);
  } else {
    const space = spaces.find(s => s.id === spaceId);
    const at = entries.findIndex(e => e.item === item && e.spaceId === spaceId);
    if (!space || at < 0) return;
    const entry = entries[at];
    if (action === 'remove') {
      entries.splice(at, 1);
      hidden.push({ spaceId, item });
    } else {
      const widget = space.widgets.find(w => w.id === widgetId);
      if (widgetId !== null && !widget) return;
      const members = entries.filter(e => e.spaceId === spaceId && e.widgetId === widgetId);
      const current = members.indexOf(entry);
      if (current >= 0) {
        if (afterItem === undefined || (members[current - 1]?.item ?? null) === afterItem) return { changed: false };
        members.splice(current, 1);
      } else if (widget?.kind === 'avatars' && members.length >= 3) return;
      entry.widgetId = widgetId;
      if (!insert(members, entry, 'item', widgetId === null && afterItem === undefined ? null : afterItem)) return;
      order(members);
    }
  }
  const rank = new Map();
  for (const space of spaces) {
    for (const w of [...space.widgets, { id: null }]) rank.set(`${space.id}/${w.id}`, rank.size);
  }
  const group = e => rank.get(`${e.spaceId}/${e.widgetId}`);
  entries.sort((a, b) => group(a) - group(b) || a.orderKey.localeCompare(b.orderKey));
  layout.revision++;
  return { changed: true, created };
}
