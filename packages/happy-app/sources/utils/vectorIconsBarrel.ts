import Feather from '@expo/vector-icons/Feather';
import Ionicons from '@expo/vector-icons/Ionicons';
import Octicons from '@expo/vector-icons/Octicons';
import createIconSet from '@expo/vector-icons/createIconSet';

// Slim barrel for `@expo/vector-icons`: keeps Metro from pulling the 12 unused
// icon families (~400 KB of JSON glyph maps + ~2.5 MB of .ttf fonts) when
// application modules import from the top-level package.
export { Feather, Ionicons, Octicons, createIconSet };
