/**
 * How a model is shown: what it is drawn in, how it is lit, what it stands in
 * front of, and what is turning. A property of looking at the model, so it
 * lives with the viewer rather than with the file.
 */

/** What the model's surfaces are drawn with. */
export type ModelSurface = "original" | "clay" | "wireframe" | "normals";

/** Where the light comes from. */
export type ModelLighting = "studio" | "soft" | "dramatic" | "rim" | "headlight";

/** What surrounds the model, and is reflected in it. */
export type ModelBackdrop = "theme" | "studio" | "sky" | "sunset" | "dusk" | "paper";

export interface ModelLook {
    readonly surface: ModelSurface;
    readonly lighting: ModelLighting;
    readonly backdrop: ModelBackdrop;
    /** The model turns on its own, as on a turntable. */
    readonly turntable: boolean;
    /** The lights and the backdrop circle the model. */
    readonly lightSpin: boolean;
}

export const MODEL_LOOK_DEFAULT: ModelLook = {
    surface: "original",
    lighting: "studio",
    backdrop: "theme",
    turntable: false,
    lightSpin: false,
};

export const MODEL_SURFACES: readonly { readonly value: ModelSurface; readonly label: string }[] = [
    { value: "original", label: "Original" },
    { value: "clay", label: "Clay" },
    { value: "wireframe", label: "Wireframe" },
    { value: "normals", label: "Normals" },
];

export const MODEL_LIGHTINGS: readonly { readonly value: ModelLighting; readonly label: string }[] =
    [
        { value: "studio", label: "Studio" },
        { value: "soft", label: "Soft" },
        { value: "dramatic", label: "Dramatic" },
        { value: "rim", label: "Rim" },
        { value: "headlight", label: "Headlight" },
    ];

export const MODEL_BACKDROPS: readonly { readonly value: ModelBackdrop; readonly label: string }[] =
    [
        { value: "theme", label: "None" },
        { value: "studio", label: "Studio" },
        { value: "sky", label: "Sky" },
        { value: "sunset", label: "Sunset" },
        { value: "dusk", label: "Dusk" },
        { value: "paper", label: "Paper" },
    ];
