import * as React from 'react';
import { TranscriptReadOnlyContext } from '../TranscriptReadOnlyContext';
import { Text, View, ScrollView, Pressable, ActivityIndicator, Platform, useWindowDimensions } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { ToolCall, Message } from '@/sync/typesMessage';
import { CodeView } from '../CodeView';
import { Metadata } from '@/sync/storageTypes';
import { getToolFullViewComponent } from './views/_all';
import { layout } from '../layout';
import { useLocalSetting } from '@/sync/storage';
import { StyleSheet } from 'react-native-unistyles';
import { t } from '@/text';
import { useToolPayload } from '@/hooks/useToolPayload';
import { PermissionFooter } from './PermissionFooter';

interface ToolFullViewProps {
    tool: ToolCall;
    metadata?: Metadata | null;
    messages?: Message[];
    sessionId?: string;
}

export function ToolFullView({ tool: source, metadata, messages = [], sessionId }: ToolFullViewProps) {
    const { tool, loading, error, retry } = useToolPayload(sessionId, source);
    const readOnly = React.useContext(TranscriptReadOnlyContext) || Boolean(metadata?.continuedBySessionId);
    // Check if there's a specialized content view for this tool
    // Some native specialized views intentionally render compact summaries.
    // The original-content contract must expose every restored field instead.
    const SpecializedFullView = source.inputBlob || source.outputBlob ? null : getToolFullViewComponent(tool.name);
    const screenWidth = useWindowDimensions().width;
    const devModeEnabled = (useLocalSetting('devModeEnabled') || __DEV__);
    const resultPresent = (tool.result !== undefined && tool.result !== null && tool.result !== '')
        || Boolean(source.outputBlob && !loading && !error);


    return (
        <ScrollView style={[styles.container, { paddingHorizontal: screenWidth > 700 ? 16 : 0 }]}>
            <View style={styles.contentWrapper}>
                {loading ? <View style={styles.originalStatus} accessibilityLiveRegion="polite">
                    <ActivityIndicator />
                    <Text style={styles.description}>{t('tools.fullView.originalLoading')}</Text>
                </View> : error ? <View style={styles.originalStatus} accessibilityLiveRegion="polite">
                    <Text style={styles.description}>{t('tools.fullView.originalLoadFailed')}</Text>
                    <Pressable accessibilityRole="button" onPress={retry} style={styles.retryOriginal}>
                        <Text style={styles.retryOriginalText}>{t('common.retry')}</Text>
                    </Pressable>
                </View> : null}
                {!readOnly && tool.permission && sessionId && tool.name !== 'AskUserQuestion' ? (
                    <View style={styles.permissionFooter}>
                        <PermissionFooter
                            metadata={metadata}
                            permission={tool.permission}
                            sessionId={sessionId}
                            toolInput={tool.input}
                            toolName={tool.name}
                        />
                    </View>
                ) : null}
                {/* Tool-specific content or generic fallback */}
                {SpecializedFullView ? (
                    <TranscriptReadOnlyContext.Provider value={readOnly}>
                        <SpecializedFullView tool={tool} metadata={metadata || null} messages={messages} sessionId={sessionId} />
                    </TranscriptReadOnlyContext.Provider>
                ) : (
                    <>
                    {/* Generic fallback for tools without specialized views */}
                    {/* Tool Description */}
                    {tool.description && (
                        <View style={styles.section}>
                            <View style={styles.sectionHeader}>
                                <Ionicons name="information-circle" size={20} color="#5856D6" />
                                <Text style={styles.sectionTitle}>{t('tools.fullView.description')}</Text>
                            </View>
                            <Text style={styles.description}>{tool.description}</Text>
                        </View>
                    )}
                    {/* Input Parameters */}
                    {tool.input && (
                        <View style={styles.section}>
                            <View style={styles.sectionHeader}>
                                <Ionicons name="log-in" size={20} color="#5856D6" />
                                <Text style={styles.sectionTitle}>{t('tools.fullView.inputParams')}</Text>
                            </View>
                            <CodeView code={JSON.stringify(tool.input, null, 2)} />
                        </View>
                    )}

                    {/* Result/Output */}
                    {(tool.state === 'completed' || tool.state === 'cancelled') && resultPresent && (
                        <View style={styles.section}>
                            <View style={styles.sectionHeader}>
                                <Ionicons name="log-out" size={20} color="#34C759" />
                                <Text style={styles.sectionTitle}>{t('tools.fullView.output')}</Text>
                            </View>
                            <CodeView
                                code={typeof tool.result === 'string' ? tool.result : JSON.stringify(tool.result, null, 2)}
                            />
                        </View>
                    )}

                    {/* Error Details */}
                    {tool.state === 'error' && resultPresent && (
                        <View style={styles.section}>
                            <View style={styles.sectionHeader}>
                                <Ionicons name="close-circle" size={20} color="#FF3B30" />
                                <Text style={styles.sectionTitle}>{t('tools.fullView.error')}</Text>
                            </View>
                            <View style={styles.errorContainer}>
                                <Text style={styles.errorText}>{typeof tool.result === 'string' ? tool.result : JSON.stringify(tool.result, null, 2)}</Text>
                            </View>
                        </View>
                    )}

                    {/* No Output Message */}
                    {tool.state === 'completed' && !resultPresent && (
                        <View style={styles.section}>
                            <View style={styles.emptyOutputContainer}>
                                <Ionicons name="checkmark-circle-outline" size={48} color="#34C759" />
                                <Text style={styles.emptyOutputText}>{t('tools.fullView.completed')}</Text>
                                <Text style={styles.emptyOutputSubtext}>{t('tools.fullView.noOutput')}</Text>
                            </View>
                        </View>
                    )}

                </>
                )}
                
                {/* Raw JSON View (Dev Mode Only) */}
                {devModeEnabled && (
                    <View style={styles.section}>
                        <View style={styles.sectionHeader}>
                            <Ionicons name="code-slash" size={20} color="#FF9500" />
                            <Text style={styles.sectionTitle}>{t('tools.fullView.rawJsonDevMode')}</Text>
                        </View>
                        <CodeView 
                            code={JSON.stringify({
                                name: tool.name,
                                state: tool.state,
                                description: tool.description,
                                input: tool.input,
                                result: tool.result,
                                createdAt: tool.createdAt,
                                startedAt: tool.startedAt,
                                completedAt: tool.completedAt,
                                permission: tool.permission,
                                messages
                            }, null, 2)} 
                        />
                    </View>
                )}
            </View>
        </ScrollView>
    );
}

const styles = StyleSheet.create((theme) => ({
    container: {
        flex: 1,
        backgroundColor: theme.colors.surface,
        paddingTop: 12,
    },
    contentWrapper: {
        maxWidth: layout.maxWidth,
        alignSelf: 'center',
        width: '100%',
    },
    originalStatus: { padding: 12, gap: 8, alignItems: 'flex-start' },
    retryOriginal: { backgroundColor: theme.colors.surfacePressed, padding: 10, borderRadius: 8 },
    retryOriginalText: { color: theme.colors.textLink },
    permissionFooter: {
        paddingHorizontal: 4,
        paddingTop: 4,
    },
    section: {
        marginBottom: 28,
        paddingHorizontal: 4,
    },
    sectionFullWidth: {
        marginBottom: 28,
        paddingHorizontal: 0,
    },
    sectionHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        marginBottom: 12,
        gap: 8,
    },
    sectionTitle: {
        fontSize: 17,
        fontWeight: '600',
        color: theme.colors.text,
    },
    description: {
        fontSize: 14,
        lineHeight: 20,
        color: theme.colors.textSecondary,
    },
    toolId: {
        fontSize: 12,
        fontFamily: Platform.select({ ios: 'Menlo', android: 'monospace' }),
        color: theme.colors.textSecondary,
    },
    errorContainer: {
        backgroundColor: theme.colors.box.error.background,
        borderRadius: 8,
        padding: 16,
        borderWidth: 1,
        borderColor: theme.colors.box.error.border,
    },
    errorText: {
        fontSize: 14,
        color: theme.colors.box.error.text,
        lineHeight: 20,
    },
    emptyOutputContainer: {
        alignItems: 'center',
        paddingVertical: 48,
        gap: 12,
    },
    emptyOutputText: {
        fontSize: 16,
        fontWeight: '600',
        color: theme.colors.text,
    },
    emptyOutputSubtext: {
        fontSize: 14,
        color: theme.colors.textSecondary,
    },
}));

// Export styles for use in specialized views
export const toolFullViewStyles = styles;
