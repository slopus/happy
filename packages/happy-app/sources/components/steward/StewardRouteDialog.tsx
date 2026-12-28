import * as React from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import {
    DEFAULT_STEWARD_CONFIG, StewardConnectionSchema, StewardRouteSchema, stewardAgent, stewardBlocked,
    type StewardConfigPatch, type StewardRoute, type StewardWork,
} from '@slopus/happy-wire';
import { Typography } from '@/constants/Typography';
import { useCodexAccounts } from '@/hooks/useCodexAccounts';
import { useMagpieModelCatalog } from '@/hooks/useMagpieModelCatalog';
import { dispatchStewardAssignment } from '@/sync/apiDelegation';
import { useStewardMachineCache } from '@/sync/stewardStore';
import { useAllSessions } from '@/sync/storage';
import { t } from '@/text';
import { getLatestSessionModelMetadata } from '@/utils/newSessionModelMetadata';
import { connections, routeLabel, workName } from './stewardAssignment';
import { useStewardModelOptions } from './useStewardModelOptions';

export type RouteDialogProps = {
    machineId: string; directory: string | null; work: StewardWork; route: StewardRoute;
} & (
    | { project: string | null; patch: (patch: StewardConfigPatch) => Promise<boolean>; dispatch?: never }
    | { project: string; patch?: never; dispatch: { logId: string; sessionId: string; prompt: string; isolated?: boolean; onSent: () => void } }
);

function useRouteCatalog(machineId: string, directory: string | null, route: StewardRoute) {
    const accounts = useCodexAccounts();
    const sessions = useAllSessions();
    const profileId = route.connection !== 'codex' ? null : accounts.loading || accounts.error ? undefined
        : accounts.bindings.find(b => b.machineId === machineId)?.profileId ?? null;
    // An unbound Codex worker uses the machine's local provider. Resolve it
    // before showing a preset, never send a Magpie model to a managed login.
    const checkLocal = route.connection === 'magpie' || (route.connection === 'codex' && profileId === null);
    const magpie = useMagpieModelCatalog(machineId, directory, checkLocal);
    const [loading, setLoading] = React.useState(false);
    const [attempt, retry] = React.useReducer(n => n + 1, 0);
    React.useEffect(() => {
        if (!checkLocal) return;
        let live = true;
        setLoading(true);
        void magpie.refresh().catch(() => undefined).finally(() => { if (live) setLoading(false); });
        return () => { live = false; };
    }, [checkLocal, magpie.refresh, attempt]);
    const native = useStewardModelOptions({
        ...DEFAULT_STEWARD_CONFIG, engine: stewardAgent(route.connection), model: route.model,
    }, machineId, directory, route.connection === 'antigravity'
        || (route.connection === 'codex' && profileId === null && magpie.resolved && !magpie.catalog));
    if (checkLocal && (route.connection === 'magpie' || !magpie.resolved || magpie.catalog)) {
        return { models: magpie.catalog?.models, loading, refresh: retry, profileId, localMagpie: !!magpie.catalog };
    }
    if (route.connection === 'codex' && profileId !== null) {
        // Never fill a bound account's picker from another account or a Magpie session.
        const models = profileId ? getLatestSessionModelMetadata({
            sessions, selectedMachineId: machineId, agent: 'codex', codexAccountProfileId: profileId,
        })?.models : undefined;
        return { models, loading: accounts.loading, refresh: accounts.reload, profileId };
    }
    return { models: native.models, loading: native.loading, refresh: native.refresh, profileId };
}

function Choice({ label, selected, onPress, disabled, testID }: {
    label: string; selected?: boolean; disabled?: boolean; onPress: () => void; testID?: string;
}) {
    return <Pressable testID={testID} accessibilityRole="button" accessibilityState={{ selected, disabled }}
        disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.option, (pressed || selected) && styles.active, disabled && styles.dim]}>
        <Text style={[styles.optionText, selected && styles.selected]}>{label}</Text>
    </Pressable>;
}

export function StewardRouteDialog(props: RouteDialogProps & { onClose: () => void; onDismiss: () => void }) {
    const { width, height } = useWindowDimensions();
    const { theme } = useUnistyles();
    const { machineId, directory, work, project, dispatch, patch, onDismiss, onClose } = props;
    const [manualChoice, setRoute] = React.useState<StewardRoute>();
    const choice = manualChoice ?? props.route;
    const [prompt, setPrompt] = React.useState(dispatch?.prompt ?? '');
    const [expanded, expand] = React.useState(false);
    const [pending, setPending] = React.useState(false);
    const [error, setError] = React.useState('');
    const busy = React.useRef(false);
    const { models, profileId, loading, refresh, localMagpie } = useRouteCatalog(machineId, directory, choice);
    const snapshot = useStewardMachineCache(machineId)?.snapshot;
    const routing = snapshot?.config.routing;
    const canBlindReview = work === 'review' && (snapshot?.blindReviewSupported === true || dispatch?.isolated === true);
    const [isolated, setIsolated] = React.useState(Boolean(canBlindReview && dispatch?.isolated));
    React.useEffect(() => {
        setIsolated(Boolean(canBlindReview && dispatch?.isolated));
    }, [work, dispatch?.logId, dispatch?.isolated, canBlindReview]);
    const effectiveIsolated = canBlindReview && isolated;
    const preset = !routing?.rules.some(r => r.work === work && (r.project === project || r.project === null));
    const needsMagpie = localMagpie && choice.connection === 'codex';
    // Only built-in presets follow the local provider. An explicit saved
    // connection stays unavailable until the user selects a new one.
    const route = needsMagpie && preset && !manualChoice ? { ...choice, connection: 'magpie' as const } : choice;
    const model = models?.find(m => m.code === route.model);
    const excluded = stewardBlocked(routing, route);
    const efforts = model?.supportedEffortLevels?.filter(level => level !== 'default') ?? [];
    const valid = !loading && !(needsMagpie && route.connection === 'codex') && !excluded && profileId !== undefined && efforts.includes(route.effort)
        && StewardRouteSchema.safeParse(route).success;
    React.useEffect(() => () => onDismiss(), [onDismiss]);

    const submit = async (change?: StewardConfigPatch['routingChange']) => {
        if (busy.current || (!change && !valid)) return;
        busy.current = true;
        setPending(true);
        setError('');
        try {
            if (patch) {
                if (!await patch({ routingChange: change ?? { action: 'set', work, project, route } })) throw new Error(t('common.error'));
            } else {
                if (profileId === undefined || !prompt.trim()) return;
                await dispatchStewardAssignment({
                    logId: dispatch.logId, sessionId: dispatch.sessionId, project: props.project,
                    work, title: workName(work), prompt, route, profileId,
                    ...(work === 'review' ? { attachParentHistory: !effectiveIsolated } : {}),
                });
                dispatch.onSent();
            }
            onClose();
        } catch (reason) {
            setError(reason instanceof Error ? reason.message : t('common.error'));
        } finally {
            setPending(false);
            busy.current = false;
        }
    };
    const showModels = expanded || !model || excluded;
    return <View style={[styles.card, { width: Math.min(496, width - 32), maxHeight: height - 72 }]} testID="steward-route-dialog">
        <Text style={styles.heading}>{workName(work)}</Text>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>
            <Text style={styles.hint}>{project ?? t('steward.globalScope')}</Text>
            {dispatch && <>
                <Text style={styles.hint}>
                    {work === 'review'
                        ? (effectiveIsolated ? t('steward.routeReviewBlind') : t('steward.routeReview'))
                        : t('steward.routeTask')}
                </Text>
                <TextInput testID="steward-route-prompt" style={styles.input} multiline editable={!pending}
                    accessibilityLabel={t('steward.routePrompt')} maxLength={4000} value={prompt} onChangeText={setPrompt}
                    placeholderTextColor={theme.colors.textSecondary} />
                {canBlindReview && <View style={styles.row}>
                    <Choice
                        testID="steward-route-review-blind"
                        label={t('steward.reviewModeBlind')}
                        selected={effectiveIsolated}
                        disabled={pending}
                        onPress={() => setIsolated(true)}
                    />
                    <Choice
                        testID="steward-route-review-snapshot"
                        label={t('steward.reviewModeSnapshot')}
                        selected={!effectiveIsolated}
                        disabled={pending}
                        onPress={() => setIsolated(false)}
                    />
                </View>}
            </>}
            <View style={styles.row}>{StewardConnectionSchema.options.map(connection =>
                <Choice key={connection} label={connections[connection]} selected={connection === route.connection}
                    disabled={pending || (connection === 'codex' && !!needsMagpie)}
                    onPress={() => {
                        if (connection === route.connection) return;
                        if (connection === 'magpie' && needsMagpie) {
                            setRoute({ ...choice, connection });
                            return;
                        }
                        setRoute({ connection, model: '', effort: '' });
                        expand(true);
                    }} />)}</View>
            {!!route.model && <Choice label={routeLabel(route)} selected={valid} disabled={pending}
                testID="steward-route-model" onPress={() => expand(v => !v)} />}
            {loading ? <ActivityIndicator /> : <>
                {!valid && <Text style={styles.hint}>{t('steward.routeMissing')}</Text>}
                {showModels && models?.filter(m => m.code !== 'default').map(m => {
                    const blocked = stewardBlocked(routing, { connection: route.connection, model: m.code });
                    return <Choice key={m.code} label={m.code + (blocked ? ' · ' + t('steward.routeOff') : '')}
                        disabled={blocked || pending} selected={route.model === m.code}
                        onPress={() => {
                            if (m.code !== route.model) setRoute({ ...route, model: m.code, effort: '' });
                            expand(false);
                        }} />;
                })}
                {!models?.length && <Choice label={t('common.retry')} onPress={() => { void refresh?.(); }} />}
                {!excluded && <View style={styles.row}>{efforts.map(effort =>
                    <Choice key={effort} label={effort} selected={route.effort === effort} disabled={pending}
                        onPress={() => setRoute({ ...route, effort })} />)}</View>}
            </>}
            {patch && <>
                <View style={styles.row}>
                    <Choice disabled={pending} label={project ? t('steward.inheritRoute') : t('steward.resetRoute')}
                        onPress={() => void submit({ action: 'reset', work, project })} />
                    <Choice disabled={pending} label={t('steward.disableWork')} testID="steward-disable-work"
                        onPress={() => void submit({ action: 'set', work, project, route: null })} />
                </View>
                {!!route.model && !excluded && <Choice disabled={pending} label={t('steward.blockModel')}
                    onPress={() => void submit({ action: 'availability', connection: route.connection, model: route.model, blocked: true })} />}
            </>}
            {!!error && <Text accessibilityRole="alert" style={styles.hint}>{error}</Text>}
        </ScrollView>
        <View style={styles.footer}>
            <Choice label={t('common.cancel')} disabled={pending} onPress={onClose} />
            {pending ? <ActivityIndicator /> : <Choice selected testID="steward-route-confirm"
                label={dispatch ? t('steward.sendRoute') : t('common.save')} disabled={!valid || (!!dispatch && !prompt.trim())}
                onPress={() => void submit()} />}
        </View>
    </View>;
}

const styles = StyleSheet.create(theme => ({
    card: { backgroundColor: theme.colors.surface, borderRadius: 16, borderWidth: 1, borderColor: theme.colors.divider, overflow: 'hidden' },
    heading: { ...Typography.default('semiBold'), fontSize: 18, color: theme.colors.text, paddingHorizontal: 18, paddingTop: 18 },
    body: { gap: 12, padding: 18 },
    row: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
    hint: { ...Typography.default(), fontSize: 13, lineHeight: 20, color: theme.colors.textSecondary },
    input: { ...Typography.default(), color: theme.colors.text, borderColor: theme.colors.divider, borderWidth: 1,
        borderRadius: 10, minHeight: 104, maxHeight: 180, textAlignVertical: 'top', padding: 12, lineHeight: 21 },
    option: { paddingVertical: 10, paddingHorizontal: 12, borderRadius: 10, borderColor: theme.colors.divider, borderWidth: 1 },
    optionText: { ...Typography.default(), color: theme.colors.text, fontSize: 14 },
    active: { backgroundColor: theme.colors.surfacePressed, borderColor: theme.colors.accent },
    selected: { color: theme.colors.accent, ...Typography.default('semiBold') },
    dim: { opacity: 0.48 },
    footer: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10, alignItems: 'center', padding: 14,
        borderTopWidth: 1, borderTopColor: theme.colors.divider },
}));
