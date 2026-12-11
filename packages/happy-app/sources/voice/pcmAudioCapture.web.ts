import {
    downsampleTo16kPcm16,
    PcmChunkAccumulator,
    TARGET_ASR_CHUNK_BYTES,
    TARGET_ASR_SAMPLE_RATE,
} from './pcmUtils';

export interface PcmAudioCaptureCallbacks {
    onChunk: (pcm: Uint8Array, level: number) => void;
    onLevel?: (level: number) => void;
    onError?: (error: Error) => void;
}

export interface PcmAudioCaptureSession {
    stop: () => Promise<void>;
}

const AUDIO_CONTEXT_RESUME_TIMEOUT_MS = 400;
const LEVEL_METER_INTERVAL_MS = 33; // ~30fps smooth meter without saturating main thread

function computePerceptualLevel(rms: number): number {
    if (!Number.isFinite(rms) || rms <= 0.002) return 0;
    return Math.min(1, Math.pow(rms * 6.0, 0.75));
}

async function resumeAudioContextWithTimeout(audioContext: AudioContext): Promise<void> {
    if (audioContext.state !== 'suspended') return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        await Promise.race([
            audioContext.resume().catch(() => undefined),
            new Promise<void>((resolve) => {
                timer = setTimeout(resolve, AUDIO_CONTEXT_RESUME_TIMEOUT_MS);
            }),
        ]);
    } finally {
        if (timer) clearTimeout(timer);
    }
}

export async function startPcmAudioCapture(
    callbacks: PcmAudioCaptureCallbacks,
): Promise<PcmAudioCaptureSession> {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        throw new Error('This browser does not support microphone capture (requires HTTPS or localhost).');
    }

    const AudioContextCtor = (
        typeof window !== 'undefined'
            ? (window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext)
            : undefined
    );
    if (!AudioContextCtor) {
        throw new Error('Web Audio API is unavailable in this browser.');
    }

    // Create AudioContext synchronously inside the user gesture stack BEFORE awaiting
    // getUserMedia so browsers start it directly in 'running' state without resume delay.
    let audioContext: AudioContext | null = null;
    try {
        audioContext = new AudioContextCtor({ sampleRate: TARGET_ASR_SAMPLE_RATE });
    } catch {
        audioContext = new AudioContextCtor();
    }

    let stream: MediaStream;
    try {
        stream = await navigator.mediaDevices.getUserMedia({
            audio: {
                channelCount: 1,
                echoCancellation: true,
                noiseSuppression: true,
                autoGainControl: true,
            },
        });
    } catch (error) {
        void audioContext.close().catch(() => undefined);
        throw error;
    }

    const stopTracks = () => {
        stream.getTracks().forEach((track) => {
            try {
                track.stop();
            } catch {
                // ignore
            }
        });
    };

    try {
        await resumeAudioContextWithTimeout(audioContext);

        const source = audioContext.createMediaStreamSource(stream);
        // Smaller buffer cuts first-packet and tail audio latency (64ms @ 16kHz, ~43ms @ 48kHz)
        // compared to 4096 (256ms @ 16kHz).
        const bufferSize = audioContext.sampleRate > 24000 ? 2048 : 1024;
        const processor = audioContext.createScriptProcessor(bufferSize, 1, 1);
        const silentGain = audioContext.createGain();
        silentGain.gain.value = 0;

        const accumulator = new PcmChunkAccumulator(TARGET_ASR_CHUNK_BYTES);
        let stopped = false;
        let rafId: number | null = null;
        let analyser: AnalyserNode | null = null;

        const handleTrackEnded = () => {
            if (stopped) return;
            callbacks.onError?.(new Error('Microphone input disconnected during recording.'));
        };

        const tracks = stream.getAudioTracks();
        tracks.forEach((track) => track.addEventListener('ended', handleTrackEnded));

        // Drive smooth visual meter via AnalyserNode + rAF decoupled from PCM chunks
        const hasSmoothMeter = Boolean(
            callbacks.onLevel
            && typeof audioContext.createAnalyser === 'function'
            && typeof requestAnimationFrame === 'function',
        );
        if (hasSmoothMeter) {
            analyser = audioContext.createAnalyser();
            analyser.fftSize = 256;
            analyser.smoothingTimeConstant = 0.65;
            source.connect(analyser);

            const timeDomain = new Float32Array(analyser.fftSize);
            let smoothed = 0;
            let lastEmitAt = 0;
            const activeAnalyser = analyser;

            const tick = (now: number) => {
                if (stopped) return;
                if (now - lastEmitAt >= LEVEL_METER_INTERVAL_MS) {
                    lastEmitAt = now;
                    activeAnalyser.getFloatTimeDomainData(timeDomain);
                    let sumSquares = 0;
                    for (let i = 0; i < timeDomain.length; i += 1) {
                        const sample = timeDomain[i]!;
                        sumSquares += sample * sample;
                    }
                    const rms = Math.sqrt(sumSquares / timeDomain.length);
                    const target = computePerceptualLevel(rms);
                    // Fast attack, gentle release so waveform bars feel fluid and responsive
                    smoothed = target > smoothed
                        ? smoothed + (target - smoothed) * 0.55
                        : smoothed + (target - smoothed) * 0.25;
                    callbacks.onLevel?.(smoothed);
                }
                rafId = requestAnimationFrame(tick);
            };
            rafId = requestAnimationFrame(tick);
        }

        processor.onaudioprocess = (event) => {
            if (stopped || !audioContext) return;
            const input = event.inputBuffer.getChannelData(0);
            const { pcm, level } = downsampleTo16kPcm16(input, audioContext.sampleRate, TARGET_ASR_SAMPLE_RATE);
            if (!hasSmoothMeter) {
                callbacks.onLevel?.(level);
            }
            const packets = accumulator.push(pcm);
            if (packets.length === 0) {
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
                if (rafId !== null && typeof cancelAnimationFrame === 'function') {
                    cancelAnimationFrame(rafId);
                    rafId = null;
                }
                tracks.forEach((track) => track.removeEventListener('ended', handleTrackEnded));
                try {
                    processor.onaudioprocess = null;
                    source.disconnect();
                    analyser?.disconnect();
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
                // Close AudioContext asynchronously so CoreAudio teardown (100-400ms on macOS)
                // never delays sending the final ASR frame to Volcengine.
                void activeContext.close().catch(() => undefined);
            },
        };
    } catch (error) {
        stopTracks();
        if (audioContext) {
            void audioContext.close().catch(() => undefined);
        }
        throw error;
    }
}
