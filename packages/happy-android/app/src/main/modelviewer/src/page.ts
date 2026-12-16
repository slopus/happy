/**
 * The Android app's page around desktop's model scene (`modelScene.ts`, kept
 * exactly as happy-desktop-ui has it): the app opens one model at a time by
 * address and format, changes how it is shown, and puts the view back; the
 * page tells the app when it is ready, what the model holds, and why it
 * could not be read. Messages go to `HappyModelHost.postMessage` as JSON.
 */
import type { ModelFormat } from "./modelFormat";
import type { ModelLook } from "./modelLook";
import { modelSceneOpen, type ModelScene } from "./modelScene";

interface Host {
    postMessage(message: string): void;
}

declare global {
    interface Window {
        HappyModelHost?: Host;
        happyModel: {
            open(url: string, format: ModelFormat, look: ModelLook): void;
            look(look: ModelLook): void;
            reset(): void;
        };
    }
}

const stage = document.getElementById("stage")!;
let scene: ModelScene | undefined;
let reading: AbortController | undefined;

function post(message: object): void {
    window.HappyModelHost?.postMessage(JSON.stringify(message));
}

window.happyModel = {
    open(url, format, look) {
        reading?.abort();
        scene?.dispose();
        scene = undefined;
        const abort = new AbortController();
        reading = abort;
        modelSceneOpen(stage, url, format, look, abort.signal).then(
            (opened) => {
                if (abort.signal.aborted) {
                    opened.dispose();
                    return;
                }
                scene = opened;
                post({ type: "ready", stats: opened.stats });
            },
            (error: unknown) => {
                if (abort.signal.aborted) return;
                post({
                    type: "error",
                    message: error instanceof Error && error.message ? error.message : "This model could not be read.",
                });
            },
        );
    },
    look(look) {
        scene?.lookApply(look);
    },
    reset() {
        scene?.viewReset();
    },
};

post({ type: "loaded" });
