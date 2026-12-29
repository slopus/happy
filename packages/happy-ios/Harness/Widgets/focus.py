LENGTH = 25 * 60
left = LENGTH
timer = None
clock = Stat(label="Time left", value="25:00")
progress = Progress(value=0, tone="accent")

def show() -> None:
    clock.value = str(left // 60) + ":" + ("0" if left % 60 < 10 else "") + str(left % 60)
    progress.value = (LENGTH - left) / LENGTH
    start.label = "Pause" if timer is not None else "Resume" if left < LENGTH else "Start"

def tick() -> None:
    global left
    left -= 1
    if left <= 0:
        reset()
    show()

def toggle() -> None:
    global timer
    if timer is None:
        timer = ui.every(1, tick)
    else:
        ui.cancel(timer)
        timer = None
    show()

def reset() -> None:
    global left, timer
    if timer is not None:
        ui.cancel(timer)
    timer = None
    left = LENGTH
    show()

start = Button(label="Start", variant="primary", on_tap=toggle)

def main() -> Component:
    return Card(title="Focus", children=[clock, progress, Row(children=[start, Button(label="Reset", on_tap=reset)])])
