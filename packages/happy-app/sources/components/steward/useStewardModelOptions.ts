import * as React from 'react';
import type { StewardConfig } from '@slopus/happy-wire';
import { getEffortLevelsForModel, getSuggestedModelModes, type ModeOption } from '@/components/modelModeOptions';
import { useAntigravityModelCatalog } from '@/hooks/useAntigravityModelCatalog';
import { useClaudeModelCatalog } from '@/hooks/useClaudeModelCatalog';
import { stewardRpc } from '@/sync/apiSteward';
import { getFirstSubmissionScope, subscribeFirstSubmissionScope } from '@/sync/firstSubmissionScope';
import type { Metadata } from '@/sync/storageTypes';
import { t } from '@/text';

export function useStewardModelOptions(config: StewardConfig, machineId: string | null, directory: string | null, enabled: boolean) {
    const { engine, model } = config;
    const agy = useAntigravityModelCatalog({ machineId, directory, enabled: enabled && engine === 'antigravity' });
    const claude = useClaudeModelCatalog({ machineId, directory, enabled: enabled && engine === 'claude' });
    // The judge runs with its own isolated native Codex home. Use the same model/list
    // and session metadata mapping as a live session, without importing another connection.
    const account = React.useSyncExternalStore(subscribeFirstSubmissionScope, getFirstSubmissionScope, getFirstSubmissionScope);
    const scope = React.useMemo(() => enabled && machineId && engine === 'codex' ? { machineId, account } : null,
        [machineId, enabled, engine, account]);
    const [codex, setCodex] = React.useState<{ scope: typeof scope; models?: Metadata['models']; error?: boolean }>();
    const epoch = React.useRef(0);
    const readCodex = React.useCallback(async () => {
        if (!scope) return;
        const generation = ++epoch.current;
        setCodex({ scope });
        try {
            const { codexModels } = await stewardRpc(scope.machineId, { action: 'codex_catalog' });
            if (generation === epoch.current) setCodex({ scope, models: codexModels ?? [] });
        } catch {
            if (generation === epoch.current) setCodex({ scope, error: true });
        }
    }, [scope]);
    React.useEffect(() => {
        void readCodex();
        return () => { epoch.current++; };
    }, [readCodex]);
    const native = engine === 'antigravity' ? agy : claude;
    const models = engine === 'codex' ? (codex?.scope === scope ? codex?.models : undefined)
        : engine === 'antigravity' && !agy.verified ? undefined : native.catalog?.models;
    const error = engine === 'codex' ? codex?.scope === scope && codex?.error : !directory || native.error;
    const metadata: Metadata = {
        host: '', path: directory ?? '', flavor: engine,
        ...(engine === 'antigravity' && agy.verified ? agy.catalog : {}),
        models,
    };
    const options = models?.length ? getSuggestedModelModes(engine, metadata, t) : [];
    const auto: ModeOption = { key: 'default', name: t('agentInput.model.cliAutomatic') };
    const nativeModel = engine === 'codex' ? metadata.models?.find(item => item.isDefault)?.code : metadata.currentModelCode;
    const nativeLabel = options.find(option => option.key === nativeModel)?.name;
    const modelOptions = [
        nativeLabel ? { ...auto, name: auto.name + ' · ' + nativeLabel } : auto,
        ...options.filter(item => item.key !== 'default'),
    ];
    const effective = model === 'default' ? nativeModel : model;
    const levels = effective && models?.some(item => item.code === effective)
        ? getEffortLevelsForModel(engine, effective, metadata) : [];
    const efforts = levels.length ? [auto, ...levels.filter(level => level.key !== 'default')] : [];
    return {
        models, modelOptions, efforts,
        loading: enabled && !error && !models,
        unavailable: enabled && (error || models?.length === 0),
        refresh: engine === 'codex' ? readCodex : native.refresh,
    };
}
