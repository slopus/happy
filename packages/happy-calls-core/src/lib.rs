//! Happy Calls' media transport for the native apps, over UniFFI.
//!
//! One [`CallRelay`] per call: a MoQ connection to the relay the server's session names (its URL
//! dialed verbatim, its token presented in SETUP when there is one, only its protocols offered),
//! publishing this participant's hang broadcast and following each listed peer's. It moves bytes
//! and nothing else: the app encodes and decodes audio, seals and opens every frame
//! (happy-calls-frame-v1) and writes the catalog's JSON, so the relay and this crate only ever
//! see the clear catalog, the timestamps and sealed payloads.
//!
//! What goes on the wire is what happy-desktop's `callMedia.ts` (`@moq/hang` 0.22) publishes and
//! what happy-cluster's recorder reads (`crates/hc-calls-recorder`):
//!
//! - the broadcast at the session's `publish` path, announced once its catalog exists;
//! - `catalog.json`, a JSON snapshot track (deflated, millisecond timescale, deltas on), restated
//!   in a new group every second: a draft-18 relay without FETCH starts a late subscriber at the
//!   next group, so a catalog published once would never reach one;
//! - `audio`, hang's legacy container (a varint timestamp in microseconds, then the payload),
//!   a group every 100 ms so a late joiner starts within that of live.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

mod container;
mod relay;
mod runtime;

#[cfg(target_os = "android")]
mod android;

pub use container::{catalog_rendition, legacy_frame_decode, legacy_frame_encode, LegacyFrame};

uniffi::setup_scaffolding!("happy_calls_core");

/// The relay as the server's session gives it.
#[derive(Clone, Debug, PartialEq, Eq, uniffi::Record)]
pub struct RelayDial {
    /// Dialed verbatim: it may carry the credential. Never built or parsed beyond being a URL.
    pub url: String,
    /// Presented as the connection's SETUP token, only when the session gives one.
    pub token: Option<String>,
    /// The MoQ versions to offer, as the session names them (`moq-transport-18`); only these.
    pub protocols: Vec<String>,
    /// SHA-256 fingerprints (hex) to pin instead of the system's roots: development and test
    /// relays on a self-signed certificate only. Empty for the real relay.
    pub fingerprints: Vec<String>,
}

/// How the connection to the relay stands.
#[derive(Clone, Debug, PartialEq, Eq, uniffi::Enum)]
pub enum RelayStatus {
    /// No session has connected yet.
    Connecting,
    Connected,
    /// The session dropped; it is dialing again.
    Reconnecting,
    /// The relay refused the credential, or it can't be dialed at all: it stops dialing until
    /// [`CallRelay::update`] hands it a fresh session.
    Refused { reason: String },
}

/// What a peer's broadcast offers: the audio rendition the app should decode.
#[derive(Clone, Debug, PartialEq, Eq, uniffi::Record)]
pub struct PeerTrack {
    /// The track's name in the peer's broadcast, which its frames' keys are derived with.
    pub track: String,
    /// `mp4a.40.2` or `opus`, as the catalog names it.
    pub codec: String,
    pub sample_rate: u32,
    pub channels: u32,
    /// The codec's description bytes (AAC's AudioSpecificConfig, an OpusHead), when given.
    pub description: Option<Vec<u8>>,
    /// The rendition's `encryption`, which the app requires to be its scheme.
    pub encryption: Option<String>,
}

/// What the relay connection tells the app, from the core's own threads. Implementations
/// return quickly: frames arrive at the audio's own rate.
#[uniffi::export(with_foreign)]
pub trait CallRelayListener: Send + Sync {
    fn status_updated(&self, status: RelayStatus);
    /// A peer's broadcast offers this audio, or, `None`, none any more (it left, or its catalog
    /// offers nothing this core reads).
    fn peer_track(&self, participant_id: String, track: Option<PeerTrack>);
    /// One frame of a peer's current track: its timestamp in microseconds and its payload as
    /// it was sealed.
    fn peer_frame(&self, participant_id: String, track: String, timestamp_us: u64, payload: Vec<u8>);
}

/// A failure the app hears from a call.
#[derive(Debug, thiserror::Error, uniffi::Error)]
pub enum CallRelayError {
    #[error("invalid {what}: {reason}")]
    Invalid { what: String, reason: String },
    #[error("the call's media is closed")]
    Closed,
    #[error("{reason}")]
    Failed { reason: String },
}

/// Counts of frames the core moved.
#[derive(Clone, Debug, Default, PartialEq, Eq, uniffi::Record)]
pub struct RelayStats {
    pub frames_sent: u64,
    pub frames_received: u64,
    /// Frames not in hang's container, or a peer's track that ended unreadable.
    pub frames_dropped: u64,
    /// Relay sessions connected, including redials.
    pub connects: u64,
}

/// One call's media connection: this participant's broadcast out, each listed peer's in.
#[derive(uniffi::Object)]
pub struct CallRelay {
    inner: Arc<relay::Relay>,
}

#[uniffi::export]
impl CallRelay {
    /// Dials `dial` and publishes the broadcast at `publish`, following the broadcasts under
    /// `namespace` that [`peers_update`](Self::peers_update) lists. Nothing is announced until
    /// [`catalog_update`](Self::catalog_update).
    #[uniffi::constructor]
    pub fn new(
        dial: RelayDial,
        namespace: String,
        publish: String,
        listener: Arc<dyn CallRelayListener>,
    ) -> Result<Arc<Self>, CallRelayError> {
        let inner = runtime::enter(|| relay::Relay::open(dial, &namespace, &publish, listener))?;
        Ok(Arc::new(Self { inner }))
    }

    /// Moves to a renewed session's relay: a new dial when anything about it changed, keeping
    /// the broadcast and every peer's reader. Also redials a relay that refused the last one.
    pub fn update(&self, dial: RelayDial) -> Result<(), CallRelayError> {
        runtime::enter(|| self.inner.update(dial))
    }

    /// The catalog's JSON, published now and restated every second. The first call announces
    /// the broadcast.
    pub fn catalog_update(&self, json: String) -> Result<(), CallRelayError> {
        runtime::enter(|| self.inner.catalog_update(&json))
    }

    /// One sealed audio frame at `timestamp_us`, wrapped in hang's legacy container. `keyframe`
    /// starts a new group, which the core also does on its own every 100 ms.
    pub fn audio_write(&self, timestamp_us: u64, payload: Vec<u8>, keyframe: bool) -> Result<(), CallRelayError> {
        runtime::enter(|| self.inner.audio_write(timestamp_us, payload, keyframe))
    }

    /// Closes the open audio group, as before a gap in the audio (a muted or lost microphone).
    pub fn audio_cut(&self) {
        runtime::enter(|| self.inner.audio_cut())
    }

    /// Everyone else in the call now, by participant ID and their broadcast's full path, as the
    /// call's participants list them. Only these are followed: anyone may publish under the
    /// namespace of a shared relay.
    pub fn peers_update(&self, peers: HashMap<String, String>) {
        runtime::enter(|| self.inner.peers_update(peers))
    }

    pub fn stats(&self) -> RelayStats {
        self.inner.stats()
    }

    /// Withdraws the broadcast and closes the connection. Idempotent; the listener hears nothing
    /// more.
    pub fn close(&self) {
        runtime::enter(|| self.inner.close())
    }
}

impl Drop for CallRelay {
    fn drop(&mut self) {
        runtime::enter(|| self.inner.close())
    }
}

/// The JSON a participant's catalog states for one audio rendition, exactly as the desktop
/// publishes it (`callMedia.ts` `catalogPublish`): its keys in hang's order, the description in
/// lowercase hex, `warmup` for Opus, and `encryption` last.
#[uniffi::export]
#[allow(clippy::too_many_arguments)]
pub fn audio_catalog_json(
    track: String,
    codec: String,
    sample_rate: u32,
    channels: u32,
    bitrate: u32,
    description: Option<Vec<u8>>,
    warmup_ms: Option<u32>,
    encryption: String,
) -> String {
    container::audio_catalog_json(&track, &codec, sample_rate, channels, bitrate, description.as_deref(), warmup_ms, &encryption)
}

/// The versions of the moq crates the core is built with, for logs.
#[uniffi::export]
pub fn core_version() -> String {
    format!("happy-calls-core {} (moq-net 0.22.3, hang 0.22.3, moq-tokio 0.22.3)", env!("CARGO_PKG_VERSION"))
}

/// Shared by the relay's tasks.
#[derive(Default)]
pub(crate) struct Counters {
    pub(crate) stats: Mutex<RelayStats>,
}

impl Counters {
    pub(crate) fn add(&self, f: impl FnOnce(&mut RelayStats)) {
        f(&mut self.stats.lock().unwrap());
    }
}

/// How soon a dial that failed is tried again, doubling to the most.
pub(crate) const RETRY_MIN: Duration = Duration::from_millis(250);
pub(crate) const RETRY_MAX: Duration = Duration::from_secs(5);
