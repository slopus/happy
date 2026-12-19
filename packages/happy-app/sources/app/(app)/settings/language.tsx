import React from 'react';
import * as Localization from 'expo-localization';
import { ItemGroup } from '@/components/ItemGroup';
import { ItemList } from '@/components/ItemList';
import { SettingsRow } from '@/components/settings/SettingsRow';
import { SettingsSelect, type SettingsSelectOption } from '@/components/settings/SettingsSelect';
import { useUpdates } from '@/hooks/useUpdates';
import { Modal } from '@/modal';
import { useSettingMutable } from '@/sync/storage';
import { t, getLanguageNativeName, SUPPORTED_LANGUAGES, SUPPORTED_LANGUAGE_CODES, type SupportedLanguage } from '@/text';

type LanguageOption = 'auto' | SupportedLanguage;

export default function LanguageSettingsScreen() {
    const [preferredLanguage, setPreferredLanguage] = useSettingMutable('preferredLanguage');
    const { reloadApp } = useUpdates();

    const deviceLocale = Localization.getLocales()?.[0]?.languageTag ?? 'en-US';
    const deviceLanguage = deviceLocale.split('-')[0].toLowerCase();
    const detectedLanguage = deviceLanguage === 'zh' && 'zh-Hans' in SUPPORTED_LANGUAGES
        ? 'zh-Hans'
        : deviceLanguage in SUPPORTED_LANGUAGES
            ? (deviceLanguage as keyof typeof SUPPORTED_LANGUAGES)
            : 'en';
    const detectedLanguageName = getLanguageNativeName(detectedLanguage);

    const currentSelection: LanguageOption = preferredLanguage === null
        ? 'auto'
        : SUPPORTED_LANGUAGE_CODES.includes(preferredLanguage as SupportedLanguage)
            ? (preferredLanguage as SupportedLanguage)
            : 'auto';

    const languageOptions = React.useMemo<SettingsSelectOption<LanguageOption>[]>(() => [
        {
            value: 'auto',
            label: t('settingsLanguage.automatic'),
            triggerLabel: `${t('settingsLanguage.automatic')} (${detectedLanguageName})`,
            description: `${t('settingsLanguage.automaticSubtitle')} (${detectedLanguageName})`,
            testID: 'settings-language-option-auto',
        },
        ...SUPPORTED_LANGUAGE_CODES.map((code) => ({
            value: code,
            label: getLanguageNativeName(code),
            testID: `settings-language-option-${code}`,
        })),
    ], [detectedLanguageName]);

    const handleLanguageChange = async (newLanguage: LanguageOption) => {
        if (newLanguage === currentSelection) {
            return;
        }

        const confirmed = await Modal.confirm(
            t('settingsLanguage.needsRestart'),
            t('settingsLanguage.needsRestartMessage'),
        );

        if (confirmed) {
            const newPreference = newLanguage === 'auto' ? null : newLanguage;
            setPreferredLanguage(newPreference);

            setTimeout(() => {
                reloadApp();
            }, 100);
        }
    };

    return (
        <ItemList style={{ paddingTop: 0 }}>
            <ItemGroup
                title={t('settingsLanguage.currentLanguage')}
                footer={t('settingsLanguage.description')}
            >
                <SettingsRow
                    title={t('settings.language')}
                    subtitle={currentSelection === 'auto'
                        ? `${t('settingsLanguage.automaticSubtitle')} (${detectedLanguageName})`
                        : getLanguageNativeName(currentSelection)}
                    showReset={currentSelection !== 'auto'}
                    resetLabel={t('settingsLanguage.automatic')}
                    onReset={() => { void handleLanguageChange('auto'); }}
                    control={
                        <SettingsSelect
                            testID="settings-language-select"
                            accessibilityLabel={t('settingsLanguage.currentLanguage')}
                            title={t('settingsLanguage.currentLanguage')}
                            value={currentSelection}
                            options={languageOptions}
                            searchable={languageOptions.length > 8}
                            align="right"
                            menuMinWidth={240}
                            onChange={(next) => { void handleLanguageChange(next); }}
                        />
                    }
                />
            </ItemGroup>
        </ItemList>
    );
}
