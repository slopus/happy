steps = ui.get("steps", Steps)
progress = ui.get("progress", Progress)
button = ui.get("next", Button)
done = 1

def finish() -> None:
    global done
    done += 1
    total = len(steps.items)
    items = []
    for index, item in enumerate(steps.items):
        status = "done" if index < done else "active" if index == done else "pending"
        items.append({"title": item["title"], "status": status})
    steps.items = items
    progress.value = done / total
    progress.detail = str(done) + " of " + str(total)
    if done == total - 1:
        button.label = "Submit release"
    if done == total:
        root = ui.root
        progress.label = "All done"
        progress.tone = "success"
        if isinstance(root, Card):
            root.badge = {"text": "Submitted", "tone": "success", "icon": "check"}
            root.actions = []

button.action = None
button.on_tap = finish
