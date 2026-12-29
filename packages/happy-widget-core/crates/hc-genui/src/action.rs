//! The action an element of a stored render document reports when a person activates it.
//!
//! A client reports only the element's key. The host reads the action from the render document
//! it stored, so a client can neither invent an action nor change one the document holds.

use crate::catalog::RENDER_CATALOG;
use crate::json::{Json, Object};

/// What an element asks the host to do, one variant per action of the spec's `action` union.
#[derive(Clone, Debug, PartialEq)]
pub enum Action {
    /// Send `text` as the person's next message.
    Message { text: String },
    /// Open an HTTPS URL or a Happy Settings deep link.
    Open { url: String },
    /// Copy `text` to the clipboard.
    Copy { text: String },
    /// Ask to run the tool `name` with `input`, empty when the document gives none.
    Tool { name: String, input: Object },
    /// Happy Agent's secret form, prefilled with `prefill`; `id` names a secret to change.
    Secret { id: Option<String>, prefill: Object },
    /// The cluster's secret form for a secret of `secret_type`, prefilled with `prefill` (which
    /// holds `type` and `id` too); `id` names a secret to change.
    ClusterSecret {
        id: Option<String>,
        secret_type: String,
        prefill: Object,
    },
    /// Open the page of the plugin `id`, where a person installs it and sets it up. A host
    /// that stored the document may then be told the plugin is set up (SPEC.md, Plugin actions).
    /// `installation_id` names the one installation of it to set up, whatever others there are.
    Plugin {
        id: String,
        installation_id: Option<String>,
    },
    /// Open the host's Billing settings page, where a person who may manage payments adds
    /// credit. A host without that page, or that does not show it to this person, cannot run it.
    Billing,
    /// Show the host's explanation of private and team computers, and a way to ask for a team
    /// computer. Like [`Action::Billing`], the client runs it itself.
    TeamComputers,
    /// Approve (`true`) or deny the agent's request to join a private computer. Only the inline
    /// card a tool call recorded serves it, and the computer and the agent are that card's terms,
    /// never the document's (SPEC.md, Compute approval actions).
    ComputeApproval { approve: bool },
    /// Send every input of the document's form, with the fixed answers `values` adds
    /// (`docs/genui/FORMS.md`). Only a tool call's recorded card serves it.
    Submit { values: Object },
    /// Publish the reviewed non-security handbook drafts, all together or none.
    HandbookApply { pages: Vec<HandbookPage> },
}

/// One page of a handbook approval: the draft it shows and the metadata it was reviewed with.
#[derive(Clone, Debug, PartialEq)]
pub struct HandbookPage {
    pub item_id: String,
    pub seq: i64,
    /// The applied revision the card's diff was made against; `None` for a page never applied.
    pub base_revision: Option<i64>,
    pub title: String,
    pub description: String,
    pub always_in_context: bool,
    /// In a member's private handbook: only that member may apply it.
    pub private: bool,
    /// A security page when the card was made: applying it also needs `policy.edit`.
    pub security: bool,
}

/// Why a key names no action.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ActionError {
    /// The document has no element with the key.
    NoElement,
    /// The element reports no action: it is neither a `button` nor a `press`, or its props do
    /// not fit the render catalog, so its action is not one the spec defines.
    NoAction,
}

/// The action of the element at `key` in a render document.
pub fn action_at(render: &Json, key: &str) -> Result<Action, ActionError> {
    let element = render
        .get("elements")
        .and_then(Json::as_object)
        .and_then(|elements| elements.get(key))
        .ok_or(ActionError::NoElement)?;
    let primitive = match element.get("type").and_then(Json::as_str) {
        Some(ty @ ("button" | "press")) => &RENDER_CATALOG.primitives[ty],
        _ => return Err(ActionError::NoAction),
    };
    let props = element.get("props").ok_or(ActionError::NoAction)?;
    if !primitive.props.check(props) {
        return Err(ActionError::NoAction);
    }
    props
        .get("action")
        .and_then(parse)
        .ok_or(ActionError::NoAction)
}

/// The typed form of an action the render catalog has already accepted.
fn parse(action: &Json) -> Option<Action> {
    let text = |key: &str| action.get(key).and_then(Json::as_str).map(str::to_owned);
    let object = |key: &str| action.get(key).and_then(Json::as_object);
    let id = |o: &Object| o.get("id").and_then(Json::as_str).map(str::to_owned);
    match action.get("type").and_then(Json::as_str)? {
        "message" => Some(Action::Message {
            text: text("text")?,
        }),
        "open" => {
            let url = text("url")?;
            safe_open_url(&url).then_some(Action::Open { url })
        }
        "copy" => Some(Action::Copy {
            text: text("text")?,
        }),
        "tool" => Some(Action::Tool {
            name: text("name")?,
            input: object("input").cloned().unwrap_or_default(),
        }),
        "secret" => {
            let prefill = object("secret")?;
            Some(Action::Secret {
                id: id(prefill),
                prefill: prefill.clone(),
            })
        }
        "cluster_secret" => {
            let prefill = object("secret")?;
            Some(Action::ClusterSecret {
                id: id(prefill),
                secret_type: prefill.get("type").and_then(Json::as_str)?.to_owned(),
                prefill: prefill.clone(),
            })
        }
        "plugin" => {
            let plugin = object("plugin")?;
            let installation_id = match plugin.get("installationId") {
                None => None,
                Some(id) => Some(id.as_str().filter(|id| !id.is_empty())?.to_owned()),
            };
            Some(Action::Plugin {
                id: id(plugin)?,
                installation_id,
            })
        }
        "billing" => Some(Action::Billing),
        "team_computers" => Some(Action::TeamComputers),
        "compute_approval" => Some(Action::ComputeApproval {
            approve: action.get("approve")?.as_bool()?,
        }),
        "submit" => Some(Action::Submit {
            values: object("values").cloned().unwrap_or_default(),
        }),
        "handbook_apply" => Some(Action::HandbookApply {
            pages: action
                .get("pages")?
                .as_array()?
                .iter()
                .map(handbook_page)
                .collect::<Option<_>>()?,
        }),
        _ => None,
    }
}

/// A page of a `handbook_apply` action, refused unless its numbers are whole and its item named.
fn handbook_page(page: &Json) -> Option<HandbookPage> {
    let whole = |n: f64| (0.0..=9_007_199_254_740_991.0).contains(&n) && n.fract() == 0.0;
    let seq = page.get("seq")?.as_f64().filter(|n| whole(*n))?;
    let base_revision = match page.get("baseRevision") {
        None => None,
        Some(n) => Some(n.as_f64().filter(|n| whole(*n))? as i64),
    };
    let item_id = page.get("itemId")?.as_str().filter(|id| !id.is_empty())?;
    let flag = |key| match page.get(key) {
        None => Some(false),
        Some(value) => value.as_bool(),
    };
    Some(HandbookPage {
        item_id: item_id.to_owned(),
        seq: seq as i64,
        base_revision,
        title: page.get("title")?.as_str()?.to_owned(),
        description: page.get("description")?.as_str()?.to_owned(),
        always_in_context: page.get("alwaysInContext")?.as_bool()?,
        private: flag("private")?,
        security: flag("security")?,
    })
}

/// A credential-free HTTPS URL, a navigation-only Happy Settings deep link, or a Happy link
/// to an entity or a file ([`happy_link`]).
pub fn safe_open_url(text: &str) -> bool {
    if text
        .chars()
        .any(|c| c.is_control() || c.is_whitespace() || matches!(c, '\\' | '\u{feff}'))
    {
        return false;
    }
    if happy_link(text) {
        return true;
    }
    if let Some(route) = text.strip_prefix("happy://settings/") {
        let (path, query) = route
            .split_once('?')
            .map_or((route, None), |(path, query)| (path, Some(query)));
        // Do not leave interpretation of paths or encoded separators to each client.
        return path.split('/').all(|part| {
            !matches!(part, "" | "." | "..")
                && part
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
        }) && query.is_none_or(|q| !q.is_empty() && !q.contains('#'));
    }
    text.get(..8)
        .is_some_and(|prefix| prefix.eq_ignore_ascii_case("https://"))
        && url::Url::parse(text).is_ok_and(|url| {
            url.host_str().is_some() && url.username().is_empty() && url.password().is_none()
        })
}

/// The longest Happy link, in characters, as Happy Desktop's client's `happyLinks` takes.
const MAX_HAPPY_LINK: usize = 4096;
/// The entity hosts a Happy link names, by `happyLinks`' `ENTITY_URL`.
const ENTITY_HOSTS: [&str; 7] = [
    "artifacts",
    "agents",
    "workspaces",
    "projects",
    "surfaces",
    "users",
    "vaults",
];

/// Whether `text` is exactly a well-formed Happy link to an entity or a file, by the grammar of
/// Happy Desktop's client's `happyLinks` (`parseHappyUrl`), which every client parses
/// links with: `happy://artifacts/<id>[?version=N]`, `happy://agents|workspaces|projects|
/// vaults|surfaces|users/<id>` (a vault by either), `happy://workspaces/<id>/services/<id>`, and
/// `happy://agents|workspaces/<id>/files/<path>[#L<n>[-L<m>]]`. An ID is 1–128 letters,
/// digits, `_` or `-`; a path's segments are percent-encoded, never empty, `.` or `..`, and
/// decode to UTF-8 without `/`, `\` or control characters. Settings links are checked by
/// [`safe_open_url`]; instance and `happy-file://` links are not taken.
pub fn happy_link(text: &str) -> bool {
    if text.len() > MAX_HAPPY_LINK {
        return false;
    }
    let Some(rest) = text.strip_prefix("happy://") else {
        return false;
    };
    let (host, rest) = rest.split_once('/').unwrap_or((rest, ""));
    if !ENTITY_HOSTS.contains(&host) {
        return false;
    }
    let (id, rest) = rest
        .split_once(['/', '?'])
        .map_or((rest, None), |(id, _)| (id, Some(&rest[id.len()..])));
    if !link_id(id) {
        return false;
    }
    let Some(rest) = rest else {
        return true;
    };
    if let Some(version) = rest.strip_prefix("?version=") {
        return host == "artifacts" && link_number(version);
    }
    if host == "workspaces"
        && let Some(service) = rest.strip_prefix("/services/")
    {
        return link_id(service);
    }
    let Some(file) = rest.strip_prefix("/files/") else {
        return false;
    };
    if !matches!(host, "agents" | "workspaces") {
        return false;
    }
    let (path, lines) = file
        .split_once('#')
        .map_or((file, None), |(p, l)| (p, Some(l)));
    link_path(path) && lines.is_none_or(link_lines)
}

fn link_id(id: &str) -> bool {
    (1..=128).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
}

/// 1 to 999,999,999, without leading zeros.
fn link_number(n: &str) -> bool {
    (1..=9).contains(&n.len()) && !n.starts_with('0') && n.bytes().all(|b| b.is_ascii_digit())
}

/// `L<n>` or `L<n>-L<m>` with `m` at least `n`.
fn link_lines(lines: &str) -> bool {
    let Some(lines) = lines.strip_prefix('L') else {
        return false;
    };
    let (start, end) = match lines.split_once("-L") {
        Some((start, end)) => (start, end),
        None => (lines, lines),
    };
    link_number(start) && link_number(end) && end.parse::<u32>().ok() >= start.parse::<u32>().ok()
}

/// A percent-encoded relative path, every segment decoding to a file name.
fn link_path(path: &str) -> bool {
    let encoded = |b: u8| {
        b.is_ascii_alphanumeric()
            || matches!(
                b,
                b'-' | b'.'
                    | b'_'
                    | b'~'
                    | b'!'
                    | b'$'
                    | b'&'
                    | b'\''
                    | b'*'
                    | b'+'
                    | b','
                    | b';'
                    | b'='
                    | b':'
                    | b'@'
                    | b'%'
                    | b'/'
            )
    };
    !path.is_empty()
        && path.bytes().all(encoded)
        && path.split('/').all(|segment| {
            let Some(decoded) = percent_decode(segment) else {
                return false;
            };
            !matches!(decoded.as_str(), "" | "." | "..")
                && !decoded
                    .chars()
                    .any(|c| matches!(c, '/' | '\\') || c.is_control())
        })
}

/// `decodeURIComponent`: `None` for a `%` that starts no escape, or bytes that are not UTF-8.
fn percent_decode(segment: &str) -> Option<String> {
    let bytes = segment.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = segment.get(i + 1..i + 3)?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// Handbook approval is reserved for server-minted artifacts. Inspect the compiled action
/// type even if its parameters do not parse, including actions lowered into presses.
pub fn has_handbook_apply(render: &Json) -> bool {
    has_action(render, "handbook_apply")
}

/// Whether any element of a render document holds an action of `kind`, valid or not.
pub fn has_action(render: &Json, kind: &str) -> bool {
    render
        .get("elements")
        .and_then(Json::as_object)
        .is_some_and(|elements| {
            elements
                .keys()
                .filter_map(|key| elements.get(key))
                .any(|element| {
                    element
                        .get("props")
                        .and_then(|p| p.get("action"))
                        .and_then(|a| a.get("type"))
                        .and_then(Json::as_str)
                        == Some(kind)
                })
        })
}

#[cfg(test)]
mod tests {
    use super::safe_open_url;

    #[test]
    fn open_is_limited_to_https_and_scoped_settings_navigation() {
        for url in [
            "https://example.com",
            "happy://settings/providers/add/api-key?vendor=openai",
        ] {
            assert!(safe_open_url(url), "{url}");
        }
        for url in [
            "http://example.com",
            "https://name:pass@example.com",
            "happy://oauth/callback",
            "happy://settings@outside.example/page",
            "happy://settings/../oauth",
            "happy://settings/%2e%2e/oauth",
            "happy://settings/providers#other",
            "happy://settings/providers\\add",
        ] {
            assert!(!safe_open_url(url), "{url}");
        }
    }

    #[test]
    fn open_takes_happy_links_to_entities_and_files_by_the_apps_grammar() {
        for url in [
            "happy://artifacts/a1b2c3",
            "happy://artifacts/a1b2c3?version=12",
            "happy://agents/ckixigb1dj2yjctcg302kyh5",
            "happy://surfaces/s_1-x",
            "happy://vaults/s_1-x",
            "happy://users/u1",
            "happy://workspaces/w1",
            "happy://projects/p1",
            "happy://workspaces/w1/services/api",
            "happy://agents/a1/files/src/main.rs",
            "happy://agents/a1/files/src/main.rs#L42",
            "happy://agents/a1/files/src/main.rs#L4-L9",
            "happy://agents/a1/files/My%20Notes/%C3%A9t%C3%A9.md",
            "happy://workspaces/w1/files/a.txt#L1",
        ] {
            assert!(safe_open_url(url), "{url}");
        }
        for url in [
            "happy://artifacts/",
            "happy://artifacts/a1/extra",
            "happy://agents/a1?version=2",
            "happy://artifacts/a1?version=0",
            "happy://artifacts/a1?version=01",
            "happy://artifacts/a.b",
            "happy://bots/b1",
            "happy://users/u1/files/a.txt",
            "happy://agents/a1/files/",
            "happy://agents/a1/files/../secrets",
            "happy://agents/a1/files/a//b",
            "happy://agents/a1/files/%2e%2e/x",
            "happy://agents/a1/files/a%2Fb",
            "happy://agents/a1/files/a%5Cb",
            "happy://agents/a1/files/a%00b",
            "happy://agents/a1/files/a%zz",
            "happy://agents/a1/files/a%FF",
            "happy://agents/a1/files/a b",
            "happy://agents/a1/files/a.rs#L9-L4",
            "happy://agents/a1/files/a.rs#L0",
            "happy://agents/a1/files/a.rs#42",
            "happy://user:pass@agents/a1",
            "happy://abcdefghijklmnopqrstuvwx/artifacts/a1",
            "happy-file://agents/a1/a.txt",
            "HAPPY://artifacts/a1",
        ] {
            assert!(!safe_open_url(url), "{url}");
        }
    }
}
