import * as React from 'react';
import { View } from 'react-native';
import type { FileDocument } from './controller';

/** Binary archives share the same tabs, refresh, download and version identity as text files. */
export function WorkspaceMediaPreview({
    media,
    name,
    onStreamError,
}: {
    media: NonNullable<FileDocument['media']>;
    name: string;
    onStreamError?: () => void;
}) {
    const [blobUrl, setBlobUrl] = React.useState('');
    const reportedError = React.useRef(false);

    React.useEffect(() => {
        reportedError.current = false;
        if (media.streamUrl || !media.bytes) {
            setBlobUrl('');
            return;
        }
        const value = URL.createObjectURL(new Blob([media.bytes as BlobPart], { type: media.mime }));
        setBlobUrl(value);
        return () => URL.revokeObjectURL(value);
    }, [media]);

    const url = media.streamUrl || blobUrl;
    if (!url) return null;

    const handleError = media.streamUrl && onStreamError
        ? () => {
            if (reportedError.current) return;
            reportedError.current = true;
            onStreamError();
        }
        : undefined;

    return <View style={{ flex: 1, minHeight: 0, alignItems: 'center', justifyContent: 'center', padding: 12 }} testID="workspace-media-preview">
        {media.mime.startsWith('image/') ? <img src={url} alt={name} onError={handleError} style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain' }} />
            : media.mime.startsWith('audio/') ? <audio controls src={url} aria-label={name} onError={handleError} style={{ width: '100%' }} />
                : media.mime.startsWith('video/') ? <video controls src={url} aria-label={name} onError={handleError} style={{ maxWidth: '100%', maxHeight: '100%' }} />
                    : <iframe title={name} src={url} style={{ width: '100%', height: '100%', border: 0 }} />}
    </View>;
}
