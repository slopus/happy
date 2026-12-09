import * as React from 'react';
import { Text } from '@/components/StyledText';
import { t } from '@/text';
import type { FileDocument } from './controller';

export function WorkspaceMediaPreview(_props: {
    media: NonNullable<FileDocument['media']>;
    name: string;
    onStreamError?: () => void;
}) {
    return <Text>{t('fileWorkspace.unsupported')}</Text>;
}
