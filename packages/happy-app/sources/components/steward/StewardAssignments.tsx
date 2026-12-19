import * as React from 'react';
import {
    StewardWorkSchema, stewardBlocked, stewardRoute, STEWARD_ROUTES,
    type StewardConfigPatch, type StewardRouting,
} from '@slopus/happy-wire';
import { Item } from '@/components/Item';
import { ItemGroup } from '@/components/ItemGroup';
import { SettingsRow } from '@/components/settings/SettingsRow';
import { SettingsSelect, type SettingsSelectOption } from '@/components/settings/SettingsSelect';
import { useAllSessions } from '@/sync/storage';
import { t } from '@/text';
import { connections, routeLabel, workName } from './stewardAssignment';
import { useRouteDialog } from './useRouteDialog';

const GLOBAL_SCOPE_VALUE = '__global__';

type Props = {
    machineId: string; directory: string | null; routing?: StewardRouting; enabled: boolean; saving: boolean;
    patch: (patch: StewardConfigPatch) => Promise<boolean>;
};

function AssignmentList({ machineId, directory, routing, enabled, saving, patch }: Props) {
    const sessions = useAllSessions();
    const [project, select] = React.useState<string | null>(null);
    const open = useRouteDialog(JSON.stringify([machineId, project, enabled]));
    const projects = new Set([
        ...sessions.filter(s => s.metadata?.machineId === machineId).map(s => s.metadata?.path),
        ...(routing?.rules ?? []).map(rule => rule.project),
    ].filter((p): p is string => !!p && p.length <= 512));
    const editable = enabled && !saving;
    const scopeOptions: SettingsSelectOption<string>[] = [
        { value: GLOBAL_SCOPE_VALUE, label: t('steward.globalScope'), testID: 'steward-assignment-scope-global' },
        ...Array.from(projects).map((path) => ({
            value: path,
            label: path,
            testID: `steward-assignment-scope-${path}`,
        })),
    ];
    return <>
        <SettingsRow
            title={t('steward.assignmentScope')}
            subtitle={project ?? t('steward.globalScope')}
            control={
                <SettingsSelect
                    testID="steward-assignment-scope-select"
                    accessibilityLabel={t('steward.assignmentScope')}
                    title={t('steward.assignmentScope')}
                    value={project ?? GLOBAL_SCOPE_VALUE}
                    options={scopeOptions}
                    searchable={scopeOptions.length > 6}
                    align="right"
                    onChange={(nextValue) => select(nextValue === GLOBAL_SCOPE_VALUE ? null : nextValue)}
                />
            }
        />
        {StewardWorkSchema.options.map(work => {
            const route = stewardRoute(routing, project, work);
            const custom = routing?.rules.some(rule => rule.work === work && rule.project === project);
            const status = route && stewardBlocked(routing, route) ? t('steward.routeOff')
                : custom ? t('steward.override') : project ? t('steward.inherited') : undefined;
            return <Item key={work} title={workName(work)} testID={'steward-route-' + work} detail={status}
                subtitle={route ? routeLabel(route) : t('steward.disabledWork')}
                onPress={editable ? () => open({
                    work, machineId, directory: project ?? directory, project, route: route ?? STEWARD_ROUTES[work], patch,
                }) : undefined} />;
        })}
        {!!routing?.blocked.length && <Item title={t('steward.blockedModels')} />}
        {routing?.blocked.map(member => <Item key={JSON.stringify(member)} title={member.model} subtitle={connections[member.connection]}
            onPress={editable ? () => { void patch({ routingChange: { ...member, action: 'availability', blocked: false } }); } : undefined} />)}
    </>;
}

export function StewardAssignments(props: Props) {
    const [expanded, setExpanded] = React.useState(false);
    return <ItemGroup>
        <Item title={t('steward.assignments')} subtitle={t('steward.assignmentHint')}
            testID="steward-assignments" onPress={() => setExpanded(v => !v)} />
        {expanded && <AssignmentList {...props} />}
    </ItemGroup>;
}
