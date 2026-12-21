import { useFileAnnotationUi } from '@/components/annotations/fileAnnotationUi';
import * as React from 'react';
import { View, ScrollView, ActivityIndicator, Platform } from 'react-native';
import { Text } from '@/components/StyledText';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { AnnotatableFile, FileAnnotationControls, FileAnnotationPanel, FileAnnotationHint } from '@/components/annotations/MessageAnnotations';
import { MarkdownView } from '@/components/markdown/MarkdownView';
import { LazyCodeEditor } from '@/components/LazyCodeEditor';
import { Modal } from '@/modal';
import { t } from '@/text';
import { documentDirty } from './controller';
import { useLocalSetting } from '@/sync/storage';
import { useReducedTransparency } from '@/hooks/useReducedTransparency';
import { FileTabContextMenu, type TabMenuAnchor } from './FileTabContextMenu';
import { useFileWorkspace } from './context';
import { VersionHistoryPanel } from './VersionHistoryPanel';
import { ArtifactPreview } from './ArtifactPreview';
import { HtmlFilePreview } from './HtmlFilePreview';
import { WorkspaceMediaPreview } from './WorkspaceMediaPreview';
import { WorkspaceDirectoryPreview } from './WorkspaceDirectoryPreview';
import { MotionWorkbench } from '@/components/motionWorkbench/MotionWorkbench';
import type { MotionWorkbenchHandle } from '@/components/motionWorkbench/types';
import { MotionNavigationGuard } from '@/components/motionWorkbench/MotionNavigationGuard';
import { WorkspaceButton as Button } from './WorkspaceButton';
import { documentBodyStyle, documentScrollStyle, workspaceChatMinWidth, workspaceResizeWidth } from './documentPresentation';
import { markMachineTailscaleFallback } from '@/sync/tailscaleDirect';

const language = (path: string) => ({ md: 'markdown', mdx: 'markdown', html: 'html', htm: 'html', js: 'javascript', jsx: 'jsx', ts: 'typescript', tsx: 'tsx', css: 'css', json: 'json', yml: 'yaml', yaml: 'yaml', py: 'python', sh: 'bash', svg: 'xml' }[path.split('.').pop()?.toLowerCase() ?? ''] ?? null);
const reportMotionCloseFailure = (failure: unknown) => Modal.alert(t('motionWorkbench.title'), failure instanceof Error ? failure.message : String(failure));
export function FileWorkspace({ sessionId, fileTreeExpanded, onToggleFileTree, framed = false, readingSurface = 'wide', hidden = false }: { sessionId: string; fileTreeExpanded?: boolean; onToggleFileTree?: () => void; framed?: boolean; readingSurface?: 'wide' | 'compact' | 'inherited'; hidden?: boolean }) {
    const workspace = useFileWorkspace();
    const { theme } = useUnistyles();
    const desktopSkinId = useLocalSetting('desktopSkinId');
    const reducedTransparency = useReducedTransparency();
    const photoSkin = Platform.OS === 'web' && desktopSkinId !== 'default';
    const [tabMenu, setTabMenu] = React.useState<TabMenuAnchor | null>(null);
    const dismissTabMenu = React.useCallback(() => setTabMenu(null), []);
    const annotationUi = useFileAnnotationUi(sessionId);
    const [modes, setModes] = React.useState<Record<string, boolean>>({});
    const [historyPath, setHistoryPath] = React.useState<string | null>(null);
    const [workspaceWidth, setWorkspaceWidth] = React.useState(0);
    const [motionPath, setMotionPath] = React.useState<string | null>(null);
    const [motionTitles, setMotionTitles] = React.useState<Record<string, string>>({});
    const motionEditor = React.useRef<MotionWorkbenchHandle>(null);
    const stopMotion = React.useCallback(async () => {
        const editor = motionEditor.current;
        if (!await (editor?.prepareClose() ?? Promise.resolve(true))) return false;
        await editor?.cancelStartup?.();
        return true;
    }, []);
    React.useEffect(() => {
        if (!motionPath || !workspace?.snapshot.open) return;
        return workspace.registerMotionLeaveGuard?.(
            () => motionEditor.current?.prepareClose() ?? Promise.resolve(true),
            () => motionEditor.current?.cancelStartup?.(),
        );
    }, [motionPath, workspace?.snapshot.open, workspace?.registerMotionLeaveGuard]);
    const motionOpenSequence = React.useRef(0);
    const handledMotionRequest = React.useRef(0);
    const historyExpanded = React.useRef(false);
    const [quote, setQuote] = React.useState('');
    const contentRef = React.useRef<any>(null);
    const scroll = React.useRef<Record<string, number>>({});
    const scrollView = React.useRef<ScrollView>(null);
    const path = workspace?.snapshot.active;
    const document = path ? workspace?.snapshot.documents[path] : null;
    const locationRequest = workspace?.locationRequest;
    const isDirectory = document?.directory !== undefined;
    const readOnly = workspace?.readOnly || document?.readOnly || isDirectory || !!document?.media;
    const availableController = workspace?.controller;
    React.useEffect(() => () => { motionOpenSequence.current++; }, [availableController]);
    const beginMotionAction = React.useCallback(() => {
        const controller = availableController, active = controller?.getSnapshot().active, open = controller?.getSnapshot().open;
        const sequence = ++motionOpenSequence.current;
        return () => sequence === motionOpenSequence.current && controller?.getSnapshot().active === active && controller?.getSnapshot().open === open;
    }, [availableController]);
    const dirty = document ? documentDirty(document) : false;
    const closeHistory = React.useCallback(() => {
        setHistoryPath(null);
        if (historyExpanded.current) { historyExpanded.current = false; workspace?.setMaximized(false); }
    }, [workspace?.setMaximized]);
    const openMotion = React.useCallback((config: string) => {
        const controller = availableController;
        if (!controller) return;
        const isCurrent = beginMotionAction();
        const show = () => {
            if (!isCurrent()) return;
            setMotionPath(config); setModes(value => ({ ...value, [config]: true })); closeHistory(); void controller.open(config);
        };
        if (motionPath && motionPath !== config) void stopMotion().then(ready => {
            if (ready) show();
            else if (isCurrent()) {
                void controller.open(motionPath);
                Modal.alert(t('motionWorkbench.title'), t('motionWorkbench.closeBlocked'));
            }
        }).catch(failure => {
            if (isCurrent()) { void controller.open(motionPath); reportMotionCloseFailure(failure); }
        });
        else show();
    }, [availableController, motionPath, closeHistory, stopMotion, beginMotionAction]);
    React.useEffect(() => {
        const request = workspace?.motionRequest;
        const explicit = !!request && request.sessionId === sessionId && request.path === path && request.id !== handledMotionRequest.current;
        if (Platform.OS === 'web' && sessionId && workspace?.enabled && workspace.snapshot.open && path && /(?:^|\/)mh\.json$/.test(path)
            && document?.phase === 'ready' && !readOnly && !dirty && (modes[path] !== false || explicit) && (motionPath !== path || explicit) && (locationRequest?.path !== path || explicit)) {
            if (explicit) handledMotionRequest.current = request.id;
            openMotion(path);
        }
    }, [sessionId, workspace?.enabled, workspace?.snapshot.open, workspace?.motionRequest, path, document?.phase, readOnly, dirty, modes, motionPath, openMotion, locationRequest?.path]);
    React.useEffect(() => { if (path && locationRequest?.path === path) { setModes(value => ({ ...value, [path]: false })); closeHistory(); } }, [path, locationRequest, closeHistory]);
    React.useEffect(() => { const target = annotationUi.focus?.path; if (target) { setModes(value => ({ ...value, [target]: true })); closeHistory(); } }, [annotationUi.focus, closeHistory]);
    React.useEffect(() => {
        if (historyPath && historyPath !== path) { closeHistory(); return; }
        if (historyPath && workspaceWidth > 0 && workspaceWidth < 600 && workspace && !workspace.maximized) {
            historyExpanded.current = true; workspace.setMaximized(true);
        }
    }, [historyPath, path, workspaceWidth, workspace?.maximized, workspace?.setMaximized, closeHistory]);
    React.useEffect(() => { setQuote(''); const selected=globalThis.window?.getSelection(); if(selected?.anchorNode && contentRef.current?.contains?.(selected.anchorNode)) selected.removeAllRanges(); if (path && locationRequest?.path !== path) scrollView.current?.scrollTo({ y: scroll.current[path] ?? 0, animated: false }); }, [path, document?.hash]);
    if (!workspace?.enabled || !workspace.snapshot.open || !path) return null;
    const { controller, snapshot } = workspace;
    const currentArtifact = workspace.versions.currentForHash(path, document?.error ? null : document?.hash ?? null);
    const cachedDraft = controller.exportDrafts()[path];
    const annotationFile = !!sessionId && historyPath !== path && document?.phase === 'ready' && document.hash && !dirty ? {
        path, hash: document.hash,
        ...(currentArtifact ? { artifact: {
            workspaceId: currentArtifact.artifact.workspaceId, artifactId: currentArtifact.artifact.id,
            expectedRevision: currentArtifact.workingRevision,
            ...(currentArtifact.readRef.kind === 'version' ? { versionId: currentArtifact.readRef.versionId } : {}),
        } } : {}),
    } : null;
    const previewable = !isDirectory && (!!document?.media || /\.(md|markdown|html?|svg)$/i.test(path));
    const preview = !!document?.media || (previewable && modes[path] !== false);
    const closeFiles = (files: string[]) => {
        if (controller.closeMany(files)) return;
        const current = controller.getSnapshot();
        if (files.some(file => current.documents[file]?.saving)) return;
        const drafts = controller.exportDrafts();
        const unsaved = files.filter(file => drafts[file]);
        Modal.alert(t('fileWorkspace.unsavedTitle'), t('fileWorkspace.unsavedMessage') + '\n\n' + unsaved.map(file => file.startsWith(workspace.root + '/') ? file.slice(workspace.root.length + 1) : file).join('\n'), [
            { text: t('common.cancel'), style: 'cancel' },
            { text: t('fileWorkspace.discard'), style: 'destructive', onPress: () => { controller.closeMany(files, true); } },
            ...(unsaved.every(file => current.documents[file]?.phase === 'ready' && !current.documents[file].directory && !current.documents[file].media && !current.documents[file].conflict) ? [{ text: t('fileWorkspace.save'), onPress: async () => {
                for (const file of unsaved) if (!await controller.save(file)) return;
                controller.closeMany(files);
            } }] : []),
        ]);
    };
    const close = (files: string[]) => {
        if (motionPath && files.includes(motionPath)) {
            const isCurrent = beginMotionAction();
            void stopMotion().then(ready => { if (ready && isCurrent()) { setMotionPath(null); closeFiles(files); } })
                .catch(failure => { if (isCurrent()) reportMotionCloseFailure(failure); });
        } else closeFiles(files);
    };
    const motionVisible = motionPath === path && historyPath !== path;
    const motionLabel = (file: string) => `${motionTitles[file] || file.split('/').slice(-2, -1)[0] || t('motionWorkbench.title')} · ${t('motionWorkbench.title')}`;
    const showCode = () => {
        const isCurrent = beginMotionAction();
        const show = () => { if (isCurrent()) { setMotionPath(null); setModes(value => ({ ...value, [path]: false })); } };
        if (motionPath) void stopMotion().then(ready => { if (ready) show(); }).catch(failure => { if (isCurrent()) reportMotionCloseFailure(failure); }); else show();
    };
    const closeWorkspace = () => {
        const isCurrent = beginMotionAction();
        void stopMotion().then(ready => { if (ready && isCurrent()) controller.setOpen(false); })
            .catch(failure => { if (isCurrent()) reportMotionCloseFailure(failure); });
    };
    const refresh = async () => {
        if (dirty && !await Modal.confirm(t('fileWorkspace.refresh'), t('fileWorkspace.reloadConfirm'))) return;
        await controller.refresh(path, dirty);
    };
    const download = () => {
        if (!document || (isDirectory && !cachedDraft) || Platform.OS !== 'web') return;
        const filename = path.split('/').pop() ?? 'file';
        if (document.media?.downloadUrl) {
            const anchor = globalThis.document.createElement('a');
            anchor.href = document.media.downloadUrl;
            anchor.download = filename;
            anchor.rel = 'noopener noreferrer';
            anchor.click();
            return;
        }
        const url = URL.createObjectURL(document.media?.bytes ? new Blob([document.media.bytes as BlobPart], { type: document.media.mime }) : new Blob([isDirectory ? cachedDraft?.draft ?? '' : document.phase === 'ready' ? document.draft : cachedDraft?.draft ?? ''], { type: 'text/plain;charset=utf-8' }));
        const anchor = globalThis.document.createElement('a'); anchor.href = url; anchor.download = filename; anchor.click(); URL.revokeObjectURL(url);
    };
    return <View testID="file-workspace" pointerEvents={hidden ? 'none' : 'auto'} aria-hidden={hidden || undefined} onLayout={event => setWorkspaceWidth(Math.round(event.nativeEvent.layout.width))} style={{ flex: 1, minWidth: 0, minHeight: 0, display: hidden ? 'none' : undefined, backgroundColor: readingSurface === 'inherited' ? 'transparent' : photoSkin ? (reducedTransparency ? theme.colors.desktopSkin.readingSolid : readingSurface === 'compact' ? theme.colors.desktopSkin.readingCompact : theme.colors.desktopSkin.readingWide) : theme.colors.surface, borderRadius: framed ? 13 : 20, borderWidth: framed ? StyleSheet.hairlineWidth : 0, borderColor: theme.colors.divider, overflow: 'hidden' }} {...(Platform.OS === 'web' && hidden ? { inert: true } : {}) as any} {...({ onKeyDown: (event: any) => { if (hidden || readOnly || historyPath === path) return; if ((event.metaKey || event.ctrlKey) && event.key === 's') { event.preventDefault(); void controller.save(path); } } } as any)}>
        <MotionNavigationGuard enabled={!!motionPath} prepareLeave={() => motionEditor.current?.prepareClose() ?? Promise.resolve(true)} />
        <View style={{flex:1,minHeight:0}} {...(historyPath === path ? {"aria-hidden":true,inert:true} : {}) as any}>
        <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: framed ? 48 : 46, backgroundColor: readingSurface === 'inherited' ? 'transparent' : photoSkin ? 'transparent' : theme.colors.surface, borderBottomWidth: 1, borderColor: theme.colors.divider }}>
            <ScrollView horizontal style={{ flex: 1, minWidth: 0 }} contentContainerStyle={{ alignItems: 'center', paddingHorizontal: 6 }}>
                {snapshot.tabs.map(file => <View key={file} {...(Platform.OS === 'web' ? {
                    tabIndex: 0,
                    onContextMenu: (event: React.MouseEvent<HTMLElement>) => {
                        event.preventDefault(); event.stopPropagation();
                        setTabMenu({ path: file, x: event.clientX, y: event.clientY, trigger: event.currentTarget });
                    },
                    onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => {
                        if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
                        event.preventDefault(); event.stopPropagation();
                        const rect = event.currentTarget.getBoundingClientRect();
                        setTabMenu({ path: file, x: rect.left, y: rect.bottom, trigger: event.currentTarget });
                    },
                } : {}) as any} testID={`workspace-tab:${file}`} style={{ flexDirection: 'row', alignItems: 'center', borderRadius: 7, backgroundColor: file === path ? theme.colors.surfaceSelected : 'transparent' }}>
                    <Button label={(Platform.OS === 'web' && sessionId && /(?:^|\/)mh\.json$/.test(file) && modes[file] !== false && !workspace.readOnly && !snapshot.documents[file]?.readOnly ? motionLabel(file) : file.split('/').pop() ?? file) + (documentDirty(snapshot.documents[file]) ? ' •' : '')} onPress={() => { void controller.open(file); }} selected={file === path} />
                    <Button label={`${t('fileWorkspace.closeTab')}: ${file}`} icon="close-outline" compact disabled={snapshot.documents[file]?.saving} onPress={() => close([file])} />
                </View>)}
            </ScrollView>
            {motionVisible && <Button label={t('fileWorkspace.code')} onPress={showCode} />}
            {!readOnly && /\.(md|markdown|html?)$/i.test(path) && <Button label={t('fileWorkspace.history')} icon="time-outline" compact={workspaceWidth > 0 && workspaceWidth < 400} testID="workspace-history-open" onPress={() => setHistoryPath(path)} />}
            {onToggleFileTree && <Button label={fileTreeExpanded ? t('fileWorkspace.hideFileTree') : t('fileWorkspace.showFileTree')} icon={fileTreeExpanded ? 'chevron-forward-outline' : 'folder-open-outline'} compact testID="workspace-toggle-file-tree" onPress={onToggleFileTree} />}
            <Button label={workspace.maximized ? t('fileWorkspace.restore') : t('fileWorkspace.maximize')} icon={workspace.maximized ? 'contract-outline' : 'expand-outline'} compact onPress={() => workspace.setMaximized(!workspace.maximized)} />
            <Button label={t('fileWorkspace.close')} icon="close-outline" compact onPress={closeWorkspace} />
        </View>
        {!motionVisible && <View style={{ flexDirection: 'row', alignItems: 'center', padding: 8, gap: 4, backgroundColor: readingSurface === 'inherited' ? 'transparent' : photoSkin ? 'transparent' : theme.colors.surface, borderBottomWidth: 1, borderColor: theme.colors.divider, flexWrap: 'wrap' }}>
            <Text numberOfLines={1} selectable style={{ flexGrow: 1, flexShrink: 1, fontSize: 12, color: theme.colors.textSecondary }}>{motionVisible ? motionLabel(path) : path.startsWith(workspace.root + '/') ? path.slice(workspace.root.length + 1).replaceAll('/', ' / ') : path}</Text>
            {previewable && <Button label={t('fileWorkspace.preview')} selected={preview} onPress={() => setModes(value => ({ ...value, [path]: true }))} />}
            {Platform.OS === 'web' && !!sessionId && !readOnly && /(?:^|\/)mh\.json$/.test(path) && <Button label={t('motionWorkbench.open')} icon="film-outline" selected={motionVisible} disabled={dirty || document?.phase !== 'ready'} testID="workspace-open-motion" onPress={() => openMotion(path)} />}
            {!isDirectory && !document?.media && <Button label={t('fileWorkspace.code')} selected={!preview} onPress={showCode} />}
            {!isDirectory && !!sessionId && /\.(md|markdown)$/i.test(path) && <FileAnnotationControls sessionId={sessionId} enabled={preview && !!annotationFile} />}
            <Button label={t('fileWorkspace.refresh')} icon="refresh-outline" compact onPress={() => { void refresh(); }} disabled={document?.saving} />
            <Button label={t('fileWorkspace.mention')} icon="at-outline" compact disabled={document?.phase !== 'ready' || dirty || !document.hash} onPress={() => { if (document?.hash) workspace.setReference({ path, hash: document.hash, ...(quote ? { quote } : {}), ...(currentArtifact ? {artifact:{workspaceId:currentArtifact.artifact.workspaceId,artifactId:currentArtifact.artifact.id,expectedRevision:currentArtifact.workingRevision,...(currentArtifact.readRef.kind === 'version' ? {versionId:currentArtifact.readRef.versionId}: {})}} : {}) }); }} />
            <Button label={t('fileWorkspace.download')} icon="download-outline" compact onPress={download} disabled={(isDirectory || document?.phase !== 'ready') && !cachedDraft} />
            <Button label={document?.saving ? t('fileWorkspace.saving') : t('fileWorkspace.save')} icon="save-outline" testID="workspace-save" onPress={() => { void controller.save(path); }} disabled={readOnly || !dirty || document?.saving || document?.conflict} />
        </View>}
        {!!sessionId && preview && /\.(md|markdown)$/i.test(path) && <FileAnnotationHint sessionId={sessionId} />}
        {workspace.draftCacheError && <Text accessibilityRole="alert" style={{ padding: 10, color: theme.colors.textDestructive }}>{t('fileWorkspace.draftCacheUnavailable')}</Text>}
        {document?.conflict && <View style={{ padding: 10, backgroundColor: theme.colors.surfaceSelected }}><Text accessibilityRole="alert" style={{ color: theme.colors.textDestructive }}>{t('fileWorkspace.conflict')}</Text><Button label={t('fileWorkspace.refresh')} onPress={() => { void refresh(); }} /></View>}
        {document?.error && <Text accessibilityRole="alert" style={{ padding: 12, color: theme.colors.textDestructive }}>{document.error}</Text>}
        {(document?.phase === 'error' || isDirectory || !!document?.media) && cachedDraft && <ScrollView contentContainerStyle={{ padding: 16 }}><Text style={{ color: theme.colors.textSecondary }}>{isDirectory ? t('fileWorkspace.directoryDraftKept') : t('fileWorkspace.cachedDraft')}</Text><Text selectable style={{ color: theme.colors.text }}>{cachedDraft.draft}</Text></ScrollView>}
        {motionPath && <MotionWorkbench ref={motionEditor} sessionId={sessionId} projectPath={motionPath.replace(/\/mh\.json$/, '')} visible={motionVisible && !hidden}
            onProjectTitleChange={title => setMotionTitles(value => value[motionPath] === title ? value : { ...value, [motionPath]: title })}
            onClose={() => { motionOpenSequence.current++; setModes(value => ({ ...value, [motionPath]: false })); setMotionPath(null); }} />}
        <View style={{ flex: 1, minHeight: 0, display: motionVisible ? 'none' : 'flex' }}>
        {!document || document.phase === 'loading' ? <ActivityIndicator style={{ padding: 30 }} color={theme.colors.textSecondary} /> : document.phase === 'ready' && document.directory ?
            <WorkspaceDirectoryPreview path={path} entries={document.directory} onOpen={child => { void workspace.openReference(child); }} onMotionProject={Platform.OS === 'web' && !!sessionId && !workspace.readOnly && !document.readOnly ? () => openMotion(path.replace(/\/$/, '') + '/mh.json') : undefined} /> : document.phase === 'ready' ? <>
            <View testID="workspace-annotation-layout" style={{ flex: 1, minHeight: 0, position: 'relative', flexDirection: 'row' }}>
            <View testID="workspace-reading-pane" style={{ flex: 1, minWidth: 0, minHeight: 0 }}>
            {document.media ? <WorkspaceMediaPreview media={document.media} name={path.split('/').pop() ?? path} onStreamError={document.media.transport === 'tailscale-direct' && workspace.machineId ? () => {
                markMachineTailscaleFallback(workspace.machineId!, undefined, 'Media stream interrupted');
                void controller.refresh(path);
            } : undefined} /> : preview && currentArtifact && !dirty ? <ArtifactPreview sessionId={sessionId} versions={workspace.versions} value={currentArtifact} annotationFile={annotationFile}/> : preview && /\.(html?|svg)$/i.test(path) ? <HtmlFilePreview key={path} sessionId={sessionId} machineId={workspace.machineId} path={path} content={document.draft} root={workspace.root} revision={document.revision} readBytes={workspace.readBytes} /> :
                <ScrollView ref={scrollView} onScroll={event => { scroll.current[path] = event.nativeEvent.contentOffset.y; }} scrollEventThrottle={100} style={{ flex: 1 }} contentContainerStyle={preview ? documentScrollStyle : { padding: 12 }}>
                    <View ref={contentRef} testID={preview ? "workspace-document-body" : undefined} style={preview ? documentBodyStyle : undefined} {...({ onMouseUp: () => {
                        const selected = globalThis.window?.getSelection();
                        if (selected?.anchorNode && contentRef.current?.contains?.(selected.anchorNode)) setQuote(selected.toString().slice(0, 4000));
                    }, onKeyUp: () => {
                        const selected = globalThis.window?.getSelection();
                        if (selected?.anchorNode && contentRef.current?.contains?.(selected.anchorNode)) setQuote(selected.toString().slice(0, 4000));
                    } } as any)}>
                        {preview ? <AnnotatableFile sessionId={sessionId} file={annotationFile}><MarkdownView markdown={document.draft} typography="document" readOnly fileLinks={!readOnly} sessionId={sessionId} annotationTargets={!!sessionId} /></AnnotatableFile> : <LazyCodeEditor location={locationRequest?.path === path ? locationRequest : undefined} onRevealLine={y => scrollView.current?.scrollTo({ y, animated: false })} readOnly={readOnly} value={document.draft} onChange={value => controller.edit(path, value)} language={language(path)} darkMode={theme.dark} />}
                    </View>
                </ScrollView>}
            </View>
            {!!sessionId && /\.(md|markdown)$/i.test(path) && <FileAnnotationPanel sessionId={sessionId} compact={workspaceWidth < 900} showPreview={file => setModes(value => ({ ...value, [file]: true }))} />}
            </View>
            <Text style={{ fontSize: 11, padding: 7, color: theme.colors.textSecondary, borderTopWidth: 1, borderColor: theme.colors.divider }}>
                {document.saving ? t('fileWorkspace.saving') : dirty ? t('fileWorkspace.dirty') : t('fileWorkspace.saved')}
                {document.media?.transport === 'tailscale-direct' ? ` · ${t('machine.tailscaleDirectBadge')}` : ''}
            </Text>
        </> : null}
        </View>
        </View>
        <FileTabContextMenu anchor={tabMenu} tabs={snapshot.tabs} saving={snapshot.tabs.filter(file => snapshot.documents[file]?.saving)} onClose={dismissTabMenu} onAction={close} />
        {historyPath === path && <VersionHistoryPanel key={path} path={path} sessionId={sessionId} onClose={() => {closeHistory(); queueMicrotask(() => globalThis.document?.querySelector<HTMLElement>('[data-testid="workspace-history-open"]')?.focus());}}/>}
    </View>;
}

export function FileWorkspaceResizeHandle({ width, maximumWidth, onWidthChange }: { width: number; maximumWidth: number; onWidthChange?: (width: number) => void }) {
    const workspace = useFileWorkspace();
    const { theme } = useUnistyles();
    const start = React.useRef<{ x: number; width: number; pointerId: number } | null>(null);
    const [hovered, setHovered] = React.useState(false);
    const [focused, setFocused] = React.useState(false);
    const [dragging, setDragging] = React.useState(false);
    if (!workspace || Platform.OS !== 'web') return null;
    const resize = (value: number) => (onWidthChange ?? workspace.setChatWidth)(Math.max(workspaceChatMinWidth, Math.min(maximumWidth, value)));
    return React.createElement('div', {
        role: 'separator', tabIndex: 0, 'aria-label': t('fileWorkspace.resize'), 'aria-orientation': 'vertical',
        'aria-valuemin': workspaceChatMinWidth, 'aria-valuemax': maximumWidth, 'aria-valuenow': width,
        onPointerEnter: () => setHovered(true),
        onPointerLeave: () => setHovered(false),
        onFocus: () => setFocused(true),
        onBlur: () => setFocused(false),
        onPointerDown: (event: React.PointerEvent<HTMLDivElement>) => {
            event.preventDefault();
            const renderedWidth = event.currentTarget.previousElementSibling?.getBoundingClientRect().width ?? width;
            start.current = { x: event.clientX, width: renderedWidth, pointerId: event.pointerId };
            event.currentTarget.setPointerCapture(event.pointerId);
            setDragging(true);
        },
        onPointerMove: (event: React.PointerEvent<HTMLDivElement>) => {
            const active = start.current;
            if (active?.pointerId === event.pointerId) resize(active.width + event.clientX - active.x);
        },
        onPointerUp: () => { start.current = null; setDragging(false); },
        onPointerCancel: () => { start.current = null; setDragging(false); },
        onLostPointerCapture: () => { start.current = null; setDragging(false); },
        onKeyDown: (event: React.KeyboardEvent<HTMLDivElement>) => {
            if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
                event.preventDefault();
                resize(event.key === 'Home' ? workspaceChatMinWidth : event.key === 'End' ? maximumWidth : width + (event.key === 'ArrowLeft' ? -16 : 16));
            }
        },
        style: { flexShrink: 0, width: workspaceResizeWidth, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'col-resize', touchAction: 'none', outline: 'none' },
    }, React.createElement('div', {
        'aria-hidden': true,
        style: { width: 2, height: 32, borderRadius: 1, pointerEvents: 'none', background: focused || dragging ? theme.colors.textLink : theme.colors.divider, opacity: hovered || focused || dragging ? 1 : 0 },
    }));
}
