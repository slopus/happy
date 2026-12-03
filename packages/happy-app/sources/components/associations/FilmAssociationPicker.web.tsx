import * as React from 'react';
import { ActivityIndicator, ScrollView, TextInput, View } from 'react-native';
import { useUnistyles } from 'react-native-unistyles';
import { accountRuntimeCurrent } from '@/auth/accountRuntime';
import { projectLibraryOwner } from '@/sync/projectLibrary';
import { Text } from '@/components/StyledText';
import { WorkspaceButton as Button } from '@/components/fileWorkspace/WorkspaceButton';
import { getCurrentLanguage } from '@/text';
import { AssociationPickerFrame } from './AssociationPickerFrame.web';
import type { FilmAssociationPickerProps, FilmAssociationSelection } from './types';

const copy = (zh: string, en: string) => getCurrentLanguage().startsWith('zh') ? zh : en;
export function FilmAssociationPicker(props: FilmAssociationPickerProps) {
    const { theme } = useUnistyles();
    const scope = JSON.stringify([projectLibraryOwner(), props.machineId, props.ownerKey, props.editingProjectId]);
    const scopeRef = React.useRef(scope); scopeRef.current = scope;
    const visible = React.useRef(props.visible); visible.current = props.visible;
    const generation = React.useRef(0), saving = React.useRef(false);
    const [projects, setProjects] = React.useState<FilmAssociationSelection[]>([]);
    const [query, setQuery] = React.useState(''), [projectPath, setProjectPath] = React.useState('');
    const [selected, setSelected] = React.useState<FilmAssociationSelection | null>(null);
    const [loading, setLoading] = React.useState(false), [pending, setPending] = React.useState(false), [truncated, setTruncated] = React.useState(false);
    const [error, setError] = React.useState('');
    const [warnings, setWarnings] = React.useState<string[]>([]);
    const callbacks = React.useRef(props); callbacks.current = props;
    const current = (token: number, owner: string) => generation.current === token && scopeRef.current === owner && visible.current && accountRuntimeCurrent();
    const duplicate = (project: FilmAssociationSelection) => (props.links ?? []).some(link => link.projectId === project.projectId && link.projectId !== props.editingProjectId);
    const load = async () => {
        const token = generation.current, owner = scopeRef.current;
        setLoading(true); setError('');
        try {
            const result = await callbacks.current.loadProjects();
            if (!current(token, owner)) return;
            setProjects([...new Map(result.projects.map(project => [project.projectId, project])).values()]); setTruncated(result.truncated === true); setWarnings(result.warnings ?? []);
        } catch (failure) { if (current(token, owner)) setError(failure instanceof Error ? failure.message : String(failure)); }
        finally { if (current(token, owner)) setLoading(false); }
    };
    React.useEffect(() => {
        generation.current++; saving.current = false; setProjects([]); setQuery(''); setProjectPath(''); setSelected(null); setError(''); setWarnings([]); setPending(false); setLoading(false); setTruncated(false);
        if (props.visible) { setSelected((props.links ?? []).find(link => link.projectId === props.editingProjectId) ?? null); void load(); }
        return () => { generation.current++; };
    }, [props.visible, scope]);
    const inspectPath = async () => {
        if (!projectPath.trim() || saving.current) return;
        const token = generation.current, owner = scopeRef.current;
        saving.current = true; setPending(true); setError('');
        try {
            const verified = await callbacks.current.inspectProject(projectPath.trim());
            if (!current(token, owner)) return;
            if (duplicate(verified)) throw new Error(copy('该影片已关联，请选择其他影片。', 'This film is already associated. Choose another film.'));
            setProjects(before => [...before.filter(project => project.projectId !== verified.projectId), verified]); setSelected(verified);
        } catch (failure) { if (current(token, owner)) setError(failure instanceof Error ? failure.message : String(failure)); }
        finally { if (current(token, owner)) { saving.current = false; setPending(false); } }
    };
    const confirm = async () => {
        if (!selected || duplicate(selected) || saving.current) return;
        const token = generation.current, owner = scopeRef.current;
        saving.current = true; setPending(true); setError('');
        try {
            const verified = await callbacks.current.inspectProject(selected.projectPath);
            if (!current(token, owner)) return;
            if (verified.projectId !== selected.projectId || verified.projectPath !== selected.projectPath) throw new Error(copy('影片身份已变化，请刷新后重试。', 'The film identity changed. Refresh and try again.'));
            await callbacks.current.onSelect(verified);
            if (current(token, owner)) callbacks.current.onClose();
        } catch (failure) { if (current(token, owner)) setError(failure instanceof Error ? failure.message : String(failure)); }
        finally { if (current(token, owner)) { saving.current = false; setPending(false); } }
    };
    const needle = query.trim().toLocaleLowerCase();
    const filtered = projects.filter(project => `${project.title} ${project.projectPath}`.toLocaleLowerCase().includes(needle));
    return <AssociationPickerFrame visible={props.visible} title={props.editingProjectId ? copy('编辑影片关联', 'Edit film association') : copy('关联影片', 'Associate film')}
        pending={pending} onClose={props.onClose} testID="film-association-picker">
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', padding: 12 }}>
            <TextInput value={query} onChangeText={setQuery} editable={!pending} placeholder={copy('搜索影片名称或路径', 'Search film name or path')} placeholderTextColor={theme.colors.textSecondary}
                accessibilityLabel={copy('搜索影片', 'Search films')} testID="film-association-search"
                style={{ flex: 1, color: theme.colors.text, borderWidth: 1, borderColor: theme.colors.divider, borderRadius: 7, padding: 10, fontSize: 13 }} />
            <Button label={copy('刷新', 'Refresh')} icon="refresh" disabled={pending || loading} onPress={() => void load()} testID="film-association-refresh" />
        </View>
        {error ? <Text accessibilityRole="alert" style={{ color: theme.colors.warning, fontSize: 12, paddingHorizontal: 16, paddingBottom: 10 }}>{error}</Text> : null}
        {warnings.length ? <Text accessibilityRole="alert" style={{ color: theme.colors.warning, fontSize: 12, paddingHorizontal: 16, paddingBottom: 10 }}>{warnings.join('\n')}</Text> : null}
        {truncated && <Text style={{ color: theme.colors.textSecondary, fontSize: 11, paddingHorizontal: 16, paddingBottom: 10 }}>{copy('列表尚未包含全部影片，可在下方填写工程路径。', 'The list does not include every film. Enter a project path below.')}</Text>}
        <ScrollView style={{ minHeight: 130, maxHeight: 340 }} keyboardShouldPersistTaps="handled">
            {loading && <ActivityIndicator style={{ margin: 18 }} size="small" color={theme.colors.textSecondary} />}
            {filtered.map(project => <View key={project.projectId} style={{ minHeight: 54, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 8,
                backgroundColor: selected?.projectId === project.projectId ? theme.colors.surfaceSelected : theme.colors.surface, borderBottomWidth: 1, borderBottomColor: theme.colors.divider }}>
                <View style={{ flex: 1, minWidth: 0 }}><Text numberOfLines={2} style={{ color: theme.colors.text, fontSize: 13 }}>{project.title}</Text>
                    <Text numberOfLines={2} style={{ color: theme.colors.textSecondary, fontSize: 10, marginTop: 3 }}>{project.projectPath}</Text></View>
                <Button label={duplicate(project) ? copy('已关联', 'Associated') : selected?.projectId === project.projectId ? copy('已选', 'Selected') : copy('选择', 'Select')}
                    selected={selected?.projectId === project.projectId} disabled={pending || duplicate(project)} onPress={() => setSelected(project)} testID={`film-association-select-${project.projectId}`} />
            </View>)}
            {!loading && !filtered.length && <Text style={{ fontSize: 12, color: theme.colors.textSecondary, padding: 16 }}>{copy('没有找到影片，可填写已有工程的绝对路径。', 'No films found. Enter the absolute path of an existing project.')}</Text>}
        </ScrollView>
        <View style={{ padding: 12, gap: 7 }}><Text style={{ fontSize: 11, color: theme.colors.textSecondary }}>{copy('按工程路径查找', 'Find by project path')}</Text>
            <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}><TextInput value={projectPath} onChangeText={setProjectPath} editable={!pending} onSubmitEditing={() => void inspectPath()}
                accessibilityLabel={copy('影片工程绝对路径', 'Absolute film project path')} testID="film-association-path" placeholder="/…/film-project" placeholderTextColor={theme.colors.textSecondary}
                style={{ flex: 1, minWidth: 0, color: theme.colors.text, borderWidth: 1, borderColor: theme.colors.divider, borderRadius: 7, padding: 10, fontSize: 12 }} />
                <Button label={copy('查找', 'Find')} disabled={pending || !projectPath.trim()} onPress={() => void inspectPath()} testID="film-association-find" /></View>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, borderTopWidth: 1, borderTopColor: theme.colors.divider }}>
            <View style={{ flex: 1, minWidth: 0 }}><Text numberOfLines={1} style={{ color: theme.colors.text, fontSize: 12 }}>{selected?.title ?? copy('请选择影片', 'Choose a film')}</Text>
                <Text numberOfLines={2} style={{ color: theme.colors.textSecondary, fontSize: 10, marginTop: 3 }}>{copy('仅建立引用，不会发送消息或启动影片编辑器', 'Associates a reference without sending a message or starting an editor')}</Text></View>
            <Button label={copy('取消', 'Cancel')} disabled={pending} onPress={props.onClose} />
            <Button label={pending ? copy('保存中…', 'Saving…') : copy('确认关联', 'Confirm association')} disabled={!selected || pending || duplicate(selected)} onPress={() => void confirm()} testID="film-association-confirm" />
        </View>
    </AssociationPickerFrame>;
}
