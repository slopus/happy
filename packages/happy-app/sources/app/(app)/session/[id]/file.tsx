import { useRedirectSessionFile } from '@/hooks/useRedirectSessionFile';
import { decodeFilePath } from '@/utils/filePathEncoding';
import * as React from 'react';
import { View, ScrollView, ActivityIndicator, Platform, Pressable } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { Text } from '@/components/StyledText';
import { SimpleSyntaxHighlighter } from '@/components/SimpleSyntaxHighlighter';
import { Typography } from '@/constants/Typography';
import { sessionBash } from '@/sync/ops';
import { readSessionTextFile } from '@/sync/readSessionTextFile';
import { storage, useSessionFileCache } from '@/sync/storage';
import { Modal } from '@/modal';
import { useUnistyles, StyleSheet } from 'react-native-unistyles';
import { layout } from '@/components/layout';
import { t } from '@/text';
import { FileIcon } from '@/components/FileIcon';
import { resolveSessionFilePath } from '@/utils/sessionFileLinks';
import {
    getEffectiveFileViewerDisplayMode,
    getInitialFileViewerDisplayMode,
    type FileViewerDisplayMode,
} from '@/utils/fileViewerState';

interface FileContent {
    content: string;
    encoding: 'utf8' | 'base64';
    isBinary: boolean;
}

function decodeUtf8Bytes(bytes: Uint8Array): string {
    return new TextDecoder().decode(bytes);
}

// Diff display component
const DiffDisplay: React.FC<{ diffContent: string }> = ({ diffContent }) => {
    const { theme } = useUnistyles();
    const lines = diffContent.split('\n');

    return (
        <View>
            {lines.map((line, index) => {
                const baseStyle = { ...Typography.mono(), fontSize: 14, lineHeight: 20 };
                let lineStyle: any = baseStyle;
                let backgroundColor = 'transparent';

                if (line.startsWith('+') && !line.startsWith('+++')) {
                    lineStyle = { ...baseStyle, color: theme.colors.diff.addedText };
                    backgroundColor = theme.colors.diff.addedBg;
                } else if (line.startsWith('-') && !line.startsWith('---')) {
                    lineStyle = { ...baseStyle, color: theme.colors.diff.removedText };
                    backgroundColor = theme.colors.diff.removedBg;
                } else if (line.startsWith('@@')) {
                    lineStyle = { ...baseStyle, color: theme.colors.diff.hunkHeaderText, fontWeight: '600' };
                    backgroundColor = theme.colors.diff.hunkHeaderBg;
                } else if (line.startsWith('+++') || line.startsWith('---')) {
                    lineStyle = { ...baseStyle, color: theme.colors.text, fontWeight: '600' };
                } else {
                    lineStyle = { ...baseStyle, color: theme.colors.diff.contextText };
                }

                return (
                    <View
                        key={index}
                        style={{
                            backgroundColor,
                            paddingHorizontal: 8,
                            paddingVertical: 1,
                            borderLeftWidth: line.startsWith('+') && !line.startsWith('+++') ? 3 :
                                           line.startsWith('-') && !line.startsWith('---') ? 3 : 0,
                            borderLeftColor: line.startsWith('+') && !line.startsWith('+++') ? theme.colors.diff.addedBorder : theme.colors.diff.removedBorder
                        }}
                    >
                        <Text style={lineStyle}>
                            {line || ' '}
                        </Text>
                    </View>
                );
            })}
        </View>
    );
};

export default React.memo(function FileScreen() {
    const params = useLocalSearchParams<{ id: string; path?: string; line?: string; column?: string }>();
    let path = params.path ?? '';
    try { path = decodeFilePath(path); } catch { /* Preserve legacy malformed-route handling below. */ }
    const redirect = useRedirectSessionFile(params.id, path, { line: params.line, column: params.column });
    if (redirect) return <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><ActivityIndicator /></View>;
    return <StandaloneFileScreen />;
});

const StandaloneFileScreen = React.memo(function StandaloneFileScreen() {
    const { theme } = useUnistyles();
    const { id: sessionId } = useLocalSearchParams<{ id: string }>();
    const searchParams = useLocalSearchParams();
    const encodedPath = searchParams.path as string;
    const lineParam = searchParams.line as string | undefined;
    const columnParam = searchParams.column as string | undefined;
    const requestedLine = lineParam ? Number.parseInt(lineParam, 10) : null;
    const requestedColumn = columnParam ? Number.parseInt(columnParam, 10) : null;
    const session = storage.getState().sessions[sessionId!];
    const sessionPath = session?.metadata?.path ?? null;
    const machineId = session?.metadata?.machineId ?? undefined;
    let rawPath = '';

    // Decode base64 path with error handling
    try {
        rawPath = encodedPath ? decodeFilePath(encodedPath) : '';
    } catch (error) {
        console.error('Failed to decode file path:', error);
        rawPath = encodedPath || '';
    }
    const resolvedPath = resolveSessionFilePath(rawPath, sessionPath);
    const filePath = resolvedPath?.absolutePath ?? rawPath;
    const gitDiffPath = resolvedPath?.withinSessionRoot ? resolvedPath.relativePath : null;

    // Read from Zustand cache for instant rendering on revisit
    const cached = useSessionFileCache(sessionId!, filePath);

    const [fileContent, setFileContent] = React.useState<FileContent | null>(() => {
        if (!cached) return null;
        return { content: cached.content ?? '', encoding: 'utf8', isBinary: cached.isBinary };
    });
    const [diffContent, setDiffContent] = React.useState<string | null>(() => cached?.diff ?? null);
    const [displayMode, setDisplayMode] = React.useState<FileViewerDisplayMode>(() => (
        getInitialFileViewerDisplayMode(Boolean(cached?.diff), requestedLine)
    ));
    const [isLoading, setIsLoading] = React.useState(!cached);
    const [error, setError] = React.useState<string | null>(null);
    const scrollViewRef = React.useRef<ScrollView | null>(null);

    // Determine file language from extension
    const getFileLanguage = React.useCallback((path: string): string | null => {
        const ext = path.split('.').pop()?.toLowerCase();
        switch (ext) {
            case 'js':
            case 'jsx':
                return 'javascript';
            case 'ts':
            case 'tsx':
                return 'typescript';
            case 'py':
                return 'python';
            case 'html':
            case 'htm':
                return 'html';
            case 'css':
                return 'css';
            case 'json':
                return 'json';
            case 'md':
                return 'markdown';
            case 'xml':
                return 'xml';
            case 'yaml':
            case 'yml':
                return 'yaml';
            case 'sh':
            case 'bash':
                return 'bash';
            case 'sql':
                return 'sql';
            case 'go':
                return 'go';
            case 'rust':
            case 'rs':
                return 'rust';
            case 'java':
                return 'java';
            case 'c':
                return 'c';
            case 'cpp':
            case 'cc':
            case 'cxx':
                return 'cpp';
            case 'php':
                return 'php';
            case 'rb':
                return 'ruby';
            case 'swift':
                return 'swift';
            case 'kt':
                return 'kotlin';
            default:
                return null;
        }
    }, []);

    // Check if file is likely binary based on extension
    const isBinaryFile = React.useCallback((path: string): boolean => {
        const ext = path.split('.').pop()?.toLowerCase();
        const binaryExtensions = [
            'png', 'jpg', 'jpeg', 'gif', 'bmp', 'svg', 'ico',
            'mp4', 'avi', 'mov', 'wmv', 'flv', 'webm',
            'mp3', 'wav', 'flac', 'aac', 'ogg',
            'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx',
            'zip', 'tar', 'gz', 'rar', '7z',
            'exe', 'dmg', 'deb', 'rpm',
            'woff', 'woff2', 'ttf', 'otf',
            'db', 'sqlite', 'sqlite3'
        ];
        return ext ? binaryExtensions.includes(ext) : false;
    }, []);

    React.useEffect(() => {
        const nextCached = storage.getState().sessionFileCache[sessionId!]?.[filePath] ?? null;
        setFileContent(nextCached ? { content: nextCached.content ?? '', encoding: 'utf8', isBinary: nextCached.isBinary } : null);
        setDiffContent(nextCached?.diff ?? null);
        setDisplayMode(getInitialFileViewerDisplayMode(Boolean(nextCached?.diff), requestedLine));
        setIsLoading(!nextCached);
        setError(null);
    }, [filePath, requestedLine, sessionId]);

    // Load file content first. Diff is fetched independently below so slow git
    // commands do not block the primary text render.
    React.useEffect(() => {
        let isCancelled = false;
        const abortController = new AbortController();

        const loadFile = async () => {
            try {
                const cachedAtLoadStart = storage.getState().sessionFileCache[sessionId!]?.[filePath] ?? null;
                if (!cachedAtLoadStart) {
                    setIsLoading(true);
                }
                setError(null);

                if (isBinaryFile(filePath)) {
                    if (!isCancelled) {
                        const existingDiff = storage.getState().sessionFileCache[sessionId!]?.[filePath]?.diff ?? null;
                        setFileContent({ content: '', encoding: 'base64', isBinary: true });
                        storage.getState().applyFileCache(sessionId!, filePath, '', existingDiff, true);
                        setIsLoading(false);
                    }
                    return;
                }

                const response = await readSessionTextFile({
                    sessionId: sessionId!,
                    path: filePath,
                    machineId,
                    sessionRoot: sessionPath,
                    withinSessionRoot: resolvedPath?.withinSessionRoot ?? true,
                    signal: abortController.signal,
                });

                if (!isCancelled) {
                    if (response.success) {
                        const rawBytes = response.bytes;
                        let decodedContent: string;
                        try {
                            decodedContent = decodeUtf8Bytes(rawBytes);
                        } catch (decodeError) {
                            const existingDiff = storage.getState().sessionFileCache[sessionId!]?.[filePath]?.diff ?? null;
                            setFileContent({ content: '', encoding: 'base64', isBinary: true });
                            storage.getState().applyFileCache(sessionId!, filePath, '', existingDiff, true);
                            return;
                        }

                        const hasNullBytes = rawBytes.some((byte) => byte === 0);
                        const nonPrintableCount = decodedContent.split('').filter(char => {
                            const code = char.charCodeAt(0);
                            return code < 32 && code !== 9 && code !== 10 && code !== 13;
                        }).length;
                        const isBinary = hasNullBytes || (decodedContent.length > 0 && nonPrintableCount / decodedContent.length > 0.1);

                        const content = isBinary ? '' : decodedContent;
                        const existingDiff = storage.getState().sessionFileCache[sessionId!]?.[filePath]?.diff ?? null;
                        setFileContent({ content, encoding: 'utf8', isBinary });
                        storage.getState().applyFileCache(sessionId!, filePath, content, existingDiff, isBinary);
                    } else {
                        setError(response.error || 'Failed to read file');
                    }
                }
            } catch (error) {
                console.error('Failed to load file:', error);
                if (!isCancelled) {
                    setError('Failed to load file');
                }
            } finally {
                if (!isCancelled) {
                    setIsLoading(false);
                }
            }
        };

        loadFile();

        return () => {
            isCancelled = true;
            abortController.abort();
        };
    }, [filePath, isBinaryFile, machineId, resolvedPath?.withinSessionRoot, sessionId, sessionPath]);

    // Fetch git diff in the background. This keeps the file body usable even
    // when the path is outside a git repo or the remote shell is slow.
    React.useEffect(() => {
        let isCancelled = false;

        if (!sessionPath || !sessionId || !gitDiffPath || gitDiffPath === '.') {
            setDiffContent(null);
            return;
        }

        const loadDiff = async () => {
            try {
                const diffResponse = await sessionBash(sessionId, {
                    command: `git diff --no-ext-diff -- "${gitDiffPath}"`,
                    cwd: sessionPath,
                    timeout: 5000
                });

                if (isCancelled) return;

                const fetchedDiff = diffResponse.success && diffResponse.stdout.trim()
                    ? diffResponse.stdout
                    : null;
                setDiffContent(fetchedDiff);

                const currentCache = storage.getState().sessionFileCache[sessionId]?.[filePath];
                if (currentCache || fetchedDiff) {
                    storage.getState().applyFileCache(
                        sessionId,
                        filePath,
                        currentCache?.content ?? null,
                        fetchedDiff,
                        currentCache?.isBinary ?? false,
                    );
                }
            } catch (diffError) {
                console.log('Could not fetch git diff:', diffError);
                if (!isCancelled) {
                    setDiffContent(null);
                }
            }
        };

        loadDiff();

        return () => {
            isCancelled = true;
        };
    }, [filePath, gitDiffPath, sessionId, sessionPath]);

    // Show error modal if there's an error
    React.useEffect(() => {
        if (error) {
            Modal.alert(t('common.error'), error);
        }
    }, [error]);

    // Set default display mode based on diff availability
    React.useEffect(() => {
        if (requestedLine !== null && requestedLine > 0) {
            setDisplayMode('file');
        } else if (diffContent) {
            setDisplayMode('diff');
        } else if (fileContent) {
            setDisplayMode('file');
        }
    }, [diffContent, fileContent, requestedLine]);

    React.useEffect(() => {
        if (!fileContent?.content || displayMode !== 'file' || requestedLine === null || requestedLine <= 0) {
            return;
        }
        const offset = Math.max(0, ((requestedLine - 1) * 20) - 40);
        requestAnimationFrame(() => {
            scrollViewRef.current?.scrollTo({ y: offset, animated: false });
        });
    }, [displayMode, fileContent?.content, requestedLine]);

    const fileName = filePath.split('/').pop() || filePath;
    const language = getFileLanguage(filePath);
    const effectiveDisplayMode = getEffectiveFileViewerDisplayMode(
        displayMode,
        Boolean(diffContent),
        Boolean(fileContent?.content),
    );

    if (isLoading) {
        return (
            <View style={{
                flex: 1,
                backgroundColor: theme.colors.surface,
                justifyContent: 'center',
                alignItems: 'center'
            }}>
                <ActivityIndicator size="small" color={theme.colors.textSecondary} />
                <Text style={{
                    marginTop: 16,
                    fontSize: 16,
                    color: theme.colors.textSecondary,
                    ...Typography.default()
                }}>
                    {t('files.loadingFile', { fileName })}
                </Text>
            </View>
        );
    }

    if (error) {
        return (
            <View style={{
                flex: 1,
                backgroundColor: theme.colors.surface,
                justifyContent: 'center',
                alignItems: 'center',
                padding: 20
            }}>
                <Text style={{
                    fontSize: 18,
                    fontWeight: 'bold',
                    color: theme.colors.textDestructive,
                    marginBottom: 8,
                    ...Typography.default('semiBold')
                }}>
                    {t('common.error')}
                </Text>
                <Text style={{
                    fontSize: 16,
                    color: theme.colors.textSecondary,
                    textAlign: 'center',
                    ...Typography.default()
                }}>
                    {error}
                </Text>
            </View>
        );
    }

    if (fileContent?.isBinary) {
        return (
            <View style={{
                flex: 1,
                backgroundColor: theme.colors.surface,
                justifyContent: 'center',
                alignItems: 'center',
                padding: 20
            }}>
                <Text style={{
                    fontSize: 18,
                    fontWeight: 'bold',
                    color: theme.colors.textSecondary,
                    marginBottom: 8,
                    ...Typography.default('semiBold')
                }}>
                    {t('files.binaryFile')}
                </Text>
                <Text style={{
                    fontSize: 16,
                    color: theme.colors.textSecondary,
                    textAlign: 'center',
                    ...Typography.default()
                }}>
                    {t('files.cannotDisplayBinary')}
                </Text>
                <Text style={{
                    fontSize: 14,
                    color: '#999',
                    textAlign: 'center',
                    marginTop: 8,
                    ...Typography.default()
                }}>
                    {fileName}
                </Text>
            </View>
        );
    }

    return (
        <View style={[styles.container, { backgroundColor: theme.colors.surface }]}>

            {/* File path header */}
            <View style={{
                padding: 16,
                borderBottomWidth: Platform.select({ ios: 0.33, default: 1 }),
                borderBottomColor: theme.colors.divider,
                backgroundColor: theme.colors.surfaceHigh,
                flexDirection: 'row',
                alignItems: 'center'
            }}>
                <FileIcon fileName={fileName} size={20} />
                <Text style={{
                    fontSize: 14,
                    color: theme.colors.textSecondary,
                    marginLeft: 8,
                    flex: 1,
                    ...Typography.mono()
                }}>
                    {requestedLine !== null && requestedLine > 0
                        ? `${filePath}:${requestedLine}${requestedColumn !== null && requestedColumn > 0 ? `:${requestedColumn}` : ''}`
                        : filePath}
                </Text>
            </View>

            {/* Toggle buttons for File/Diff view */}
            {diffContent && (
                <View style={{
                    flexDirection: 'row',
                    paddingHorizontal: 16,
                    paddingVertical: 12,
                    borderBottomWidth: Platform.select({ ios: 0.33, default: 1 }),
                    borderBottomColor: theme.colors.divider,
                    backgroundColor: theme.colors.surface
                }}>
                    <Pressable
                        onPress={() => setDisplayMode('diff')}
                        style={{
                            paddingHorizontal: 16,
                            paddingVertical: 8,
                            borderRadius: 8,
                            backgroundColor: displayMode === 'diff' ? theme.colors.textLink : theme.colors.input.background,
                            marginRight: 8
                        }}
                    >
                        <Text style={{
                            fontSize: 14,
                            fontWeight: '600',
                            color: displayMode === 'diff' ? 'white' : theme.colors.textSecondary,
                            ...Typography.default()
                        }}>
                            {t('files.diff')}
                        </Text>
                    </Pressable>

                    <Pressable
                        onPress={() => setDisplayMode('file')}
                        style={{
                            paddingHorizontal: 16,
                            paddingVertical: 8,
                            borderRadius: 8,
                            backgroundColor: displayMode === 'file' ? theme.colors.textLink : theme.colors.input.background
                        }}
                    >
                        <Text style={{
                            fontSize: 14,
                            fontWeight: '600',
                            color: displayMode === 'file' ? 'white' : theme.colors.textSecondary,
                            ...Typography.default()
                        }}>
                            {t('files.file')}
                        </Text>
                    </Pressable>
                </View>
            )}

            {/* Content display */}
            <ScrollView
                ref={scrollViewRef}
                style={{ flex: 1 }}
                contentContainerStyle={{ padding: 16, maxWidth: layout.maxWidth, alignSelf: 'flex-start', width: '100%' }}
                showsVerticalScrollIndicator={true}
            >
                {effectiveDisplayMode === 'diff' && diffContent ? (
                    <DiffDisplay diffContent={diffContent} />
                ) : effectiveDisplayMode === 'file' && fileContent?.content ? (
                    <SimpleSyntaxHighlighter
                        code={fileContent.content}
                        language={language}
                        selectable={true}
                        testID="file-viewer-content"
                    />
                ) : effectiveDisplayMode === 'file' && fileContent && !fileContent.content ? (
                    <Text style={{
                        fontSize: 16,
                        color: theme.colors.textSecondary,
                        fontStyle: 'italic',
                        ...Typography.default()
                    }}>
                        {t('files.fileEmpty')}
                    </Text>
                ) : !diffContent && !fileContent?.content ? (
                    <Text style={{
                        fontSize: 16,
                        color: theme.colors.textSecondary,
                        fontStyle: 'italic',
                        ...Typography.default()
                    }}>
                        {t('files.noChanges')}
                    </Text>
                ) : null}
            </ScrollView>
        </View>
    );
});

const styles = StyleSheet.create((theme) => ({
    container: {
        // Header (file path + toggle) spans the full screen width;
        // the code/diff body is bounded by layout.maxWidth on the ScrollView's
        // contentContainerStyle so it lines up with the chat / changes views.
        flex: 1,
    }
}));
