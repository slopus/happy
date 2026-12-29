use happy_widget_core::{Files, Frame, Widget};
use hc_genui::widget::{PREAMBLE, STUB};
use monty_type_checking::{SourceFile, TypeChecker};
use monty_types::{TypeCheckingConfig, TypeCheckingFormat};
use serde_json::Value;

const COUNTER: &str = r#"
count = 0
value = Stat(label="Taps", value="0")

def add() -> None:
    global count
    count += 1
    value.value = str(count)

def main() -> Component:
    return Card(title="Counter", children=[value, Button(label="Add", on_tap=add)])
"#;
const SERVER: &str = r#"{"type":"card","children":[{"type":"stat","id":"n","label":"Deploys","value":"4"},{"type":"button","id":"b","label":"Hide","action":{"type":"copy","text":"x"}}]}"#;
const ATTACH: &str = r#"
def hide() -> None:
    root = ui.root
    if isinstance(root, Card):
        root.children.pop(0)
b = ui.get("b", Button)
b.action = None
b.on_tap = hide
ui.get("n", Stat).value = "5"
"#;

fn start(code: &str, ui: Option<&str>) -> Result<(Widget, Frame), String> {
    Widget::start(PREAMBLE, code, ui, Files::default(), 0.0)
}
fn doc(f: &Frame) -> Value {
    serde_json::from_str(f.render.as_ref().expect("a new render")).unwrap()
}
fn handler(v: &Value) -> i64 {
    fn find(v: &Value) -> Option<i64> {
        match v {
            Value::Object(o) => o
                .get("handler")
                .and_then(Value::as_i64)
                .or_else(|| o.values().find_map(find)),
            Value::Array(a) => a.iter().find_map(find),
            _ => None,
        }
    }
    find(v).expect("a handler")
}
fn check(code: &str) -> Option<String> {
    TypeChecker::default()
        .run(
            &SourceFile::new(code, "widget.py"),
            Some(&SourceFile::new(STUB, "ui.pyi")),
            TypeCheckingConfig {
                format: TypeCheckingFormat::Concise,
                color: false,
            },
        )
        .unwrap()
        .map(|d| d.to_string())
}

#[test]
fn code_alone_makes_its_tree_and_a_tap_changes_it() {
    let (mut w, first) = start(COUNTER, None).unwrap();
    let h = handler(&doc(&first));
    let next = w.tap(h, 1.0).unwrap();
    assert!(next.render.as_ref().unwrap().contains("\"1\""), "{next:?}");
    assert_eq!(w.tap(9999, 2.0).unwrap().render, None);
}
#[test]
fn code_changes_the_servers_tree() {
    let (mut w, first) = start(ATTACH, Some(SERVER)).unwrap();
    assert!(first.render.as_ref().unwrap().contains("\"5\""));
    let next = w.tap(handler(&doc(&first)), 1.0).unwrap();
    assert!(!next.render.unwrap().contains("Deploys"));
}
#[test]
fn timers_say_when_they_are_due() {
    let code = "t = Text(text='0')\ndef step() -> None:\n    t.text += '!'\ndef main() -> Component:\n    ui.every(1, step)\n    return t\n";
    let (mut w, f) = start(code, None).unwrap();
    assert_eq!(f.due, Some(1000.0));
    assert_eq!(w.tick(500.0).unwrap().render, None);
    let f = w.tick(1000.0).unwrap();
    assert!(f.render.unwrap().contains("0!"));
    assert_eq!(f.due, Some(2000.0));
}
#[test]
fn wrong_trees_and_runaway_code_are_errors() {
    for (code, says) in [
        (
            "def main(): return Stat(label='a', value=3)",
            "expected string",
        ),
        (
            "def main():\n    s = Stat(label='a', value='3')\n    s.vlaue = '4'\n    return s",
            "vlaue",
        ),
        (
            "def main():\n    s = Text(text='a')\n    return Card(children=[s, s])",
            "twice",
        ),
        ("while True: pass", "time limit"),
        ("x = 1", "main"),
    ] {
        let e = start(code, None).err().expect(code);
        assert!(e.contains(says), "{code}: {e}");
    }
}
#[test]
fn scripts_are_strictly_typed() {
    for good in [COUNTER, ATTACH] {
        assert_eq!(check(good), None);
    }
    for bad in [
        "Stat(label='a', value=3)",
        "Stat(label='a')",
        "Text(text='a', tone='purpel')",
        "Card(children=['a'])",
        "Card(actions=[Text(text='a')])",
        "s = Stat(label='a', value='b')\ns.vlaue = 'c'",
        "s = Stat(label='a', value='b')\ns.value = 3",
        "ui.get('a', Stat).title",
        "Button(label='a', on_tap=3)",
    ] {
        assert!(check(bad).is_some(), "passed: {bad}");
    }
}
#[test]
fn speed() {
    let t = std::time::Instant::now();
    let (mut w, f) = start(COUNTER, None).unwrap();
    let begun = t.elapsed();
    let h = handler(&doc(&f));
    let mut times: Vec<_> = (0..500)
        .map(|i| {
            let t = std::time::Instant::now();
            w.tap(h, f64::from(i)).unwrap();
            t.elapsed()
        })
        .collect();
    times.sort();
    eprintln!(
        "start {begun:?}; tap median {:?} p99 {:?}",
        times[250], times[495]
    );
}

#[test]
fn a_node_hidden_in_the_sidebar_stays_hidden_there() {
    let ui = r#"{"type":"card","children":[{"type":"stat","id":"n","label":"Deploys","value":"4"},{"type":"text","text":"Details","in":{"sidebar":{"hidden":true}}}]}"#;
    let code = "def step() -> None:\n    ui.get('n', Stat).value = '5'\nui.after(1, step)";
    let (mut w, first) = start(code, Some(ui)).unwrap();
    assert!(first.render.unwrap().contains("Details"));
    assert!(!first.sidebar.unwrap().contains("Details"));
    let next = w.tick(1000.0).unwrap();
    assert!(next.render.unwrap().contains("\"5\""));
    let sidebar = next.sidebar.unwrap();
    assert!(sidebar.contains("\"5\"") && !sidebar.contains("Details"));
    assert_eq!(start(COUNTER, None).unwrap().1.sidebar, None);
}

#[test]
fn a_newer_preamble_gives_scripts_what_this_core_has_never_heard_of() {
    let newer = PREAMBLE.to_owned()
        + r#"
class Raw:
    _type = 'raw'
    _fields = ('root', 'id')
    _lists = ()
    def __init__(self, root):
        self._key = _new_key()
        self._place = None
        self.root = root
        self.id = None

def Meter(label, share):
    return Raw({'type': 'box', 'props': {'gap': 'labeled'}, 'children': [
        {'type': 'text', 'props': {'spans': [{'text': label}], 'role': 'label'}},
        {'type': 'bar', 'props': {'value': share, 'tone': 'accent'}}]})
"#;
    let code = "def main():\n    return Card(children=[Meter('Storage', 0.8)])";
    let (_, first) = Widget::start(&newer, code, None, Files::default(), 0.0).unwrap();
    assert!(first.render.unwrap().contains("Storage"));
    assert!(start(code, None).err().unwrap().contains("Meter"));
    let nothing = Widget::start("", COUNTER, None, Files::default(), 0.0);
    assert!(nothing.err().unwrap().contains("_begin"));
}

#[test]
fn a_script_shows_the_files_the_widget_holds() {
    let files = || Files {
        images: [(
            "plane.webp".to_owned(),
            hc_genui::Image {
                file: "media/0".to_owned(),
                width: 40,
                height: 30,
                thumbhash: String::new(),
                animated: true,
            },
        )]
        .into(),
        pages: [("map.html".to_owned(), "media/1".to_owned())].into(),
    };
    let picture = "def main() -> Component:\n    return Card(children=[Image(src='plane.webp', alt='Plane', animate='once-hover')])\n";
    let page =
        "def main() -> Component:\n    return Card(children=[Html(src='map.html', title='Map')])\n";
    assert_eq!(check(picture), None);
    assert_eq!(check(page), None);
    let (_, first) = Widget::start(PREAMBLE, picture, None, files(), 0.0).unwrap();
    let render = doc(&first).to_string();
    assert!(render.contains(r#""animate":"once-hover""#), "{render}");
    let (_, first) = Widget::start(PREAMBLE, page, None, files(), 0.0).unwrap();
    let render = doc(&first).to_string();
    assert!(
        render.contains(r#""file":"media/1""#) && render.contains(r#""flush":true"#),
        "{render}"
    );
    let gone = page.replace("map.html", "gone.html");
    let why = Widget::start(PREAMBLE, &gone, None, files(), 0.0);
    assert!(why.err().unwrap().contains("gone.html"));
}
