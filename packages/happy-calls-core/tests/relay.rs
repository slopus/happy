//! Two participants through a real relay on loopback: `moq-relay` (`HAPPY_MOQ_RELAY`, or on
//! `PATH`: `cargo install moq-relay --version =0.22.2 --locked`) speaking moq-transport draft
//! 18, as the recorder's end-to-end tests run it. Skipped without one.

use std::collections::HashMap;
use std::net::{TcpListener, TcpStream, UdpSocket};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use happy_calls_core::{CallRelay, CallRelayListener, PeerTrack, RelayDial, RelayStatus, audio_catalog_json};

struct Relay {
    child: Child,
    port: u16,
}

impl Relay {
    fn start() -> Option<Self> {
        let binary = std::env::var("HAPPY_MOQ_RELAY").unwrap_or_else(|_| "moq-relay".into());
        let port = free_port();
        let listen = format!("127.0.0.1:{port}");
        let mut child = Command::new(&binary)
            .args(["--listen", &listen, "--web-http-listen", &listen])
            .args(["--listen-tls-generate", "localhost", "--auth-public", "", "--log-level", "warn"])
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .ok()?;
        for _ in 0..100 {
            if TcpStream::connect(("127.0.0.1", port)).is_ok() {
                return Some(Self { child, port });
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        // Not held by a Relay yet, so nothing else stops it.
        let _ = child.kill();
        let _ = child.wait();
        panic!("the relay never listened");
    }

    /// An `http://` URL: moq-tokio pins the certificate the relay's HTTP listener names.
    fn dial(&self) -> RelayDial {
        RelayDial {
            url: format!("http://127.0.0.1:{}/", self.port),
            token: None,
            protocols: vec!["moq-transport-18".into()],
            fingerprints: vec![],
        }
    }
}

impl Drop for Relay {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn free_port() -> u16 {
    for _ in 0..50 {
        let tcp = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = tcp.local_addr().unwrap().port();
        if UdpSocket::bind(("127.0.0.1", port)).is_ok() {
            return port;
        }
    }
    panic!("no port free for both TCP and UDP");
}

#[derive(Default)]
struct Heard {
    statuses: Mutex<Vec<RelayStatus>>,
    tracks: Mutex<Vec<(String, Option<PeerTrack>)>>,
    frames: Mutex<Vec<(String, String, u64, Vec<u8>)>>,
}

impl CallRelayListener for Heard {
    fn status_updated(&self, status: RelayStatus) {
        self.statuses.lock().unwrap().push(status);
    }
    fn peer_track(&self, participant_id: String, track: Option<PeerTrack>) {
        self.tracks.lock().unwrap().push((participant_id, track));
    }
    fn peer_frame(&self, participant_id: String, track: String, timestamp_us: u64, payload: Vec<u8>) {
        self.frames.lock().unwrap().push((participant_id, track, timestamp_us, payload));
    }
}

fn aac_catalog() -> String {
    audio_catalog_json("audio".into(), "mp4a.40.2".into(), 48_000, 1, 64_000, Some(vec![0x11, 0x88]), None, "happy-calls-frame-v1".into())
}

async fn eventually(what: &str, mut check: impl FnMut() -> bool) {
    let start = Instant::now();
    while !check() {
        assert!(start.elapsed() < Duration::from_secs(15), "never: {what}");
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}

/// Publishes 21.333 ms frames whose payload names its index, for `count` frames.
async fn speak(relay: &CallRelay, from: u64, count: u64) {
    for index in from..from + count {
        let timestamp = index * 1_000_000 * 1024 / 48_000;
        relay.audio_write(timestamp, index.to_be_bytes().to_vec(), false).unwrap();
        tokio::time::sleep(Duration::from_micros(21_333)).await;
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn two_participants_hear_each_other() {
    let Some(relay) = Relay::start() else {
        eprintln!("moq-relay is not installed; skipped");
        return;
    };
    let (heard_a, heard_b) = (Arc::new(Heard::default()), Arc::new(Heard::default()));
    let a = CallRelay::new(relay.dial(), "calls/c1".into(), "calls/c1/pa".into(), heard_a.clone()).unwrap();
    let b = CallRelay::new(relay.dial(), "calls/c1".into(), "calls/c1/pb".into(), heard_b.clone()).unwrap();
    a.catalog_update(aac_catalog()).unwrap();
    b.catalog_update(aac_catalog()).unwrap();
    eventually("both connect", || {
        heard_a.statuses.lock().unwrap().contains(&RelayStatus::Connected) && heard_b.statuses.lock().unwrap().contains(&RelayStatus::Connected)
    })
    .await;
    a.peers_update(HashMap::from([("pb".into(), "calls/c1/pb".into())]));
    b.peers_update(HashMap::from([("pa".into(), "calls/c1/pa".into())]));
    eventually("each hears the other's catalog", || {
        heard_a.tracks.lock().unwrap().iter().any(|(id, track)| id == "pb" && track.is_some())
            && heard_b.tracks.lock().unwrap().iter().any(|(id, track)| id == "pa" && track.is_some())
    })
    .await;
    let track = heard_b.tracks.lock().unwrap().iter().find_map(|(_, track)| track.clone()).unwrap();
    assert_eq!(track.track, "audio");
    assert_eq!(track.codec, "mp4a.40.2");
    assert_eq!(track.description, Some(vec![0x11, 0x88]));
    assert_eq!(track.encryption.as_deref(), Some("happy-calls-frame-v1"));

    tokio::join!(speak(&a, 0, 100), speak(&b, 0, 100));
    eventually("frames arrive both ways", || heard_a.frames.lock().unwrap().len() >= 80 && heard_b.frames.lock().unwrap().len() >= 80).await;
    // In order, each at its own timestamp with its own payload.
    let frames = heard_b.frames.lock().unwrap().clone();
    let mut last = None;
    for (id, name, timestamp, payload) in frames {
        assert_eq!((id.as_str(), name.as_str()), ("pa", "audio"));
        let index = u64::from_be_bytes(payload.try_into().unwrap());
        assert_eq!(timestamp, index * 1_000_000 * 1024 / 48_000);
        assert!(last.is_none_or(|last| index > last));
        last = Some(index);
    }
    assert_eq!(a.stats().frames_sent, 100);
    a.close();
    b.close();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_late_joiner_hears_the_catalog_restated() {
    let Some(relay) = Relay::start() else { return };
    let heard_a = Arc::new(Heard::default());
    let a = CallRelay::new(relay.dial(), "calls/c2".into(), "calls/c2/pa".into(), heard_a.clone()).unwrap();
    a.catalog_update(aac_catalog()).unwrap();
    // A first listener makes the relay subscribe upstream, so the catalog's first group is gone
    // by the time the second joins: only a restatement reaches it.
    let first = Arc::new(Heard::default());
    let b = CallRelay::new(relay.dial(), "calls/c2".into(), "calls/c2/pb".into(), first.clone()).unwrap();
    b.peers_update(HashMap::from([("pa".into(), "calls/c2/pa".into())]));
    eventually("the first hears it", || first.tracks.lock().unwrap().iter().any(|(_, track)| track.is_some())).await;
    tokio::time::sleep(Duration::from_millis(1500)).await;
    let late = Arc::new(Heard::default());
    let c = CallRelay::new(relay.dial(), "calls/c2".into(), "calls/c2/pc".into(), late.clone()).unwrap();
    c.peers_update(HashMap::from([("pa".into(), "calls/c2/pa".into())]));
    eventually("the late one hears it", || late.tracks.lock().unwrap().iter().any(|(_, track)| track.is_some())).await;
    speak(&a, 0, 20).await;
    eventually("and its audio", || !late.frames.lock().unwrap().is_empty()).await;
    for relay in [a, b, c] {
        relay.close();
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn only_listed_peers_are_followed() {
    let Some(relay) = Relay::start() else { return };
    let heard = Arc::new(Heard::default());
    let a = CallRelay::new(relay.dial(), "calls/c3".into(), "calls/c3/pa".into(), Arc::new(Heard::default())).unwrap();
    let intruder = CallRelay::new(relay.dial(), "calls/c3".into(), "calls/c3/px".into(), Arc::new(Heard::default())).unwrap();
    let b = CallRelay::new(relay.dial(), "calls/c3".into(), "calls/c3/pb".into(), heard.clone()).unwrap();
    for relay in [&a, &intruder] {
        relay.catalog_update(aac_catalog()).unwrap();
    }
    b.peers_update(HashMap::from([("pa".into(), "calls/c3/pa".into())]));
    eventually("pa is heard", || heard.tracks.lock().unwrap().iter().any(|(id, _)| id == "pa")).await;
    tokio::join!(speak(&a, 0, 30), speak(&intruder, 0, 30));
    eventually("pa's frames", || heard.frames.lock().unwrap().len() >= 20).await;
    assert!(heard.frames.lock().unwrap().iter().all(|(id, ..)| id == "pa"));
    // Dropped from the list: no more of them.
    b.peers_update(HashMap::new());
    assert_eq!(heard.tracks.lock().unwrap().last().unwrap(), &("pa".to_string(), None));
    let before = heard.frames.lock().unwrap().len();
    speak(&a, 30, 20).await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert_eq!(heard.frames.lock().unwrap().len(), before);
    for relay in [a, intruder, b] {
        relay.close();
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_renewed_session_redials_and_audio_carries_on() {
    let Some(relay) = Relay::start() else { return };
    let heard_a = Arc::new(Heard::default());
    let heard = Arc::new(Heard::default());
    let a = CallRelay::new(relay.dial(), "calls/c4".into(), "calls/c4/pa".into(), heard_a.clone()).unwrap();
    let b = CallRelay::new(relay.dial(), "calls/c4".into(), "calls/c4/pb".into(), heard.clone()).unwrap();
    a.catalog_update(aac_catalog()).unwrap();
    b.peers_update(HashMap::from([("pa".into(), "calls/c4/pa".into())]));
    speak(&a, 0, 40).await;
    eventually("first frames", || !heard.frames.lock().unwrap().is_empty()).await;
    // A new credential is a new dial (`?renewed` stands for a new token in the URL).
    let mut renewed = relay.dial();
    renewed.url.push_str("?renewed=1");
    a.update(renewed).unwrap();
    eventually("a reconnects", || heard_a.statuses.lock().unwrap().iter().filter(|status| **status == RelayStatus::Connected).count() >= 2).await;
    let before = heard.frames.lock().unwrap().len();
    speak(&a, 40, 60).await;
    eventually("frames after the redial", || heard.frames.lock().unwrap().len() > before + 20).await;
    a.close();
    b.close();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn an_unreachable_relay_keeps_trying_and_reports_it() {
    let port = free_port();
    let heard = Arc::new(Heard::default());
    let dial = RelayDial {
        url: format!("https://127.0.0.1:{port}/"),
        token: Some("t".into()),
        protocols: vec!["moq-transport-18".into()],
        fingerprints: vec!["00".repeat(32)],
    };
    let a = CallRelay::new(dial, "calls/c5".into(), "calls/c5/pa".into(), heard.clone()).unwrap();
    a.catalog_update(aac_catalog()).unwrap();
    // Writing while nobody is connected is fine.
    a.audio_write(0, vec![1], true).unwrap();
    tokio::time::sleep(Duration::from_millis(500)).await;
    assert_eq!(heard.statuses.lock().unwrap().first(), Some(&RelayStatus::Connecting));
    assert!(!heard.statuses.lock().unwrap().contains(&RelayStatus::Connected));
    a.close();
    assert!(a.audio_write(1, vec![1], false).is_err());
}

#[test]
fn a_protocol_nobody_speaks_is_refused_up_front() {
    let dial = RelayDial {
        url: "https://relay.invalid/".into(),
        token: None,
        protocols: vec!["moq-transport-99".into()],
        fingerprints: vec![],
    };
    assert!(CallRelay::new(dial, "calls/c6".into(), "calls/c6/pa".into(), Arc::new(Heard::default())).is_err());
}
