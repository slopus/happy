import { useWebPopoverDismiss } from '@/hooks/useWebPopoverDismiss';
import * as React from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import { storage, useSocketStatus } from '@/sync/storage';
import { getFirstSubmissionScope, subscribeFirstSubmissionScope } from '@/sync/firstSubmissionScope';
import { usePlugins } from '@/hooks/usePlugins';
import { getSessionName } from '@/utils/sessionUtils';
import { resolvePluginText } from './plugins/pluginText';
import { searchFiles, type FileItem } from '@/sync/suggestionFile';
import { getCurrentLanguage, t } from '@/text';
import type { KeyPressEvent } from './MultiTextInput';
import type { DelegationRole } from '@slopus/happy-wire';
import { CodingAgentIcon } from './codingAgents/CodingAgentIcon';
import { roleContextItems } from './delegation/roleContextItems';
import { contextPlugins, contextSessions, contextSites, filterContextItems, type ContextItem } from './autocomplete/contextItems';

export type ComposerContextPickerHandle = { handleKey: (event: KeyPressEvent) => boolean };
type Props = {
    query: string;
    ownerRef?: React.RefObject<View | null>;
    sessionId?: string;
    canManageRoles?: boolean;
    canAssociateMotionProject?: boolean;
    associationSection?: React.ReactNode;
    stewardSection?: React.ReactNode;
    onSelect: (item: ContextItem) => void;
    onPickFiles?: () => void;
    onClose: (restoreFocus?: boolean) => void;
};
const GROUP_HEADING_HEIGHT = 26;
const groups = ['files', 'agents', 'plugins', 'sites', 'sessions'] as const;
export const ComposerContextPicker = React.forwardRef<ComposerContextPickerHandle, Props>(function ComposerContextPicker(props, ref) {
    const { theme } = useUnistyles();
    const rowHeight = Platform.OS === 'web' ? 34 : 44;
    const [selected, setSelected] = React.useState(0);
    const [files, setFiles] = React.useState<FileItem[]>([]);
    const [filesLoading, setFilesLoading] = React.useState(false);
    const { plugins, loading: pluginsLoading, status: pluginsStatus, refresh } = usePlugins();
    const sessions = storage(s => s.sessions);
    const histories = storage(s => s.sessionMessages);
    const parent = sessions[props.sessionId ?? ''];
    const machineId = parent?.metadata?.machineId;
    const canDelegate = parent?.metadata?.capabilities?.delegation === 1;
    const canRouteDefaults = parent?.metadata?.capabilities?.delegationRoutes === 1;
    const machines = storage(s => s.machines);
    const machineRoles = !!machineId && machines?.[machineId]?.metadata?.delegationRoles === 1;
    const machineActive = !!machineId && machines?.[machineId]?.active === true;
    const connectionReady = useSocketStatus().status === 'connected';
    const account = React.useSyncExternalStore(subscribeFirstSubmissionScope, getFirstSubmissionScope, getFirstSubmissionScope);
    const scope = React.useMemo(() => ({ account, sessionId: props.sessionId, machineId, canDelegate, canRouteDefaults, machineRoles, machineActive, connectionReady }),
        [account, props.sessionId, machineId, canDelegate, canRouteDefaults, machineRoles, machineActive, connectionReady]);
    const currentScope = React.useRef(scope);
    currentScope.current = scope;
    const [roles, setRoles] = React.useState<DelegationRole[]>([]);
    const [rolesScope, setRolesScope] = React.useState<typeof scope | null>(null);
    const [rolesLoading, setRolesLoading] = React.useState(false);
    const [rolesError, setRolesError] = React.useState(false);
    const [rolesReload, reloadRoles] = React.useReducer(value => value + 1, 0);
    // Query once when the menu opens or the user retries. Metadata updates do
    // not cause another RPC, avoiding a publish -> request -> publish loop.
    React.useEffect(() => {
        let active = true;
        const isCurrent = () => active && currentScope.current === scope && getFirstSubmissionScope() === account;
        setRoles([]); setRolesError(false);
        if (!account || !connectionReady || !machineActive || !props.sessionId || !machineId || !canDelegate) { setRolesLoading(false); return; }
        setRolesLoading(true);
        void import('@/sync/apiDelegation').then(api => !isCurrent() ? undefined : machineRoles
            ? api.listMachineDelegationRoles(machineId)
            : api.listDelegationRoles(props.sessionId!))
            .then(next => { if (next && isCurrent()) { setRoles(next); setRolesScope(scope); } })
            .catch(() => { if (isCurrent()) setRolesError(true); })
            .finally(() => { if (isCurrent()) setRolesLoading(false); });
        return () => { active = false; };
    }, [props.sessionId, machineId, canDelegate, rolesReload, scope]);
    const scrollRef = React.useRef<ScrollView>(null);
    const rootRef = React.useRef<View>(null);
    const rowOffsets = React.useRef(new Map<string, number>());
    const [associationHeight, setAssociationHeight] = React.useState(0);
    const [stewardHeight, setStewardHeight] = React.useState(0);
    const keyboardSelection = React.useRef(false);
    React.useEffect(() => {
        if (pluginsStatus === 'idle') void refresh().catch(() => undefined);
    }, [pluginsStatus, refresh]);
    React.useEffect(() => {
        let active = true;
        setFiles([]);
        if (!props.sessionId || !props.query.trim()) { setFilesLoading(false); return; }
        setFilesLoading(true);
        void searchFiles(props.sessionId, props.query, { limit: 20 }).then(result => {
            if (active) setFiles(result);
        }).finally(() => { if (active) setFilesLoading(false); }).catch(() => undefined);
        return () => { active = false; };
    }, [props.sessionId, props.query]);
    const pluginItems = React.useMemo(() => contextPlugins(plugins, resolvePluginText), [plugins]);
    const siteItems = React.useMemo(() => contextSites(histories), [histories]);
    const sessionItems = React.useMemo(() => contextSessions(sessions, props.sessionId, getSessionName), [sessions, props.sessionId]);
    const roleItems = React.useMemo(() => roleContextItems(rolesScope === scope
        ? canRouteDefaults ? roles : roles.filter(role => !!role.model)
        : []), [roles, rolesScope, scope, canRouteDefaults]);
    const items = React.useMemo(() => {
        const all: ContextItem[] = [];
        if (props.onPickFiles) all.push({ id: 'upload', category: 'files', title: t('composerContext.files'), detail: t('composerContext.uploadHint'), text: '', icon: 'attach-outline', action: 'upload' });
        if (Platform.OS === 'web' && props.sessionId && props.canAssociateMotionProject) all.push({ id: 'associate-motion-project', category: 'files', title: getCurrentLanguage().startsWith('zh') ? '关联影片工程' : 'Associate film project', detail: '', text: '', icon: 'film-outline', action: 'associate-motion-project' });
        all.push(...files.map(file => ({ id: `file:${file.fullPath}`, category: 'files' as const, title: file.fileName, detail: file.filePath, text: `@${file.fullPath}`, icon: file.fileType === 'folder' ? 'folder-outline' as const : 'document-text-outline' as const })));
        // Keep management reachable even for accounts with many saved roles.
        all.push(...filterContextItems(roleItems, 'agents', props.query).slice(0, props.query.trim() ? 20 : 8));
        if (props.canManageRoles) all.push({ id: 'manage-agent-roles', category: 'agents', title: t('delegation.manageRoles'), detail: '', text: '', icon: 'settings-outline', action: 'manage-roles' });
        all.push(...pluginItems, ...siteItems);
        if (Platform.OS === 'android' && !props.query.trim()) {
            // Reserve room for ten recent conversations; compactness is a
            // viewport constraint, not a two-conversation data limit.
            const recommendedSessions = sessionItems.slice(0, 10);
            return [...all.slice(0, 30 - recommendedSessions.length), ...recommendedSessions];
        }
        all.push(...sessionItems);
        return filterContextItems(all, 'all', props.query).slice(0, props.query.trim() ? 60 : 30);
    }, [files, roleItems, pluginItems, siteItems, sessionItems, props.onPickFiles, props.canManageRoles, props.canAssociateMotionProject, props.sessionId, props.query]);
    const previewHeight = Platform.OS === 'android' && !props.query.trim()
        ? groups.reduce((height, group) => {
            const count = items.filter(item => item.category === group).length;
            return count ? height + GROUP_HEADING_HEIGHT + (group === 'sessions' ? Math.min(2, count) : count) * rowHeight : height;
        }, 0)
        : 388;
    const resultsMaxHeight = previewHeight > 0 ? Math.min(388, previewHeight) : 388;
    React.useEffect(() => { keyboardSelection.current = false; setSelected(0); }, [props.query]);
    const safeSelected = Math.min(selected, Math.max(0, items.length - 1));
    // Hover only changes the highlight. Scroll-to-selection is exclusively a
    // keyboard action, and only when the row is outside the visible window.
    React.useLayoutEffect(() => {
        if (!keyboardSelection.current) return;
        keyboardSelection.current = false;
        const top = rowOffsets.current.get(items[safeSelected]?.id);
        if (top === undefined) return;
        const view = scrollRef.current as unknown as { getScrollableNode?: () => HTMLElement; scrollTo?: (p: { y: number; animated: boolean }) => void };
        const node = view?.getScrollableNode?.();
        if (node) {
            if (top < node.scrollTop) node.scrollTop = top;
            else if (top + rowHeight > node.scrollTop + node.clientHeight) node.scrollTop = top + rowHeight - node.clientHeight;
        } else view?.scrollTo?.({ y: top, animated: false });
    }, [safeSelected, items, rowHeight]);
    const select = React.useCallback((index: number) => {
        const item = items[index];
        if (!item) return;
        if (item.provider && (rolesScope !== scope || currentScope.current !== scope || getFirstSubmissionScope() !== account)) return;
        props.onSelect(item);
        if (item.action === 'upload') props.onPickFiles?.();
    }, [items, props.onSelect, props.onPickFiles, rolesScope, scope, account]);
    const handleKey = React.useCallback((event: KeyPressEvent) => {
        if (event.key === 'Escape') { props.onClose(); return true; }
        // The + menu includes independent edit/remove controls. Tab enters its
        // native focus order rather than selecting an unrelated autocomplete row.
        if (event.key === 'Tab' && (props.associationSection || props.stewardSection) && Platform.OS === 'web') {
            const root = rootRef.current as unknown as HTMLElement | null;
            const controls = root?.querySelectorAll<HTMLElement>('button:not(:disabled), [role="button"]:not([aria-disabled="true"]), [tabindex="0"]');
            const target = event.shiftKey ? controls?.[controls.length - 1] : controls?.[0];
            if (target) { target.focus(); return true; }
            return false;
        }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            keyboardSelection.current = true;
            setSelected((safeSelected + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % (items.length || 1)); return true;
        }
        if (event.key === 'Enter' || (event.key === 'Tab' && !event.shiftKey)) { if (items.length) select(safeSelected); return true; }
        return false;
    }, [items.length, safeSelected, select, props.onClose, props.associationSection, props.stewardSection]);
    React.useImperativeHandle(ref, () => ({ handleKey }), [handleKey]);
    useWebPopoverDismiss({
        enabled: true,
        onDismiss: () => props.onClose(false),
        isInside: target => {
            const node = rootRef.current as unknown as HTMLElement | null;
            const owner = props.ownerRef?.current as unknown as HTMLElement | null;
            return !!node?.contains(target) || !!owner?.contains(target);
        },
    });
    React.useEffect(() => {
        if (Platform.OS !== 'web' || typeof document === 'undefined') return;
        // The Add button and portalled menu can own focus, so Escape cannot
        // depend solely on the textarea's key handler. Keep other overlays' keys.
        const escape = (event: KeyboardEvent) => {
            if (event.defaultPrevented || event.isComposing || !(event.target instanceof Node)) return;
            const root = rootRef.current as unknown as HTMLElement | null;
            const owner = props.ownerRef?.current as unknown as HTMLElement | null;
            if (!root?.contains(event.target) && !owner?.contains(event.target)) return;
            // Keyboard users can open + while its trigger retains focus.
            // Enter the portalled menu directly, rather than tabbing through
            // the remaining composer controls before reaching its actions.
            if (event.key === 'Tab' && (props.associationSection || props.stewardSection) && !root?.contains(event.target)) {
                if (handleKey({ key: 'Tab', shiftKey: event.shiftKey } as KeyPressEvent)) {
                    event.preventDefault(); event.stopPropagation();
                }
                return;
            }
            if (event.key !== 'Escape') return;
            event.preventDefault(); event.stopPropagation(); props.onClose();
        };
        document.addEventListener('keydown', escape, true);
        return () => document.removeEventListener('keydown', escape, true);
    }, [props.ownerRef, props.onClose, props.associationSection, props.stewardSection, handleKey]);
    let offset = (props.stewardSection ? stewardHeight : 0) + (props.associationSection ? associationHeight : 0);
    rowOffsets.current.clear();
    return <View ref={rootRef} style={styles.container} testID="composer-context-picker">
        <ScrollView ref={scrollRef} style={[styles.results, { maxHeight: resultsMaxHeight }]} keyboardShouldPersistTaps="handled" nestedScrollEnabled testID="composer-context-results" showsVerticalScrollIndicator>
            {props.stewardSection && <View onLayout={event => setStewardHeight(event.nativeEvent.layout.height)}>{props.stewardSection}</View>}
            {props.associationSection && <View onLayout={event => setAssociationHeight(event.nativeEvent.layout.height)}>{props.associationSection}</View>}
            {groups.map(group => {
                const rows = items.filter(item => item.category === group);
                if (!rows.length) return null;
                offset += GROUP_HEADING_HEIGHT;
                return <View key={group}>
                    <Text style={styles.heading} testID={`composer-context-group-${group}`}>{t(group === 'files' ? 'composerContext.addGroup' : group === 'agents' ? 'delegation.addGroup' : group === 'sessions' ? 'composerContext.conversationsGroup' : `composerContext.${group}`)}</Text>
                    {rows.map(item => {
                        const index = items.indexOf(item);
                        rowOffsets.current.set(item.id, offset); offset += rowHeight;
                        return <Pressable key={item.id} accessibilityRole="button" accessibilityLabel={`${item.title}, ${item.detail}`} accessibilityState={{ selected: safeSelected === index }} testID={`composer-context-item-${item.id}`}
                            onHoverIn={() => { keyboardSelection.current = false; setSelected(index); }} onPress={() => select(index)}
                            style={({ pressed }) => [styles.row, { height: rowHeight, backgroundColor: pressed ? theme.colors.surfacePressed : safeSelected === index ? theme.colors.surfaceSelected : theme.colors.surface }]}>
                            {item.provider ? <CodingAgentIcon agent={item.provider} size={16} /> : <Ionicons name={item.icon} size={16} color={theme.colors.textSecondary} />}
                            <Text numberOfLines={1} style={styles.itemTitle}>{item.title}</Text>
                            {!!item.detail && <Text numberOfLines={1} style={styles.detail}>{item.detail}</Text>}
                        </Pressable>;
                    })}
                </View>;
            })}
            {rolesLoading && <View style={styles.empty}><ActivityIndicator size="small" color={theme.colors.textSecondary} /><Text style={styles.emptyText}>{t('composerContext.loading')}</Text></View>}
            {rolesError && <Pressable accessibilityRole="button" testID="composer-roles-retry" style={styles.empty} onPress={reloadRoles}><Text style={styles.emptyText}>{t('delegation.roleLoadFailed')}</Text></Pressable>}
            {(filesLoading || pluginsLoading) && <View style={styles.empty}><ActivityIndicator size="small" color={theme.colors.textSecondary} /><Text style={styles.emptyText}>{t('composerContext.loading')}</Text></View>}
            {pluginsStatus === 'error' && <Pressable style={styles.empty} onPress={() => { void refresh().catch(() => undefined); }}><Text style={styles.emptyText}>{t('composerContext.unavailable')} · {t('composerContext.retry')}</Text></Pressable>}
            {!items.length && !filesLoading && !pluginsLoading && <Text style={styles.emptyText}>{t('composerContext.empty')}</Text>}
        </ScrollView>
    </View>;
});
const styles = StyleSheet.create(theme => ({
    container: { flexShrink: 1, width: '100%', borderRadius: 14, borderWidth: 1, borderColor: theme.colors.divider, backgroundColor: theme.colors.surface, padding: 6, overflow: 'hidden', shadowColor: theme.colors.shadow.color, shadowOffset: { width: 0, height: 4 }, shadowOpacity: theme.colors.shadow.opacity, shadowRadius: 16, elevation: 8 },
    results: { flexShrink: 1, ...(Platform.OS === 'web' ? { scrollbarWidth: 'thin' as const } : {}) },
    heading: { height: GROUP_HEADING_HEIGHT, paddingHorizontal: 8, paddingTop: 5, fontSize: 12, color: theme.colors.textSecondary, fontWeight: '600' },
    row: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 8, borderRadius: 7 },
    itemTitle: { fontSize: 13, color: theme.colors.text, flexShrink: 1, maxWidth: '70%' },
    detail: { fontSize: 11, color: theme.colors.textSecondary, flexShrink: 1, marginLeft: 'auto', maxWidth: '44%' },
    empty: { alignItems: 'center', justifyContent: 'center', gap: 8, flexDirection: 'row', padding: 10 },
    emptyText: { color: theme.colors.textSecondary, fontSize: 12, padding: 10, lineHeight: 18 },
}));
