import { useFileWorkspace } from '@/components/fileWorkspace/context';
import { splitSessionFileText, parseSessionFileLink, decodeSessionFileHref } from '@/utils/sessionFileLinks';
import { IndependentSessionCard } from '@/components/IndependentSessionCard';
import { MarkdownAlertKind, MarkdownBlock, MarkdownSpan, parseMarkdown, parseReadOnlyMarkdown } from './parseMarkdown';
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
import { FinanceChartCard } from '@/components/FinanceChartCard';
import { useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { MermaidRenderer } from './MermaidRenderer';
import { t } from '@/text';
import { isHttpMarkdownLink } from './linkUtils';
import { openExternalUrl } from '@/utils/openExternalUrl';
import { useOpenSessionFile } from '@/hooks/useOpenSessionFile';
import { hapticsLight } from '../haptics';
import {
    MAX_IMAGE_STYLE_OPTION_COUNT,
    buildImageStyleContinuationPrompt,
    parseImageStyleOptions,
    type ParsedImageStyleOption,
} from '@/components/agents/imageStyleOptions';
import { MAX_IMAGE_AGENT_VARIANTS_PER_STYLE } from '@/components/agents/imageAgentPrompt';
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
            const isQuestion = (candidate: typeof block | undefined) => candidate?.type === 'text'
                && /[?？:：]$/.test(candidate.content.map(span => span.text).join('').trim());
            const isQuestionCard = (candidate: typeof block | undefined) => candidate?.type === 'options'
                && Boolean(props.onOptionPress) && parseImageStyleOptions(candidate.items).length === 0;
            const first = index === 0;
            const last = index === blockList.length - 1;
            const renderBlock = () => {
                if (block.type === 'text' && isQuestion(block) && isQuestionCard(nextBlock)) return null;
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
                    return <RenderOptionsBlock items={block.items} key={index} first={first} last={last} selectable={selectable} onOptionPress={props.onOptionPress} variant={variant} question={isQuestion(previousBlock) && previousBlock.type === 'text' ? previousBlock.content : undefined} onLinkPress={handleLinkPress}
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
                } else if (block.type === 'finance-chart') {
                    return <RenderFinanceChartBlock chart={block.chart} key={index} first={first} last={last} />;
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

function RenderFinanceChartBlock(props: { chart: import('@/utils/sessionFinanceCharts').SessionFinanceChart, first: boolean, last: boolean }) {
    return (
        <View style={[style.otaPreviewBlock, props.first && style.first, props.last && style.last]}>
            <FinanceChartCard chart={props.chart} />
        </View>
    );
}

function RenderOptionsBlock(props: {
    items: string[],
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
    const imageStyleOptions = React.useMemo(() => parseImageStyleOptions(props.items), [props.items]);

    if (props.onOptionPress && !props.response && !props.inactive && imageStyleOptions.length > 0) {
        return (
            <RenderImageStyleOptionsBlock
                items={imageStyleOptions}
                first={props.first}
                last={props.last}
                onOptionPress={props.onOptionPress}
                variant={props.variant}
                responseKey={props.responseKey}
            />
        );
    }

    return <RenderQuestionOptions {...props} />;
}

function RenderQuestionOptions(props: {
    items: string[];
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
    const [selected, setSelected] = React.useState<number | null>(null);
    const [hovered, setHovered] = React.useState<number | null>(null);
    const [customText, setCustomText] = React.useState('');
    const [inputHeight, setInputHeight] = React.useState(32);
    const [cardWidth, setCardWidth] = React.useState(0);
    const [inputFocused, setInputFocused] = React.useState(false);
    const compactFooter = Platform.OS !== 'web' || cardWidth <= 480;
    const [submitted, setSubmitted] = React.useState<MessageOptionResponse | null>(null);
    const [sending, setSending] = React.useState(false);
    const sendingRef = React.useRef(false);
    const answer = customText.trim() || (selected === null ? '' : props.items[selected]);
    const submit = async () => {
        if (!answer || !props.onOptionPress || sendingRef.current) return;
        sendingRef.current = true;
        setSending(true);
        try {
            const selectedIndex = customText.trim() ? undefined : (selected ?? undefined);
            await props.onOptionPress({
                title: answer,
                ...(props.responseKey ? {
                    responseKey: props.responseKey,
                    ...(selectedIndex !== undefined ? { optionIndex: selectedIndex } : {}),
                } : {}),
            });
            setSubmitted({ status: 'answered', answer, updatedAt: Date.now() });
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
    if (response || props.inactive) return <View testID="markdown-question-card" style={[style.optionsContainer, style.questionCard, props.first && style.first, props.last && style.last]}>
        <View style={style.questionHeader}>
            <Ionicons name={response?.status === 'answered' ? 'checkmark-circle-outline' : 'help-circle-outline'} size={18} color={theme.colors.textSecondary} />
            <Text style={style.questionLabel}>{t('tools.names.question')}</Text>
            <Text testID="question-response-status" style={[style.questionLabel, { marginLeft: 'auto' }]}>{response ? t(response.status === 'answered' ? 'agentInput.asyncQuestion.answered' : 'agentInput.asyncQuestion.dismissed') : t('agentInput.codexPermissionMode.readOnly')}</Text>
        </View>
        {props.question && <Text selectable style={style.questionText}><RenderSpans spans={props.question} baseStyle={style.questionText} selectable onLinkPress={props.onLinkPress} /></Text>}
        {props.items.map((item, index) => <View key={index} testID={`question-resolved-option-${index}`} style={[style.optionItem, response?.answer === item && style.optionItemSelected]}>
            <View style={[style.optionNumber, response?.answer === item && style.optionNumberSelected]}><Text style={style.optionNumberText}>{index + 1}</Text></View>
            <Text selectable style={[style.optionText, { flex: 1 }]}>{item}</Text>
            {response?.answer === item && <Ionicons name="checkmark" size={18} color={theme.colors.textSecondary} />}
        </View>)}
        {response?.answer && !props.items.includes(response.answer) && <Text testID="question-completed-answer" selectable style={style.optionText}>{response.answer}</Text>}
    </View>;
    return (
        <View testID="markdown-question-card" onLayout={event => setCardWidth(event.nativeEvent.layout.width)} style={[style.optionsContainer, props.onOptionPress && style.questionCard, props.variant === 'foldedPrompt' && style.foldedOptionsContainer, props.first && style.first, props.last && style.last]}>
            {props.onOptionPress && <>
                <View style={style.questionHeader}>
                    <Ionicons name="help-circle-outline" size={18} color={theme.colors.textSecondary} />
                    <Text style={style.questionLabel}>{t('tools.names.question')}</Text>
                    <Pressable testID="question-close" accessibilityRole="button" accessibilityLabel={t('agentInput.questionClose')} disabled={sending} onPress={() => void dismiss()} style={style.questionClose}>
                        <Ionicons name="close" size={18} color={theme.colors.textSecondary} />
                    </Pressable>
                </View>
                {props.question && <Text selectable={props.selectable} style={style.questionText}><RenderSpans spans={props.question} baseStyle={style.questionText} selectable={props.selectable} onLinkPress={props.onLinkPress} /></Text>}
            </>}
            {props.items.map((item, index) => {
                const groupMatches = Boolean(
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
                        <Pressable
                            key={index}
                            testID={`question-option-${index}`}
                            accessibilityRole="radio"
                            aria-checked={selected === index}
                            accessibilityState={{ checked: selected === index, selected: selected === index, disabled: sending }}
                            accessibilityLabel={item}
                            disabled={sending}
                            onHoverIn={() => setHovered(index)}
                            onHoverOut={() => setHovered(null)}
                            style={({ pressed }) => [
                                style.optionItem,
                                props.variant === 'foldedPrompt' && style.foldedOptionItem,
                                isRecommended && style.optionItemRecommended,
                                selected === index && style.optionItemSelected,
                                (pressed || hovered === index) && style.optionItemPressed,
                            ]}
                            onPress={() => { setSelected(index); setCustomText(''); setInputHeight(32); }}
                        >
                            <View style={[style.optionNumber, selected === index && style.optionNumberSelected]}><Text style={style.optionNumberText}>{index + 1}</Text></View>
                            <View style={style.optionContentColumn}>
                                <View style={style.optionTitleRow}>
                                    <Text style={[style.optionText, { flex: 1 }, props.variant === 'foldedPrompt' && style.foldedOptionText]}>{item}</Text>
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
                            {selected === index && <Ionicons name="arrow-forward" size={18} color={theme.colors.textSecondary} />}
                        </Pressable>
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
                            accessibilityLabel={t('agentInput.customOptionPlaceholder')}
                            style={[style.optionCustomInput, props.variant === 'foldedPrompt' && style.foldedOptionCustomInput, { height: inputHeight }]}
                            value={customText}
                            editable={!sending}
                            onFocus={() => setInputFocused(true)}
                            onBlur={() => setInputFocused(false)}
                            onChangeText={(value) => { setCustomText(value); if (value.trim()) setSelected(null); if (!value) setInputHeight(32); }}
                            onContentSizeChange={(event) => setInputHeight(Math.max(32, Math.min(120, event.nativeEvent.contentSize.height)))}
                            placeholder={t('agentInput.customOptionPlaceholder')}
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
                            <Text style={style.questionSendText}>{sending ? t('agentInput.asyncQuestion.sending') : t('agentInput.questionSend')}</Text>
                        </Pressable>
                    </View>
                </View>
            ) : null}
        </View>
    );
}

function RenderImageStyleOptionsBlock(props: {
    items: ParsedImageStyleOption[];
    first: boolean;
    last: boolean;
    onOptionPress: (option: Option) => void | Promise<void>;
    variant: MarkdownViewVariant;
    responseKey?: string;
}) {
    const typography = useMarkdownTypography();
    const [selectedIds, setSelectedIds] = React.useState<string[]>([]);
    const [drawCount, setDrawCount] = React.useState(1);
    const selectedStyles = React.useMemo(() => {
        const selected = new Set(selectedIds);
        return props.items
            .filter((item) => selected.has(item.style.id))
            .map((item) => item.style);
    }, [props.items, selectedIds]);
    const selectedCount = selectedIds.length;

    const toggle = React.useCallback((item: ParsedImageStyleOption) => {
        setSelectedIds((current) => {
            if (current.includes(item.style.id)) {
                return current.filter((id) => id !== item.style.id);
            }
            if (current.length >= MAX_IMAGE_STYLE_OPTION_COUNT) {
                return current;
            }
            return [...current, item.style.id];
        });
    }, []);

    const submit = React.useCallback(() => {
        if (selectedStyles.length === 0) return;
        void Promise.resolve(props.onOptionPress({
            title: buildImageStyleContinuationPrompt(selectedStyles, { variantsPerStyle: drawCount }),
            ...(props.responseKey ? { responseKey: props.responseKey } : {}),
        }))
            .catch(() => Modal.alert(t('common.error'), t('common.retry')));
    }, [drawCount, props, selectedStyles]);

    return (
        <View style={[style.optionsContainer, style.imageStyleOptionsContainer, props.variant === 'foldedPrompt' && style.foldedImageStyleOptionsContainer, props.first && style.first, props.last && style.last]}>
            <View style={style.imageStyleOptionGrid}>
                {props.items.map((item) => {
                    const selected = selectedIds.includes(item.style.id);
                    return (
                        <Pressable
                            key={item.style.id}
                            style={({ pressed }) => [
                                style.imageStyleOptionChip,
                                props.variant === 'foldedPrompt' && style.foldedImageStyleOptionChip,
                                selected && style.imageStyleOptionChipSelected,
                                pressed && style.optionItemPressed,
                            ]}
                            onPress={() => toggle(item)}
                        >
                            <Text
                                selectable={false}
                                style={[
                                    style.imageStyleOptionText,
                                    props.variant === 'foldedPrompt' && style.foldedImageStyleOptionText,
                                    selected && style.imageStyleOptionTextSelected,
                                    typography.strong,
                                ]}
                                numberOfLines={2}
                            >
                                {item.title}
                            </Text>
                            {selected && (
                                <Ionicons name="checkmark-circle" size={15} color={style.imageStyleOptionCheck.color} />
                            )}
                        </Pressable>
                    );
                })}
            </View>
            <View style={style.imageStyleDrawRow}>
                <View style={style.imageStyleDrawLabel}>
                    <Ionicons name="dice-outline" size={15} color={style.imageStyleDrawLabelText.color} />
                    <Text style={[style.imageStyleDrawLabelText, typography.strong]} numberOfLines={1}>
                        {t('agents.imageVariantsPerStyle', { count: drawCount })}
                    </Text>
                </View>
                <View style={style.imageStyleDrawOptions}>
                    {Array.from({ length: MAX_IMAGE_AGENT_VARIANTS_PER_STYLE }, (_, index) => index + 1).map((count) => {
                        const selected = drawCount === count;
                        return (
                            <Pressable
                                key={count}
                                onPress={() => setDrawCount(count)}
                                style={({ pressed }) => [
                                    style.imageStyleDrawOption,
                                    selected && style.imageStyleDrawOptionSelected,
                                    pressed && style.optionItemPressed,
                                ]}
                            >
                                <Text style={[style.imageStyleDrawOptionText, selected && style.imageStyleDrawOptionTextSelected, typography.strong]}>
                                    {count}
                                </Text>
                            </Pressable>
                        );
                    })}
                </View>
            </View>
            <Pressable
                style={({ pressed }) => [
                    style.imageStyleOptionSend,
                    props.variant === 'foldedPrompt' && style.foldedImageStyleOptionSend,
                    selectedCount === 0 && style.imageStyleOptionSendDisabled,
                    pressed && selectedCount > 0 && style.optionItemPressed,
                ]}
                disabled={selectedCount === 0}
                onPress={submit}
            >
                <Text style={[style.imageStyleOptionSendText, typography.strong]}>
                    {t('common.continue')} · {selectedCount}/{MAX_IMAGE_STYLE_OPTION_COUNT}
                </Text>
                <Ionicons name="arrow-up" size={16} color={style.imageStyleOptionSendIcon.color} />
            </Pressable>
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
            if (span.url) {
                const file = linkFiles && workspace ? parseSessionFileLink(span.url, { sessionRoot: workspace.root }) : null;
                const isExternalLink = isHttpMarkdownLink(span.url) || !!(file && (file.withinSessionRoot || allowOutsideWorkspace));
                return (
                    <Text
                        key={index}
                        selectable={props.selectable}
                        accessibilityRole={isExternalLink ? 'link' : undefined}
                        style={[props.baseStyle, isExternalLink && getLinkStyle(variant), isExternalLink && (typography.headings ? props.baseStyle : typography.body), span.styles.map(s => [getSpanStyle(s, variant), getSpanTypographyStyle(s, typography)])]}
                        {...(isExternalLink && Platform.OS === 'web' ? { onClick: () => props.onLinkPress(span.url!) } as any : {})}
                        onPress={isExternalLink && Platform.OS !== 'web'
                            ? () => props.onLinkPress(span.url!)
                            : undefined}
                    >
                        {span.text}
                    </Text>
                );
            } else {
                return <Text key={index} selectable={props.selectable} style={[props.baseStyle, span.styles.map(s => [getSpanStyle(s, variant), getSpanTypographyStyle(s, typography)])]}>{linkFiles && workspace?.enabled ? <WorkspaceLinkedText text={span.text} /> : span.text}</Text>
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
    questionHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 8, marginBottom: 6 },
    questionLabel: { ...Typography.default(), fontSize: 13, color: theme.colors.textSecondary, flex: 1 },
    questionClose: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
    questionText: { ...Typography.default('semiBold'), fontSize: 16, lineHeight: 24, color: theme.colors.text, marginHorizontal: 8, marginBottom: 10 },
    optionItemSelected: { backgroundColor: theme.colors.surfaceSelected },
    optionNumber: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: theme.colors.divider, backgroundColor: theme.colors.surface },
    optionNumberSelected: { backgroundColor: theme.colors.surfaceSelected },
    optionNumberText: { ...Typography.default(), fontSize: 14, color: theme.colors.textSecondary },
    questionFooter: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end', gap: 8, marginTop: 8 },
    questionFooterCompact: { flexDirection: 'column', alignItems: 'stretch', gap: 12 },
    questionActions: { flexDirection: 'row', alignItems: 'center', gap: 8, marginLeft: 'auto' },
    questionActionsCompact: { alignSelf: 'flex-end' },
    questionSkip: { minHeight: 40, borderWidth: 1, borderColor: theme.colors.divider, borderRadius: 20, backgroundColor: theme.colors.surface, paddingHorizontal: 14, justifyContent: 'center' },
    questionSend: { minHeight: 40, borderRadius: 20, backgroundColor: theme.colors.text, paddingHorizontal: 16, justifyContent: 'center' },
    questionSendText: { ...Typography.default('semiBold'), fontSize: 14, color: theme.colors.surface },
    imageStyleOptionsContainer: {
        backgroundColor: theme.colors.surfaceHigh,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        padding: 8,
    },
    foldedImageStyleOptionsContainer: {
        backgroundColor: 'transparent',
        borderWidth: 0,
        borderRadius: 8,
        padding: 0,
    },
    imageStyleOptionGrid: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 8,
    },
    imageStyleOptionChip: {
        minHeight: 42,
        minWidth: 96,
        maxWidth: 150,
        flexGrow: 1,
        flexBasis: '30%',
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 6,
        backgroundColor: theme.colors.surfaceHighest,
        borderRadius: 9,
        paddingHorizontal: 10,
        paddingVertical: 8,
        borderWidth: 1,
        borderColor: theme.colors.divider,
    },
    foldedImageStyleOptionChip: {
        minHeight: 34,
        minWidth: 86,
        borderRadius: 8,
        paddingHorizontal: 8,
        paddingVertical: 6,
    },
    imageStyleOptionChipSelected: {
        borderColor: theme.colors.accent,
        backgroundColor: theme.colors.surface,
    },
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
    imageStyleOptionText: {
        ...Typography.default('semiBold'),
        flex: 1,
        fontSize: 13,
        lineHeight: 17,
        color: theme.colors.text,
    },
    foldedImageStyleOptionText: {
        fontSize: 12,
        lineHeight: 16,
    },
    imageStyleOptionTextSelected: {
        color: theme.colors.text,
    },
    imageStyleOptionCheck: {
        color: theme.colors.accent,
    },
    imageStyleDrawRow: {
        minHeight: 34,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
        paddingHorizontal: 2,
    },
    imageStyleDrawLabel: {
        flex: 1,
        minWidth: 0,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    imageStyleDrawLabelText: {
        ...Typography.default('semiBold'),
        fontSize: 12,
        color: theme.colors.textSecondary,
    },
    imageStyleDrawOptions: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
    },
    imageStyleDrawOption: {
        width: 28,
        height: 24,
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: theme.colors.surfaceHighest,
        borderWidth: 1,
        borderColor: theme.colors.divider,
    },
    imageStyleDrawOptionSelected: {
        backgroundColor: theme.colors.text,
        borderColor: theme.colors.text,
    },
    imageStyleDrawOptionText: {
        ...Typography.default('semiBold'),
        fontSize: 12,
        color: theme.colors.textSecondary,
    },
    imageStyleDrawOptionTextSelected: {
        color: theme.colors.surface,
    },
    imageStyleOptionSend: {
        marginTop: 2,
        height: 38,
        borderRadius: 19,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        backgroundColor: theme.colors.text,
    },
    foldedImageStyleOptionSend: {
        height: 34,
        borderRadius: 17,
    },
    imageStyleOptionSendDisabled: {
        opacity: 0.35,
    },
    imageStyleOptionSendText: {
        ...Typography.default('semiBold'),
        fontSize: 13,
        color: theme.colors.surface,
    },
    imageStyleOptionSendIcon: {
        color: theme.colors.surface,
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
