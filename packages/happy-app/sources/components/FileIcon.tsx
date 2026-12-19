import React from 'react';
import { View } from 'react-native';
import { SvgXml } from 'react-native-svg';
import type { SetiTheme } from '@peoplesgrocers/seti-ui-file-icons';
import { useUnistyles } from 'react-native-unistyles';

interface FileIconProps {
    fileName: string;
    size?: number;
}

const lightColorTheme: SetiTheme = {
    blue: '#268bd2',
    grey: '#6b7280',
    'grey-light': '#9ca3af',
    green: '#059669',
    orange: '#d97706',
    pink: '#db2777',
    purple: '#7c3aed',
    red: '#dc2626',
    white: '#374151',
    yellow: '#eab308',
    ignore: '#9ca3af',
};

const darkColorTheme: SetiTheme = {
    blue: '#268bd2',
    grey: '#eee',
    'grey-light': '#839496',
    green: '#4bae4f',
    orange: '#cb4b16',
    pink: '#d33682',
    purple: '#6c71c4',
    red: '#dc322f',
    white: '#fdf6e3',
    yellow: '#ffcb29',
    ignore: '#586e75',
};

type SetiIconGetter = (fileName: string) => { svg: string; color: string };
type SetiIconSet = { light: SetiIconGetter; dark: SetiIconGetter };

let cachedSetiIcons: SetiIconSet | null = null;
let loadSetiIconsPromise: Promise<SetiIconSet> | null = null;

function loadSetiIcons(): Promise<SetiIconSet> {
    if (cachedSetiIcons) {
        return Promise.resolve(cachedSetiIcons);
    }
    if (!loadSetiIconsPromise) {
        loadSetiIconsPromise = import('@peoplesgrocers/seti-ui-file-icons')
            .then(({ themeIcons }) => {
                cachedSetiIcons = {
                    light: themeIcons(lightColorTheme),
                    dark: themeIcons(darkColorTheme),
                };
                return cachedSetiIcons;
            })
            .catch((error) => {
                loadSetiIconsPromise = null;
                throw error;
            });
    }
    return loadSetiIconsPromise;
}

export const FileIcon: React.FC<FileIconProps> = ({
    fileName,
    size = 24,
}) => {
    const { theme } = useUnistyles();
    const [iconSet, setIconSet] = React.useState<SetiIconSet | null>(cachedSetiIcons);

    React.useEffect(() => {
        if (iconSet) return;
        let cancelled = false;
        loadSetiIcons()
            .then((loaded) => {
                if (!cancelled) {
                    setIconSet(loaded);
                }
            })
            .catch(() => {});
        return () => {
            cancelled = true;
        };
    }, [iconSet]);

    if (!iconSet) {
        return <View style={{ width: size, height: size }} />;
    }

    const iconData = (theme.dark ? iconSet.dark : iconSet.light)(fileName);

    return (
        <View style={{ width: size, height: size }}>
            <SvgXml
                xml={iconData.svg}
                width={size}
                height={size}
                fill={iconData.color}
            />
        </View>
    );
};

export default FileIcon;
