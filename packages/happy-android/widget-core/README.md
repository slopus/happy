# The widget core

Runs widgets' scripts (`widgets/WidgetScripts.kt`): a shared Rust library, bound with UniFFI. Its
source is not public, so neither it nor what is built from it is in this repository.

- `kotlin/`: the generated bindings, which `CoreWidgetInterpreter` compiles against. Never edit
  them; replace them with the ones built beside a library whose interface changed, else that
  library is refused as it loads.
- `dist/android/jniLibs/<abi>/libhappy_widget_core.so`: the libraries, ignored by Git. Copy them
  here, or name the folder that holds `jniLibs` with `HAPPY_WIDGET_CORE_DIR` or
  `-Phappy.widgetCoreDir`.

- `dist/android/debug-assets/widgets/preamble.py`: the Python a server runs before every script, for
  `WidgetScriptsFixturesActivity`, which has no server. Debug builds alone carry it; the app gets
  its preambles from its servers (`WidgetPreambles`).

Those with access build all three with `clients/widget-core/build-android.sh` in happy-cluster.

Without the libraries the app builds with a warning and shows every widget as its server drew it;
one that is a script alone says it can't be shown. Libraries for only some of the shipped ABIs fail
the build. A release or preview build needs them, or `HAPPY_RELEASE_WITHOUT_WIDGET_CORE=1`.
