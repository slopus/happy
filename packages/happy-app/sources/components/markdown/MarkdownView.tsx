import { useFileWorkspace } from '@/components/fileWorkspace/context';
import { splitSessionFileText, parseSessionFileLink, decodeSessionFileHref } from '@/utils/sessionFileLinks';
import { IndependentSessionCard } from '@/components/IndependentSessionCard';
import { MarkdownAlertKind, MarkdownBlock, MarkdownOptionItemMeta, MarkdownSpan, parseMarkdown, parseReadOnlyMarkdown } from './parseMarkdown';
import * as React from 'react';
import { Image, Pressable, View, Platform, TextInput } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { HorizontalScrollView } from '../HorizontalScrollView';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { Text } from '../StyledText';
import { Typography } from '@/constants/Typography';
import { SimpleSyntaxHighlighter } from '../SimpleSyntaxHighlighter';
import { Modal } from '@/modal';
import { useLocalSetting } from '@/sync/storage';
import { storeTempText } from '@/sync/persistence';
import { imageViewer } from '@/sync/imageViewer';
import { OtaPreviewCard } from '@/components/OtaPreviewCard';
import { useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import MarkdownMath from './MarkdownMath';
import { MermaidRenderer } from './MermaidRenderer';
import { t } from '@/text';
import { isHttpMarkdownLink } from './linkUtils';
import { openExternalUrl } from '@/utils/openExternalUrl';
import { useOpenSessionFile } from '@/hooks/useOpenSessionFile';
import { hapticsLight } from '../haptics';
import { formatLegacyImageStyleOptionLabel, hasLegacyImageStyleOption } from '@/utils/imageStyleOptionMarker';
import { multiplyColorOpacity } from '@/utils/colorOpacity';
import { CodeBlockCopyButton } from './CodeBlockCopyButton';
import {
    getMarkdownTypography,
    type MarkdownTypographyMode,
} from './markdownTypography';
import { calculateTableColumnWidths } from './markdownTableLayout';
import type { MessageOptionResponse } from '@/sync/messageOptionResponses';
import type { StewardOptionRecommendation } from '@slopus/happy-wire';

// Option type for callback
export type Option = {
    title: string;
    responseKey?: string;
    optionIndex?: number;
    selectedItems?: string[];
};

export type MarkdownViewVariant = 'default' | 'foldedPrompt';

const MarkdownImagesContext = React.createContext<Record<string, string | null> | undefined>(undefined);
const MarkdownFileLinksContext = React.createContext(false);
const MarkdownOutsideWorkspaceLinksContext = React.createContext(false);
const MarkdownTypographyContext = React.createContext<MarkdownTypographyMode>('default');

function useMarkdownTypographyMode(): MarkdownTypographyMode {
    return React.useContext(MarkdownTypographyContext);
}

function useMarkdownTypography() {
    return getMarkdownTypography(useMarkdownTypographyMode());
}

export const MarkdownView = React.memo((props: { 
    markdown: string;
    onOptionPress?: (option: Option) => void | Promise<void>;
    sessionId?: string;
    typography?: MarkdownTypographyMode;
    variant?: MarkdownViewVariant;
    readOnly?: boolean;
    /** Allow workspace navigation independently of read-only document parsing. */
    fileLinks?: boolean;
    imageUrls?: Record<string, string | null>;
    annotationTargets?: boolean;
    optionKey?: string;
    optionResponses?: Record<string, MessageOptionResponse>;
    optionResponse?: MessageOptionResponse;
    optionRecommendation?: StewardOptionRecommendation | null;
    optionsInactive?: boolean;
    onOptionDismiss?: (key: string) => Promise<void>;
}) => {
    const blocks = React.useMemo(() => props.readOnly ? parseReadOnlyMarkdown(props.markdown, {allowImages: !!props.imageUrls}) : parseMarkdown(props.markdown), [props.markdown, props.readOnly, props.imageUrls]);
    const variant = props.variant ?? 'default';
    
    // Backwards compatibility: The original version just returned the view, wrapping the list of blocks.
    // It made each of the individual text elements selectable. When we enable the markdownCopyV2 feature,
    // we disable the selectable property on individual text segments on mobile only. Instead, the long press
    // will be handled by a wrapper Pressable. If we don't disable the selectable property, then you will see
    // the native copy modal come up at the same time as the long press handler is fired.
    const markdownCopyV2 = useLocalSetting('markdownCopyV2');
    const selectable = Platform.OS === 'web' || !markdownCopyV2;
    const router = useRouter();
    const workspace = useFileWorkspace();
    const openSessionFile = useOpenSessionFile(props.sessionId);
    const fileLinksEnabled = !!workspace?.enabled && !!props.sessionId && (props.fileLinks ?? !props.readOnly);

    const handleLinkPress = React.useCallback((url: string) => {
        const fileHref = decodeSessionFileHref(url);
        const file = fileLinksEnabled && workspace ? parseSessionFileLink(fileHref, { sessionRoot: workspace.root }) : null;
        if (file?.withinSessionRoot && workspace) { void workspace.openReference(fileHref); return; }
        // Chat may reference Skill files or other projects. The desktop
        // workspace reads those through the existing read-only RPC; document
        // previews remain scoped to their workspace.
        if (file && !props.readOnly) { openSessionFile(fileHref); return; }
        if (!isHttpMarkdownLink(url)) { return; }

        void openExternalUrl(url);
    }, [workspace, fileLinksEnabled, props.readOnly, openSessionFile]);

    const handleLongPress = React.useCallback(() => {
        try {
            const textId = storeTempText(props.markdown);
            router.push(`/text-selection?textId=${textId}`);
        } catch (error) {
            console.error('Error storing text for selection:', error);
            Modal.alert('Error', 'Failed to open text selection. Please try again.');
        }
    }, [props.markdown, router]);
    const renderBlockList = (blockList: MarkdownBlock[], nested = false, keyPrefix = ''): React.ReactNode => {
        return blockList.map((block, index) => {
            const nextBlock = blockList[index + 1];
            const previousBlock = blockList[index - 1];
            const getOptionResponse = (blockIndex: number) => {
                const key = props.optionKey ? `${props.optionKey}:${keyPrefix}${blockIndex}` : undefined;
                return (key && props.optionResponses?.[key]) || props.optionResponse;
            };
            const isQuestion = (candidate: typeof block | undefined) => candidate?.type === 'text'
                && /[?？:：]$/.test(candidate.content.map(span => span.text).join('').trim());
            const isQuestionCard = (candidate: typeof block | undefined, candidateIndex: number) => candidate?.type === 'options'
                && (Boolean(props.onOptionPress) || Boolean(getOptionResponse(candidateIndex)) || Boolean(props.optionsInactive))
                && !hasLegacyImageStyleOption(candidate.items);
            const first = index === 0;
            const last = index === blockList.length - 1;
            const renderBlock = () => {
                if (block.type === 'text' && isQuestion(block) && isQuestionCard(nextBlock, index + 1)) return null;
                if (block.type === 'text') {
                    return <RenderTextBlock spans={block.content} key={index} first={first} last={last} nested={nested} selectable={selectable} onLinkPress={handleLinkPress} variant={variant} />;
                } else if (block.type === 'header') {
                    return <RenderHeaderBlock level={block.level} spans={block.content} key={index} first={first} last={last} nested={nested} selectable={selectable} onLinkPress={handleLinkPress} variant={variant} />;
                } else if (block.type === 'blockquote') {
                    return (
                        <RenderBlockquoteBlock
                            alert={block.alert}
                            title={block.alertTitle}
                            hasChildren={block.blocks.length > 0}
                            key={index}
                            first={first}
                            last={last}
                            nested={nested}
                            selectable={selectable}
                            onLinkPress={handleLinkPress}
                            variant={variant}
                        >
                            {renderBlockList(block.blocks, true, `${keyPrefix}q${index}:`)}
                        </RenderBlockquoteBlock>
                    );
                } else if (block.type === 'horizontal-rule') {
                    return <View style={[style.horizontalRule, nested && first && style.nestedFirst, nested && last && style.nestedLast]} key={index} />;
                } else if (block.type === 'list') {
                    return <RenderListBlock items={block.items} key={index} first={first} last={last} nested={nested} selectable={selectable} onLinkPress={handleLinkPress} variant={variant} />;
                } else if (block.type === 'numbered-list') {
                    return <RenderNumberedListBlock items={block.items} key={index} first={first} last={last} nested={nested} selectable={selectable} onLinkPress={handleLinkPress} variant={variant} />;
                } else if (block.type === 'code-block') {
                    return <RenderCodeBlock content={block.content} language={block.language} key={index} first={first} last={last} nested={nested} selectable={selectable} variant={variant} />;
                } else if (block.type === 'mermaid') {
                    return <MermaidRenderer content={block.content} key={index} typography={props.typography} />;
                } else if (block.type === 'options') {
                    const responseKey = props.optionKey ? `${props.optionKey}:${keyPrefix}${index}` : undefined;
                    return <RenderOptionsBlock items={block.items} mode={block.mode} confirmLabel={block.confirmLabel} itemMeta={block.itemMeta} key={index} first={first} last={last} selectable={selectable} onOptionPress={props.onOptionPress} variant={variant} question={isQuestion(previousBlock) && previousBlock.type === 'text' ? previousBlock.content : undefined} onLinkPress={handleLinkPress}
                        responseKey={responseKey} response={(responseKey && props.optionResponses?.[responseKey]) || props.optionResponse}
                        optionRecommendation={props.optionRecommendation}
                        inactive={props.optionsInactive} onDismiss={props.onOptionDismiss} />;
                } else if (block.type === 'table') {
                    return <RenderTableBlock headers={block.headers} rows={block.rows} onLinkPress={handleLinkPress} selectable={selectable} key={index} first={first} last={last} nested={nested} variant={variant} />;
                } else if (block.type === 'image') {
                    return <RenderImageBlock url={block.url} alt={block.alt} key={index} first={first} last={last} nested={nested} />;
                } else if (block.type === 'ota-preview') {
                    return <RenderOtaPreviewBlock preview={block.preview} key={index} first={first} last={last} />;
                } else if (block.type === 'session-link') {
                    return <IndependentSessionCard link={block.link} key={index} />;
                } else {
                    return null;
                }
            };
            const element = renderBlock();
            if (!nested && element && props.annotationTargets && Platform.OS === 'web' && ['text', 'header', 'blockquote', 'list', 'numbered-list', 'table'].includes(block.type)) {
                return <View key={index} {...({ dataSet: { annotationBlock: block.type } } as any)}>{element}</View>;
            }
            return element;
        });
    };

    const renderContent = () => {
        return (
            <MarkdownImagesContext.Provider value={props.imageUrls}><MarkdownFileLinksContext.Provider value={fileLinksEnabled}><MarkdownOutsideWorkspaceLinksContext.Provider value={!props.readOnly}><MarkdownTypographyContext.Provider value={props.typography ?? 'default'}>
                <View style={{ width: '100%' }}>
                    {renderBlockList(blocks)}
                </View>
            </MarkdownTypographyContext.Provider></MarkdownOutsideWorkspaceLinksContext.Provider></MarkdownFileLinksContext.Provider></MarkdownImagesContext.Provider>
        );
    }

    if (!markdownCopyV2) {
        return renderContent();
    }
    
    if (Platform.OS === 'web') {
        return renderContent();
    }
    
    // Use GestureDetector with LongPress gesture - it doesn't block pan gestures
    // so horizontal scrolling in code blocks and tables still works
    const longPressGesture = Gesture.LongPress()
        .minDuration(500)
        .onStart(() => {
            hapticsLight();
            handleLongPress();
        })
        .runOnJS(true);

    return (
        <GestureDetector gesture={longPressGesture}>
            <View style={{ width: '100%' }}>
                {renderContent()}
            </View>
        </GestureDetector>
    );
});

type RenderSpanProps = {
    spans: MarkdownSpan[];
    baseStyle?: any;
    codeStyle?: any;
    selectable: boolean;
    onLinkPress: (url: string) => void;
    variant?: MarkdownViewVariant;
};

const MARKDOWN_ALERT_META: Record<MarkdownAlertKind, {
    icon: React.ComponentProps<typeof Ionicons>['name'];
    labelKey: 'markdown.alertNote' | 'markdown.alertTip' | 'markdown.alertImportant' | 'markdown.alertWarning' | 'markdown.alertCaution';
}> = {
    note: { icon: 'information-circle-outline', labelKey: 'markdown.alertNote' },
    tip: { icon: 'bulb-outline', labelKey: 'markdown.alertTip' },
    important: { icon: 'alert-circle-outline', labelKey: 'markdown.alertImportant' },
    warning: { icon: 'warning-outline', labelKey: 'markdown.alertWarning' },
    caution: { icon: 'stop-circle-outline', labelKey: 'markdown.alertCaution' },
};

function RenderBlockquoteBlock(props: {
    alert?: MarkdownAlertKind;
    title?: MarkdownSpan[];
    hasChildren: boolean;
    children: React.ReactNode;
    first: boolean;
    last: boolean;
    nested?: boolean;
    selectable: boolean;
    onLinkPress: (url: string) => void;
    variant: MarkdownViewVariant;
}) {
    const { theme } = useUnistyles();
    const typography = useMarkdownTypography();
    const foldedPrompt = props.variant === 'foldedPrompt';
    const alertMeta = props.alert ? MARKDOWN_ALERT_META[props.alert] : undefined;
    const alertColors = props.alert ? theme.colors.markdown.alerts[props.alert] : undefined;
    const borderColor = alertColors ? alertColors.border : theme.colors.markdown.blockquoteBorder;
    const titleStyle = [
        style.alertTitle,
        foldedPrompt && style.foldedAlertTitle,
        typography.strong,
        alertColors && { color: alertColors.title },
    ];

    return (
        <View
            testID={props.alert ? `markdown-alert-${props.alert}` : 'markdown-blockquote'}
            style={[
                style.blockquote,
                foldedPrompt && style.foldedBlockquote,
                { borderLeftColor: borderColor },
                props.first && style.first,
                props.last && style.last,
                props.nested && props.first && style.nestedFirst,
                props.nested && props.last && style.nestedLast,
            ]}
            {...(Platform.OS === 'web' && props.alert
                ? ({ role: 'note', dataSet: { markdownAlert: props.alert } } as any)
                : {})}
        >
            {alertMeta && alertColors && (
                <View
                    testID={`markdown-alert-header-${props.alert}`}
                    style={[
                        style.alertHeader,
                        foldedPrompt && style.foldedAlertHeader,
                        !props.hasChildren && style.alertHeaderSolo,
                    ]}
                >
                    <Ionicons
                        name={alertMeta.icon}
                        size={foldedPrompt ? 13 : 15}
                        color={alertColors.title}
                    />
                    <Text
                        selectable={props.selectable}
                        style={titleStyle}
                    >
                        {props.title?.length
                            ? <RenderSpans spans={props.title} baseStyle={titleStyle} selectable={props.selectable} onLinkPress={props.onLinkPress} variant={props.variant} />
                            : t(alertMeta.labelKey)}
                    </Text>
                </View>
            )}
            {props.children}
        </View>
    );
}

function RenderTextBlock(props: { spans: MarkdownSpan[], first: boolean, last: boolean, nested?: boolean, selectable: boolean, onLinkPress: (url: string) => void, variant: MarkdownViewVariant }) {
    const textStyle = getTextStyle(props.variant);
    const typography = useMarkdownTypography();
    const resolvedTextStyle = [textStyle, typography.body];
    return <Text selectable={props.selectable} style={[resolvedTextStyle, props.first && style.first, props.last && style.last, props.nested && props.first && style.nestedFirst, props.nested && props.last && style.nestedLast]}><RenderSpans spans={props.spans} baseStyle={resolvedTextStyle} selectable={props.selectable} onLinkPress={props.onLinkPress} variant={props.variant} /></Text>;
}

function RenderHeaderBlock(props: { level: 1 | 2 | 3 | 4 | 5 | 6, spans: MarkdownSpan[], first: boolean, last: boolean, nested?: boolean, selectable: boolean, onLinkPress: (url: string) => void, variant: MarkdownViewVariant }) {
    const typography = useMarkdownTypography();
    const s = (style as any)[`header${props.level}`];
    const headerStyle = props.variant === 'foldedPrompt'
        ? [style.foldedHeader, typography.strong, props.first && style.first, props.last && style.last, props.nested && props.first && style.nestedFirst, props.nested && props.last && style.nestedLast]
        : [style.header, s, typography.strong, typography.headings?.[props.level], props.first && style.first, props.last && style.last, props.nested && props.first && style.nestedFirst, props.nested && props.last && style.nestedLast];
    return <Text selectable={props.selectable} style={headerStyle}><RenderSpans spans={props.spans} baseStyle={headerStyle} selectable={props.selectable} onLinkPress={props.onLinkPress} variant={props.variant} /></Text>;
}

const BULLETS = ['•', '◦', '▪'] as const;

function RenderListBlock(props: { items: { depth: number, spans: MarkdownSpan[] }[], first: boolean, last: boolean, nested?: boolean, selectable: boolean, onLinkPress: (url: string) => void, variant: MarkdownViewVariant }) {
    const typography = useMarkdownTypography();
    const listStyle = [getTextStyle(props.variant), style.list, props.variant === 'foldedPrompt' && style.foldedList, typography.body];
    return (
        <View style={[style.listContainer, props.nested && props.last && style.nestedLast]}>
            {props.items.map((item, index) => (
                <View key={index} style={{ flexDirection: 'row', alignItems: 'flex-start', paddingLeft: item.depth * 16 }}>
                    <Text selectable={false} style={[listStyle, { marginRight: 8, marginTop: 1 }]}>{BULLETS[Math.min(item.depth, BULLETS.length - 1)]}</Text>
                    <Text selectable={props.selectable} style={[listStyle, { flex: 1 }]}><RenderSpans spans={item.spans} baseStyle={listStyle} selectable={props.selectable} onLinkPress={props.onLinkPress} variant={props.variant} /></Text>
                </View>
            ))}
        </View>
    );
}

function RenderNumberedListBlock(props: { items: { number: number, depth: number, spans: MarkdownSpan[] }[], first: boolean, last: boolean, nested?: boolean, selectable: boolean, onLinkPress: (url: string) => void, variant: MarkdownViewVariant }) {
    const typography = useMarkdownTypography();
    const listStyle = [getTextStyle(props.variant), style.list, props.variant === 'foldedPrompt' && style.foldedList, typography.body];
    return (
        <View style={[style.listContainer, props.nested && props.last && style.nestedLast]}>
            {props.items.map((item, index) => (
                <View key={index} style={{ flexDirection: 'row', alignItems: 'flex-start', paddingLeft: item.depth * 16 }}>
                    <Text selectable={false} style={[listStyle, { marginRight: 8, marginTop: 1 }]}>{item.number}.</Text>
                    <Text selectable={props.selectable} style={[listStyle, { flex: 1 }]}><RenderSpans spans={item.spans} baseStyle={listStyle} selectable={props.selectable} onLinkPress={props.onLinkPress} variant={props.variant} /></Text>
                </View>
            ))}
        </View>
    );
}

function RenderCodeBlock(props: { content: string, language: string | null, first: boolean, last: boolean, nested?: boolean, selectable: boolean, variant: MarkdownViewVariant }) {
    const { theme } = useUnistyles();
    const typographyMode = useMarkdownTypographyMode();
    const typography = getMarkdownTypography(typographyMode);
    const [isHovered, setIsHovered] = React.useState(false);
    const workspace = useFileWorkspace();
    const linkFiles = React.useContext(MarkdownFileLinksContext);
    const segments = linkFiles && workspace ? splitSessionFileText(props.content, workspace.root) : [];
    const foldedPrompt = props.variant === 'foldedPrompt';

    return (
        <View
            style={[style.codeBlock, foldedPrompt && style.foldedCodeBlock, props.first && style.first, props.last && style.last, props.nested && props.first && style.nestedFirst, props.nested && props.last && style.nestedLast]}
            // @ts-ignore - Web only events
            onMouseEnter={() => setIsHovered(true)}
            // @ts-ignore - Web only events
            onMouseLeave={() => setIsHovered(false)}
        >
            {props.language && <Text selectable={props.selectable} style={[style.codeLanguage, typography.inlineCode]}>{props.language}</Text>}
            <HorizontalScrollView
                contentContainerStyle={foldedPrompt ? style.foldedCodeContent : style.codeContent}
                testID="markdown-code-scroll"
            >
                {segments.some(segment => segment.link?.withinSessionRoot) ? <Text selectable style={{ ...Typography.mono(), fontSize: 13, lineHeight: 20, color: theme.colors.text }}><WorkspaceLinkedText text={props.content} /></Text> : <SimpleSyntaxHighlighter
                    code={props.content}
                    language={props.language}
                    selectable={props.selectable}
                    textStyle={foldedPrompt ? style.foldedCodeText : undefined}
                    monochromeColor={foldedPrompt ? theme.colors.textSecondary : undefined}
                    typography={typographyMode}
                />}
            </HorizontalScrollView>
            <CodeBlockCopyButton
                content={props.content}
                visible={Platform.OS !== 'web' || isHovered}
                typography={typographyMode}
            />
        </View>
    );
}

function RenderImageBlock(props: { url: string, alt: string, first: boolean, last: boolean, nested?: boolean }) {
    const urls = React.useContext(MarkdownImagesContext);
    const imageUrl = urls ? urls[props.url] : props.url;
    const accessibleLabel = props.alt || 'Markdown image';
    const typography = useMarkdownTypography();

    if (!imageUrl) return <Text accessibilityRole="alert">{props.alt + ' — ' + t('fileWorkspace.previewFailed')}</Text>;
    return (
        <View style={[style.imageBlock, props.first && style.first, props.last && style.last, props.nested && props.first && style.nestedFirst, props.nested && props.last && style.nestedLast]}>
            {/* Tap to open the fullscreen zoomable viewer. */}
            <Pressable
                onPress={() => imageViewer.open({ uri: imageUrl })}
                accessibilityRole="button"
                accessibilityLabel={accessibleLabel}
            >
                <Image
                    source={{ uri: imageUrl }}
                    style={style.image}
                    accessibilityLabel={accessibleLabel}
                    resizeMode="contain"
                />
            </Pressable>
            {props.alt ? (
                <Text style={[style.imageCaption, typography.body]}>{props.alt}</Text>
            ) : null}
        </View>
    );
}

function RenderOtaPreviewBlock(props: { preview: import('@/utils/sessionOtaPreviews').SessionOtaPreview, first: boolean, last: boolean }) {
    return (
        <View style={[style.otaPreviewBlock, props.first && style.first, props.last && style.last]}>
            <OtaPreviewCard preview={props.preview} variant="message" />
        </View>
    );
}

function RenderOptionsBlock(props: {
    items: string[],
    mode?: 'single' | 'multi',
    confirmLabel?: string,
    itemMeta?: MarkdownOptionItemMeta[],
    first: boolean,
    last: boolean,
    selectable: boolean,
    onOptionPress?: (option: Option) => void | Promise<void>,
    variant: MarkdownViewVariant,
    question?: MarkdownSpan[],
    onLinkPress: (url: string) => void,
    responseKey?: string;
    response?: MessageOptionResponse;
    optionRecommendation?: StewardOptionRecommendation | null;
    inactive?: boolean;
    onDismiss?: (key: string) => Promise<void>;
}) {
    const isRetiredImageStyleGroup = React.useMemo(() => hasLegacyImageStyleOption(props.items), [props.items]);
    const typography = useMarkdownTypography();

    if (isRetiredImageStyleGroup) {
        return (
            <View
                testID="markdown-retired-image-style-options"
                style={[
                    style.optionsContainer,
                    props.variant === 'foldedPrompt' && style.foldedOptionsContainer,
                    props.first && style.first,
                    props.last && style.last,
                ]}
            >
                {props.items.map((item, index) => (
                    <View
                        key={index}
                        testID={`retired-image-style-option-${index}`}
                        style={[style.optionItem, props.variant === 'foldedPrompt' && style.foldedOptionItem]}
                    >
                        <Text
                            selectable={props.selectable}
                            style={[
                                style.optionText,
                                props.variant === 'foldedPrompt' && style.foldedOptionText,
                                typography.body,
                            ]}
                        >
                            {formatLegacyImageStyleOptionLabel(item)}
                        </Text>
                    </View>
                ))}
            </View>
        );
    }

    return <RenderQuestionOptions {...props} />;
}

function buildInitialCheckedIndices(itemMeta?: MarkdownOptionItemMeta[]): number[] {
    if (!itemMeta) return [];
    const indices: number[] = [];
    for (let i = 0; i < itemMeta.length; i++) {
        if (itemMeta[i]?.defaultChecked) indices.push(i);
    }
    return indices;
}

function isMultiOptionChosenInResponse(
    item: string,
    response: MessageOptionResponse | undefined,
): boolean {
    if (!response || response.status !== 'answered') return false;
    const trimmed = item.trim();
    if (!trimmed) return false;
    if (Array.isArray(response.selectedAnswers) && response.selectedAnswers.length > 0) {
        return response.selectedAnswers.some(ans => ans.trim() === trimmed);
    }
    const normalizedAnswer = response.answer?.trim();
    if (!normalizedAnswer) return false;
    if (normalizedAnswer === trimmed) return true;
    return normalizedAnswer
        .split('\n')
        .map(line => line.trim().replace(/^[-*•]\s+/, '').trim())
        .some(line => line === trimmed);
}

function formatMultiSelectSubmission(selectedItems: readonly string[], customNote: string): string {
    const trimmedNote = customNote.trim();
    if (selectedItems.length === 0) return trimmedNote;
    const lines = [
        t('agentInput.multiSelectSummaryHeader', { count: selectedItems.length }),
        ...selectedItems.map(item => `- ${item}`),
    ];
    if (trimmedNote) {
        lines.push(`${t('agentInput.multiSelectNotePrefix')} ${trimmedNote}`);
    }
    return lines.join('\n');
}

function RenderQuestionOptions(props: {
    items: string[];
    mode?: 'single' | 'multi';
    confirmLabel?: string;
    itemMeta?: MarkdownOptionItemMeta[];
    first: boolean;
    last: boolean;
    selectable: boolean;
    onOptionPress?: (option: Option) => void | Promise<void>;
    variant: MarkdownViewVariant;
    question?: MarkdownSpan[];
    onLinkPress: (url: string) => void;
    responseKey?: string;
    response?: MessageOptionResponse;
    optionRecommendation?: StewardOptionRecommendation | null;
    inactive?: boolean;
    onDismiss?: (key: string) => Promise<void>;
}) {
    const { theme } = useUnistyles();
    const typography = useMarkdownTypography();
    const isMulti = props.mode === 'multi';
    const [selected, setSelected] = React.useState<number | null>(null);
    const [checkedIndices, setCheckedIndices] = React.useState<number[]>(() => buildInitialCheckedIndices(props.itemMeta));
    const touchedIndicesRef = React.useRef<Set<number>>(new Set());
    const initializedCountRef = React.useRef<number>(props.itemMeta?.length ?? 0);
    const prevResponseKeyRef = React.useRef<string | undefined>(props.responseKey);
    const [hovered, setHovered] = React.useState<number | null>(null);
    const [customText, setCustomText] = React.useState('');
    const [inputHeight, setInputHeight] = React.useState(32);
    const [cardWidth, setCardWidth] = React.useState(0);
    const [inputFocused, setInputFocused] = React.useState(false);
    const compactFooter = Platform.OS !== 'web' || cardWidth <= 480;
    const [submitted, setSubmitted] = React.useState<MessageOptionResponse | null>(null);
    const [sending, setSending] = React.useState(false);
    const sendingRef = React.useRef(false);

    React.useEffect(() => {
        if (!isMulti) return;
        const meta = props.itemMeta ?? [];
        if (prevResponseKeyRef.current !== props.responseKey) {
            prevResponseKeyRef.current = props.responseKey;
            touchedIndicesRef.current.clear();
            initializedCountRef.current = meta.length;
            setCheckedIndices(buildInitialCheckedIndices(meta));
            return;
        }
        if (meta.length > initializedCountRef.current) {
            const newlyChecked: number[] = [];
            for (let i = initializedCountRef.current; i < meta.length; i++) {
                if (meta[i]?.defaultChecked && !touchedIndicesRef.current.has(i)) {
                    newlyChecked.push(i);
                }
            }
            initializedCountRef.current = meta.length;
            if (newlyChecked.length > 0) {
                setCheckedIndices(prev => Array.from(new Set([...prev, ...newlyChecked])).sort((a, b) => a - b));
            }
        }
    }, [isMulti, props.itemMeta, props.responseKey]);

    const toggleMultiIndex = React.useCallback((index: number) => {
        touchedIndicesRef.current.add(index);
        setCheckedIndices(prev => (
            prev.includes(index)
                ? prev.filter(item => item !== index)
                : [...prev, index].sort((a, b) => a - b)
        ));
    }, []);

    const selectedMultiItems = React.useMemo(
        () => checkedIndices.filter(idx => idx >= 0 && idx < props.items.length).map(idx => props.items[idx]),
        [checkedIndices, props.items],
    );
    const answer = isMulti
        ? formatMultiSelectSubmission(selectedMultiItems, customText)
        : (customText.trim() || (selected === null ? '' : props.items[selected]));

    const submit = async () => {
        if (!answer || !props.onOptionPress || sendingRef.current) return;
        sendingRef.current = true;
        setSending(true);
        try {
            const selectedIndex = !isMulti && !customText.trim() ? (selected ?? undefined) : undefined;
            await props.onOptionPress({
                title: answer,
                ...(props.responseKey ? {
                    responseKey: props.responseKey,
                    ...(selectedIndex !== undefined ? { optionIndex: selectedIndex } : {}),
                } : {}),
                ...(isMulti && selectedMultiItems.length > 0 ? { selectedItems: selectedMultiItems } : {}),
            });
            setSubmitted({
                status: 'answered',
                answer,
                ...(isMulti && selectedMultiItems.length > 0 ? { selectedAnswers: selectedMultiItems } : {}),
                updatedAt: Date.now(),
            });
        } catch (error) {
            // Keep the draft and selection available for retry.
            if ((error as { deliveryUncertain?: boolean } | null)?.deliveryUncertain) {
                Modal.alert(t('agentInput.asyncQuestion.uncertain'), t('agentInput.asyncQuestion.uncertainHint'));
            } else {
                Modal.alert(t('common.error'), t('agentInput.asyncQuestion.error'));
            }
        } finally {
            sendingRef.current = false;
            setSending(false);
        }
    };
    const dismiss = async () => {
        if (sendingRef.current) return;
        sendingRef.current = true; setSending(true);
        try {
            if (props.onDismiss && props.responseKey) await props.onDismiss(props.responseKey);
            setSubmitted({ status: 'dismissed', updatedAt: Date.now() });
        } catch { Modal.alert(t('common.error'), t('common.retry')); }
        finally { sendingRef.current = false; setSending(false); }
    };
    const response = props.response ?? submitted;
    if (response || props.inactive) {
        const isAnswered = response?.status === 'answered';
        const normalizedAnswer = isAnswered ? response.answer?.trim() : undefined;
        const matchedOptionIndex = !isMulti && normalizedAnswer
            ? props.items.findIndex(item => item.trim() === normalizedAnswer)
            : -1;
        const statusLabel = response
            ? t(isAnswered ? 'agentInput.asyncQuestion.answered' : 'agentInput.asyncQuestion.dismissed')
            : t('agentInput.codexPermissionMode.readOnly');
        // Derive resolved badge/numeral colors solely from live `useUnistyles()`
        // theme values without overlapping color keys in `StyleSheet.create`, so
        // Web's CSS-variable cache never produces opaque fills and Native
        // ShadowTree flushes never clobber inline color styles.
        const answeredTintColor = theme.dark ? theme.colors.success : theme.colors.text;
        const statusBadgeColorStyle = isAnswered ? {
            backgroundColor: multiplyColorOpacity(theme.colors.success, theme.dark ? 0.15 : 0.12),
            borderColor: multiplyColorOpacity(theme.colors.success, theme.dark ? 0.30 : 0.28),
        } : {
            backgroundColor: theme.colors.surfaceHigh,
            borderColor: theme.colors.divider,
        };
        const statusTextColorStyle = {
            color: isAnswered ? answeredTintColor : theme.colors.textSecondary,
        };
        const chosenNumberColorStyle = {
            backgroundColor: multiplyColorOpacity(theme.colors.accent, 0.16),
            borderColor: multiplyColorOpacity(theme.colors.accent, 0.45),
        };
        const unselectedNumberColorStyle = {
            backgroundColor: 'transparent',
            borderColor: theme.colors.divider,
        };

        return (
            <View
                testID="markdown-question-card"
                style={[
                    style.optionsContainer,
                    style.questionCard,
                    style.questionCardResolved,
                    props.first && style.first,
                    props.last && style.last,
                ]}
            >
                <View style={[style.questionHeader, style.questionHeaderResolved]}>
                    <Ionicons
                        name={isAnswered ? 'checkmark-circle-outline' : (isMulti ? 'checkbox-outline' : 'help-circle-outline')}
                        size={16}
                        color={isAnswered ? answeredTintColor : theme.colors.textSecondary}
                    />
                    <Text style={[style.questionLabel, style.questionLabelResolved]}>
                        {isMulti ? t('agentInput.multiSelectLabel') : t('tools.names.question')}
                    </Text>
                    <View
                        testID="question-response-status-badge"
                        style={[style.questionStatusBadge, statusBadgeColorStyle]}
                    >
                        <Text
                            testID="question-response-status"
                            style={[style.questionStatusText, statusTextColorStyle]}
                        >
                            {statusLabel}
                        </Text>
                    </View>
                </View>
                {props.question && (
                    <Text selectable={props.selectable} style={[style.questionText, style.questionTextResolved]}>
                        <RenderSpans
                            spans={props.question}
                            baseStyle={[style.questionText, style.questionTextResolved]}
                            codeStyle={style.questionCodeResolved}
                            selectable={props.selectable}
                            onLinkPress={props.onLinkPress}
                            variant={props.variant}
                        />
                    </Text>
                )}
                <View style={style.resolvedOptionsList}>
                    {props.items.map((item, index) => {
                        const isChosen = isMulti
                            ? isMultiOptionChosenInResponse(item, response ?? undefined)
                            : index === matchedOptionIndex;
                        return (
                            <View
                                key={index}
                                testID={`question-resolved-option-${index}`}
                                style={[
                                    style.optionItem,
                                    style.optionItemResolved,
                                    isChosen && style.optionItemSelected,
                                ]}
                            >
                                <View style={[
                                    isMulti ? style.multiCheckboxResolved : style.optionNumberResolved,
                                    isChosen ? chosenNumberColorStyle : unselectedNumberColorStyle,
                                ]}>
                                    {isMulti ? (
                                        isChosen ? <Ionicons name="checkmark" size={14} color={theme.colors.text} /> : null
                                    ) : (
                                        <Text style={[style.optionNumberText, style.optionNumberTextResolved, isChosen && style.optionNumberTextResolvedSelected]}>
                                            {index + 1}
                                        </Text>
                                    )}
                                </View>
                                <Text
                                    selectable={props.selectable}
                                    style={[
                                        style.optionText,
                                        style.optionTextResolved,
                                        isChosen && style.optionTextResolvedSelected,
                                        { flex: 1, minWidth: 0 },
                                    ]}
                                >
                                    {item}
                                </Text>
                                {!isMulti && isChosen && <Ionicons name="checkmark" size={16} color={theme.colors.text} />}
                            </View>
                        );
                    })}
                </View>
            </View>
        );
    }

    const renderRiskBadge = (risk: MarkdownOptionItemMeta['risk'], index: number) => {
        if (!risk) return null;
        const isSafe = risk === 'safe';
        const pillBg = isSafe
            ? multiplyColorOpacity(theme.colors.success, theme.dark ? 0.18 : 0.12)
            : multiplyColorOpacity(theme.colors.box.warning.border, theme.dark ? 0.2 : 0.14);
        const pillBorder = isSafe
            ? multiplyColorOpacity(theme.colors.success, theme.dark ? 0.38 : 0.3)
            : multiplyColorOpacity(theme.colors.box.warning.border, theme.dark ? 0.42 : 0.34);
        // Use high-contrast semantic alert titles so light themes maintain >= 4.5:1 readability on tinted pills.
        const pillText = isSafe
            ? theme.colors.markdown.alerts.tip.title
            : theme.colors.markdown.alerts.warning.title;
        return (
            <View
                testID={`question-option-risk-${index}`}
                style={[style.riskBadge, { backgroundColor: pillBg, borderColor: pillBorder }]}
            >
                <Text style={[style.riskBadgeText, { color: pillText }]}>
                    {isSafe ? t('agentInput.multiSelectRiskSafe') : t('agentInput.multiSelectRiskWarn')}
                </Text>
            </View>
        );
    };

    const confirmButtonLabel = sending
        ? t('agentInput.asyncQuestion.sending')
        : isMulti
            ? (props.confirmLabel
                ? (selectedMultiItems.length > 0 ? `${props.confirmLabel} (${selectedMultiItems.length})` : props.confirmLabel)
                : t('agentInput.multiSelectConfirm', { count: selectedMultiItems.length }))
            : t('agentInput.questionSend');

    return (
        <View testID="markdown-question-card" onLayout={event => setCardWidth(event.nativeEvent.layout.width)} style={[style.optionsContainer, props.onOptionPress && style.questionCard, props.variant === 'foldedPrompt' && style.foldedOptionsContainer, props.first && style.first, props.last && style.last]}>
            {props.onOptionPress && <>
                <View style={style.questionHeader}>
                    <Ionicons name={isMulti ? 'checkbox-outline' : 'help-circle-outline'} size={18} color={theme.colors.textSecondary} />
                    <Text style={style.questionLabel}>{isMulti ? t('agentInput.multiSelectLabel') : t('tools.names.question')}</Text>
                    {isMulti ? (
                        <View
                            testID="question-multi-count"
                            style={[
                                style.multiCountBadge,
                                {
                                    backgroundColor: multiplyColorOpacity(theme.colors.accent, theme.dark ? 0.18 : 0.12),
                                    borderColor: multiplyColorOpacity(theme.colors.accent, theme.dark ? 0.4 : 0.3),
                                },
                            ]}
                        >
                            <Text style={[style.multiCountText, { color: theme.dark ? theme.colors.accent : theme.colors.text }]}>
                                {t('agentInput.multiSelectCount', { count: selectedMultiItems.length })}
                            </Text>
                        </View>
                    ) : null}
                    <Pressable testID="question-close" accessibilityRole="button" accessibilityLabel={t('agentInput.questionClose')} disabled={sending} onPress={() => void dismiss()} style={style.questionClose}>
                        <Ionicons name="close" size={18} color={theme.colors.textSecondary} />
                    </Pressable>
                </View>
                {props.question && <Text selectable={props.selectable} style={style.questionText}><RenderSpans spans={props.question} baseStyle={style.questionText} selectable={props.selectable} onLinkPress={props.onLinkPress} /></Text>}
            </>}
            {props.items.map((item, index) => {
                const meta = isMulti ? props.itemMeta?.[index] : undefined;
                const prevGroup = isMulti && index > 0 ? props.itemMeta?.[index - 1]?.group : undefined;
                const showGroupHeader = Boolean(meta?.group && meta.group !== prevGroup);
                const isChecked = isMulti ? checkedIndices.includes(index) : selected === index;
                const groupMatches = !isMulti && Boolean(
                    props.optionRecommendation
                    && (!props.optionRecommendation.optionGroupKey
                        || (props.responseKey && props.optionRecommendation.optionGroupKey === props.responseKey)),
                );
                const isRecommended = Boolean(
                    groupMatches
                    && props.optionRecommendation
                    && props.optionRecommendation.optionIndex === index
                    && props.optionRecommendation.optionText.trim() === item.trim(),
                );
                if (props.onOptionPress) {
                    return (
                        <React.Fragment key={index}>
                            {showGroupHeader ? (
                                <Text testID={`question-option-group-${index}`} style={style.multiGroupLabel}>
                                    {meta?.group}
                                </Text>
                            ) : null}
                            <Pressable
                                testID={`question-option-${index}`}
                                accessibilityRole={isMulti ? 'checkbox' : 'radio'}
                                aria-checked={isChecked}
                                accessibilityState={isMulti ? { checked: isChecked, disabled: sending } : { selected: isChecked, disabled: sending }}
                                accessibilityLabel={item}
                                disabled={sending}
                                onHoverIn={() => setHovered(index)}
                                onHoverOut={() => setHovered(null)}
                                style={({ pressed }) => [
                                    style.optionItem,
                                    props.variant === 'foldedPrompt' && style.foldedOptionItem,
                                    isRecommended && style.optionItemRecommended,
                                    isChecked && style.optionItemSelected,
                                    (pressed || hovered === index) && style.optionItemPressed,
                                ]}
                                onPress={() => {
                                    if (isMulti) {
                                        toggleMultiIndex(index);
                                    } else {
                                        setSelected(index);
                                        setCustomText('');
                                        setInputHeight(32);
                                    }
                                }}
                            >
                                {isMulti ? (
                                    <View
                                        testID={`question-option-checkbox-${index}`}
                                        style={[
                                            style.multiCheckbox,
                                            isChecked ? {
                                                backgroundColor: theme.colors.accent,
                                                borderColor: theme.colors.accent,
                                            } : {
                                                backgroundColor: theme.colors.surface,
                                                borderColor: theme.colors.divider,
                                            },
                                        ]}
                                    >
                                        {isChecked ? <Ionicons name="checkmark" size={14} color={theme.colors.button.primary.tint} /> : null}
                                    </View>
                                ) : (
                                    <View style={[style.optionNumber, isChecked && style.optionNumberSelected]}><Text style={style.optionNumberText}>{index + 1}</Text></View>
                                )}
                                <View style={style.optionContentColumn}>
                                    <View style={style.optionTitleRow}>
                                        <Text style={[style.optionText, { flex: 1 }, props.variant === 'foldedPrompt' && style.foldedOptionText]}>{item}</Text>
                                        {isMulti ? renderRiskBadge(meta?.risk, index) : null}
                                        {isRecommended && (
                                            <View testID={`question-option-steward-badge-${index}`} style={style.stewardOptionBadge}>
                                                <Ionicons name="sparkles" size={11} color={theme.colors.accent} />
                                                <Text style={style.stewardOptionBadgeText}>{t('steward.optionPreferenceBadge')}</Text>
                                            </View>
                                        )}
                                    </View>
                                    {isRecommended && props.optionRecommendation?.basis ? (
                                        <Text testID={`question-option-steward-basis-${index}`} style={style.stewardOptionBasis} numberOfLines={2}>
                                            {t('steward.optionPreferenceBasis', { basis: props.optionRecommendation.basis })}
                                        </Text>
                                    ) : null}
                                </View>
                                {!isMulti && isChecked && <Ionicons name="arrow-forward" size={18} color={theme.colors.textSecondary} />}
                            </Pressable>
                        </React.Fragment>
                    );
                } else {
                    return (
                        <View key={index} style={[style.optionItem, props.variant === 'foldedPrompt' && style.foldedOptionItem]}>
                            <Text selectable={props.selectable} style={[style.optionText, props.variant === 'foldedPrompt' && style.foldedOptionText, typography.body]}>{item}</Text>
                        </View>
                    );
                }
            })}
            {props.onOptionPress ? (
                <View style={[style.questionFooter, compactFooter && style.questionFooterCompact]}>
                    <View testID="question-input-row" style={[style.optionCustomRow, compactFooter && style.optionCustomRowCompact, inputFocused && style.optionCustomRowFocused]}>
                        <Ionicons name="create-outline" size={18} color={theme.colors.textSecondary} />
                        <TextInput
                            testID="question-custom-input"
                            accessibilityLabel={isMulti ? t('agentInput.multiSelectNotePlaceholder') : t('agentInput.customOptionPlaceholder')}
                            style={[style.optionCustomInput, props.variant === 'foldedPrompt' && style.foldedOptionCustomInput, { height: inputHeight }]}
                            value={customText}
                            editable={!sending}
                            onFocus={() => setInputFocused(true)}
                            onBlur={() => setInputFocused(false)}
                            onChangeText={(value) => { setCustomText(value); if (!isMulti && value.trim()) setSelected(null); if (!value) setInputHeight(32); }}
                            onContentSizeChange={(event) => setInputHeight(Math.max(32, Math.min(120, event.nativeEvent.contentSize.height)))}
                            placeholder={isMulti ? t('agentInput.multiSelectNotePlaceholder') : t('agentInput.customOptionPlaceholder')}
                            placeholderTextColor={theme.colors.textSecondary}
                            multiline
                            numberOfLines={1}
                        />
                    </View>
                    <View testID="question-actions" style={[style.questionActions, compactFooter && style.questionActionsCompact]}>
                        <Pressable testID="question-skip" accessibilityRole="button" disabled={sending} onPress={() => void dismiss()} style={({ pressed }) => [style.questionSkip, pressed && style.optionItemPressed]}>
                            <Text style={style.optionText}>{t('agentInput.questionSkip')}</Text>
                        </Pressable>
                        <Pressable testID="question-send" accessibilityRole="button" aria-busy={sending} accessibilityState={{ disabled: !answer || sending, busy: sending }} disabled={!answer || sending} onPress={() => void submit()} style={[style.questionSend, (!answer || sending) && style.optionCustomSendDisabled]}>
                            <Text style={style.questionSendText}>{confirmButtonLabel}</Text>
                        </Pressable>
                    </View>
                </View>
            ) : null}
        </View>
    );
}

function RenderSpans(props: RenderSpanProps) {
    const variant = props.variant ?? 'default';
    const typography = useMarkdownTypography();
    const workspace = useFileWorkspace();
    const linkFiles = React.useContext(MarkdownFileLinksContext);
    const allowOutsideWorkspace = React.useContext(MarkdownOutsideWorkspaceLinksContext);
    return (<>
        {props.spans.map((span, index) => {
            if (span.math) {
                return <MarkdownMath key={index} source={span.text} {...span.math} />;
            }
            if (span.url) {
                const file = linkFiles && workspace ? parseSessionFileLink(span.url, { sessionRoot: workspace.root }) : null;
                const isExternalLink = isHttpMarkdownLink(span.url) || !!(file && (file.withinSessionRoot || allowOutsideWorkspace));
                return (
                    <Text
                        key={index}
                        selectable={props.selectable}
                        accessibilityRole={isExternalLink ? 'link' : undefined}
                        style={[props.baseStyle, isExternalLink && getLinkStyle(variant), isExternalLink && (typography.headings ? props.baseStyle : typography.body), span.styles.map(s => [getSpanStyle(s, variant), getSpanTypographyStyle(s, typography), s === 'code' && props.codeStyle])]}
                        {...(isExternalLink && Platform.OS === 'web' ? { onClick: () => props.onLinkPress(span.url!) } as any : {})}
                        onPress={isExternalLink && Platform.OS !== 'web'
                            ? () => props.onLinkPress(span.url!)
                            : undefined}
                    >
                        {span.text}
                    </Text>
                );
            } else {
                return <Text key={index} selectable={props.selectable} style={[props.baseStyle, span.styles.map(s => [getSpanStyle(s, variant), getSpanTypographyStyle(s, typography), s === 'code' && props.codeStyle])]}>{linkFiles && workspace?.enabled ? <WorkspaceLinkedText text={span.text} /> : span.text}</Text>
            }
        })}
    </>)
}

function WorkspaceLinkedText({ text }: { text: string }) {
    const workspace = useFileWorkspace();
    const enabled = React.useContext(MarkdownFileLinksContext);
    const { theme } = useUnistyles();
    if (!enabled || !workspace?.enabled) return <>{text}</>;
    return <>{splitSessionFileText(text, workspace.root).map((segment, index) => segment.link?.withinSessionRoot ?
        <Text key={index} accessibilityRole="link" onPress={() => { void workspace.openReference(segment.link!.path); }} style={{ color: theme.colors.textLink, textDecorationLine: 'underline' }}>{segment.text}</Text> : <React.Fragment key={index}>{segment.text}</React.Fragment>)}</>;
}

function getTextStyle(variant: MarkdownViewVariant) {
    return variant === 'foldedPrompt' ? style.foldedText : style.text;
}

function getLinkStyle(variant: MarkdownViewVariant) {
    return variant === 'foldedPrompt' ? style.foldedLink : style.link;
}

function getSpanStyle(spanStyle: MarkdownSpan['styles'][number], variant: MarkdownViewVariant) {
    if (variant === 'foldedPrompt' && spanStyle === 'code') {
        return style.foldedCode;
    }
    return style[spanStyle];
}

function getSpanTypographyStyle(
    spanStyle: MarkdownSpan['styles'][number],
    typography: ReturnType<typeof getMarkdownTypography>,
) {
    if (spanStyle === 'code') return typography.inlineCode;
    if (spanStyle === 'italic') return typography.italic;
    if (spanStyle === 'bold' || spanStyle === 'semibold') return typography.strong;
    return undefined;
}

// Row-first layout with display-width-estimated columns.
//
// - Each column starts from its widest header/cell. CJK and full-width glyphs
//   count as two display cells so their natural width matches what is rendered.
// - If the table fits, its spare width is distributed proportionally across the
//   columns. If it does not, it keeps its natural width and scrolls horizontally.
// - Each row is a flex row — default `alignItems: 'stretch'` makes all cells in
//   a row match the tallest cell's height.
// - Wrapped in a horizontal ScrollView so narrow screens never squash content.
function RenderTableBlock(props: {
    headers: MarkdownSpan[][],
    rows: MarkdownSpan[][][],
    onLinkPress: (url: string) => void,
    selectable: boolean,
    first: boolean,
    last: boolean,
    nested?: boolean,
    variant: MarkdownViewVariant,
}) {
    const typography = useMarkdownTypography();
    const columnCount = props.headers.length;
    const rowCount = props.rows.length;
    const [availableWidth, setAvailableWidth] = React.useState<number | null>(null);
    const isLastCol = (colIndex: number) => colIndex === columnCount - 1;
    const isLastRow = (rowIndex: number) => rowIndex === rowCount - 1;
    const foldedPrompt = props.variant === 'foldedPrompt';
    const headerTextStyle = foldedPrompt
        ? [style.tableHeaderText, style.foldedTableText, style.foldedTableHeaderText, typography.strong]
        : [style.tableHeaderText, typography.strong];
    const cellTextStyle = foldedPrompt
        ? [style.tableCellText, style.foldedTableText, typography.body]
        : [style.tableCellText, typography.body];

    const columnWidths = React.useMemo(
        () => calculateTableColumnWidths(props.headers, props.rows, availableWidth),
        [props.headers, props.rows, availableWidth],
    );
    const tableWidth = React.useMemo(
        () => columnWidths.reduce((total, width) => total + width, 0),
        [columnWidths],
    );
    const handleTableViewportLayout = React.useCallback((event: { nativeEvent: { layout: { width: number } } }) => {
        const nextWidth = event.nativeEvent.layout.width;
        setAvailableWidth(currentWidth => currentWidth === nextWidth ? currentWidth : nextWidth);
    }, []);

    return (
        <View style={[style.tableContainer, foldedPrompt && style.foldedTableContainer, props.first && style.first, props.last && style.last, props.nested && props.first && style.nestedFirst, props.nested && props.last && style.nestedLast]}>
            {/* flexGrow:0 stops iOS from stretching the horizontal ScrollView
                vertically to fill the parent — the cause of the table's frame
                extending down past the last row into empty space. */}
            <HorizontalScrollView style={style.tableScrollView} onLayout={handleTableViewportLayout} testID="markdown-table-scroll">
                <View style={{ alignSelf: 'flex-start', width: tableWidth }}>
                    {/* Header row */}
                    <View style={[style.tableRow, style.tableHeaderRow]}>
                        {props.headers.map((header, colIndex) => (
                            <View
                                key={`header-${colIndex}`}
                                style={[style.tableCell, foldedPrompt && style.foldedTableCell, style.tableHeaderCell, { width: columnWidths[colIndex] }, !isLastCol(colIndex) && style.tableCellBorderRight]}
                            >
                                <Text style={headerTextStyle}>
                                    <RenderSpans spans={header} baseStyle={headerTextStyle} onLinkPress={props.onLinkPress} selectable={props.selectable} variant={props.variant} />
                                </Text>
                            </View>
                        ))}
                    </View>
                    {/* Data rows */}
                    {props.rows.map((row, rowIndex) => (
                        <View
                            key={`row-${rowIndex}`}
                            style={[style.tableRow, !isLastRow(rowIndex) && style.tableRowBorderBottom]}
                        >
                            {props.headers.map((_, colIndex) => (
                                <View
                                    key={`cell-${rowIndex}-${colIndex}`}
                                    style={[style.tableCell, foldedPrompt && style.foldedTableCell, { width: columnWidths[colIndex] }, !isLastCol(colIndex) && style.tableCellBorderRight]}
                                >
                                    <Text style={cellTextStyle}>
                                        <RenderSpans spans={row[colIndex] ?? []} baseStyle={cellTextStyle} onLinkPress={props.onLinkPress} selectable={props.selectable} variant={props.variant} />
                                    </Text>
                                </View>
                            ))}
                        </View>
                    ))}
                </View>
            </HorizontalScrollView>
        </View>
    );
}


const style = StyleSheet.create((theme) => ({

    // Plain text

    text: {
        ...Typography.default(),
        fontSize: 16,
        lineHeight: 24, // Reduced from 28 to 24
        marginTop: 8,
        marginBottom: 8,
        color: theme.colors.text,
        fontWeight: '400',
    },
    foldedText: {
        ...Typography.mono(),
        fontSize: 12,
        lineHeight: 18,
        marginTop: 4,
        marginBottom: 4,
        color: theme.colors.textSecondary,
        fontWeight: '400',
    },

    italic: {
        fontStyle: 'italic',
    },
    bold: {
        ...Typography.default('semiBold'),
        fontWeight: '700',
    },
    semibold: {
        ...Typography.default('semiBold'),
        fontWeight: '600',
    },
    code: {
        ...Typography.mono(),
        fontSize: 16,
        lineHeight: 24,
        color: theme.colors.text,
    },
    foldedCode: {
        ...Typography.mono(),
        fontSize: 12,
        lineHeight: 18,
        color: theme.colors.textSecondary,
    },
    link: {
        ...Typography.default(),
        color: theme.colors.text,
        fontWeight: '400',
        textDecorationLine: 'underline',
        cursor: 'pointer',
    },
    foldedLink: {
        ...Typography.mono(),
        color: theme.colors.textSecondary,
        fontSize: 12,
        lineHeight: 18,
        fontWeight: '400',
        textDecorationLine: 'underline',
        cursor: 'pointer',
    },

    // Headers

    header: {
        ...Typography.default('semiBold'),
        color: theme.colors.text,
    },
    foldedHeader: {
        ...Typography.mono(),
        color: theme.colors.textSecondary,
        fontSize: 13,
        lineHeight: 18,
        fontWeight: '600',
        marginTop: 6,
        marginBottom: 4,
    },
    header1: {
        fontSize: 26,
        lineHeight: 34,
        fontWeight: '900',
        marginTop: 16,
        marginBottom: 8
    },
    header2: {
        fontSize: 22,
        lineHeight: 30,
        fontWeight: '600',
        marginTop: 16,
        marginBottom: 8
    },
    header3: {
        fontSize: 18,
        lineHeight: 28,
        fontWeight: '600',
        marginTop: 16,
        marginBottom: 8,
    },
    header4: {
        fontSize: 16,
        lineHeight: 24,
        fontWeight: '600',
        marginTop: 8,
        marginBottom: 8,
    },
    header5: {
        fontSize: 16,
        lineHeight: 24,  // Reduced from 28 to 24
        fontWeight: '600'
    },
    header6: {
        fontSize: 16,
        lineHeight: 24, // Reduced from 28 to 24
        fontWeight: '600'
    },

    //
    // List
    //

    listContainer: {
        flexDirection: 'column',
        marginBottom: 8,
        gap: 6,
    },
    list: {
        ...Typography.default(),
        color: theme.colors.text,
        marginTop: 0,
        marginBottom: 0,
    },
    foldedList: {
        ...Typography.mono(),
        color: theme.colors.textSecondary,
        fontSize: 12,
        lineHeight: 18,
    },

    //
    // Blockquote & GitHub Alert Callout
    //

    blockquote: {
        borderLeftWidth: 2,
        paddingLeft: 12,
        paddingVertical: 2,
        marginVertical: 8,
    },
    foldedBlockquote: {
        paddingLeft: 10,
        marginVertical: 6,
    },
    alertHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        marginBottom: 4,
    },
    foldedAlertHeader: {
        gap: 5,
        marginBottom: 3,
    },
    alertHeaderSolo: {
        marginBottom: 0,
    },
    alertTitle: {
        ...Typography.default('semiBold'),
        fontSize: 14,
        lineHeight: 20,
        flexShrink: 1,
        minWidth: 0,
    },
    foldedAlertTitle: {
        ...Typography.mono('semiBold'),
        fontSize: 12,
        lineHeight: 18,
        // MapleMonoNL-SemiBold carries its weight; reset web semiBold weight from alertTitle.
        fontWeight: 'normal',
    },

    //
    // Common
    //

    first: {
        // marginTop: 0
    },
    last: {
        // marginBottom: 0
    },
    nestedFirst: {
        marginTop: 0,
    },
    nestedLast: {
        marginBottom: 0,
    },

    //
    // Code Block
    //

    codeBlock: {
        backgroundColor: theme.colors.surfaceHighest,
        borderRadius: 8,
        marginVertical: 8,
        position: 'relative',
        zIndex: 1,
        width: '100%',
    },
    foldedCodeBlock: {
        marginVertical: 6,
    },
    codeContent: {
        paddingHorizontal: 16,
        paddingVertical: 16,
        alignItems: 'flex-start',
    },
    foldedCodeContent: {
        paddingHorizontal: 12,
        paddingVertical: 10,
        alignItems: 'flex-start',
    },
    codeLanguage: {
        ...Typography.mono(),
        color: theme.colors.textSecondary,
        fontSize: 12,
        marginTop: 8,
        paddingHorizontal: 16,
        marginBottom: 0,
    },
    codeText: {
        ...Typography.mono(),
        color: theme.colors.text,
        fontSize: 14,
        lineHeight: 20,
    },
    foldedCodeText: {
        fontSize: 12,
        lineHeight: 18,
    },
    horizontalRule: {
        height: 1,
        backgroundColor: theme.colors.divider,
        marginTop: 8,
        marginBottom: 8,
    },
    imageBlock: {
        width: '100%',
        maxWidth: 520,
        marginVertical: 8,
        alignSelf: 'flex-start',
        gap: 8,
    },
    image: {
        width: '100%',
        minHeight: 160,
        height: 240,
        borderRadius: 12,
        backgroundColor: theme.colors.surfaceHighest,
    },
    imageCaption: {
        ...Typography.default(),
        fontSize: 14,
        lineHeight: 20,
        color: theme.colors.textSecondary,
    },
    otaPreviewBlock: {
        width: '100%',
        maxWidth: 520,
        alignSelf: 'flex-start',
    },
    //
    // Options Block
    //

    optionsContainer: {
        flexDirection: 'column',
        gap: 8,
        marginVertical: 8,
    },
    foldedOptionsContainer: {
        gap: 6,
        marginVertical: 6,
    },
    questionCard: {
        width: '100%',
        maxWidth: 760,
        alignSelf: 'flex-start',
        backgroundColor: theme.colors.surface,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        borderRadius: 20,
        padding: 12,
        gap: 6,
    },
    questionCardResolved: {
        borderRadius: 16,
        paddingHorizontal: 14,
        paddingVertical: 10,
        gap: 6,
    },
    questionHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 8, marginBottom: 6 },
    questionHeaderResolved: { paddingLeft: 2, paddingRight: 0, marginBottom: 0, gap: 6 },
    questionLabel: { ...Typography.default(), fontSize: 13, color: theme.colors.textSecondary, flex: 1 },
    questionLabelResolved: { ...Typography.default('semiBold'), fontSize: 12 },
    questionStatusBadge: {
        flexShrink: 0,
        paddingHorizontal: 8,
        paddingVertical: 2,
        borderRadius: 999,
        borderWidth: 1,
    },
    questionStatusText: {
        ...Typography.default('semiBold'),
        fontSize: 11.5,
        lineHeight: 16,
    },
    questionClose: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
    questionText: { ...Typography.default('semiBold'), fontSize: 16, lineHeight: 24, color: theme.colors.text, marginHorizontal: 8, marginBottom: 10 },
    questionTextResolved: { fontSize: 14.5, lineHeight: 21, marginHorizontal: 2, marginBottom: 2 },
    questionCodeResolved: { fontSize: 14.5, lineHeight: 21 },
    resolvedOptionsList: { flexDirection: 'column', gap: 4 },
    optionItemSelected: { backgroundColor: theme.colors.surfaceSelected },
    optionItemResolved: {
        minHeight: 32,
        gap: 10,
        backgroundColor: 'transparent',
        borderRadius: 10,
        paddingHorizontal: 8,
        paddingVertical: 5,
    },
    optionNumber: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: theme.colors.divider, backgroundColor: theme.colors.surface },
    optionNumberSelected: { backgroundColor: theme.colors.surfaceSelected },
    multiCheckbox: {
        width: 22,
        height: 22,
        borderRadius: 6,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 1.5,
        flexShrink: 0,
    },
    multiCheckboxResolved: {
        width: 22,
        height: 22,
        borderRadius: 6,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 1,
        flexShrink: 0,
    },
    multiCountBadge: {
        flexShrink: 0,
        paddingHorizontal: 8,
        paddingVertical: 2,
        borderRadius: 999,
        borderWidth: 1,
    },
    multiCountText: {
        ...Typography.default('semiBold'),
        fontSize: 11.5,
        lineHeight: 16,
    },
    multiGroupLabel: {
        ...Typography.default('semiBold'),
        fontSize: 11.5,
        lineHeight: 16,
        color: theme.colors.textSecondary,
        paddingHorizontal: 8,
        paddingTop: 6,
        paddingBottom: 2,
    },
    riskBadge: {
        flexShrink: 0,
        paddingHorizontal: 7,
        paddingVertical: 2,
        borderRadius: 999,
        borderWidth: 1,
    },
    riskBadgeText: {
        ...Typography.default('semiBold'),
        fontSize: 11,
        lineHeight: 15,
    },
    optionNumberResolved: {
        minWidth: 24,
        minHeight: 24,
        borderRadius: 12,
        paddingHorizontal: 4,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 1,
        flexShrink: 0,
    },
    optionNumberText: { ...Typography.default(), fontSize: 14, color: theme.colors.textSecondary },
    optionNumberTextResolved: { fontSize: 12, lineHeight: 16, includeFontPadding: false },
    optionNumberTextResolvedSelected: { ...Typography.default('semiBold'), color: theme.colors.text },
    optionTextResolved: { fontSize: 13.5, lineHeight: 19, color: theme.colors.textSecondary },
    optionTextResolvedSelected: { ...Typography.default('semiBold'), color: theme.colors.text },
    questionFooter: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end', gap: 8, marginTop: 8 },
    questionFooterCompact: { flexDirection: 'column', alignItems: 'stretch', gap: 12 },
    questionActions: { flexDirection: 'row', alignItems: 'center', gap: 8, marginLeft: 'auto' },
    questionActionsCompact: { alignSelf: 'flex-end' },
    questionSkip: { minHeight: 40, borderWidth: 1, borderColor: theme.colors.divider, borderRadius: 20, backgroundColor: theme.colors.surface, paddingHorizontal: 14, justifyContent: 'center' },
    questionSend: { minHeight: 40, borderRadius: 20, backgroundColor: theme.colors.text, paddingHorizontal: 16, justifyContent: 'center' },
    questionSendText: { ...Typography.default('semiBold'), fontSize: 14, color: theme.colors.surface },
    optionItemRecommended: {
        borderColor: theme.colors.accent,
    },
    optionContentColumn: {
        flex: 1,
        minWidth: 0,
        gap: 3,
    },
    optionTitleRow: {
        flexDirection: 'row',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 6,
    },
    stewardOptionBadge: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        paddingHorizontal: 7,
        paddingVertical: 2,
        borderRadius: 999,
        backgroundColor: theme.colors.surfaceHigh,
        borderWidth: 1,
        borderColor: theme.colors.divider,
    },
    stewardOptionBadgeText: {
        ...Typography.default('semiBold'),
        fontSize: 11,
        color: theme.colors.accent,
    },
    stewardOptionBasis: {
        ...Typography.default(),
        fontSize: 11.5,
        lineHeight: 16,
        color: theme.colors.textSecondary,
    },
    optionItem: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        minHeight: 52,
        backgroundColor: theme.colors.surface,
        borderRadius: 12,
        paddingHorizontal: 10,
        paddingVertical: 8,
    },
    foldedOptionItem: {
        paddingHorizontal: 10,
        paddingVertical: 8,
    },
    optionItemPressed: {
        backgroundColor: theme.colors.surfacePressed,
    },
    optionText: {
        ...Typography.default(),
        flexShrink: 1,
        fontSize: 14,
        lineHeight: 20,
        color: theme.colors.text,
    },
    foldedOptionText: {
        ...Typography.default(),
        fontSize: 13,
        lineHeight: 18,
    },
    optionCustomRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        flex: 1,
        minWidth: 180,
        minHeight: 40,
        paddingHorizontal: 8,
        paddingVertical: 4,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        borderRadius: 12,
        backgroundColor: theme.colors.surface,
    },
    optionCustomRowCompact: { flex: 0, width: '100%', minWidth: 0 },
    optionCustomRowFocused: { borderColor: theme.colors.textLink },
    optionCustomInput: {
        ...Typography.default(),
        flex: 1,
        fontSize: 14,
        lineHeight: 20,
        maxHeight: 120,
        color: theme.colors.text,
        minWidth: 0,
        borderWidth: 0,
        backgroundColor: 'transparent',
        textAlignVertical: 'top',
        paddingHorizontal: 0,
        ...(Platform.OS === 'web' ? { outlineStyle: 'none' as any } : {}),
        paddingTop: Platform.OS === 'ios' ? 6 : 4,
        paddingBottom: Platform.OS === 'ios' ? 6 : 4,
    },
    foldedOptionCustomInput: {
        fontSize: 13,
        lineHeight: 18,
    },
    optionCustomSendDisabled: {
        opacity: 0.3,
    },

    //
    // Table
    //

    tableContainer: {
        marginVertical: 8,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        borderRadius: 8,
        overflow: 'hidden',
        width: '100%',
        maxWidth: '100%',
        alignSelf: 'stretch',
    },
    tableScrollView: {
        // Keep iOS from stretching the horizontal viewport vertically, while
        // explicitly matching the table frame's available message width.
        flexGrow: 0,
        width: '100%',
    },
    foldedTableContainer: {
        marginVertical: 6,
    },
    tableRow: {
        flexDirection: 'row',
        alignItems: 'stretch',
    },
    tableRowBorderBottom: {
        borderBottomWidth: 1,
        borderBottomColor: theme.colors.divider,
    },
    tableHeaderRow: {
        borderBottomWidth: 1,
        borderBottomColor: theme.colors.divider,
    },
    tableCell: {
        paddingHorizontal: 12,
        paddingVertical: 8,
        // On web, a start-aligned Text can keep a long URL's intrinsic width.
        // Stretch it to the cell so React Native Web's break-word can wrap it.
        alignItems: Platform.OS === 'web' ? 'stretch' : 'flex-start',
        flexShrink: 0,
    },
    foldedTableCell: {
        paddingHorizontal: 10,
        paddingVertical: 6,
    },
    tableCellBorderRight: {
        borderRightWidth: 1,
        borderRightColor: theme.colors.divider,
    },
    tableHeaderCell: {
        backgroundColor: theme.colors.surfaceHigh,
    },
    tableHeaderText: {
        ...Typography.default('semiBold'),
        color: theme.colors.text,
        fontSize: 16,
        lineHeight: 24,
    },
    foldedTableText: {
        ...Typography.mono(),
        color: theme.colors.textSecondary,
        fontSize: 12,
        lineHeight: 18,
        fontWeight: '400',
    },
    foldedTableHeaderText: {
        fontWeight: '600',
    },
    tableCellText: {
        ...Typography.default(),
        color: theme.colors.text,
        fontSize: 16,
        lineHeight: 24,
    },
    // Add global style for Web platform (Unistyles supports this via compiler plugin)
    ...(Platform.OS === 'web' ? {
        // Web-only CSS styles
        _____web_global_styles: {}
    } : {}),
}));
