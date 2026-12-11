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

export async function startPcmAudioCapture(
    callbacks: PcmAudioCaptureCallbacks,
): Promise<PcmAudioCaptureSession> {
    const [{ requestMicrophonePermission, showMicrophonePermissionDeniedAlert }, { AudioRecorder }] = await Promise.all([
        import('@/utils/microphonePermissions'),
        import('react-native-audio-api'),
    ]);
    const permission = await requestMicrophonePermission();
    if (!permission.granted) {
        showMicrophonePermissionDeniedAlert(permission.canAskAgain);
        throw new Error('Microphone permission denied');
    }

    const recorder = new AudioRecorder();
    const accumulator = new PcmChunkAccumulator(TARGET_ASR_CHUNK_BYTES);
    let stopped = false;

    recorder.onError((event) => {
        if (stopped) return;
        callbacks.onError?.(new Error(event?.message || 'Audio recorder error'));
    });

    const readyResult = recorder.onAudioReady(
        {
            sampleRate: TARGET_ASR_SAMPLE_RATE,
            bufferLength: 3200,
            channelCount: 1,
        },
        (event) => {
            if (stopped || !event?.buffer) return;
            const channelData = event.buffer.getChannelData(0);
            const sampleRate = event.buffer.sampleRate || TARGET_ASR_SAMPLE_RATE;
            const { pcm, level } = downsampleTo16kPcm16(channelData, sampleRate, TARGET_ASR_SAMPLE_RATE);
            const packets = accumulator.push(pcm);
            if (packets.length === 0) {
                callbacks.onChunk(new Uint8Array(0), level);
                return;
            }
            for (const packet of packets) {
                callbacks.onChunk(packet, level);
            }
        },
    );

    if (readyResult && 'status' in readyResult && readyResult.status === 'error') {
        recorder.clearOnError();
        throw new Error(readyResult.message || 'Failed to register native audio capture');
    }

    const startResult = recorder.start();
    if (startResult && 'status' in startResult && startResult.status === 'error') {
        recorder.clearOnAudioReady();
        recorder.clearOnError();
        throw new Error(startResult.message || 'Failed to start native audio recording');
    }

    return {
        stop: async () => {
            if (stopped) return;
            stopped = true;
            try {
                recorder.clearOnAudioReady();
                recorder.clearOnError();
                recorder.stop();
            } catch {
                // Ignore native cleanup errors
            }
            const remaining = accumulator.flush();
            if (remaining && remaining.byteLength > 0) {
                callbacks.onChunk(remaining, 0);
            }
        },
    };
}
