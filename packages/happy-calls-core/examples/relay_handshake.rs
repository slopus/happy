//! Live iOS simulator smoke test. No call credentials, microphone or media.
//! A refusal at authentication proves the relay's TLS handshake succeeded.
use happy_calls_core::{CallRelay, CallRelayListener, PeerTrack, RelayDial, RelayStatus};
use std::sync::{Arc, mpsc};
use std::time::Duration;

struct Listener(mpsc::Sender<String>);

impl CallRelayListener for Listener {
    fn status_updated(&self, status: RelayStatus) {
        if let RelayStatus::Refused { reason } = status {
            let _ = self.0.send(reason);
        }
    }

    fn peer_track(&self, _: String, _: Option<PeerTrack>) {}
    fn peer_frame(&self, _: String, _: String, _: u64, _: Vec<u8>) {}
}

fn main() {
    let (tx, rx) = mpsc::channel();
    let dial = RelayDial {
        url: "https://draft-18.cloudflare.mediaoverquic.com/".into(),
        token: None,
        protocols: vec!["moq-transport-18".into()],
        fingerprints: Vec::new(),
    };
    let relay = CallRelay::new(dial, "probe".into(), "probe/local".into(), Arc::new(Listener(tx))).unwrap();
    let response = rx.recv_timeout(Duration::from_secs(20));
    relay.close();
    assert_eq!(response.as_deref(), Ok("unauthorized"));
    println!("TLS established. Relay authentication required as expected.");
}
