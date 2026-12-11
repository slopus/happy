import {
    downsampleTo16kPcm16,
    PcmChunkAccumulator,
    TARGET_ASR_CHUNK_BYTES,
    TARGET_ASR_SAMPLE_RATE,
} from './pcmUtils';

export interface PcmAudioCaptureCallbacks {
    onChunk: (pcm: Uint8Array, level: number) => void;
    onError?: (error: Error) => void;
}

export interface PcmAudioCaptureSession {
    stop: () => Promise<void>;
}

export async function startPcmAudioCapture(
    callbacks: PcmAudioCaptureCallbacks,
): Promise<PcmAudioCaptureSession> {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        throw new Error('This browser does not support microphone capture (requires HTTPS or localhost).');
    }

    const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
        },
    });

    const stopTracks = () => {
        stream.getTracks().forEach((track) => {
            try {
                track.stop();
            } catch {
                // ignore
            }
        });
    };

    const AudioContextCtor = (
        typeof window !== 'undefined'
            ? (window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext)
            : undefined
    );
    if (!AudioContextCtor) {
        stopTracks();
        throw new Error('Web Audio API is unavailable in this browser.');
    }

    let audioContext: AudioContext | null = null;
    try {
        try {
            audioContext = new AudioContextCtor({ sampleRate: TARGET_ASR_SAMPLE_RATE });
        } catch {
            audioContext = new AudioContextCtor();
        }

        if (audioContext.state === 'suspended') {
            await audioContext.resume().catch(() => undefined);
        }

        const source = audioContext.createMediaStreamSource(stream);
        const processor = audioContext.createScriptProcessor(4096, 1, 1);
        const silentGain = audioContext.createGain();
        silentGain.gain.value = 0;

        const accumulator = new PcmChunkAccumulator(TARGET_ASR_CHUNK_BYTES);
        let stopped = false;

        const handleTrackEnded = () => {
            if (stopped) return;
            callbacks.onError?.(new Error('Microphone input disconnected during recording.'));
        };

        const tracks = stream.getAudioTracks();
        tracks.forEach((track) => track.addEventListener('ended', handleTrackEnded));

        processor.onaudioprocess = (event) => {
            if (stopped || !audioContext) return;
            const input = event.inputBuffer.getChannelData(0);
            const { pcm, level } = downsampleTo16kPcm16(input, audioContext.sampleRate, TARGET_ASR_SAMPLE_RATE);
            const packets = accumulator.push(pcm);
            if (packets.length === 0) {
                callbacks.onChunk(new Uint8Array(0), level);
                return;
            }
            for (const packet of packets) {
                callbacks.onChunk(packet, level);
            }
        };

        source.connect(processor);
        processor.connect(silentGain);
        silentGain.connect(audioContext.destination);

        const activeContext = audioContext;
        return {
            stop: async () => {
                if (stopped) return;
                stopped = true;
                tracks.forEach((track) => track.removeEventListener('ended', handleTrackEnded));
                try {
                    processor.onaudioprocess = null;
                    source.disconnect();
                    processor.disconnect();
                    silentGain.disconnect();
                } catch {
                    // ignore graph cleanup errors
                }
                const remaining = accumulator.flush();
                if (remaining && remaining.byteLength > 0) {
                    callbacks.onChunk(remaining, 0);
                }
                stopTracks();
                await activeContext.close().catch(() => undefined);
            },
        };
    } catch (error) {
        stopTracks();
        if (audioContext) {
            await audioContext.close().catch(() => undefined);
        }
        throw error;
    }
}
