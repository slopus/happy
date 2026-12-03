import * as React from 'react';
import { ActivityIndicator, Pressable, ScrollView, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useUnistyles } from 'react-native-unistyles';
import { Text } from '@/components/StyledText';
import { WorkspaceButton as Button } from '@/components/fileWorkspace/WorkspaceButton';
import { getCurrentLanguage } from '@/text';
import { accountRuntimeCurrent } from '@/auth/accountRuntime';
import { getProjectLibraryRevision, projectLibraryOwner, readLibraryItems, subscribeProjectLibrary } from '@/sync/projectLibrary';
import { loadGoalAssociationCatalog } from '@/sync/sessionAssociations.web';
import { AssociationPickerFrame } from './AssociationPickerFrame.web';
import { goalAssociationAncestors, goalAssociationAvailable, goalAssociationKey, sameGoalAssociation } from './model';
import type { GoalAssociationCatalogInput, GoalAssociationCatalogPage, GoalAssociationPickerProps, GoalAssociationSelection } from './types';

const copy = (zh: string, en: string) => getCurrentLanguage().startsWith('zh') ? zh : en;
const kindLabel = (target: GoalAssociationSelection) => target.kind === 'project' ? copy('项目', 'Project') : target.kind === 'feature' ? copy('功能', 'Feature') : copy('任务', 'Task');
type Page = GoalAssociationCatalogPage & { input: GoalAssociationCatalogInput };
const ROOT = 'root';

export function GoalAssociationPicker(props: GoalAssociationPickerProps) {
    const { theme } = useUnistyles();
    const libraryRevision = React.useSyncExternalStore(subscribeProjectLibrary, getProjectLibraryRevision, getProjectLibraryRevision);
    const owner = JSON.stringify([projectLibraryOwner(), props.machineId, props.ownerKey]);
    const ownerRef = React.useRef(owner); ownerRef.current = owner;
    const visibleRef = React.useRef(props.visible); visibleRef.current = props.visible;
    const generation = React.useRef(0), saving = React.useRef(false);
    const [pages, setPages] = React.useState<Record<string, Page>>({});
    const pagesRef = React.useRef(pages); pagesRef.current = pages;
    const [expanded, setExpanded] = React.useState<Set<string>>(new Set());
    const [loading, setLoading] = React.useState<Set<string>>(new Set());
    const [error, setError] = React.useState('');
    const [pending, setPending] = React.useState(false);
    const [query, setQuery] = React.useState('');
    const [search, setSearch] = React.useState('');
    const [selected, setSelected] = React.useState<GoalAssociationSelection | null>(props.selection ?? null);
    const loader = React.useRef(props.loadCatalog); loader.current = props.loadCatalog;
    const current = (token: number, scope: string) => token === generation.current && scope === ownerRef.current && visibleRef.current && accountRuntimeCurrent();
    const load = async (key: string, input: GoalAssociationCatalogInput, append = false) => {
        const token = generation.current, scope = ownerRef.current;
        setLoading(value => new Set(value).add(key)); setError('');
        try {
            const page = await (loader.current ? loader.current(input) : loadGoalAssociationCatalog(props.machineId, input));
            if (!current(token, scope)) return;
            if (input.cursor && page.nextCursor === input.cursor) throw new Error(copy('列表分页未推进，请刷新后重试。', 'The list cursor did not advance. Refresh and try again.'));
            if (append && pagesRef.current[key] && pagesRef.current[key].revision !== page.revision) {
                throw new Error(copy('项目列表已变化，请刷新后重试。', 'The project list changed. Refresh and try again.'));
            }
            setPages(before => {
                const previous = before[key];
                const rows = append && previous ? [...previous.items, ...page.items] : page.items;
                return { ...before, [key]: { ...page, input: { ...input, cursor: undefined }, items: [...new Map(rows.map(item => [goalAssociationKey(item), item])).values()] } };
            });
        } catch (failure) { if (current(token, scope)) setError(failure instanceof Error ? failure.message : String(failure)); }
        finally { if (current(token, scope)) setLoading(value => { const next = new Set(value); next.delete(key); return next; }); }
    };
    React.useEffect(() => {
        generation.current++; saving.current = false; setPages({}); setExpanded(new Set()); setLoading(new Set()); setError('');
        setPending(false); setQuery(''); setSearch(''); setSelected(props.selection ?? null);
        if (props.visible) void load(ROOT, { limit: 50 });
        return () => { generation.current++; };
    }, [props.visible, owner]);
    const entries = React.useMemo(() => readLibraryItems(props.machineId), [props.machineId, owner, libraryRevision]);
    const allowed = (target: GoalAssociationSelection) => goalAssociationAvailable(target, entries);
    const toggle = (target: GoalAssociationSelection) => {
        const key = goalAssociationKey(target);
        if (expanded.has(key)) { setExpanded(value => { const next = new Set(value); next.delete(key); return next; }); return; }
        setExpanded(value => new Set(value).add(key));
        if (!pages[key] && !loading.has(key)) void load(key, target.kind === 'project' ? { projectPath: target.projectPath, limit: 50 } : { featurePath: target.featurePath, limit: 50 });
    };
    const runSearch = () => {
        if (pending) return;
        generation.current++; setLoading(new Set()); setError('');
        const next = query.trim(); setSearch(next);
        if (next) void load('search', { query: next, limit: 50 });
        else if (!pages[ROOT]) void load(ROOT, { limit: 50 });
    };
    const refresh = () => {
        generation.current++; setPages({}); setExpanded(new Set()); setLoading(new Set());
        void load(search ? 'search' : ROOT, { ...(search ? { query: search } : {}), limit: 50 });
    };
    const confirm = async () => {
        if (!selected || saving.current || !allowed(selected) || !accountRuntimeCurrent()) return;
        const token = generation.current, scope = ownerRef.current;
        saving.current = true; setPending(true); setError('');
        try { await props.onSelect(selected); if (current(token, scope)) props.onClose(); }
        catch (failure) { if (current(token, scope)) setError(failure instanceof Error ? failure.message : String(failure)); }
        finally { if (current(token, scope)) { saving.current = false; setPending(false); } }
    };
    const renderPage = (key: string, depth = 0): React.ReactNode => {
        const page = pages[key];
        return <React.Fragment key={key}>
            {page?.items.filter(allowed).map(target => {
                const id = goalAssociationKey(target), active = sameGoalAssociation(selected, target), children = expanded.has(id);
                return <React.Fragment key={id}>
                    <View style={{ minHeight: 54, flexDirection: 'row', alignItems: 'center', gap: 5, paddingLeft: 10 + depth * 20, paddingRight: 10, borderBottomWidth: 1,
                        borderBottomColor: theme.colors.divider, backgroundColor: active ? theme.colors.surfaceSelected : theme.colors.surface }} testID={`goal-association-row-${id}`}>
                        {target.kind !== 'task' && !search ? <Pressable onPress={() => toggle(target)} disabled={pending} accessibilityRole="button"
                            accessibilityLabel={`${children ? copy('收起', 'Collapse') : copy('展开', 'Expand')} ${target.title}`} accessibilityState={{ expanded: children }} testID={`goal-association-expand-${id}`}
                            style={({ pressed }) => ({ width: 28, height: 34, alignItems: 'center', justifyContent: 'center', borderRadius: 6, backgroundColor: pressed ? theme.colors.surfacePressed : 'transparent' })}>
                            <Ionicons name={children ? 'chevron-down' : 'chevron-forward'} size={15} color={theme.colors.textSecondary} />
                        </Pressable> : <View style={{ width: 28 }} />}
                        <View style={{ flex: 1, minWidth: 0, paddingVertical: 8 }}>
                            <Text numberOfLines={2} style={{ color: theme.colors.text, fontSize: 13 }}>{target.title}</Text>
                            <Text numberOfLines={2} style={{ color: theme.colors.textSecondary, fontSize: 10, marginTop: 3 }}>{kindLabel(target)} · {goalAssociationAncestors(target)}</Text>
                        </View>
                        <Button label={active ? copy('已选', 'Selected') : copy('选择', 'Select')} selected={active} disabled={pending} onPress={() => setSelected(target)} testID={`goal-association-select-${id}`} />
                    </View>
                    {children && !search && renderPage(id, depth + 1)}
                </React.Fragment>;
            })}
            {loading.has(key) && <View style={{ padding: 15, alignItems: 'center' }}><ActivityIndicator size="small" color={theme.colors.textSecondary} /></View>}
            {page?.nextCursor && <View style={{ alignItems: 'flex-start', padding: 8, paddingLeft: 16 + depth * 20 }}><Button disabled={pending || loading.has(key)}
                label={copy('加载更多', 'Load more')} onPress={() => void load(key, { ...page.input, cursor: page.nextCursor }, true)} testID={`goal-association-more-${key}`} /></View>}
            {page && !loading.has(key) && !page.items.some(allowed) && <Text style={{ color: theme.colors.textSecondary, fontSize: 12, padding: 16, paddingLeft: 16 + depth * 20 }}>
                {search ? copy('没有匹配的项目、功能或任务。', 'No matching project, feature or task.') : copy('这里暂时没有可关联的内容。', 'No available items here.')}</Text>}
        </React.Fragment>;
    };
    const warnings = [...new Set(Object.values(pages).flatMap(page => page.warnings))];
    return <AssociationPickerFrame visible={props.visible} title={props.selection ? copy('编辑 Goal First 关联', 'Edit Goal First association') : copy('关联 Goal First', 'Associate Goal First')}
        pending={pending} onClose={props.onClose} testID="goal-association-picker">
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12 }}>
            <TextInput value={query} onChangeText={setQuery} onSubmitEditing={runSearch} editable={!pending} accessibilityLabel={copy('搜索全部项目、功能或 GFT 任务', 'Search all projects, features or GFT tasks')}
                placeholder={copy('搜索全部项目、功能或 GFT…', 'Search projects, features or GFT…')} placeholderTextColor={theme.colors.textSecondary}
                testID="goal-association-search" style={{ flex: 1, minWidth: 0, color: theme.colors.text, backgroundColor: theme.colors.surface, borderWidth: 1, borderColor: theme.colors.divider, borderRadius: 7, padding: 10, fontSize: 13 }} />
            <Button label={copy('搜索', 'Search')} icon="search" disabled={pending} onPress={runSearch} testID="goal-association-run-search" />
            <Button label={copy('刷新', 'Refresh')} icon="refresh" disabled={pending || loading.size > 0} onPress={refresh} testID="goal-association-refresh" />
        </View>
        <Text style={{ color: theme.colors.textSecondary, fontSize: 11, paddingHorizontal: 16, paddingBottom: 9 }}>{search ? copy('搜索全部层级 · 结果显示完整归属', 'All levels · results include their ancestor path') : copy('全部项目 · 展开查看功能和任务，每一级均可直接选择', 'All projects · expand features and tasks, or select any level')}</Text>
        {error ? <Text accessibilityRole="alert" style={{ color: theme.colors.warning, fontSize: 12, paddingHorizontal: 16, paddingBottom: 10 }}>{error}</Text> : null}
        {warnings.length ? <Text style={{ color: theme.colors.textSecondary, fontSize: 11, paddingHorizontal: 16, paddingBottom: 8 }}>{warnings.join('\n')}</Text> : null}
        <ScrollView style={{ maxHeight: 410, minHeight: 130 }} keyboardShouldPersistTaps="handled">{renderPage(search ? 'search' : ROOT)}</ScrollView>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, borderTopWidth: 1, borderTopColor: theme.colors.divider }}>
            <View style={{ flex: 1, minWidth: 0 }}><Text numberOfLines={1} style={{ color: theme.colors.text, fontSize: 12 }}>{selected ? `${kindLabel(selected)} · ${selected.title}` : copy('请选择关联范围', 'Choose an association')}</Text>
                <Text numberOfLines={2} style={{ color: theme.colors.textSecondary, fontSize: 10, marginTop: 3 }}>{selected ? goalAssociationAncestors(selected) : copy('选择后不会发送消息或切换工作目录', 'Selecting does not send a message or change the workspace')}</Text></View>
            <Button label={copy('取消', 'Cancel')} disabled={pending} onPress={props.onClose} />
            <Button label={pending ? copy('保存中…', 'Saving…') : copy('确认关联', 'Confirm association')} disabled={!selected || !allowed(selected) || pending} onPress={() => void confirm()} testID="goal-association-confirm" />
        </View>
    </AssociationPickerFrame>;
}
