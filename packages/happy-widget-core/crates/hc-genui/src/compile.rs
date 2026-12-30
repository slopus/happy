//! Compiling a valid authoring document into the render document clients draw, by the lowering
//! rules of `docs/genui/RENDER.md` with each component page as the contract.

use std::collections::{HashMap, HashSet};

use crate::chart::{compile_chart, format_number};
use crate::json::{Json, Object};
use crate::markdown::parse_inline;

/// The compiler's version, recorded in every render document. Bump it whenever the same
/// authoring document would compile differently, so stored render documents can be told apart
/// and rebuilt. It follows Happy Agent's compiler, whose output this one matches.
pub const COMPILER_VERSION: &str = "1.2.0";

/// A stored picture an authoring `src` resolved to, measured on write.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Image {
    /// Path of the picture inside the artifact or bundle.
    pub file: String,
    pub width: u32,
    pub height: u32,
    pub thumbhash: String,
    /// Whether it holds more than one frame.
    pub animated: bool,
}

/// Where an element sits, which some components draw differently.
#[derive(Clone, Copy)]
struct Place {
    in_card: bool,
    in_section: bool,
    /// The button's position in a card's actions, which decides its default variant.
    action: Option<usize>,
}

const LISTS: [&str; 2] = ["children", "actions"];

fn nodes<'a>(node: &'a Json, key: &str) -> &'a [Json] {
    node.get(key).and_then(Json::as_array).unwrap_or_default()
}

fn str_of<'a>(node: &'a Json, key: &str) -> Option<&'a str> {
    node.get(key).and_then(Json::as_str)
}

fn preview(source: &Json) -> bool {
    source.get("preview") != Some(&Json::Bool(false))
}

/// Every node of a document with the path the validator names it by, such as
/// `root<card>.children[0]<stat>`, in document order.
fn walk(document: &Json) -> Vec<(&Json, String)> {
    fn visit<'a>(node: &'a Json, path: String, out: &mut Vec<(&'a Json, String)>) {
        let at = format!("{path}<{}>", str_of(node, "type").unwrap_or_default());
        out.push((node, at.clone()));
        for list in LISTS {
            for (i, child) in nodes(node, list).iter().enumerate() {
                visit(child, format!("{at}.{list}[{i}]"), out);
            }
        }
    }
    let mut out = Vec::new();
    if let Some(root) = document.get("root") {
        visit(root, "root".into(), &mut out);
    }
    out
}

/// One image `src` a document shows, with the node and prop path that names it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ImageSource {
    pub path: String,
    pub src: String,
}

/// Every page an `html` of the document shows, in document order.
pub fn page_sources(document: &Json) -> Vec<ImageSource> {
    walk(document)
        .into_iter()
        .filter(|(node, _)| str_of(node, "type") == Some("html"))
        .map(|(node, path)| ImageSource {
            path: format!("{path}.src"),
            src: str_of(node, "src").unwrap_or_default().to_owned(),
        })
        .collect()
}

/// Every image `src` a document shows, in document order.
pub fn image_sources(document: &Json) -> Vec<ImageSource> {
    let mut sources = Vec::new();
    for (node, path) in walk(document) {
        let ty = str_of(node, "type");
        if ty == Some("image") {
            sources.push(ImageSource {
                path: format!("{path}.src"),
                src: str_of(node, "src").unwrap_or_default().to_owned(),
            });
        }
        if ty == Some("raw")
            && let Some(root) = node.get("root")
        {
            for (path, src) in crate::raw::images(root, &path) {
                sources.push(ImageSource { path, src });
            }
        }
        if ty == Some("select") {
            for (i, option) in nodes(node, "options").iter().enumerate() {
                if let Some(image) = option.get("image") {
                    sources.push(ImageSource {
                        path: format!("{path}.options[{i}].image.src"),
                        src: str_of(image, "src").unwrap_or_default().to_owned(),
                    });
                }
            }
        }
        if ty == Some("gallery") || ty == Some("list") {
            for (i, item) in nodes(node, "items").iter().enumerate() {
                if let Some(image) = item.get("image") {
                    sources.push(ImageSource {
                        path: format!("{path}.items[{i}].image.src"),
                        src: str_of(image, "src").unwrap_or_default().to_owned(),
                    });
                }
            }
        }
    }
    sources
}

pub(crate) fn identity(node: &Json) -> usize {
    std::ptr::from_ref(node) as usize
}

/// The render key of every node: its `id` when it has one, otherwise its type, numbered from
/// the second of that type on in document order (`stat`, `stat-2`), skipping any key an id
/// already holds. The same document always gets the same keys.
pub(crate) fn node_keys(document: &Json) -> HashMap<usize, String> {
    let all = walk(document);
    let mut taken: HashSet<String> = all
        .iter()
        .filter_map(|(n, _)| str_of(n, "id").map(str::to_owned))
        .collect();
    let mut counts: HashMap<&str, usize> = HashMap::new();
    let mut keys = HashMap::new();
    for (node, _) in all {
        if let Some(id) = str_of(node, "id") {
            keys.insert(identity(node), id.to_owned());
            continue;
        }
        let ty = str_of(node, "type").unwrap_or_default();
        let key = loop {
            let count = counts.entry(ty).or_insert(0);
            *count += 1;
            let key = if *count == 1 {
                ty.to_owned()
            } else {
                format!("{ty}-{count}")
            };
            if !taken.contains(&key) {
                break key;
            }
        };
        taken.insert(key.clone());
        keys.insert(identity(node), key);
    }
    keys
}

/// Props as a component writes them: in order, leaving out the ones it does not set.
#[derive(Default)]
struct Props(Object);

impl Props {
    fn new() -> Self {
        Self::default()
    }

    fn set(mut self, key: &str, value: impl Into<Json>) -> Self {
        self.0.insert(key, value.into());
        self
    }

    fn opt(mut self, key: &str, value: Option<impl Into<Json>>) -> Self {
        if let Some(v) = value {
            self.0.insert(key, v.into());
        }
        self
    }
}

fn row(props: Props) -> Props {
    props.set("direction", "row")
}

/// Text as spans: plain text is one span.
enum Spans {
    Plain(String),
    Parsed(Vec<Json>),
}

fn plain(text: &str) -> Spans {
    Spans::Plain(text.to_owned())
}

/// Compiles a valid authoring document whose image sources all resolved, by `src`, into its
/// render document. A source missing from `images` is refused, since the caller must resolve
/// every one ([`image_sources`]). Each node's outermost primitive takes the node's key, and the
/// primitives inside it are keyed below it (`revenue.label`), so an action reports against the
/// node.
pub fn compile(document: &Json, images: &HashMap<String, Image>) -> Result<Json, String> {
    compile_with_pages(document, images, &HashMap::new())
}

/// [`compile`] of a widget's card, whose `html` pages resolved, by `src`, to the files of
/// `pages` ([`page_sources`]).
pub fn compile_with_pages(
    document: &Json,
    images: &HashMap<String, Image>,
    pages: &HashMap<String, String>,
) -> Result<Json, String> {
    let root_node = document
        .get("root")
        .ok_or_else(|| "The Gen UI document has no root.".to_owned())?;
    let mut c = Compiler {
        keys: node_keys(document),
        out: HashMap::new(),
        viewers: Object::new(),
        images,
        pages,
    };
    let root = c.lower(
        root_node,
        Place {
            in_card: false,
            in_section: false,
            action: None,
        },
    )?;
    // Elements are listed from the root down, each before what it holds, so the document reads
    // in the order it draws.
    let mut ordered = Object::new();
    let mut stack = vec![root.clone()];
    while let Some(key) = stack.pop() {
        let Some(element) = c.out.get(&key) else {
            continue;
        };
        ordered.insert(key.clone(), element.clone());
        let mut next: Vec<String> = Vec::new();
        for child in nodes(element, "children") {
            next.extend(child.as_str().map(str::to_owned));
        }
        if let Some(slots) = element.get("slots").and_then(Json::as_object) {
            for (_, ids) in slots.iter() {
                for id in ids.as_array().unwrap_or_default() {
                    next.extend(id.as_str().map(str::to_owned));
                }
            }
        }
        stack.extend(next.into_iter().rev());
    }
    let mut out = Object::new();
    out.insert("genuiRender", Json::Number(1.0));
    out.insert("compiler", Json::from(COMPILER_VERSION));
    if let Some(fallback) = document.get("fallback") {
        out.insert("fallback", fallback.clone());
    }
    out.insert("root", Json::String(root));
    if !c.viewers.is_empty() {
        out.insert("viewers", Json::Object(c.viewers));
    }
    out.insert("elements", Json::Object(ordered));
    Ok(Json::Object(out))
}

struct Compiler<'a> {
    keys: HashMap<usize, String>,
    out: HashMap<String, Json>,
    viewers: Object,
    images: &'a HashMap<String, Image>,
    pages: &'a HashMap<String, String>,
}

type Lowered = Result<String, String>;

impl Compiler<'_> {
    fn add(
        &mut self,
        key: String,
        ty: &str,
        props: Props,
        children: Option<Vec<String>>,
    ) -> String {
        let mut element = Object::new();
        element.insert("type", Json::from(ty));
        element.insert("props", Json::Object(props.0));
        if let Some(children) = children {
            element.insert(
                "children",
                Json::Array(children.into_iter().map(Json::String).collect()),
            );
        }
        self.out.insert(key.clone(), Json::Object(element));
        key
    }

    fn container(&mut self, key: String, props: Props, children: Vec<String>) -> String {
        self.add(key, "box", props, Some(children))
    }

    fn text(&mut self, key: String, spans: Spans, role: &str, extra: Props) -> String {
        let spans = match spans {
            Spans::Plain(text) => vec![Json::Object(
                [("text", Json::String(text))].into_iter().collect(),
            )],
            Spans::Parsed(spans) => spans,
        };
        let mut props = Props::new()
            .set("spans", Json::Array(spans))
            .set("role", role);
        for (k, v) in extra.0.iter() {
            props.0.insert(k, v.clone());
        }
        self.add(key, "text", props, None)
    }

    fn icon(&mut self, key: String, name: &str, role: &str, tone: Option<&str>) -> String {
        let props = Props::new()
            .set("name", name)
            .opt("tone", tone)
            .set("role", role);
        self.add(key, "icon", props, None)
    }

    /// A pill from a badge value: `{ text, tone?, icon? }`.
    fn pill(&mut self, key: String, badge: &Json) -> String {
        let props = Props::new()
            .opt("text", badge.get("text").cloned())
            .opt("tone", badge.get("tone").cloned())
            .opt("icon", badge.get("icon").cloned());
        self.add(key, "pill", props, None)
    }

    /// Components name pictures by `src`, raw images by `file`.
    fn measured(&self, source: &Json) -> Result<Props, String> {
        let src = str_of(source, "src")
            .or_else(|| str_of(source, "file"))
            .unwrap_or_default();
        let stored = self
            .images
            .get(src)
            .ok_or_else(|| format!("The image {src} was not resolved."))?;
        Ok(Props::new()
            .set("file", stored.file.as_str())
            .set("width", f64::from(stored.width))
            .set("height", f64::from(stored.height))
            .set("thumbhash", stored.thumbhash.as_str())
            .opt("alt", source.get("alt").cloned()))
    }

    /// When a picture plays; `None` for a still one.
    fn animate(&self, source: &Json) -> Option<&'static str> {
        let src = str_of(source, "src").or_else(|| str_of(source, "file"))?;
        self.images.get(src).filter(|i| i.animated)?;
        Some(match str_of(source, "animate") {
            Some("once") => "once",
            Some("hover") => "hover",
            Some("once-hover") => "once-hover",
            _ => "always",
        })
    }

    /// Register once per logical picture, even if two switch branches draw it. The index is
    /// its position among the group's previewable pictures, including any behind a +N tile.
    fn viewer(
        &mut self,
        group: &str,
        source: &Json,
        caption: Option<&str>,
    ) -> Result<Option<Json>, String> {
        if !preview(source) {
            return Ok(None);
        }
        let item = Json::Object(self.measured(source)?.opt("caption", caption).0);
        let index = if let Some(Json::Array(items)) = self.viewers.get_mut(group) {
            items.push(item);
            items.len() - 1
        } else {
            self.viewers.insert(group, Json::Array(vec![item]));
            0
        };
        Ok(Some(Json::Object(
            Props::new()
                .set("group", group)
                .set("index", index as f64)
                .0,
        )))
    }

    fn image(
        &mut self,
        key: String,
        source: &Json,
        shape: &str,
        role: &str,
        extra: Props,
    ) -> Lowered {
        let mut props = self
            .measured(source)?
            .set("shape", shape)
            .set("role", role)
            .opt("animate", self.animate(source));
        for (k, v) in extra.0.iter() {
            props.0.insert(k, v.clone());
        }
        Ok(self.add(key, "image", props, None))
    }

    /// A horizontal bar chart: per label, its name and formatted value on a line and a bar of
    /// the value's share of the largest, or of `yMax`, in the series' colour or the accent.
    fn hbar(&mut self, key: String, chart: &Json) -> String {
        let labels = nodes(chart, "labels");
        let series = nodes(chart, "series").first();
        let values = series
            .and_then(|s| s.get("values"))
            .and_then(Json::as_array)
            .unwrap_or_default();
        let value = |i: usize| values.get(i).and_then(Json::as_f64);
        let largest = (0..labels.len())
            .filter_map(value)
            .fold(0f64, f64::max)
            .max(chart.get("yMax").and_then(Json::as_f64).unwrap_or(0.0));
        let tone = series
            .and_then(|s| s.get("color"))
            .and_then(Json::as_str)
            .unwrap_or("accent")
            .to_owned();
        let format = chart.get("format");
        let mut rows = Vec::new();
        for (i, label) in labels.iter().enumerate() {
            let at = format!("{key}.{i}");
            let v = value(i);
            let name = self.text(
                format!("{at}.label"),
                plain(label.as_str().unwrap_or_default()),
                "label",
                Props::new(),
            );
            let shown = v.map_or_else(|| "no value".to_owned(), |v| format_number(v, format));
            let amount = self.text(
                format!("{at}.value"),
                plain(&shown),
                "detail",
                Props::new().set("align", "end"),
            );
            let line = self.container(
                format!("{at}.line"),
                row(Props::new())
                    .set("gap", "inline")
                    .set("align", "baseline")
                    .set("justify", "between"),
                vec![name, amount],
            );
            let share = match v {
                Some(v) if largest > 0.0 => (v / largest * 1e4).round().clamp(0.0, 1e4) / 1e4,
                _ => 0.0,
            };
            let bar = self.add(
                format!("{at}.bar"),
                "bar",
                Props::new().set("value", share).set("tone", tone.as_str()),
                None,
            );
            rows.push(self.container(at, Props::new().set("gap", "labeled"), vec![line, bar]));
        }
        self.container(key, Props::new().set("gap", "items"), rows)
    }

    /// A `raw` tree, element by element: its root keyed `key` and every element below it
    /// `key.N`, numbered in document order, each passed through as written but for an
    /// `image`, whose `file` becomes the stored picture it names, measured.
    fn raw(&mut self, key: String, element: &Json, next: &mut usize, in_press: bool) -> Lowered {
        let ty = str_of(element, "type").unwrap_or_default().to_owned();
        let in_press = in_press || ty == "press";
        let given = element.get("props").unwrap_or(&Json::Null);
        let props = if ty == "image" {
            let mut measured = self.measured(given)?;
            for (k, v) in given.as_object().into_iter().flat_map(Object::iter) {
                if !matches!(k, "file" | "alt" | "preview" | "animate") {
                    measured.0.insert(k, v.clone());
                }
            }
            measured = measured.opt("animate", self.animate(given));
            if !in_press {
                measured = measured.opt("viewer", self.viewer(&key, given, None)?);
            }
            measured
        } else {
            Props(given.as_object().cloned().unwrap_or_default())
        };
        let child_key = |next: &mut usize| {
            *next += 1;
            format!("{}.{next}", key.split('.').next().unwrap_or(&key))
        };
        let children = match element.get("children").and_then(Json::as_array) {
            Some(children) => {
                let mut keys = Vec::new();
                for child in children {
                    let k = child_key(next);
                    keys.push(self.raw(k, child, next, in_press)?);
                }
                Some(keys)
            }
            None => None,
        };
        let mut slots = Object::new();
        if let Some(given) = element.get("slots").and_then(Json::as_object) {
            for (slot, elements) in given.iter() {
                let mut keys = Vec::new();
                for child in elements.as_array().unwrap_or_default() {
                    let k = child_key(next);
                    keys.push(Json::String(self.raw(k, child, next, in_press)?));
                }
                slots.insert(slot, Json::Array(keys));
            }
        }
        let key = self.add(key, &ty, props, children);
        if !slots.is_empty()
            && let Some(Json::Object(element)) = self.out.get_mut(&key)
        {
            element.insert("slots", Json::Object(slots));
        }
        Ok(key)
    }

    fn press(
        &mut self,
        key: String,
        action: Option<&Json>,
        child: String,
        role: Option<&str>,
    ) -> String {
        match action {
            None => child,
            Some(action) => {
                let props = Props::new().set("action", action.clone()).opt("role", role);
                self.add(key, "press", props, Some(vec![child]))
            }
        }
    }

    fn switch(&mut self, key: String, compact: String, regular: String) -> String {
        let mut slots = Object::new();
        slots.insert("compact", Json::Array(vec![Json::String(compact)]));
        slots.insert("regular", Json::Array(vec![Json::String(regular)]));
        let mut element = Object::new();
        element.insert("type", Json::from("switch"));
        element.insert("props", Json::Object(Object::new()));
        element.insert("slots", Json::Object(slots));
        self.out.insert(key.clone(), Json::Object(element));
        key
    }

    fn children(&mut self, node: &Json, within: Place) -> Result<Vec<String>, String> {
        nodes(node, "children")
            .iter()
            .map(|child| self.lower(child, within))
            .collect()
    }

    fn lower(&mut self, node: &Json, place: Place) -> Lowered {
        let key = self
            .keys
            .get(&identity(node))
            .cloned()
            .ok_or_else(|| "A Gen UI node has no key.".to_owned())?;
        let inner = Place {
            in_card: place.in_card,
            in_section: place.in_section,
            action: None,
        };
        let s = |k: &str| str_of(node, k);
        let ty = s("type").unwrap_or_default();
        Ok(match ty {
            "card" => {
                let nested = place.in_card;
                let mut parts = Vec::new();
                let (title, subtitle, glyph, badge) =
                    (s("title"), s("subtitle"), s("icon"), node.get("badge"));
                if !nested
                    && (title.is_some() || subtitle.is_some() || glyph.is_some() || badge.is_some())
                {
                    let mut header = Vec::new();
                    if let Some(glyph) = glyph {
                        header.push(self.icon(format!("{key}.icon"), glyph, "leading", None));
                    }
                    let mut heading = Vec::new();
                    if let Some(title) = title {
                        heading.push(self.text(
                            format!("{key}.title"),
                            plain(title),
                            "title",
                            Props::new(),
                        ));
                    }
                    if let Some(subtitle) = subtitle {
                        heading.push(self.text(
                            format!("{key}.subtitle"),
                            plain(subtitle),
                            "subtitle",
                            Props::new(),
                        ));
                    }
                    if heading.len() == 1 && glyph.is_none() {
                        header.push(heading.remove(0));
                    } else if !heading.is_empty() {
                        header.push(self.container(
                            format!("{key}.heading"),
                            Props::new().set("gap", "tight").set("grow", true),
                            heading,
                        ));
                    }
                    if let Some(badge) = badge {
                        header.push(self.pill(format!("{key}.badge"), badge));
                    }
                    parts.push(
                        self.container(
                            format!("{key}.header"),
                            Props::new()
                                .set("role", "header")
                                .set("direction", "row")
                                .set("gap", "inline")
                                .set("align", "start")
                                .set("justify", "between"),
                            header,
                        ),
                    );
                }
                parts.extend(self.children(
                    node,
                    Place {
                        in_card: true,
                        in_section: place.in_section,
                        action: None,
                    },
                )?);
                let actions = nodes(node, "actions");
                if !actions.is_empty() {
                    let lowered = actions
                        .iter()
                        .enumerate()
                        .map(|(i, a)| {
                            self.lower(
                                a,
                                Place {
                                    in_card: true,
                                    in_section: false,
                                    action: Some(i),
                                },
                            )
                        })
                        .collect::<Result<Vec<_>, _>>()?;
                    parts.push(
                        self.container(
                            format!("{key}.actions"),
                            Props::new()
                                .set("role", "actions")
                                .set("direction", "row")
                                .set("gap", "inline")
                                .set("wrap", true),
                            lowered,
                        ),
                    );
                }
                // A card inside a card keeps its content and actions but not its frame or header.
                let role = if nested { "plain" } else { "card" };
                let mut props = Props::new().set("role", role).set("gap", "blocks");
                if !nested
                    && let [only] = parts.as_slice()
                    && self.out.get(only).and_then(|e| str_of(e, "type")) == Some("html")
                {
                    props = props.set("flush", true);
                }
                self.container(key, props, parts)
            }
            "stack" => {
                let children = self.children(node, inner)?;
                self.container(key, Props::new().set("gap", "blocks"), children)
            }
            "row" => {
                // Up to three stats always sit side by side, even on a phone.
                let all = nodes(node, "children");
                let fits = all.iter().all(|c| str_of(c, "type") == Some("stat")) && all.len() <= 3;
                let children = self.children(node, inner)?;
                self.container(
                    key,
                    row(Props::new())
                        .set("gap", "blocks")
                        .set("align", "start")
                        .set("equal", true)
                        .set("wrap", !fits),
                    children,
                )
            }
            "section" => {
                let content = self.children(
                    node,
                    Place {
                        in_card: place.in_card,
                        in_section: true,
                        action: None,
                    },
                )?;
                let body = if content.len() > 1 {
                    vec![self.container(
                        format!("{key}.content"),
                        Props::new().set("gap", "blocks"),
                        content,
                    )]
                } else {
                    content
                };
                // Sections do not nest: one inside another is plain children under its title.
                let title = self.text(
                    format!("{key}.title"),
                    plain(s("title").unwrap_or_default()),
                    if place.in_section { "label" } else { "heading" },
                    Props::new(),
                );
                let mut children = vec![title];
                children.extend(body);
                let role = if place.in_section { "plain" } else { "section" };
                self.container(
                    key,
                    Props::new().set("role", role).set("gap", "heading"),
                    children,
                )
            }
            "text" => {
                let role = match s("variant") {
                    Some("title") => "heading",
                    Some("caption") => "note",
                    _ => "body",
                };
                let spans = Spans::Parsed(parse_inline(s("text").unwrap_or_default()));
                self.text(key, spans, role, Props::new().opt("tone", s("tone")))
            }
            "badge" => self.pill(key, node),
            "stat" => {
                let trend = s("trend");
                let tone = s("tone").unwrap_or(match trend {
                    Some("up") => "success",
                    Some("down") => "danger",
                    _ => "neutral",
                });
                let mut line = vec![self.text(
                    format!("{key}.value"),
                    plain(s("value").unwrap_or_default()),
                    "value",
                    Props::new().set("fixed", true),
                )];
                if let Some(delta) = s("delta") {
                    // The arrow and its delta stay together when the line wraps.
                    let mut change = Vec::new();
                    if let Some(trend) = trend {
                        let arrow = match trend {
                            "up" => "arrow-up",
                            "down" => "arrow-down",
                            _ => "arrow-right",
                        };
                        change.push(self.icon(format!("{key}.trend"), arrow, "inline", Some(tone)));
                    }
                    change.push(self.text(
                        format!("{key}.delta"),
                        plain(delta),
                        "delta",
                        Props::new().set("tone", tone).set("fixed", true),
                    ));
                    line.push(
                        self.container(
                            format!("{key}.change"),
                            row(Props::new())
                                .set("gap", "inline")
                                .set("align", "baseline")
                                .set("wrap", false),
                            change,
                        ),
                    );
                }
                if let Some(label) = s("deltaLabel") {
                    line.push(self.text(
                        format!("{key}.deltaLabel"),
                        plain(label),
                        "note",
                        Props::new(),
                    ));
                }
                let label = self.text(
                    format!("{key}.label"),
                    plain(s("label").unwrap_or_default()),
                    "label",
                    Props::new(),
                );
                let line = self.container(
                    format!("{key}.line"),
                    row(Props::new())
                        .set("gap", "inline")
                        .set("align", "baseline")
                        .set("wrap", true),
                    line,
                );
                let mut children = vec![label, line];
                if let Some(spark) = node.get("spark") {
                    children.push(self.add(
                        format!("{key}.spark"),
                        "spark",
                        Props::new().set("values", spark.clone()).set("tone", tone),
                        None,
                    ));
                }
                self.container(key, Props::new().set("gap", "related"), children)
            }
            "keyvalue" => self.keyvalue(key, nodes(node, "items")),
            "callout" => {
                let tone = s("tone").unwrap_or("neutral");
                let glyph = s("icon").unwrap_or(match tone {
                    "success" => "check",
                    "warning" | "danger" => "alert",
                    _ => "info",
                });
                let body = parse_inline(s("text").unwrap_or_default());
                let spans = match s("title") {
                    None => body,
                    Some(title) => {
                        let mut spans = vec![
                            Json::Object(
                                [("text", Json::from(title)), ("strong", Json::Bool(true))]
                                    .into_iter()
                                    .collect(),
                            ),
                            Json::Object([("text", Json::from(" "))].into_iter().collect()),
                        ];
                        spans.extend(body);
                        spans
                    }
                };
                let icon = self.icon(format!("{key}.icon"), glyph, "leading", Some(tone));
                let text = self.text(
                    format!("{key}.text"),
                    Spans::Parsed(spans),
                    "body",
                    Props::new(),
                );
                self.container(
                    key,
                    Props::new()
                        .set("role", "notice")
                        .set("tone", tone)
                        .set("direction", "row")
                        .set("gap", "inline")
                        .set("align", "start"),
                    vec![icon, text],
                )
            }
            "code" => self.add(
                key,
                "code",
                Props::new()
                    .opt("text", s("text"))
                    .opt("language", s("language"))
                    .opt("title", s("title")),
                None,
            ),
            "chart" => {
                let hbar = s("kind") == Some("hbar");
                // Axis titles belong to a plot; an hbar has none.
                let (y_title, x_title) = if hbar {
                    (None, None)
                } else {
                    (s("yTitle"), s("xTitle"))
                };
                if s("caption").is_none() && y_title.is_none() && x_title.is_none() {
                    return Ok(if hbar {
                        self.hbar(key, node)
                    } else {
                        let plot = compile_chart(node.as_object().unwrap_or(&Object::new()));
                        self.add(key, "plot", Props(plot), None)
                    });
                }
                let mut parts = Vec::new();
                if let Some(title) = y_title {
                    parts.push(self.text(
                        format!("{key}.yTitle"),
                        plain(title),
                        "note",
                        Props::new(),
                    ));
                }
                parts.push(if hbar {
                    self.hbar(format!("{key}.plot"), node)
                } else {
                    let plot = compile_chart(node.as_object().unwrap_or(&Object::new()));
                    self.add(format!("{key}.plot"), "plot", Props(plot), None)
                });
                if let Some(title) = x_title {
                    parts.push(self.text(
                        format!("{key}.xTitle"),
                        plain(title),
                        "note",
                        Props::new().set("align", "end"),
                    ));
                }
                if let Some(caption) = s("caption") {
                    parts.push(self.text(
                        format!("{key}.caption"),
                        plain(caption),
                        "note",
                        Props::new(),
                    ));
                }
                self.container(key, Props::new().set("gap", "labeled"), parts)
            }
            "diff" => {
                let context = node
                    .get("context")
                    .and_then(Json::as_f64)
                    .map_or(3, |n| n as usize);
                let text = match s("diff") {
                    Some(diff) => Some(diff.to_owned()),
                    None => crate::diff::unified(
                        s("before").unwrap_or_default(),
                        s("after").unwrap_or_default(),
                        context,
                    ),
                };
                match text {
                    Some(text) => self.add(
                        key,
                        "code",
                        Props::new()
                            .set("text", text)
                            .set("language", "diff")
                            .opt("title", s("file")),
                        None,
                    ),
                    None => {
                        let words = match s("file") {
                            Some(file) => format!("No changes to {file}."),
                            None => "No changes.".to_owned(),
                        };
                        self.text(
                            key,
                            plain(&words),
                            "note",
                            Props::new().set("tone", "muted"),
                        )
                    }
                }
            }
            "raw" => {
                let root = node.get("root").unwrap_or(&Json::Null);
                let mut next = 0;
                self.raw(key, root, &mut next, false)?
            }
            "table" => self.table(key, node),
            "list" => self.list(key, node)?,
            "steps" => {
                let items = nodes(node, "items");
                let mut rows = Vec::new();
                for (i, item) in items.iter().enumerate() {
                    let at = format!("{key}.{i}");
                    let status = str_of(item, "status").unwrap_or_default();
                    let tone = match status {
                        "pending" => Some("muted"),
                        "failed" => Some("danger"),
                        _ => None,
                    };
                    let mut texts = vec![self.text(
                        format!("{at}.title"),
                        plain(str_of(item, "title").unwrap_or_default()),
                        "item",
                        Props::new().opt("tone", tone),
                    )];
                    if let Some(detail) = str_of(item, "detail") {
                        texts.push(self.text(
                            format!("{at}.detail"),
                            plain(detail),
                            "detail",
                            Props::new(),
                        ));
                    }
                    let marker = self.add(
                        format!("{at}.marker"),
                        "marker",
                        Props::new()
                            .set("status", status)
                            .opt("rail", (i + 1 < items.len()).then_some(true)),
                        None,
                    );
                    let texts = self.container(
                        format!("{at}.texts"),
                        Props::new().set("gap", "related").set("grow", true),
                        texts,
                    );
                    let mut parts = vec![marker, texts];
                    if let Some(time) = str_of(item, "time") {
                        parts.push(self.text(
                            format!("{at}.time"),
                            plain(time),
                            "trailing",
                            Props::new().set("fixed", true),
                        ));
                    }
                    rows.push(self.container(
                        at,
                        row(Props::new()).set("gap", "inline").set("align", "start"),
                        parts,
                    ));
                }
                self.container(key, Props::new().set("gap", "items"), rows)
            }
            "progress" => {
                let mut line = Vec::new();
                if let Some(label) = s("label") {
                    line.push(self.text(
                        format!("{key}.label"),
                        plain(label),
                        "label",
                        Props::new(),
                    ));
                }
                if let Some(detail) = s("detail") {
                    line.push(self.text(
                        format!("{key}.detail"),
                        plain(detail),
                        "detail",
                        Props::new().set("align", "end"),
                    ));
                }
                let mut parts = Vec::new();
                if !line.is_empty() {
                    parts.push(
                        self.container(
                            format!("{key}.line"),
                            row(Props::new())
                                .set("gap", "inline")
                                .set("align", "baseline")
                                .set("justify", "between"),
                            line,
                        ),
                    );
                }
                let value = node.get("value").and_then(Json::as_f64).unwrap_or(0.0);
                parts.push(
                    self.add(
                        format!("{key}.bar"),
                        "bar",
                        Props::new()
                            .set("value", 1f64.min(0f64.max(value)))
                            .opt("tone", s("tone")),
                        None,
                    ),
                );
                self.container(key, Props::new().set("gap", "labeled"), parts)
            }
            "gallery" => self.gallery(key, node)?,
            "html" => {
                let src = s("src").unwrap_or_default();
                let file = self
                    .pages
                    .get(src)
                    .ok_or_else(|| format!("The page {src} was not resolved."))?;
                let props = Props::new()
                    .set("file", file.as_str())
                    .opt("title", s("title"))
                    .set("height", s("height").unwrap_or("medium"));
                self.add(key, "html", props, None)
            }
            "image" => {
                let shape = s("aspect").unwrap_or("landscape");
                let extra = Props::new()
                    .opt("maxHeight", s("maxHeight"))
                    .opt("viewer", self.viewer(&key, node, s("caption"))?);
                match s("caption") {
                    None => self.image(key, node, shape, "figure", extra)?,
                    Some(caption) => {
                        let image =
                            self.image(format!("{key}.image"), node, shape, "figure", extra)?;
                        let caption = self.text(
                            format!("{key}.caption"),
                            plain(caption),
                            "note",
                            Props::new(),
                        );
                        self.container(
                            key,
                            Props::new().set("gap", "related"),
                            vec![image, caption],
                        )
                    }
                }
            }
            "button" => {
                let variant = s("variant").unwrap_or(if place.action == Some(0) {
                    "primary"
                } else {
                    "secondary"
                });
                self.add(
                    key,
                    "button",
                    Props::new()
                        .opt("label", s("label"))
                        .opt("action", node.get("action").cloned())
                        .opt("icon", s("icon"))
                        .set("variant", variant)
                        .opt("tone", s("tone")),
                    None,
                )
            }
            "choices" => self.choices(key, node),
            "textfield" | "toggle" | "select" => self.input(key, node)?,
            other => return Err(format!("Gen UI has no lowering for {other}.")),
        })
    }

    fn keyvalue(&mut self, key: String, items: &[Json]) -> String {
        let leading = if items.iter().any(|i| i.get("icon").is_some()) {
            "icon"
        } else {
            "none"
        };
        let label = |c: &mut Self, at: &str, item: &Json| {
            c.text(
                format!("{at}.label"),
                plain(str_of(item, "label").unwrap_or_default()),
                "label",
                Props::new(),
            )
        };
        let mut rows = Vec::new();
        for (i, item) in items.iter().enumerate() {
            let at = format!("{key}.compact.{i}");
            // The icon leads the row directly, as a list row's does.
            let mut parts = Vec::new();
            if let Some(glyph) = str_of(item, "icon") {
                parts.push(self.icon(format!("{at}.icon"), glyph, "leading", None));
            }
            let name = label(self, &at, item);
            parts.push(self.container(
                format!("{at}.texts"),
                Props::new().set("grow", true),
                vec![name],
            ));
            parts.push(
                self.text(
                    format!("{at}.value"),
                    plain(str_of(item, "value").unwrap_or_default()),
                    "body",
                    Props::new()
                        .opt("tone", str_of(item, "tone"))
                        .set("align", "end")
                        .set("fixed", true),
                ),
            );
            // An icon is centred on its row, as in a list; text rows align label and value on
            // their baseline.
            let line = self.container(
                at.clone(),
                Props::new()
                    .set("role", "item")
                    .set("direction", "row")
                    .set("gap", "inline")
                    .set(
                        "align",
                        if leading == "icon" {
                            "center"
                        } else {
                            "baseline"
                        },
                    )
                    .set("leading", leading),
                parts,
            );
            rows.push(self.press(
                format!("{at}.press"),
                item.get("action"),
                line,
                Some("item"),
            ));
        }
        let compact = self.container(
            format!("{key}.compact"),
            Props::new()
                .set("gap", "items")
                .set("divide", "full")
                .set("leading", leading),
            rows,
        );
        let mut cells = Vec::new();
        for (i, item) in items.iter().enumerate() {
            let at = format!("{key}.regular.{i}");
            if leading != "none" {
                cells.push(match str_of(item, "icon") {
                    None => self.container(format!("{at}.icon"), Props::new(), Vec::new()),
                    Some(glyph) => self.icon(format!("{at}.icon"), glyph, "leading", None),
                });
            }
            cells.push(label(self, &at, item));
            let value = self.text(
                format!("{at}.value"),
                plain(str_of(item, "value").unwrap_or_default()),
                "body",
                Props::new()
                    .opt("tone", str_of(item, "tone"))
                    .set("fixed", true),
            );
            cells.push(self.press(format!("{at}.press"), item.get("action"), value, None));
        }
        // With any icon, icons get a column of their own so labels share an edge.
        let mut columns = Vec::new();
        if leading == "icon" {
            columns.push(column("auto", None));
        }
        columns.extend([column("auto", None), column("fill", None)]);
        let regular = self.add(
            format!("{key}.regular"),
            "grid",
            Props::new()
                .set("columns", Json::Array(columns))
                .set("density", "pairs"),
            Some(cells),
        );
        self.switch(key, compact, regular)
    }

    fn cell(&mut self, at: String, kind: &str, value: Option<&Json>, role: Option<&str>) -> String {
        let (text, tone) = match value {
            Some(Json::String(s)) => (s.clone(), None),
            Some(v) => (
                str_of(v, "text").unwrap_or_default().to_owned(),
                v.get("tone").cloned(),
            ),
            None => (String::new(), None),
        };
        if kind == "badge" && !text.is_empty() {
            let badge = Json::Object(Props::new().set("text", text.as_str()).opt("tone", tone).0);
            return self.pill(at, &badge);
        }
        let spans = if kind == "code" && !text.is_empty() {
            Spans::Parsed(vec![Json::Object(
                [("text", Json::String(text)), ("code", Json::Bool(true))]
                    .into_iter()
                    .collect(),
            )])
        } else {
            Spans::Plain(text)
        };
        let role = role.unwrap_or(if kind == "number" { "number" } else { "cell" });
        // A grid cell takes its column's alignment, so the text carries none.
        self.text(
            at,
            spans,
            role,
            Props::new()
                .opt("tone", tone)
                .opt("fixed", (kind == "number").then_some(true)),
        )
    }

    fn table_grid(&mut self, at: String, columns: &[Json], rows: &[Json]) -> String {
        let kind_of = |c: &Json| str_of(c, "kind").unwrap_or("text").to_owned();
        let layout: Vec<Json> = columns
            .iter()
            .enumerate()
            .map(|(i, c)| {
                let align = str_of(c, "align").or((kind_of(c) == "number").then_some("end"));
                Json::Object(
                    Props::new()
                        .set("width", if i == 0 { "fill" } else { "auto" })
                        .opt("align", align)
                        .0,
                )
            })
            .collect();
        let mut cells = Vec::new();
        for (i, c) in columns.iter().enumerate() {
            cells.push(self.text(
                format!("{at}.head.{i}"),
                plain(str_of(c, "label").unwrap_or_default()),
                "column",
                Props::new(),
            ));
        }
        for (r, row) in rows.iter().enumerate() {
            for (i, c) in columns.iter().enumerate() {
                let value = row.get(str_of(c, "key").unwrap_or_default());
                cells.push(self.cell(
                    format!("{at}.{r}.{i}"),
                    &kind_of(c),
                    value,
                    (i == 0).then_some("rowhead"),
                ));
            }
        }
        self.add(
            at,
            "grid",
            Props::new()
                .set("columns", Json::Array(layout))
                .set("density", "table")
                .set("divide", true)
                .set("header", true),
            Some(cells),
        )
    }

    fn table(&mut self, key: String, node: &Json) -> String {
        let columns = nodes(node, "columns");
        let rows = nodes(node, "rows");
        let kind_of = |c: &Json| str_of(c, "kind").unwrap_or("text").to_owned();
        let regular = self.table_grid(format!("{key}.regular"), columns, rows);
        let compact = if columns.len() <= 3 {
            self.table_grid(format!("{key}.compact"), columns, rows)
        } else {
            let mut blocks = Vec::new();
            let first = &columns[0];
            let rest = &columns[1..];
            let badge = rest
                .iter()
                .position(|c| kind_of(c) == "badge")
                .map(|i| i + 1);
            for (r, row) in rows.iter().enumerate() {
                let at = format!("{key}.compact.{r}");
                let value_of = |c: &Json| row.get(str_of(c, "key").unwrap_or_default());
                let mut title = vec![self.cell(
                    format!("{at}.title"),
                    "text",
                    value_of(first),
                    Some("rowhead"),
                )];
                if let Some(b) = badge
                    && let Some(value) = value_of(&columns[b])
                {
                    title.push(self.cell(format!("{at}.badge"), "badge", Some(value), None));
                }
                let mut fields = Vec::new();
                for (index, c) in columns.iter().enumerate().skip(1) {
                    if Some(index) == badge {
                        continue;
                    }
                    fields.push(self.text(
                        format!("{at}.{index}.label"),
                        plain(str_of(c, "label").unwrap_or_default()),
                        "label",
                        Props::new(),
                    ));
                    fields.push(self.cell(
                        format!("{at}.{index}.value"),
                        &kind_of(c),
                        value_of(c),
                        None,
                    ));
                }
                let line = self.container(format!("{at}.line"), row_props_between("center"), title);
                // On a phone each value sits at the trailing edge.
                let fields = self.add(
                    format!("{at}.fields"),
                    "grid",
                    Props::new()
                        .set(
                            "columns",
                            Json::Array(vec![column("auto", None), column("fill", Some("end"))]),
                        )
                        .set("density", "pairs"),
                    Some(fields),
                );
                blocks.push(self.container(
                    at,
                    Props::new().set("role", "record").set("gap", "related"),
                    vec![line, fields],
                ));
            }
            self.container(
                format!("{key}.compact"),
                Props::new().set("gap", "items").set("divide", "full"),
                blocks,
            )
        };
        let caption = str_of(node, "caption");
        let alone = !rows.is_empty() && caption.is_none();
        let at = if alone {
            key.clone()
        } else {
            format!("{key}.table")
        };
        let mut parts = vec![self.switch(at, compact, regular)];
        if rows.is_empty() {
            parts.push(self.text(
                format!("{key}.empty"),
                plain("No rows"),
                "note",
                Props::new(),
            ));
        }
        if let Some(caption) = caption {
            parts.push(self.text(
                format!("{key}.caption"),
                plain(caption),
                "note",
                Props::new(),
            ));
        }
        if parts.len() == 1 {
            parts.remove(0)
        } else {
            self.container(key, Props::new().set("gap", "labeled"), parts)
        }
    }

    fn list(&mut self, key: String, node: &Json) -> Lowered {
        let items = nodes(node, "items");
        let ordered = node.get("ordered") == Some(&Json::Bool(true));
        // Every row reserves the widest leading element of the list, so titles share an edge.
        const ORDER: [&str; 4] = ["none", "number", "icon", "thumb"];
        let leading = items
            .iter()
            .map(|item| {
                if item.get("image").is_some() {
                    3
                } else if ordered {
                    1
                } else if item.get("icon").is_some() {
                    2
                } else {
                    0
                }
            })
            .max()
            .map_or("none", |i| ORDER[i]);
        let row_props = || {
            Props::new()
                .set("role", "item")
                .set("direction", "row")
                .set("gap", "inline")
                .set("align", "center")
                .set("leading", leading)
        };
        let mut rows = Vec::new();
        for (i, item) in items.iter().enumerate() {
            let at = format!("{key}.{i}");
            let field = |k: &str| str_of(item, k);
            let viewer = match (item.get("image"), item.get("action")) {
                (Some(image), None) => self.viewer(&key, image, field("title"))?,
                _ => None,
            };
            let lead = |c: &mut Self, branch: &str| -> Result<Vec<String>, String> {
                if let Some(image) = item.get("image") {
                    return Ok(vec![c.image(
                        format!("{branch}.image"),
                        image,
                        "square",
                        "thumb",
                        Props::new().opt("viewer", viewer.clone()),
                    )?]);
                }
                if ordered {
                    return Ok(vec![c.text(
                        format!("{branch}.number"),
                        Spans::Plain(format!("{}.", i + 1)),
                        "ordinal",
                        Props::new(),
                    )]);
                }
                if let Some(glyph) = field("icon") {
                    return Ok(vec![c.icon(
                        format!("{branch}.icon"),
                        glyph,
                        "leading",
                        field("tone"),
                    )]);
                }
                Ok(Vec::new())
            };
            let title = |c: &mut Self, branch: &str| {
                c.text(
                    format!("{branch}.title"),
                    plain(field("title").unwrap_or_default()),
                    "item",
                    Props::new().set("overflow", "clamp"),
                )
            };
            let subtitle = |c: &mut Self, branch: &str| -> Vec<String> {
                field("subtitle")
                    .map(|t| {
                        c.text(
                            format!("{branch}.subtitle"),
                            plain(t),
                            "detail",
                            Props::new().set("overflow", "truncate"),
                        )
                    })
                    .into_iter()
                    .collect()
            };
            let trailing = |c: &mut Self, branch: &str| -> Vec<String> {
                field("trailing")
                    .map(|t| {
                        c.text(
                            format!("{branch}.trailing"),
                            plain(t),
                            "trailing",
                            Props::new().set("fixed", true),
                        )
                    })
                    .into_iter()
                    .collect()
            };
            let badge = |c: &mut Self, branch: &str| -> Vec<String> {
                item.get("badge")
                    .map(|b| c.pill(format!("{branch}.badge"), b))
                    .into_iter()
                    .collect()
            };
            let chevron = |c: &mut Self, branch: &str| -> Vec<String> {
                item.get("action")
                    .map(|_| {
                        c.icon(
                            format!("{branch}.chevron"),
                            "chevron-right",
                            "inline",
                            Some("muted"),
                        )
                    })
                    .into_iter()
                    .collect()
            };
            // Wide: badge, trailing text and chevron at the trailing edge.
            let regular = |c: &mut Self, branch: String| -> Lowered {
                let mut parts = lead(c, &branch)?;
                let mut texts = vec![title(c, &branch)];
                texts.extend(subtitle(c, &branch));
                parts.push(c.container(
                    format!("{branch}.texts"),
                    Props::new().set("gap", "related").set("grow", true),
                    texts,
                ));
                parts.extend(badge(c, &branch));
                parts.extend(trailing(c, &branch));
                parts.extend(chevron(c, &branch));
                Ok(c.container(branch, row_props(), parts))
            };
            let content = if item.get("badge").is_none() {
                regular(self, format!("{at}.row"))?
            } else {
                // Phones: trailing text on the title line, the badge on the subtitle line.
                let branch = format!("{at}.compact");
                let line_props = || row_props_between("baseline");
                let lines = if field("subtitle").is_none() {
                    let mut line = vec![title(self, &branch)];
                    line.extend(badge(self, &branch));
                    line.extend(trailing(self, &branch));
                    vec![self.container(format!("{branch}.line"), line_props(), line)]
                } else {
                    let mut line = vec![title(self, &branch)];
                    line.extend(trailing(self, &branch));
                    let first = self.container(format!("{branch}.line"), line_props(), line);
                    let mut sub = subtitle(self, &branch);
                    sub.extend(badge(self, &branch));
                    let second = self.container(format!("{branch}.subline"), line_props(), sub);
                    vec![first, second]
                };
                let mut parts = lead(self, &branch)?;
                parts.push(self.container(
                    format!("{branch}.texts"),
                    Props::new().set("gap", "related").set("grow", true),
                    lines,
                ));
                parts.extend(chevron(self, &branch));
                let compact = self.container(branch, row_props(), parts);
                let regular = regular(self, format!("{at}.regular"))?;
                self.switch(format!("{at}.switch"), compact, regular)
            };
            rows.push(self.press(at, item.get("action"), content, Some("item")));
        }
        Ok(self.container(
            key,
            Props::new()
                .set("gap", "items")
                .set("divide", "inset")
                .set("leading", leading),
            rows,
        ))
    }

    fn gallery(&mut self, key: String, node: &Json) -> Lowered {
        let shape = str_of(node, "aspect").unwrap_or("landscape");
        let max_height = str_of(node, "maxHeight");
        let items = nodes(node, "items");
        let enabled = preview(node);
        if str_of(node, "layout") == Some("carousel") {
            let mut cards = Vec::new();
            for (i, item) in items.iter().enumerate() {
                let at = format!("{key}.{i}");
                let image = item.get("image").unwrap_or(&Json::Null);
                let action = item.get("action");
                let viewer = if enabled && action.is_none() {
                    self.viewer(&key, image, str_of(item, "title"))?
                } else {
                    None
                };
                let mut parts = vec![self.image(
                    format!("{at}.image"),
                    image,
                    shape,
                    "cover",
                    Props::new().opt("viewer", viewer),
                )?];
                if let Some(title) = str_of(item, "title") {
                    parts.push(self.text(
                        format!("{at}.title"),
                        plain(title),
                        "item",
                        Props::new().set("overflow", "clamp"),
                    ));
                }
                if let Some(subtitle) = str_of(item, "subtitle") {
                    parts.push(self.text(
                        format!("{at}.subtitle"),
                        plain(subtitle),
                        "detail",
                        Props::new().set("overflow", "truncate"),
                    ));
                }
                // The badge has a line of its own, under the title and subtitle.
                if let Some(badge) = item.get("badge") {
                    parts.push(self.pill(format!("{at}.badge"), badge));
                }
                let card_key = if action.is_none() {
                    at.clone()
                } else {
                    format!("{at}.card")
                };
                let card = self.container(
                    card_key,
                    Props::new().set("role", "tile").set("gap", "related"),
                    parts,
                );
                cards.push(self.press(at, action, card, Some("tile")));
            }
            let props = Props::new()
                .set("shape", shape)
                .opt("maxHeight", max_height);
            return Ok(self.add(key, "scroll", props, Some(cards)));
        }
        // A +N tile works only if it opens the viewer and every hidden picture is in it.
        // Otherwise draw the full set in successive mosaics, each within the host's limit.
        const TILES: usize = 5;
        let collapse = items.len() > TILES
            && enabled
            && items[TILES - 1..]
                .iter()
                .all(|item| item.get("image").is_some_and(preview));
        let mut tiles = Vec::new();
        for (i, item) in items.iter().enumerate() {
            let image = item.get("image").unwrap_or(&Json::Null);
            let viewer = if enabled {
                self.viewer(&key, image, str_of(item, "title"))?
            } else {
                None
            };
            if collapse && i >= TILES {
                continue;
            }
            let overlay = (collapse && i == TILES - 1).then(|| format!("+{}", items.len() - TILES));
            tiles.push(self.image(
                format!("{key}.{i}"),
                image,
                shape,
                "tile",
                Props::new().opt("overlay", overlay).opt("viewer", viewer),
            )?);
        }
        let mosaic = || {
            Props::new()
                .set("role", "mosaic")
                .opt("maxHeight", max_height)
        };
        if tiles.len() <= TILES {
            return Ok(self.container(key, mosaic(), tiles));
        }
        let rows = tiles
            .chunks(TILES)
            .enumerate()
            .map(|(i, row)| self.container(format!("{key}.mosaic.{i}"), mosaic(), row.to_vec()))
            .collect();
        Ok(self.container(key, Props::new().set("gap", "related"), rows))
    }

    /// A form's field as one `input`, its props resolved: the kind, whether it is required, a
    /// text field's longest answer, a select's layout and its pictures, measured
    /// (`docs/genui/FORMS.md`).
    fn input(&mut self, key: String, node: &Json) -> Lowered {
        let s = |k: &str| str_of(node, k);
        let ty = s("type").unwrap_or_default();
        let kind = match ty {
            "textfield" => s("kind").unwrap_or("text"),
            "toggle" => "toggle",
            _ => "select",
        };
        let mut props = Props::new()
            .opt("name", s("name"))
            .set("kind", kind)
            .opt("label", s("label"))
            .opt("help", s("help"))
            .set("required", node.get("required") == Some(&Json::Bool(true)));
        match ty {
            "textfield" => {
                let measured = !matches!(kind, "number" | "date");
                props = props
                    .opt("placeholder", s("placeholder"))
                    .opt("default", s("default"));
                if measured {
                    let most = node
                        .get("maxLength")
                        .and_then(Json::as_f64)
                        .unwrap_or(crate::validate::MAX_TEXT as f64);
                    props = props
                        .opt("minLength", node.get("minLength").cloned())
                        .set("maxLength", most);
                } else {
                    props = props
                        .opt("min", node.get("min").cloned())
                        .opt("max", node.get("max").cloned());
                }
            }
            "toggle" => {
                props = props
                    .set("default", node.get("default") == Some(&Json::Bool(true)))
                    .opt("description", s("description"));
            }
            _ => {
                let multiple = node.get("multiple") == Some(&Json::Bool(true));
                let options = nodes(node, "options");
                let mut listed = Vec::new();
                for option in options {
                    let mut item = Props::new()
                        .opt("value", option.get("value").cloned())
                        .opt("label", option.get("label").cloned())
                        .opt("description", option.get("description").cloned())
                        .opt("icon", option.get("icon").cloned());
                    if let Some(image) = option.get("image") {
                        item = item.set("image", Json::Object(self.measured(image)?.0));
                    }
                    listed.push(Json::Object(item.0));
                }
                // A long single-choice list folds into a menu; a dropdown picks only one.
                let layout = s("layout").unwrap_or(if options.len() > 8 && !multiple {
                    "dropdown"
                } else {
                    "list"
                });
                let default = match node.get("default") {
                    Some(Json::String(value)) => {
                        Some(Json::Array(vec![Json::from(value.as_str())]))
                    }
                    other => other.cloned(),
                };
                let other = node.get("other").map(|other| {
                    Json::Object(
                        Props::new()
                            .set("label", str_of(other, "label").unwrap_or("Other"))
                            .opt("placeholder", other.get("placeholder").cloned())
                            .0,
                    )
                });
                props = props
                    .opt("default", default)
                    .opt("min", node.get("min").cloned())
                    .opt("max", node.get("max").cloned())
                    .set("options", Json::Array(listed))
                    .set("multiple", multiple)
                    .set("layout", layout)
                    .opt("other", other)
                    .opt(
                        "submitOnPick",
                        (node.get("submitOnPick") == Some(&Json::Bool(true))).then_some(true),
                    );
            }
        }
        Ok(self.add(key, "input", props, None))
    }

    fn choices(&mut self, key: String, node: &Json) -> String {
        let options = nodes(node, "options");
        let options_key = format!("{key}.options");
        let list = if str_of(node, "layout") == Some("chips") {
            let mut chips = Vec::new();
            for (i, option) in options.iter().enumerate() {
                chips.push(
                    self.add(
                        format!("{key}.{i}"),
                        "button",
                        Props::new()
                            .opt("label", str_of(option, "label"))
                            .opt("action", option.get("action").cloned())
                            .opt("icon", str_of(option, "icon"))
                            .set("variant", "chip")
                            .set("group", key.as_str()),
                        None,
                    ),
                );
            }
            self.container(
                options_key,
                row(Props::new()).set("gap", "inline").set("wrap", true),
                chips,
            )
        } else {
            let leading = if options.iter().any(|o| o.get("icon").is_some()) {
                "icon"
            } else {
                "none"
            };
            let mut rows = Vec::new();
            for (i, option) in options.iter().enumerate() {
                let at = format!("{key}.{i}");
                let mut texts = vec![self.text(
                    format!("{at}.label"),
                    plain(str_of(option, "label").unwrap_or_default()),
                    "item",
                    Props::new(),
                )];
                if let Some(description) = str_of(option, "description") {
                    texts.push(self.text(
                        format!("{at}.description"),
                        plain(description),
                        "detail",
                        Props::new(),
                    ));
                }
                let mut parts = Vec::new();
                if let Some(glyph) = str_of(option, "icon") {
                    parts.push(self.icon(format!("{at}.icon"), glyph, "leading", None));
                }
                parts.push(self.container(
                    format!("{at}.texts"),
                    Props::new().set("gap", "related").set("grow", true),
                    texts,
                ));
                parts.push(self.icon(
                    format!("{at}.chevron"),
                    "chevron-right",
                    "inline",
                    Some("muted"),
                ));
                let line = self.container(
                    format!("{at}.row"),
                    Props::new()
                        .set("role", "item")
                        .set("direction", "row")
                        .set("gap", "inline")
                        .set("align", "center")
                        .set("leading", leading),
                    parts,
                );
                let props = Props::new()
                    .opt("action", option.get("action").cloned())
                    .set("role", "item")
                    .set("group", key.as_str());
                rows.push(self.add(at, "press", props, Some(vec![line])));
            }
            self.container(
                options_key,
                Props::new()
                    .set("gap", "items")
                    .set("divide", "full")
                    .set("leading", leading),
                rows,
            )
        };
        match str_of(node, "prompt") {
            None => self.container(key, Props::new(), vec![list]),
            Some(prompt) => {
                let prompt = self.text(
                    format!("{key}.prompt"),
                    plain(prompt),
                    "prompt",
                    Props::new(),
                );
                self.container(key, Props::new().set("gap", "heading"), vec![prompt, list])
            }
        }
    }
}

/// A grid column: `auto` sized to its cells or `fill` taking the rest, optionally aligned.
fn column(width: &str, align: Option<&str>) -> Json {
    Json::Object(Props::new().set("width", width).opt("align", align).0)
}

/// A row whose children sit at both ends.
fn row_props_between(align: &str) -> Props {
    row(Props::new())
        .set("gap", "inline")
        .set("align", align)
        .set("justify", "between")
}
