
class _Ui:
    def __init__(self):
        self.root = None

    def get(self, id, kind):
        found = _find(self.root, id)
        if found is None:
            raise KeyError('no component has the id ' + repr(id))
        if not isinstance(found, kind):
            raise TypeError(repr(id) + ' is a ' + found._type + ', not a ' + kind._type)
        return found

    def every(self, seconds, run):
        return _timer(seconds, run, True)

    def after(self, seconds, run):
        return _timer(seconds, run, False)

    def cancel(self, timer):
        _timers.pop(timer, None)

ui = _Ui()
_timers = {}
_handlers = {}
_drawn = []
_clock = [0.0]

def _timer(seconds, run, again):
    if again:
        seconds = max(0.1, seconds)
    key = _new_key()
    _timers[key] = [_clock[0] + max(0.0, seconds) * 1000, seconds * 1000 if again else None, run]
    return key

def _find(node, id):
    if node is None:
        return None
    if node.id == id:
        return node
    for name in node._lists:
        for child in getattr(node, name):
            found = _find(child, id)
            if found is not None:
                return found
    return None

def _load(data):
    kind = _classes.get(data['type'])
    if kind is None:
        raise ValueError('a script cannot change a card that holds a ' + repr(data['type']))
    args = {}
    for name, value in data.items():
        if name == 'type' or name == 'in':
            continue
        args[name] = [_load(v) for v in value] if name in kind._lists else value
    node = kind(**args)
    if 'in' in data:
        node._place = data['in']
    return node

def _dump(node, path, seen):
    kind = getattr(node, '_type', None)
    if kind is None:
        raise TypeError(path + ': expected a component, got ' + type(node).__name__)
    if node._key in seen:
        raise ValueError(path + ': the same ' + kind + ' is in the tree twice')
    seen.add(node._key)
    out = {'type': kind, 'id': node.id if node.id is not None else 'n' + str(node._key)}
    _drawn.append(node)
    for name in node._fields:
        value = getattr(node, name)
        if name == 'id' or value is None:
            continue
        if name == 'on_tap':
            if node.action is not None:
                raise ValueError(path + ': a button takes an action or on_tap, not both')
            _handlers[node._key] = value
            out['action'] = {'type': 'tool', 'name': 'widget.tap', 'input': {'handler': node._key}}
        elif name in node._lists:
            if value:
                out[name] = [_dump(c, path + '.' + name + '[' + str(i) + ']', seen) for i, c in enumerate(value)]
        else:
            out[name] = value
    if node._place is not None:
        out['in'] = node._place
    return out

def _frame():
    import json
    _handlers.clear()
    _drawn.clear()
    if ui.root is None:
        raise ValueError('the script shows nothing: define main() and return a component')
    root = _dump(ui.root, 'root', set())
    due = min([t[0] for t in _timers.values()]) if _timers else None
    return json.dumps({'ui': {'genui': 1, 'root': root}, 'due': due})

def _attributes():
    # The host reads what each component holds, which a script cannot ask of itself, to refuse a
    # misspelled property. Names only: a value may hold a whole tree.
    return [[n._type, n._fields, n] for n in _drawn]

def _begin(tree, now):
    import json
    _clock[0] = now
    if tree is not None:
        ui.root = _load(json.loads(tree))

def _main():
    ui.root = main()

def _tap(handler, now):
    _clock[0] = now
    run = _handlers.get(handler)
    if run is None:
        return False
    run()
    return True

def _tick(now):
    _clock[0] = now
    ran = False
    for key in list(_timers):
        timer = _timers.get(key)
        if timer is None or timer[0] > now:
            continue
        if timer[1] is None:
            _timers.pop(key)
        else:
            timer[0] = now + timer[1]
        timer[2]()
        ran = True
    return ran
