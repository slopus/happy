import * as React from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
export { useWorkGroupViewportIdentity } from './workGroupViewportState';

export type WorkGroupViewportProps<Item> = {
    items: Item[];
    getKey: (item: Item) => string;
    getReadingMessageIds?: (item: Item) => string[];
    renderItem: (item: Item) => React.ReactNode;
    accessibilityLabel: string;
    testID?: string;
    nativeID?: string;
    estimatedRowHeight?: number;
    stateKeys?: string[];
    measurementScope?: string;
    viewportChrome?: number;
    style?: StyleProp<ViewStyle>;
};

/** Native keeps its existing transcript scrolling and rendering contract. */
export function WorkGroupViewport<Item>(props: WorkGroupViewportProps<Item>) {
    return <View style={props.style} testID={props.testID} nativeID={props.nativeID}>
        {props.items.map(item => <React.Fragment key={props.getKey(item)}>{props.renderItem(item)}</React.Fragment>)}
    </View>;
}
