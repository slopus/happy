//! The relay connection behind [`crate::CallRelay`].

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, Weak};
use std::time::{Duration, Instant};

use bytes::Bytes;
use serde_json::Value;
use tokio::task::JoinHandle;

use crate::{
    CallRelayError, CallRelayListener, Counters, PeerTrack, RelayDial, RelayStats, RelayStatus, RETRY_MAX, RETRY_MIN,
    container,
};

/// The track and rendition name of a participant's voice in its broadcast.
const AUDIO_TRACK: &str = "audio";
/// How much audio a group carries, so a late joiner starts within this of live.
const GROUP_MICROS: u64 = 100_000;
/// How often the catalog is restated in a group of its own.
const CATALOG_RESTATE: Duration = Duration::from_secs(1);
/// How soon a peer's path is followed again after it could not be.
const FOLLOW_RETRY: Duration = Duration::from_secs(1);

pub(crate) struct Relay {
    listener: Arc<dyn CallRelayListener>,
    counters: Arc<Counters>,
    /// Holds this participant's broadcast alone, which the connection publishes.
    publish: moq_net::origin::Producer,
    /// What the connection hears from the relay: rooted at the top, permitted only the call's
    /// namespace, so it asks the relay for that alone and keeps every path as the relay names it.
    subscribed: moq_net::origin::Producer,
    peers_view: moq_net::origin::Consumer,
    /// The catalog's clock: its frames' timestamps, in milliseconds since the relay opened.
    opened: Instant,
    /// Whether any session connected yet, so a drop reads as reconnecting rather than connecting.
    connected_once: Arc<AtomicBool>,
    state: Mutex<State>,
}

struct State {
    closed: bool,
    dial: RelayDial,
    dialing: Option<JoinHandle<()>>,
    route: moq_net::origin::Route,
    announced: bool,
    catalog: moq_json::snapshot::Producer<Value>,
    catalog_value: Option<Value>,
    catalog_at: u64,
    restating: Option<JoinHandle<()>>,
    audio: moq_net::track::Producer,
    group: Option<moq_net::group::Producer>,
    group_start: Option<u64>,
    peers: HashMap<String, Peer>,
}

struct Peer {
    path: String,
    _task: Task,
}

/// A spawned task that ends when its handle drops, so ending a reader ends what it spawned.
struct Task(JoinHandle<()>);

impl Task {
    fn spawn(future: impl Future<Output = ()> + Send + 'static) -> Self {
        Self(tokio::spawn(future))
    }
}

impl Drop for Task {
    fn drop(&mut self) {
        self.0.abort();
    }
}

impl State {
    fn stop(&mut self) {
        if let Some(task) = self.dialing.take() {
            task.abort();
        }
        if let Some(task) = self.restating.take() {
            task.abort();
        }
        self.peers.clear();
    }
}

fn invalid(what: &str, reason: impl ToString) -> CallRelayError {
    CallRelayError::Invalid {
        what: what.into(),
        reason: reason.to_string(),
    }
}

impl Relay {
    pub(crate) fn open(
        dial: RelayDial,
        namespace: &str,
        publish_path: &str,
        listener: Arc<dyn CallRelayListener>,
    ) -> Result<Arc<Self>, CallRelayError> {
        let publish = moq_tokio::origin::spawn();
        let incoming = moq_tokio::origin::spawn();
        let prefix = moq_net::path::Prefix::try_from(namespace).map_err(|error| invalid("namespace", error))?;
        let subscribed = incoming
            .scope(moq_net::Path::empty(), &prefix.into())
            .map_err(|error| invalid("namespace", error))?;
        let peers_view = subscribed.consume();
        // Hidden until its catalog exists, so a reader that finds it finds the catalog.
        let route = publish
            .route(publish_path, moq_net::origin::RouteOptions::hidden())
            .map_err(|error| invalid("publish path", error))?;
        let catalog_track = route
            .broadcast()
            .create_track(hang::Catalog::<()>::DEFAULT_NAME, hang::Catalog::<()>::default_track_info())
            .ok_or_else(|| invalid("broadcast", "its catalog track exists"))?;
        // Deltas on, as the desktop's: a cut followed by the same value restates it in a new group.
        let catalog = moq_json::snapshot::Producer::new(catalog_track, moq_json::snapshot::Config::default().with_deltas(true));
        let audio = route
            .broadcast()
            .create_track(AUDIO_TRACK, hang::container::track_info(hang::catalog::PRIORITY.audio))
            .ok_or_else(|| invalid("broadcast", "its audio track exists"))?;
        let relay = Arc::new(Self {
            listener,
            counters: Arc::default(),
            publish,
            subscribed,
            peers_view,
            opened: Instant::now(),
            connected_once: Arc::default(),
            state: Mutex::new(State {
                closed: false,
                dial: dial.clone(),
                dialing: None,
                route,
                announced: false,
                catalog,
                catalog_value: None,
                catalog_at: 0,
                restating: None,
                audio,
                group: None,
                group_start: None,
                peers: HashMap::new(),
            }),
        });
        let dialing = relay.dial(dial)?;
        relay.state.lock().unwrap().dialing = Some(dialing);
        Ok(relay)
    }

    /// A client offering exactly the session's protocols and presenting its token.
    fn client(&self, dial: &RelayDial) -> Result<moq_tokio::Client, String> {
        let mut config = moq_tokio::connect::Config::default();
        config.version = dial.protocols.iter().filter_map(|protocol| protocol.parse().ok()).collect();
        if config.version.is_empty() {
            return Err(format!("no protocol this app speaks in {:?}", dial.protocols));
        }
        config.tls.fingerprint = dial.fingerprints.clone();
        let mut client = config
            .init(Default::default())
            .map_err(|error| error.to_string())?
            .with_publisher(&self.publish)
            .with_subscriber(self.subscribed.clone());
        if let Some(token) = &dial.token {
            let token = moq_net::auth::Token::try_from(token.clone()).map_err(|error| error.to_string())?;
            client = client.with_credentials(vec![token]);
        }
        Ok(client)
    }

    /// Starts dialing `dial` until the relay is closed or replaced.
    fn dial(self: &Arc<Self>, dial: RelayDial) -> Result<JoinHandle<()>, CallRelayError> {
        let url = url::Url::parse(&dial.url).map_err(|error| invalid("relay URL", error))?;
        let client = self.client(&dial).map_err(|reason| invalid("relay", reason))?;
        let weak = Arc::downgrade(self);
        Ok(tokio::spawn(dialing(weak, client, url)))
    }

    fn status(&self, status: RelayStatus) {
        if !self.state.lock().unwrap().closed {
            self.listener.status_updated(status);
        }
    }

    pub(crate) fn update(self: &Arc<Self>, dial: RelayDial) -> Result<(), CallRelayError> {
        let mut state = self.state.lock().unwrap();
        if state.closed {
            return Err(CallRelayError::Closed);
        }
        let refused = state.dialing.as_ref().is_none_or(JoinHandle::is_finished);
        if dial == state.dial && !refused {
            return Ok(());
        }
        // moq-transport has no in-band AUTH: a new credential is a new dial. The origins stay,
        // so the broadcast and every peer's reader carry on over it.
        let dialing = self.dial(dial.clone())?;
        if let Some(previous) = state.dialing.replace(dialing) {
            previous.abort();
        }
        state.dial = dial;
        Ok(())
    }

    pub(crate) fn catalog_update(self: &Arc<Self>, json: &str) -> Result<(), CallRelayError> {
        let value: Value = serde_json::from_str(json).map_err(|error| invalid("catalog", error))?;
        let mut state = self.state.lock().unwrap();
        if state.closed {
            return Err(CallRelayError::Closed);
        }
        let at = self.catalog_now(&mut state);
        state.catalog.cut().map_err(failed)?;
        state.catalog.update(&value, at).map_err(failed)?;
        state.catalog_value = Some(value);
        if !state.announced {
            state.route.announce().map_err(failed)?;
            state.announced = true;
        }
        if state.restating.is_none() {
            state.restating = Some(tokio::spawn(restating(Arc::downgrade(self))));
        }
        Ok(())
    }

    /// The next catalog timestamp: never one a group already starts at.
    fn catalog_now(&self, state: &mut State) -> moq_net::Timestamp {
        let millis = (self.opened.elapsed().as_millis() as u64).max(state.catalog_at + 1);
        state.catalog_at = millis;
        moq_net::Timestamp::from_millis(millis).unwrap_or(moq_net::Timestamp::ZERO)
    }

    fn catalog_restate(&self) -> bool {
        let mut state = self.state.lock().unwrap();
        if state.closed {
            return false;
        }
        let Some(value) = state.catalog_value.clone() else { return true };
        let at = self.catalog_now(&mut state);
        // A catalog that failed or closed takes no more; what it published stands.
        let _ = state.catalog.cut().and_then(|()| state.catalog.update(&value, at).map(drop));
        true
    }

    pub(crate) fn audio_write(&self, timestamp_us: u64, payload: Vec<u8>, keyframe: bool) -> Result<(), CallRelayError> {
        let encoded = container::encode(timestamp_us, Bytes::from(payload)).ok_or_else(|| invalid("timestamp", timestamp_us))?;
        let frame = moq_net::frame::Frame::new(
            moq_net::Timestamp::from_micros(timestamp_us).map_err(|error| invalid("timestamp", error))?,
            encoded,
        );
        let mut state = self.state.lock().unwrap();
        if state.closed {
            return Err(CallRelayError::Closed);
        }
        let fresh = keyframe || state.group_start.is_none_or(|start| timestamp_us < start || timestamp_us - start >= GROUP_MICROS);
        match state.group.as_mut() {
            Some(group) if !fresh => group.write_frame(frame).map_err(failed)?,
            _ => {
                if let Some(done) = state.group.take() {
                    let _ = done.finish();
                }
                state.group = Some(state.audio.append_group(frame).map_err(failed)?);
                state.group_start = Some(timestamp_us);
            }
        }
        drop(state);
        self.counters.add(|stats| stats.frames_sent += 1);
        Ok(())
    }

    pub(crate) fn audio_cut(&self) {
        let mut state = self.state.lock().unwrap();
        if let Some(done) = state.group.take() {
            let _ = done.finish();
        }
        state.group_start = None;
    }

    pub(crate) fn peers_update(self: &Arc<Self>, peers: HashMap<String, String>) {
        let mut state = self.state.lock().unwrap();
        if state.closed {
            return;
        }
        let gone: Vec<String> = state
            .peers
            .iter()
            .filter(|(id, peer)| peers.get(*id) != Some(&peer.path))
            .map(|(id, _)| id.clone())
            .collect();
        for id in gone {
            if state.peers.remove(&id).is_some() {
                self.listener.peer_track(id, None);
            }
        }
        for (id, path) in peers {
            if state.peers.contains_key(&id) {
                continue;
            }
            let task = Task::spawn(following(
                self.peers_view.clone(),
                self.listener.clone(),
                self.counters.clone(),
                id.clone(),
                path.clone(),
            ));
            state.peers.insert(id, Peer { path, _task: task });
        }
    }

    pub(crate) fn stats(&self) -> RelayStats {
        self.counters.stats.lock().unwrap().clone()
    }

    pub(crate) fn close(&self) {
        let mut state = self.state.lock().unwrap();
        if state.closed {
            return;
        }
        state.closed = true;
        state.stop();
        if let Some(done) = state.group.take() {
            let _ = done.finish();
        }
        state.route.withdraw();
        state.route.broadcast().close();
    }
}

fn failed(error: impl ToString) -> CallRelayError {
    CallRelayError::Failed { reason: error.to_string() }
}

async fn restating(relay: Weak<Relay>) {
    let mut every = tokio::time::interval(CATALOG_RESTATE);
    every.tick().await;
    loop {
        every.tick().await;
        match relay.upgrade() {
            Some(relay) if relay.catalog_restate() => {}
            _ => return,
        }
    }
}

/// Dials until a session connects, follows it while moq-tokio redials it, and dials again when
/// it gives up. A refused credential stops it: a fresh session from the server dials again.
async fn dialing(relay: Weak<Relay>, client: moq_tokio::Client, url: url::Url) {
    let mut retry = RETRY_MIN;
    loop {
        let Some(once) = relay.upgrade().map(|relay| relay.connected_once.clone()) else { return };
        let waiting = if once.load(Ordering::Relaxed) { RelayStatus::Reconnecting } else { RelayStatus::Connecting };
        if let Some(relay) = relay.upgrade() {
            relay.status(waiting.clone());
        }
        let error = match client.connect(url.clone()).await {
            Ok(connection) => {
                retry = RETRY_MIN;
                match watching(&relay, &connection).await {
                    Some(error) => error,
                    None => continue,
                }
            }
            Err(error) => error,
        };
        if error.is_auth() {
            if let Some(relay) = relay.upgrade() {
                relay.status(RelayStatus::Refused { reason: error.to_string() });
            }
            return;
        }
        tracing::debug!(%error, "the calls relay could not be dialed; trying again");
        tokio::time::sleep(retry).await;
        retry = (retry * 2).min(RETRY_MAX);
    }
}

/// Reports a connection's phases until its redialing ends, with why when it failed.
async fn watching(relay: &Weak<Relay>, connection: &moq_tokio::Connection) -> Option<moq_tokio::Error> {
    let monitor = connection.monitor();
    let mut observed = monitor.state();
    let mut connects = 0;
    loop {
        let Some(relay) = relay.upgrade() else { return None };
        match &observed.phase {
            moq_tokio::connection::Phase::Connected { .. } | moq_tokio::connection::Phase::Migrating { .. } => {
                if observed.connects != connects {
                    connects = observed.connects;
                    relay.connected_once.store(true, Ordering::Relaxed);
                    relay.counters.add(|stats| stats.connects += 1);
                    relay.status(RelayStatus::Connected);
                }
            }
            moq_tokio::connection::Phase::Disconnected { failure, .. } | moq_tokio::connection::Phase::Connecting { failure, .. } => {
                if let Some(failure) = failure.as_ref().filter(|failure| failure.is_auth()) {
                    return Some(failure.clone());
                }
                if connects != 0 || relay.connected_once.load(Ordering::Relaxed) {
                    relay.status(RelayStatus::Reconnecting);
                }
                connects = observed.connects;
            }
            moq_tokio::connection::Phase::Closed { failure, .. } => return failure.clone(),
            _ => {}
        }
        drop(relay);
        match monitor.state_changed(observed.revision).await {
            Ok(next) => observed = next,
            Err(error) => return Some(error),
        }
    }
}

/// Follows one peer's broadcast for as long as they are listed: each publisher behind their
/// path in turn, its catalog's audio rendition and that track's frames.
async fn following(
    view: moq_net::origin::Consumer,
    listener: Arc<dyn CallRelayListener>,
    counters: Arc<Counters>,
    id: String,
    path: String,
) {
    loop {
        let mut follow = match view.follow(path.as_str(), None) {
            Ok(follow) => follow,
            Err(error) => {
                tracing::debug!(%error, "a peer's broadcast could not be followed");
                tokio::time::sleep(FOLLOW_RETRY).await;
                continue;
            }
        };
        let mut next = follow.available().await;
        loop {
            match next {
                Ok(Some(broadcast)) => {
                    next = tokio::select! {
                        () = reading(&listener, &counters, &id, broadcast) => follow.available().await,
                        next = follow.available() => next,
                    };
                    listener.peer_track(id.clone(), None);
                }
                Ok(None) => next = follow.available().await,
                Err(_) => break,
            }
        }
        tokio::time::sleep(FOLLOW_RETRY).await;
    }
}

/// Reads one publisher's broadcast: its catalog, and the frames of the rendition it offers,
/// switching when the catalog does.
async fn reading(listener: &Arc<dyn CallRelayListener>, counters: &Arc<Counters>, id: &str, broadcast: moq_net::broadcast::Consumer) {
    let Ok(catalog_track) = broadcast.track(hang::Catalog::<()>::DEFAULT_NAME) else { return };
    let mut config = moq_json::snapshot::consumer::Config::default();
    config.priority = hang::catalog::PRIORITY.catalog;
    let mut catalog = moq_json::snapshot::Consumer::<Value>::new(catalog_track, config);
    let mut current: Option<(PeerTrack, Task)> = None;
    while let Ok(Some(update)) = catalog.latest().await {
        let offered = container::rendition_of(&update.value);
        if offered.as_ref() == current.as_ref().map(|(track, _)| track) {
            continue;
        }
        current = None;
        listener.peer_track(id.to_owned(), offered.clone());
        if let Some(track) = offered {
            let task = Task::spawn(frames(listener.clone(), counters.clone(), id.to_owned(), broadcast.clone(), track.track.clone()));
            current = Some((track, task));
        }
    }
}

async fn frames(listener: Arc<dyn CallRelayListener>, counters: Arc<Counters>, id: String, broadcast: moq_net::broadcast::Consumer, name: String) {
    let Ok(track) = broadcast.track(&name) else { return };
    let subscription = moq_net::track::Subscription::default()
        .with_ranges([moq_net::track::Range::default().with_priority(hang::catalog::PRIORITY.audio)]);
    let Ok(subscriber) = track.subscribe(subscription).await else { return };
    let mut ordered = subscriber.ordered();
    let mut group: Option<moq_net::group::Consumer> = None;
    loop {
        let Some(current) = group.as_mut() else {
            match ordered.next_item().await {
                Ok(Some(moq_net::track::Item::Group(next))) => group = Some(next),
                Ok(Some(_)) => {}
                Ok(None) | Err(_) => return,
            }
            continue;
        };
        match current.read_frame().await {
            Ok(Some(frame)) => match container::decode(frame.payload) {
                Some((timestamp_us, payload)) => {
                    counters.add(|stats| stats.frames_received += 1);
                    listener.peer_frame(id.clone(), name.clone(), timestamp_us, payload.to_vec());
                }
                None => counters.add(|stats| stats.frames_dropped += 1),
            },
            Ok(None) | Err(_) => group = None,
        }
    }
}
