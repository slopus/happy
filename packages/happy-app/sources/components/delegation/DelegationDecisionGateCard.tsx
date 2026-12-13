import * as React from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { StyleSheet, useUnistyles } from 'react-native-unistyles';
import {
    DELEGATION_ABSOLUTE_MAX_VERSIONS,
    type DecisionGateAction,
    type DelegatedDecisionGate,
    type DelegatedDiffStats,
    type ReviewVerdict,
    type ReviewVerdictChecks,
} from '@slopus/happy-wire';
import { Typography } from '@/constants/Typography';
import { t } from '@/text';

function formatCheckBadge(label: string, status?: 'pass' | 'fail' | 'skipped'): string | null {
    if (!status) return null;
    const mark = status === 'pass' ? '✓' : status === 'fail' ? '✕' : '–';
    return `${label} ${mark}`;
}

function ChecksRow({ checks }: { checks?: ReviewVerdictChecks }) {
    if (!checks) return null;
    const items = [
        formatCheckBadge('Build', checks.build),
        formatCheckBadge('Typecheck', checks.typecheck),
        formatCheckBadge(checks.testSummary ? `Tests (${checks.testSummary})` : 'Tests', checks.tests),
    ].filter((item): item is string => Boolean(item));
    if (!items.length) return null;
    return (
        <View style={styles.pillRow} testID="delegation-gate-checks">
            {items.map(item => (
                <View key={item} style={styles.pill}>
                    <Text style={styles.pillText}>{item}</Text>
                </View>
            ))}
        </View>
    );
}

function DiffRow({ diffStats }: { diffStats?: DelegatedDiffStats }) {
    if (!diffStats) return null;
    return (
        <View style={styles.diffBlock} testID="delegation-diff-stats">
            <Text style={styles.caption}>
                {`${t('delegation.diffStatsLabel')}: ${diffStats.filesChanged} files · +${diffStats.insertions} / -${diffStats.deletions}`}
            </Text>
            {diffStats.bloatWarning ? (
                <Text style={styles.warningText} testID="delegation-bloat-warning">
                    {`${t('delegation.bloatAlertTitle')}: ${diffStats.bloatWarning}`}
                </Text>
            ) : null}
        </View>
    );
}

function ActionButton({
    label,
    onPress,
    disabled,
    recommended,
    destructive,
    testID,
}: {
    label: string;
    onPress: () => void;
    disabled?: boolean;
    recommended?: boolean;
    destructive?: boolean;
    testID: string;
}) {
    const [hovered, setHovered] = React.useState(false);
    const [focused, setFocused] = React.useState(false);
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ disabled }}
            disabled={disabled}
            testID={testID}
            onPress={onPress}
            onHoverIn={() => setHovered(true)}
            onHoverOut={() => setHovered(false)}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            style={({ pressed }) => [
                styles.button,
                recommended && styles.recommendedButton,
                (pressed || hovered) && styles.pressed,
                focused && styles.focused,
                disabled && styles.disabled,
            ]}
        >
            <Text style={[styles.buttonText, recommended && styles.recommendedText, destructive && styles.errorText]}>
                {label}
            </Text>
        </Pressable>
    );
}

export function DelegationDecisionGateCard({
    gate,
    verdict,
    diffStats,
    effectiveMaxVersions,
    readOnly,
    busy,
    onResolve,
}: {
    gate?: DelegatedDecisionGate;
    verdict?: ReviewVerdict;
    diffStats?: DelegatedDiffStats;
    effectiveMaxVersions?: number;
    readOnly: boolean;
    busy: boolean;
    onResolve: (decision: DecisionGateAction, note?: string) => void;
}) {
    const { theme } = useUnistyles();
    const [note, setNote] = React.useState('');
    const activeGate = gate && !gate.resolvedAt ? gate : undefined;
    const resolvedGate = gate && gate.resolvedAt ? gate : undefined;
    const atCeiling = (effectiveMaxVersions ?? 0) >= DELEGATION_ABSOLUTE_MAX_VERSIONS;

    if (!gate && !verdict && !diffStats) return null;

    return (
        <View style={styles.container}>
            {activeGate ? (
                <View style={styles.gateCard} testID="delegation-decision-gate">
                    <Text style={styles.gateTitle}>{t('delegation.decisionGateTitle')}</Text>
                    <Text selectable style={styles.body} testID="delegation-gate-headline">{activeGate.headline}</Text>
                    <ChecksRow checks={activeGate.checks ?? verdict?.checks} />
                    <DiffRow diffStats={activeGate.diffStats ?? diffStats} />
                    {activeGate.blockingFindings.length > 0 ? (
                        <View style={styles.findingsBlock}>
                            <Text style={styles.caption}>{t('delegation.blockingFindingsLabel')}</Text>
                            {activeGate.blockingFindings.slice(0, 3).map(finding => (
                                <View key={finding.id} style={styles.findingItem}>
                                    <Text selectable style={styles.findingHeading}>
                                        {`[${finding.severity}] ${finding.title}`}
                                    </Text>
                                    <Text selectable style={styles.secondary}>{finding.impact}</Text>
                                    {finding.builderPosition ? (
                                        <Text selectable style={styles.caption}>
                                            {`${t('delegation.builderPositionLabel')}: ${finding.builderPosition}`}
                                        </Text>
                                    ) : null}
                                </View>
                            ))}
                        </View>
                    ) : null}
                    {!readOnly ? (
                        <>
                            <View style={styles.noteField}>
                                <Text style={styles.caption}>{t('delegation.decisionNoteLabel')}</Text>
                                <TextInput
                                    value={note}
                                    onChangeText={setNote}
                                    editable={!busy}
                                    placeholder={t('delegation.decisionNotePlaceholder')}
                                    placeholderTextColor={theme.colors.textSecondary}
                                    style={styles.input}
                                    maxLength={2000}
                                    accessibilityLabel={t('delegation.decisionNoteLabel')}
                                    testID="delegation-gate-note"
                                />
                            </View>
                            {atCeiling ? <Text style={styles.caption}>{t('delegation.ceilingReachedHint')}</Text> : null}
                            <View style={styles.actions}>
                                <ActionButton
                                    label={activeGate.recommendedAction === 'accept'
                                        ? `${t('delegation.acceptResult')} (${t('delegation.recommendedBadge')})`
                                        : t('delegation.acceptResult')}
                                    recommended={activeGate.recommendedAction === 'accept'}
                                    disabled={busy}
                                    onPress={() => onResolve('accept', note)}
                                    testID="delegation-gate-accept"
                                />
                                <ActionButton
                                    label={activeGate.recommendedAction === 'grant-revision'
                                        ? `${t('delegation.grantOneRevision')} (${t('delegation.recommendedBadge')})`
                                        : t('delegation.grantOneRevision')}
                                    recommended={activeGate.recommendedAction === 'grant-revision'}
                                    disabled={busy || atCeiling}
                                    onPress={() => onResolve('grant-revision', note)}
                                    testID="delegation-gate-grant"
                                />
                                <ActionButton
                                    label={t('delegation.cancelTask')}
                                    destructive
                                    disabled={busy}
                                    onPress={() => onResolve('cancel', note)}
                                    testID="delegation-gate-cancel"
                                />
                            </View>
                        </>
                    ) : null}
                </View>
            ) : null}

            {resolvedGate?.resolution ? (
                <View style={styles.summaryCard} testID="delegation-gate-resolved">
                    <Text style={styles.secondary}>
                        {resolvedGate.resolution.action === 'accept'
                            ? t('delegation.decisionResolvedAccepted')
                            : resolvedGate.resolution.action === 'grant-revision'
                                ? t('delegation.decisionResolvedGranted')
                                : t('delegation.decisionResolvedCancelled')}
                    </Text>
                    {resolvedGate.resolution.note ? <Text selectable style={styles.caption}>{resolvedGate.resolution.note}</Text> : null}
                </View>
            ) : null}

            {!activeGate && (verdict || diffStats) ? (
                <View style={styles.summaryCard} testID="delegation-verdict-summary">
                    {verdict ? (
                        <>
                            <View style={styles.pillRow}>
                                <Text style={styles.caption}>{t('delegation.verdictLabel')}</Text>
                                {verdict.p2OnlyAutoApproved ? (
                                    <View style={styles.pill} testID="delegation-p2-auto-approved">
                                        <Text style={styles.pillText}>{t('delegation.p2AutoApproved')}</Text>
                                    </View>
                                ) : null}
                            </View>
                            <Text selectable style={styles.body}>{verdict.summary}</Text>
                            <ChecksRow checks={verdict.checks} />
                            {verdict.findings.filter(item => item.severity === 'P2').length > 0 ? (
                                <View style={styles.findingsBlock}>
                                    <Text style={styles.caption}>{t('delegation.advisoryNotesLabel')}</Text>
                                    {verdict.findings.filter(item => item.severity === 'P2').slice(0, 3).map(finding => (
                                        <Text key={finding.id} selectable style={styles.caption}>
                                            {`• [P2] ${finding.title}: ${finding.impact}`}
                                        </Text>
                                    ))}
                                </View>
                            ) : null}
                        </>
                    ) : null}
                    <DiffRow diffStats={diffStats} />
                </View>
            ) : null}
        </View>
    );
}

const styles = StyleSheet.create(theme => ({
    container: { gap: 10 },
    gateCard: {
        gap: 10,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: theme.colors.box?.warning?.border ?? theme.colors.divider,
        backgroundColor: theme.colors.box?.warning?.background ?? theme.colors.surfaceHigh,
        padding: 12,
    },
    gateTitle: {
        fontSize: 13,
        lineHeight: 19,
        color: theme.colors.box?.warning?.text ?? theme.colors.text,
        ...Typography.default('semiBold'),
    },
    summaryCard: {
        gap: 8,
        borderRadius: 10,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
        backgroundColor: theme.colors.surfaceHigh,
        padding: 12,
    },
    body: { fontSize: 13, lineHeight: 20, color: theme.colors.text, ...Typography.default() },
    secondary: { fontSize: 12, lineHeight: 18, color: theme.colors.textSecondary, ...Typography.default() },
    caption: { fontSize: 11, lineHeight: 17, color: theme.colors.textSecondary, ...Typography.default() },
    warningText: { fontSize: 12, lineHeight: 18, color: theme.colors.box?.warning?.text ?? theme.colors.textDestructive, ...Typography.default('semiBold') },
    errorText: { color: theme.colors.textDestructive },
    pillRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
    pill: {
        borderRadius: 6,
        backgroundColor: theme.colors.surface,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
        paddingHorizontal: 7,
        paddingVertical: 3,
    },
    pillText: { fontSize: 11, lineHeight: 15, color: theme.colors.text, ...Typography.default() },
    diffBlock: { gap: 4 },
    findingsBlock: { gap: 6 },
    findingItem: {
        gap: 3,
        borderRadius: 8,
        backgroundColor: theme.colors.surface,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.colors.divider,
        padding: 9,
    },
    findingHeading: { fontSize: 12, lineHeight: 18, color: theme.colors.text, ...Typography.default('semiBold') },
    noteField: { gap: 5 },
    input: {
        minHeight: 36,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        borderRadius: 7,
        backgroundColor: theme.colors.surface,
        color: theme.colors.text,
        paddingHorizontal: 10,
        paddingVertical: 7,
        fontSize: 12,
        ...Typography.default(),
    },
    actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 7 },
    button: {
        minHeight: 34,
        borderWidth: 1,
        borderColor: theme.colors.divider,
        borderRadius: 7,
        backgroundColor: theme.colors.surface,
        paddingHorizontal: 10,
        paddingVertical: 7,
        justifyContent: 'center',
    },
    recommendedButton: {
        backgroundColor: theme.colors.surfaceSelected,
        borderColor: theme.colors.textLink,
    },
    buttonText: { color: theme.colors.text, fontSize: 12, lineHeight: 18, ...Typography.default() },
    recommendedText: { ...Typography.default('semiBold') },
    pressed: { backgroundColor: theme.colors.surfacePressed },
    focused: { borderColor: theme.colors.textLink },
    disabled: { opacity: 0.45 },
}));
