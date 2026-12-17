//! hang's legacy container and the call's catalog, byte for byte as the desktop publishes them
//! (the recorder's `tests/fixtures`, copied to `fixtures/`).

use bytes::{Bytes, BytesMut};
use serde_json::Value;

use crate::PeerTrack;

/// A frame of hang's legacy container: its timestamp and payload.
#[derive(Clone, Debug, PartialEq, Eq, uniffi::Record)]
pub struct LegacyFrame {
    pub timestamp_us: u64,
    pub payload: Vec<u8>,
}

/// A QUIC varint of the timestamp in microseconds, then the payload.
#[uniffi::export]
pub fn legacy_frame_encode(timestamp_us: u64, payload: Vec<u8>) -> Option<Vec<u8>> {
    encode(timestamp_us, Bytes::from(payload)).map(|bytes| bytes.to_vec())
}

/// The frame inside one legacy container payload, or `None` for anything that is not one.
#[uniffi::export]
pub fn legacy_frame_decode(bytes: Vec<u8>) -> Option<LegacyFrame> {
    decode(Bytes::from(bytes)).map(|(timestamp_us, payload)| LegacyFrame {
        timestamp_us,
        payload: payload.to_vec(),
    })
}

pub(crate) fn encode(timestamp_us: u64, payload: Bytes) -> Option<Bytes> {
    let frame = hang::container::Frame {
        timestamp: moq_net::Timestamp::from_micros(timestamp_us).ok()?,
        payload,
    };
    let mut buf = BytesMut::with_capacity(8 + frame.payload.len());
    frame.encode(&mut buf).ok()?;
    Some(buf.freeze())
}

pub(crate) fn decode(bytes: Bytes) -> Option<(u64, Bytes)> {
    let frame = hang::container::Frame::decode(bytes).ok()?;
    let timestamp = frame.timestamp.convert(moq_net::Timescale::MICRO).ok()?.value();
    Some((timestamp, frame.payload))
}

/// See [`crate::audio_catalog_json`].
#[allow(clippy::too_many_arguments)]
pub(crate) fn audio_catalog_json(
    track: &str,
    codec: &str,
    sample_rate: u32,
    channels: u32,
    bitrate: u32,
    description: Option<&[u8]>,
    warmup_ms: Option<u32>,
    encryption: &str,
) -> String {
    let quote = |text: &str| Value::String(text.to_owned()).to_string();
    let mut rendition = format!(
        "{{\"codec\":{},\"container\":{{\"kind\":\"legacy\"}},\"sampleRate\":{sample_rate},\"numberOfChannels\":{channels},\"bitrate\":{bitrate}",
        quote(codec)
    );
    if let Some(description) = description {
        let hex: String = description.iter().map(|byte| format!("{byte:02x}")).collect();
        rendition.push_str(&format!(",\"description\":\"{hex}\""));
    }
    if let Some(warmup) = warmup_ms {
        rendition.push_str(&format!(",\"warmup\":{warmup}"));
    }
    rendition.push_str(&format!(",\"encryption\":{}}}", quote(encryption)));
    format!("{{\"audio\":{{\"renditions\":{{{}:{rendition}}}}}}}", quote(track))
}

/// The audio rendition the app should decode, from a peer's catalog as JSON: the first enabled
/// one in hang's legacy container, in a codec the apps decode. Its `encryption` is passed on
/// for the app to require; hang's own catalog type does not keep it.
#[uniffi::export]
pub fn catalog_rendition(json: String) -> Option<PeerTrack> {
    serde_json::from_str::<Value>(&json).ok().and_then(|value| rendition_of(&value))
}

pub(crate) fn rendition_of(catalog: &Value) -> Option<PeerTrack> {
    let renditions = catalog.get("audio")?.get("renditions")?.as_object()?;
    renditions.iter().find_map(|(name, config)| {
        if config.get("enabled").and_then(Value::as_bool) == Some(false) {
            return None;
        }
        let kind = config.get("container").and_then(|container| container.get("kind")).and_then(Value::as_str);
        if kind.unwrap_or("legacy") != "legacy" {
            return None;
        }
        let codec = config.get("codec")?.as_str()?;
        if codec != "opus" && !codec.starts_with("mp4a.40.") {
            return None;
        }
        // A rendition may name its track apart from its ID.
        let track = config.get("track").and_then(Value::as_str).unwrap_or(name);
        let description = match config.get("description").and_then(Value::as_str) {
            Some(hex) => Some(hex_decode(hex)?),
            None => None,
        };
        Some(PeerTrack {
            track: track.to_owned(),
            codec: codec.to_owned(),
            sample_rate: u32::try_from(config.get("sampleRate")?.as_u64()?).ok().filter(|rate| *rate > 0)?,
            channels: u32::try_from(config.get("numberOfChannels")?.as_u64()?).ok().filter(|count| *count > 0)?,
            description,
            encryption: config.get("encryption").and_then(Value::as_str).map(str::to_owned),
        })
    })
}

fn hex_decode(hex: &str) -> Option<Vec<u8>> {
    if hex.len() % 2 != 0 {
        return None;
    }
    (0..hex.len())
        .step_by(2)
        .map(|at| u8::from_str_radix(hex.get(at..at + 2)?, 16).ok())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const AAC_CATALOG: &str = include_str!("../fixtures/desktop-aac/catalog.json");
    const OPUS_CATALOG: &str = include_str!("../fixtures/desktop-opus/catalog.json");
    const AAC_FRAMES: &str = include_str!("../fixtures/desktop-aac/frames.hex");
    const OPUS_FRAMES: &str = include_str!("../fixtures/desktop-opus/frames.hex");

    #[test]
    fn writes_the_desktops_aac_catalog() {
        let json = audio_catalog_json("audio", "mp4a.40.2", 48_000, 1, 64_000, Some(&[0x11, 0x88]), None, "happy-calls-frame-v1");
        assert_eq!(json, AAC_CATALOG.trim_end());
    }

    #[test]
    fn writes_the_desktops_opus_catalog() {
        let head = hex_decode("4f707573486561640101380180bb0000000000").unwrap();
        let json = audio_catalog_json("audio", "opus", 48_000, 1, 48_000, Some(&head), Some(80), "happy-calls-frame-v1");
        assert_eq!(json, OPUS_CATALOG.trim_end());
    }

    #[test]
    fn the_catalog_survives_a_json_value_in_order() {
        // The relay publishes the app's JSON through a `serde_json::Value`: its key order holds.
        for catalog in [AAC_CATALOG, OPUS_CATALOG] {
            let value: Value = serde_json::from_str(catalog).unwrap();
            assert_eq!(value.to_string(), catalog.trim_end());
        }
    }

    #[test]
    fn reads_the_desktops_renditions() {
        let aac = catalog_rendition(AAC_CATALOG.into()).unwrap();
        assert_eq!(aac.track, "audio");
        assert_eq!(aac.codec, "mp4a.40.2");
        assert_eq!((aac.sample_rate, aac.channels), (48_000, 1));
        assert_eq!(aac.description, Some(vec![0x11, 0x88]));
        assert_eq!(aac.encryption.as_deref(), Some("happy-calls-frame-v1"));
        let opus = catalog_rendition(OPUS_CATALOG.into()).unwrap();
        assert_eq!(opus.codec, "opus");
        assert_eq!(opus.description.unwrap()[..8], *b"OpusHead");
    }

    #[test]
    fn refuses_what_it_cannot_read() {
        assert_eq!(catalog_rendition("{}".into()), None);
        assert_eq!(catalog_rendition("not json".into()), None);
        let cmaf = AAC_CATALOG.replace("\"legacy\"", "\"cmaf\"");
        assert_eq!(catalog_rendition(cmaf), None);
        let disabled = AAC_CATALOG.replace("\"bitrate\"", "\"enabled\":false,\"bitrate\"");
        assert_eq!(catalog_rendition(disabled), None);
        let video = AAC_CATALOG.replace("mp4a.40.2", "avc1.64001f");
        assert_eq!(catalog_rendition(video), None);
    }

    fn frames(fixture: &str) -> Vec<Vec<u8>> {
        fixture.split_whitespace().map(|hex| hex_decode(hex).unwrap()).collect()
    }

    #[test]
    fn reads_and_rewrites_the_desktops_frames_byte_for_byte() {
        for fixture in [AAC_FRAMES, OPUS_FRAMES] {
            let mut last = None;
            let all = frames(fixture);
            assert!(all.len() > 50);
            for bytes in all {
                let frame = legacy_frame_decode(bytes.clone()).expect("a legacy frame");
                // Each is sealed: happy-calls-frame-v1's version byte, a counter and a tag.
                assert_eq!(frame.payload[0], 0x01);
                assert!(frame.payload.len() >= 1 + 8 + 16);
                assert!(last.is_none_or(|last| frame.timestamp_us > last));
                last = Some(frame.timestamp_us);
                assert_eq!(legacy_frame_encode(frame.timestamp_us, frame.payload).unwrap(), bytes);
            }
        }
    }

    #[test]
    fn groups_start_every_100_ms_as_the_desktop_cuts_them() {
        for fixture in [AAC_FRAMES, OPUS_FRAMES] {
            let starts: Vec<u64> = fixture
                .lines()
                .filter(|line| !line.trim().is_empty())
                .map(|line| legacy_frame_decode(hex_decode(line.split_whitespace().next().unwrap()).unwrap()).unwrap().timestamp_us)
                .collect();
            for pair in starts.windows(2) {
                assert!(pair[1] - pair[0] >= 100_000, "{pair:?}");
                assert!(pair[1] - pair[0] < 130_000, "{pair:?}");
            }
        }
    }
}
