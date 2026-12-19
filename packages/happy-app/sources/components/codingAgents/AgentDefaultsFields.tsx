import * as React from 'react';
import {
    getEffortLevelsForModel,
    getHardcodedModelModes,
    getHardcodedPermissionModes,
    getKnownPermissionModes,
    type ModeOption,
} from '@/components/modelModeOptions';
import { SettingsRow } from '@/components/settings/SettingsRow';
import { SettingsSelect, type SettingsSelectOption } from '@/components/settings/SettingsSelect';
import {
    getAgentDefaultOverrideValue,
    getCodeAgentDefaults,
    hasAgentDefaultOverride,
    resolveAgentDefaultConfig,
    type AgentDefaultField,
    type AgentDefaultOverrides,
    type AgentKey,
} from '@/sync/agentDefaults';
import { t } from '@/text';

export const CODE_DEFAULT_OPTION_VALUE = '__code_default__';

type FieldConfig = {
    readonly field: AgentDefaultField;
    readonly title: string;
    readonly options: ModeOption[];
    readonly codeDefaultKey: string | null;
};

function optionName(options: ModeOption[], key: string | null | undefined): string {
    if (!key) return t('agentDefaults.none');
    return options.find((option) => option.key === key)?.name ?? key;
}

export function hasAnyAgentOverride(
    overrides: AgentDefaultOverrides | null | undefined,
    agent: AgentKey,
): boolean {
    return hasAgentDefaultOverride(overrides, agent, 'permissionMode')
        || hasAgentDefaultOverride(overrides, agent, 'modelMode')
        || hasAgentDefaultOverride(overrides, agent, 'effortLevel');
}

export function clearSingleAgentOverrides(
    overrides: AgentDefaultOverrides | null | undefined,
    agent: AgentKey,
): AgentDefaultOverrides {
    const next: AgentDefaultOverrides = { ...(overrides ?? {}) };
    delete next[agent];
    return next;
}

export interface AgentDefaultsFieldsProps {
    readonly agent: AgentKey;
    readonly overrides: AgentDefaultOverrides | null | undefined;
    readonly onUpdateOverride: (agent: AgentKey, field: AgentDefaultField, value: string | null) => void;
    readonly disabled?: boolean;
}

export const AgentDefaultsFields = React.memo<AgentDefaultsFieldsProps>(function AgentDefaultsFields({
    agent,
    overrides,
    onUpdateOverride,
    disabled = false,
}) {
    const codeDefaults = getCodeAgentDefaults(agent);
    const effectiveDefaults = resolveAgentDefaultConfig(overrides, agent);
    const permissionOptions = getHardcodedPermissionModes(agent, t);
    const modelOptions = getHardcodedModelModes(agent, t).filter((option) => option.key !== 'default');
    const effortOptions = getEffortLevelsForModel(agent, effectiveDefaults.modelMode);

    const fields: FieldConfig[] = [
        {
            field: 'permissionMode',
            title: t('agentDefaults.fieldPermission'),
            options: permissionOptions,
            codeDefaultKey: codeDefaults.permissionMode,
        },
        ...(modelOptions.length > 0 ? [{
            field: 'modelMode' as const,
            title: t('agentDefaults.fieldModel'),
            options: modelOptions,
            codeDefaultKey: codeDefaults.modelMode,
        }] : []),
        ...(effortOptions.length > 0 ? [{
            field: 'effortLevel' as const,
            title: t('agentDefaults.fieldEffort'),
            options: effortOptions,
            codeDefaultKey: codeDefaults.effortLevel,
        }] : []),
    ];

    return (
        <>
            {fields.map((config, index) => {
                const effectiveValue = effectiveDefaults[config.field];
                const overrideValue = getAgentDefaultOverrideValue(overrides, agent, config.field);
                const hasOverride = hasAgentDefaultOverride(overrides, agent, config.field);
                const displayOptions = config.field === 'permissionMode'
                    ? getKnownPermissionModes(agent, t)
                    : config.options;
                const detail = hasOverride
                    ? optionName(displayOptions, overrideValue)
                    : t('agentDefaults.defaultValue', { value: optionName(displayOptions, effectiveValue) });
                const codeDefaultLabel = optionName(config.options, config.codeDefaultKey);

                const selectOptions: SettingsSelectOption<string>[] = [
                    {
                        value: CODE_DEFAULT_OPTION_VALUE,
                        label: t('agentDefaults.useCodeDefault'),
                        triggerLabel: detail,
                        description: codeDefaultLabel || undefined,
                        testID: `agent-default-option-${agent}-${config.field}-default`,
                    },
                    ...config.options.map((option) => ({
                        value: option.key,
                        label: option.name,
                        description: option.description ?? undefined,
                        testID: `agent-default-option-${agent}-${config.field}-${option.key}`,
                    })),
                ];

                const selectedValue = hasOverride ? (overrideValue ?? CODE_DEFAULT_OPTION_VALUE) : CODE_DEFAULT_OPTION_VALUE;

                return (
                    <SettingsRow
                        key={`${agent}-${config.field}`}
                        testID={`agent-default-row-${agent}-${config.field}`}
                        title={config.title}
                        showReset={hasOverride}
                        resetLabel={`${t('agentDefaults.useCodeDefault')} · ${config.title}`}
                        resetTestID={`agent-default-reset-${agent}-${config.field}`}
                        onReset={() => onUpdateOverride(agent, config.field, null)}
                        disabled={disabled}
                        showDivider={index < fields.length - 1}
                        control={
                            <SettingsSelect
                                testID={`agent-default-select-${agent}-${config.field}`}
                                accessibilityLabel={`${agent} ${config.title}`}
                                title={config.title}
                                value={selectedValue}
                                displayLabel={detail}
                                options={selectOptions}
                                disabled={disabled}
                                align="right"
                                menuMinWidth={240}
                                onChange={(nextValue) => {
                                    onUpdateOverride(
                                        agent,
                                        config.field,
                                        nextValue === CODE_DEFAULT_OPTION_VALUE ? null : nextValue,
                                    );
                                }}
                            />
                        }
                    />
                );
            })}
        </>
    );
});
