import * as React from 'react';
import { ActivityIndicator, Platform, View } from 'react-native';
import { useUnistyles } from 'react-native-unistyles';
import type { FileLocation } from '@/utils/fileLocation';

export interface LazyCodeEditorProps {
    value: string;
    onChange: (value: string) => void;
    language: string | null;
    darkMode: boolean;
    readOnly?: boolean;
    location?: FileLocation;
    onRevealLine?: (offset: number) => void;
}

type CodeEditorComponent = React.ComponentType<LazyCodeEditorProps>;

let cachedCodeEditor: CodeEditorComponent | null = null;
let codeEditorPromise: Promise<CodeEditorComponent> | null = null;

function loadCodeEditor(): Promise<CodeEditorComponent> {
    if (cachedCodeEditor) {
        return Promise.resolve(cachedCodeEditor);
    }
    if (!codeEditorPromise) {
        codeEditorPromise = import('@/components/CodeEditor')
            .then((mod) => {
                cachedCodeEditor = mod.CodeEditor;
                return cachedCodeEditor;
            })
            .catch((error) => {
                codeEditorPromise = null;
                throw error;
            });
    }
    return codeEditorPromise;
}

/**
 * Lazy-loads the web-only Prism CodeEditor on demand so Prism.js and its
 * language grammars stay out of the initial /new bundle.
 */
export const LazyCodeEditor = React.memo(function LazyCodeEditor(props: LazyCodeEditorProps) {
    const { theme } = useUnistyles();
    const [EditorComponent, setEditorComponent] = React.useState<CodeEditorComponent | null>(() => cachedCodeEditor);

    React.useEffect(() => {
        if (Platform.OS !== 'web' || EditorComponent) return;
        let cancelled = false;
        loadCodeEditor()
            .then((Component) => {
                if (!cancelled) {
                    setEditorComponent(() => Component);
                }
            })
            .catch(() => {});
        return () => {
            cancelled = true;
        };
    }, [EditorComponent]);

    if (!EditorComponent) {
        return (
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
                <ActivityIndicator size="small" color={theme.colors.textSecondary} />
            </View>
        );
    }

    return <EditorComponent {...props} />;
});
