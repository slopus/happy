import {
    AnimationMixer,
    BackSide,
    Box3,
    BufferAttribute,
    BufferGeometry,
    Clock,
    Color,
    CubeCamera,
    DirectionalLight,
    DoubleSide,
    Group,
    HalfFloatType,
    HemisphereLight,
    LineSegments,
    LoadingManager,
    Material,
    Mesh,
    MeshBasicMaterial,
    MeshNormalMaterial,
    MeshStandardMaterial,
    NeutralToneMapping,
    Object3D,
    PCFSoftShadowMap,
    PerspectiveCamera,
    PlaneGeometry,
    PMREMGenerator,
    Points,
    PointsMaterial,
    Scene,
    ShaderMaterial,
    ShadowMaterial,
    SphereGeometry,
    Sphere,
    Texture,
    Vector3,
    WebGLCubeRenderTarget,
    WebGLRenderer,
    type AnimationClip,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { ThreeMFLoader } from "three/addons/loaders/3MFLoader.js";
import { AMFLoader } from "three/addons/loaders/AMFLoader.js";
import { ColladaLoader } from "three/addons/loaders/ColladaLoader.js";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";
import { GCodeLoader } from "three/addons/loaders/GCodeLoader.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { KMZLoader } from "three/addons/loaders/KMZLoader.js";
import { LWOLoader } from "three/addons/loaders/LWOLoader.js";
import { OBJLoader } from "three/addons/loaders/OBJLoader.js";
import { PCDLoader } from "three/addons/loaders/PCDLoader.js";
import { PLYLoader } from "three/addons/loaders/PLYLoader.js";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import { TDSLoader } from "three/addons/loaders/TDSLoader.js";
import { USDLoader } from "three/addons/loaders/USDLoader.js";
import { USDZLoader } from "three/addons/loaders/USDZLoader.js";
import { VOXLoader } from "three/addons/loaders/VOXLoader.js";
import { VRMLLoader } from "three/addons/loaders/VRMLLoader.js";
import { VTKLoader } from "three/addons/loaders/VTKLoader.js";
import { XYZLoader } from "three/addons/loaders/XYZLoader.js";
import { Sky } from "three/addons/objects/Sky.js";
import type { CadFormat, CadMesh, CadReply, CadRequest } from "./cadTypes";
import type { ModelFormat } from "./modelFormat";
import type { ModelBackdrop, ModelLighting, ModelLook, ModelSurface } from "./modelLook";

/** What the model holds, for the viewer to state beside it. */
export type ModelStats =
    | { readonly kind: "mesh"; readonly triangles: number }
    | { readonly kind: "points"; readonly points: number }
    | { readonly kind: "lines"; readonly segments: number };

/** One model on screen: drawn into its host until it is disposed. */
export interface ModelScene {
    readonly stats: ModelStats;
    /** Shows the model the way `look` says, from the next frame. */
    lookApply(look: ModelLook): void;
    /** Puts the camera, the model's turn, and the lights back where they started. */
    viewReset(): void;
    dispose(): void;
}

/** A plain matte grey for formats that carry geometry and no material. */
const BARE_COLOR = 0xb4b4b4;
/** Fired clay: a warm, rough, unpainted surface that shows form and nothing else. */
const CLAY_COLOR = 0xd9d3ca;
/** Happy teal, the one accent the wireframe is drawn in. */
const WIRE_COLOR = 0x2baccc;
/** The direction the camera first looks from: above, in front, a little to the side. */
const VIEW_DIRECTION = new Vector3(0.9, 0.65, 1.4).normalize();
const FIELD_OF_VIEW = 40;
/** How fast the turntable and the circling lights go, in radians a second. */
const TURN_SPEED = 0.5;
/** How far the lights turn for each pixel of an Alt-drag. */
const LIGHT_DRAG_RADIANS = 0.01;

/**
 * Loads a model from an address and draws it into `host`.
 *
 * The bytes are fetched here rather than by each loader, so one signal stops
 * the read, and every reference a model makes to another file is refused: a
 * model is a document, and opening one must not make it fetch whatever it
 * names. Formats that pack their textures inside them still show them.
 */
export async function modelSceneOpen(
    host: HTMLElement,
    url: string,
    format: ModelFormat,
    look: ModelLook,
    signal: AbortSignal,
): Promise<ModelScene> {
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error(`The file could not be read (${String(response.status)}).`);
    const bytes = await response.arrayBuffer();
    signal.throwIfAborted();
    const parsed = await modelParse(bytes, format, signal);
    if (signal.aborted) {
        objectDispose(parsed.object);
        signal.throwIfAborted();
    }
    try {
        return sceneCreate(host, parsed.object, parsed.animations, look);
    } catch (error) {
        objectDispose(parsed.object);
        throw error;
    }
}

interface ParsedModel {
    readonly object: Object3D;
    readonly animations: readonly AnimationClip[];
}

/** A loading manager that lets a model read only what it carries inside itself. */
function selfContained(): LoadingManager {
    const manager = new LoadingManager();
    manager.setURLModifier((reference) =>
        reference.startsWith("data:") || reference.startsWith("blob:") ? reference : "data:,",
    );
    return manager;
}

async function modelParse(
    bytes: ArrayBuffer,
    format: ModelFormat,
    signal: AbortSignal,
): Promise<ParsedModel> {
    const manager = selfContained();
    const text = () => new TextDecoder().decode(bytes);
    switch (format) {
        case "glb":
        case "gltf": {
            // Its decoder ships as build assets beside the app: three names them
            // with `new URL(…, import.meta.url)`, which the bundler emits.
            const draco = new DRACOLoader();
            try {
                const gltf = await new GLTFLoader(manager)
                    .setDRACOLoader(draco)
                    .setMeshoptDecoder(MeshoptDecoder)
                    .parseAsync(bytes, "");
                return { object: gltf.scene, animations: gltf.animations };
            } finally {
                draco.dispose();
            }
        }
        case "stl":
            return bare(new STLLoader(manager).parse(bytes), "stl");
        case "ply":
            return bare(new PLYLoader(manager).parse(bytes), "ply");
        case "vtk":
            return bare(new VTKLoader(manager).parse(bytes, ""), "ply");
        case "xyz":
            // Typed as taking a callback; it parses synchronously and returns the geometry.
            return bare(
                (new XYZLoader(manager).parse as unknown as (data: string) => BufferGeometry)(
                    text(),
                ),
                "ply",
            );
        case "pcd":
            return still(new PCDLoader(manager).parse(bytes));
        case "obj":
            return still(new OBJLoader(manager).parse(text()));
        case "fbx": {
            const group = new FBXLoader(manager).parse(bytes, "");
            return { object: group, animations: group.animations };
        }
        case "3mf":
            return still(zUp(new ThreeMFLoader(manager).parse(bytes)));
        case "amf":
            return still(zUp(new AMFLoader(manager).parse(bytes)));
        case "3ds":
            return still(zUp(new TDSLoader(manager).parse(bytes, "")));
        case "dae": {
            const collada = new ColladaLoader(manager).parse(text(), "");
            if (collada === null) throw new Error("This is not a COLLADA document.");
            return { object: collada.scene, animations: collada.scene.animations };
        }
        case "kmz":
            return still(new KMZLoader(manager).parse(bytes).scene);
        case "usd":
            return still(new USDLoader(manager).parse(bytes));
        case "usdz":
            return still(new USDZLoader(manager).parse(bytes));
        case "wrl":
            return still(new VRMLLoader(manager).parse(text(), ""));
        case "gcode":
            // The loader stands the toolpath up itself.
            return still(new GCodeLoader(manager).parse(text()));
        case "vox":
            return still(new VOXLoader(manager).parse(bytes).scene);
        case "lwo": {
            const group = new Group();
            for (const mesh of new LWOLoader(manager).parse(bytes, "", "").meshes) group.add(mesh);
            return still(group);
        }
        case "step":
        case "iges":
        case "brep":
            return still(zUp(cadGroup(await cadRead(format, bytes, signal))));
    }
}

/** Tessellates a CAD file in a worker of its own, stopped as soon as the file is no longer wanted. */
function cadRead(
    format: CadFormat,
    bytes: ArrayBuffer,
    signal: AbortSignal,
): Promise<readonly CadMesh[]> {
    const worker = new Worker(new URL("./cadWorker.ts", import.meta.url), { type: "module" });
    return new Promise<readonly CadMesh[]>((resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        worker.onmessage = (event: MessageEvent<CadReply>) => {
            const reply = event.data;
            if (reply.type === "meshes") resolve(reply.meshes);
            else reject(new Error(reply.message));
        };
        worker.onerror = () => reject(new Error("The CAD reader stopped unexpectedly."));
        worker.postMessage({ format, bytes } satisfies CadRequest, [bytes]);
    }).finally(() => worker.terminate());
}

/** Builds the bodies of a CAD file, each face in its own color where the file colors it. */
function cadGroup(meshes: readonly CadMesh[]): Group {
    const group = new Group();
    const material = (rgb: readonly [number, number, number] | null) =>
        new MeshStandardMaterial({
            color: rgb ? new Color(rgb[0], rgb[1], rgb[2]) : BARE_COLOR,
            metalness: 0.1,
            roughness: 0.55,
            side: DoubleSide,
        });
    for (const body of meshes) {
        const geometry = new BufferGeometry();
        geometry.setAttribute("position", new BufferAttribute(body.position, 3));
        geometry.setIndex(new BufferAttribute(body.index, 1));
        if (body.normal) geometry.setAttribute("normal", new BufferAttribute(body.normal, 3));
        else geometry.computeVertexNormals();
        if (!body.faces.some((face) => face.color !== null)) {
            group.add(new Mesh(geometry, material(body.color)));
            continue;
        }
        const materials = [material(body.color)];
        for (const face of body.faces) {
            const index = face.color === null ? 0 : materials.push(material(face.color)) - 1;
            geometry.addGroup(face.first * 3, (face.last - face.first + 1) * 3, index);
        }
        group.add(new Mesh(geometry, materials));
    }
    return group;
}

function still(object: Object3D): ParsedModel {
    return { object, animations: [] };
}

/** Turns a Z-up model, as CAD and printing formats are, to stand up in a Y-up scene. */
function zUp(object: Object3D): Object3D {
    object.rotation.x = -Math.PI / 2;
    return object;
}

/**
 * Geometry with no material of its own. Without faces it is a point cloud,
 * drawn as points; anything else is a surface, lit on both sides because a
 * scan or a printed part is often open.
 */
function bare(geometry: BufferGeometry, format: "stl" | "ply"): ParsedModel {
    const colored = geometry.hasAttribute("color");
    if (format === "ply" && geometry.index === null) {
        const points = new Points(
            geometry,
            new PointsMaterial({
                color: colored ? 0xffffff : BARE_COLOR,
                size: 2,
                sizeAttenuation: false,
                vertexColors: colored,
            }),
        );
        return still(points);
    }
    // An STL states one normal per facet, which writers often leave as zero;
    // its facets share no vertices, so recomputing gives the same flat faces.
    if (format === "stl" || !geometry.hasAttribute("normal")) geometry.computeVertexNormals();
    const mesh = new Mesh(
        geometry,
        new MeshStandardMaterial({
            color: colored ? 0xffffff : BARE_COLOR,
            metalness: 0,
            roughness: 0.65,
            side: DoubleSide,
            vertexColors: colored,
        }),
    );
    return still(format === "stl" ? zUp(mesh) : mesh);
}

function statsOf(object: Object3D): ModelStats {
    let triangles = 0;
    let points = 0;
    let segments = 0;
    const count = (geometry: BufferGeometry) =>
        geometry.index?.count ?? geometry.getAttribute("position")?.count ?? 0;
    object.traverse((node) => {
        if (node instanceof Mesh)
            triangles += Math.floor(count(node.geometry as BufferGeometry) / 3);
        else if (node instanceof Points) points += count(node.geometry as BufferGeometry);
        else if (node instanceof LineSegments)
            segments += Math.floor(count(node.geometry as BufferGeometry) / 2);
    });
    if (triangles > 0 || (points === 0 && segments === 0)) return { kind: "mesh", triangles };
    return points >= segments ? { kind: "points", points } : { kind: "lines", segments };
}

/** One light of a setup, as a direction from the model and a strength. */
interface LightSpec {
    readonly from: readonly [number, number, number];
    readonly intensity: number;
    readonly shadow?: boolean;
}

/** A lighting setup: its lights, the sky-and-ground fill, and how much the backdrop lights it. */
interface LightingSpec {
    readonly lights: readonly LightSpec[];
    readonly hemisphere: number;
    readonly environment: number;
    /** The one light rides with the camera instead of standing in the scene. */
    readonly headlight?: boolean;
}

const LIGHTINGS: Readonly<Record<ModelLighting, LightingSpec>> = {
    // Key, fill, and a rim from behind: the classic three-point setup.
    studio: {
        lights: [
            { from: [-1, 1.2, 1], intensity: 2.2, shadow: true },
            { from: [1.3, 0.5, 0.8], intensity: 0.6 },
            { from: [0.2, 0.9, -1.4], intensity: 1.3 },
        ],
        hemisphere: 0.5,
        environment: 0.6,
    },
    // An overcast day: mostly the sky, one gentle light from overhead.
    soft: {
        lights: [{ from: [0.2, 1.6, 0.5], intensity: 0.8, shadow: true }],
        hemisphere: 1.3,
        environment: 1,
    },
    // One hard light low from the side, and little else.
    dramatic: {
        lights: [{ from: [-1.6, 0.55, 0.3], intensity: 4, shadow: true }],
        hemisphere: 0.04,
        environment: 0.08,
    },
    // Two lights from behind, outlining the silhouette.
    rim: {
        lights: [
            { from: [1.3, 0.7, -1], intensity: 3 },
            { from: [-1.3, 0.7, -1], intensity: 3 },
            { from: [0, 0.6, 1.2], intensity: 0.35, shadow: true },
        ],
        hemisphere: 0.1,
        environment: 0.2,
    },
    // A lamp on the camera, so whatever faces the reader is lit.
    headlight: {
        lights: [{ from: [0.4, 0.8, 1], intensity: 2 }],
        hemisphere: 0.3,
        environment: 0.4,
        headlight: true,
    },
};

type BackdropSpec =
    | { readonly kind: "theme" }
    | { readonly kind: "room"; readonly blur: number }
    /** A daylight sky, its sun at an elevation, scattering as turbidity and rayleigh say. */
    | {
          readonly kind: "sky";
          readonly elevation: number;
          readonly turbidity: number;
          readonly rayleigh: number;
          readonly exposure: number;
      }
    /** A plain vertical gradient: a seamless paper sweep, or a darkening dusk. */
    | { readonly kind: "gradient"; readonly top: number; readonly bottom: number };

const BACKDROPS: Readonly<Record<ModelBackdrop, BackdropSpec>> = {
    theme: { kind: "theme" },
    studio: { kind: "room", blur: 0.55 },
    sky: { kind: "sky", elevation: 35, turbidity: 2, rayleigh: 1, exposure: 0.55 },
    sunset: { kind: "sky", elevation: 3, turbidity: 6, rayleigh: 2, exposure: 1.1 },
    dusk: { kind: "gradient", top: 0x24355c, bottom: 0x06080f },
    paper: { kind: "gradient", top: 0xffffff, bottom: 0xcfcac2 },
};

/** A backdrop made ready: what is drawn behind the model, and what lights it. */
interface Backdrop {
    readonly background: Texture | null;
    readonly blur: number;
    readonly environment: Texture;
    readonly exposure: number;
    dispose(): void;
}

function backdropBuild(
    renderer: WebGLRenderer,
    pmrem: PMREMGenerator,
    spec: BackdropSpec,
): Backdrop {
    if (spec.kind === "theme" || spec.kind === "room") {
        const room = new RoomEnvironment();
        const target = pmrem.fromScene(room, 0.04);
        room.dispose();
        return {
            background: spec.kind === "room" ? target.texture : null,
            blur: spec.kind === "room" ? spec.blur : 0,
            environment: target.texture,
            exposure: 1,
            dispose: () => target.dispose(),
        };
    }
    // Sky and gradient are drawn once into a cube, which is both what stands
    // behind the model, sharp, and what its reflections are filtered from.
    const source = new Scene();
    let exposure = 1;
    let sourceDispose: () => void;
    if (spec.kind === "sky") {
        const sky = new Sky();
        sky.scale.setScalar(1000);
        const uniforms = sky.material.uniforms as Record<string, { value: unknown }>;
        uniforms.turbidity!.value = spec.turbidity;
        uniforms.rayleigh!.value = spec.rayleigh;
        uniforms.cloudCoverage!.value = 0.25;
        const elevation = (spec.elevation * Math.PI) / 180;
        // The sun stands where the studio key light does, so shadows agree with the sky.
        uniforms.sunPosition!.value = new Vector3(
            -Math.cos(elevation) * Math.SQRT1_2,
            Math.sin(elevation),
            Math.cos(elevation) * Math.SQRT1_2,
        );
        source.add(sky);
        exposure = spec.exposure;
        sourceDispose = () => {
            sky.geometry.dispose();
            sky.material.dispose();
        };
    } else {
        const geometry = new SphereGeometry(500, 32, 16);
        const material = new ShaderMaterial({
            side: BackSide,
            depthWrite: false,
            uniforms: {
                top: { value: new Color(spec.top) },
                bottom: { value: new Color(spec.bottom) },
            },
            vertexShader: `
                varying vec3 direction;
                void main() {
                    direction = normalize(position);
                    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
                }`,
            fragmentShader: `
                uniform vec3 top;
                uniform vec3 bottom;
                varying vec3 direction;
                void main() {
                    float t = smoothstep(-0.35, 0.75, direction.y);
                    gl_FragColor = vec4(mix(bottom, top, t), 1.0);
                }`,
        });
        source.add(new Mesh(geometry, material));
        sourceDispose = () => {
            geometry.dispose();
            material.dispose();
        };
    }
    const cube = new WebGLCubeRenderTarget(512, { type: HalfFloatType });
    new CubeCamera(0.1, 2000, cube).update(renderer, source);
    const filtered = pmrem.fromCubemap(cube.texture);
    sourceDispose();
    return {
        background: cube.texture,
        blur: 0,
        environment: filtered.texture,
        exposure,
        dispose: () => {
            cube.dispose();
            filtered.dispose();
        },
    };
}

/** The shared materials a surface mode draws every mesh in; `original` keeps each mesh's own. */
function surfaceMaterials(): Record<Exclude<ModelSurface, "original">, Material> {
    return {
        clay: new MeshStandardMaterial({
            color: CLAY_COLOR,
            metalness: 0,
            roughness: 0.92,
            side: DoubleSide,
        }),
        wireframe: new MeshBasicMaterial({ color: WIRE_COLOR, wireframe: true }),
        normals: new MeshNormalMaterial({ side: DoubleSide }),
    };
}

function sceneCreate(
    host: HTMLElement,
    model: Object3D,
    animations: readonly AnimationClip[],
    initialLook: ModelLook,
): ModelScene {
    // Centre the model on the origin, so orbiting turns it about its own
    // middle; the turntable turns it about its own vertical axis.
    const turntable = new Group();
    const pivot = new Group();
    pivot.add(model);
    turntable.add(pivot);
    turntable.updateMatrixWorld(true);
    const box = new Box3().setFromObject(turntable);
    if (box.isEmpty()) throw new Error("This model has nothing in it to show.");
    const center = box.getCenter(new Vector3());
    pivot.position.sub(center);
    const floor = box.min.y - center.y;
    const radius = Math.max(box.getBoundingSphere(new Sphere()).radius, 1e-6);

    let renderer: WebGLRenderer;
    try {
        renderer = new WebGLRenderer({ alpha: true, antialias: true });
    } catch {
        throw new Error("This computer could not start drawing in 3D.");
    }
    renderer.setPixelRatio(Math.min(globalThis.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0);
    renderer.toneMapping = NeutralToneMapping;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = PCFSoftShadowMap;
    const canvas = renderer.domElement;
    canvas.className = "happy-model-viewer__canvas";
    canvas.dataset.happyDesktopUi = "model-viewer-canvas";
    host.append(canvas);

    const scene = new Scene();
    const pmrem = new PMREMGenerator(renderer);
    scene.add(turntable);

    // Every mesh casts a shadow on a floor that is only ever the shadow: the
    // backdrop shows through everywhere else.
    const originals = new Map<Mesh, Material | Material[]>();
    model.traverse((node) => {
        if (node instanceof Mesh) {
            node.castShadow = true;
            node.receiveShadow = true;
            originals.set(node, node.material as Material | Material[]);
        }
    });
    const surfaces = surfaceMaterials();
    const ground = new Mesh(
        new PlaneGeometry(radius * 12, radius * 12),
        new ShadowMaterial({ opacity: 0.22 }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = floor - radius * 0.002;
    ground.receiveShadow = true;
    scene.add(ground);

    const camera = new PerspectiveCamera(FIELD_OF_VIEW, 1, radius / 200, radius * 200);
    scene.add(camera);

    // The lights stand on a rig that turns about the model, so circling them
    // keeps the setup's shape; the backdrop turns with them.
    const rig = new Group();
    scene.add(rig);
    const hemisphere = new HemisphereLight(0xffffff, 0x404040, 1);
    scene.add(hemisphere);
    let lights: DirectionalLight[] = [];

    const controls = new OrbitControls(camera, canvas);
    controls.minDistance = radius * 0.05;
    controls.maxDistance = radius * 40;
    controls.listenToKeyEvents(host);

    let look = initialLook;
    let lightAngle = 0;
    let lightDrag: { x: number; angle: number } | undefined;
    const backdrops = new Map<ModelBackdrop, Backdrop>();

    const lightsDispose = () => {
        for (const light of lights) {
            light.removeFromParent();
            light.shadow.map?.dispose();
            light.dispose();
        }
        lights = [];
    };

    const lightingApply = (lighting: ModelLighting) => {
        lightsDispose();
        const spec = LIGHTINGS[lighting];
        lights = spec.lights.map((source) => {
            const light = new DirectionalLight(0xffffff, source.intensity);
            light.position
                .set(...source.from)
                .normalize()
                .multiplyScalar(radius * 4);
            if (source.shadow) {
                light.castShadow = true;
                light.shadow.mapSize.set(2048, 2048);
                // Wide enough to hold the long shadow of a light low on the horizon.
                const reach = radius * 3;
                const shadowCamera = light.shadow.camera;
                shadowCamera.left = -reach;
                shadowCamera.right = reach;
                shadowCamera.top = reach;
                shadowCamera.bottom = -reach;
                shadowCamera.near = radius * 0.5;
                shadowCamera.far = radius * 9;
                shadowCamera.updateProjectionMatrix();
                light.shadow.bias = -0.001;
                light.shadow.normalBias = radius * 0.015;
                light.shadow.radius = 4;
            }
            (spec.headlight ? camera : rig).add(light);
            return light;
        });
        hemisphere.intensity = spec.hemisphere;
        scene.environmentIntensity = spec.environment;
    };

    const backdropApply = (name: ModelBackdrop) => {
        let backdrop = backdrops.get(name);
        if (backdrop === undefined) {
            backdrop = backdropBuild(renderer, pmrem, BACKDROPS[name]);
            backdrops.set(name, backdrop);
        }
        scene.environment = backdrop.environment;
        scene.background = backdrop.background;
        scene.backgroundBlurriness = backdrop.blur;
        renderer.toneMappingExposure = backdrop.exposure;
    };

    const surfaceApply = (surface: ModelSurface) => {
        for (const [mesh, original] of originals)
            mesh.material = surface === "original" ? original : surfaces[surface];
        // A wireframe or a normal map is a diagram, not an object on a floor.
        ground.visible = originals.size > 0 && (surface === "original" || surface === "clay");
    };

    const anglesApply = () => {
        rig.rotation.y = lightAngle;
        scene.environmentRotation.y = lightAngle;
        scene.backgroundRotation.y = lightAngle;
    };

    // A model that moves plays its first animation. Otherwise the scene draws
    // only when something changes, so an open model costs nothing at rest.
    const reducedMotion =
        globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    const clip = animations[0];
    const mixer = clip !== undefined && !reducedMotion ? new AnimationMixer(model) : undefined;
    if (mixer && clip) mixer.clipAction(clip).play();
    const clock = new Clock();
    let looping = false;

    let frame = 0;
    const render = () => {
        frame = 0;
        renderer.render(scene, camera);
    };
    const renderRequest = () => {
        if (frame === 0 && !looping) frame = requestAnimationFrame(render);
    };
    controls.addEventListener("change", renderRequest);

    const loopSync = () => {
        const wanted = mixer !== undefined || look.turntable || look.lightSpin;
        if (wanted === looping) return;
        looping = wanted;
        if (!wanted) {
            renderer.setAnimationLoop(null);
            renderRequest();
            return;
        }
        clock.getDelta();
        renderer.setAnimationLoop(() => {
            const delta = Math.min(clock.getDelta(), 0.1);
            mixer?.update(delta);
            if (look.turntable) turntable.rotation.y += delta * TURN_SPEED;
            if (look.lightSpin && lightDrag === undefined) {
                lightAngle += delta * TURN_SPEED;
                anglesApply();
            }
            renderer.render(scene, camera);
        });
    };

    const lookApply = (next: ModelLook) => {
        if (next.lighting !== look.lighting || lights.length === 0) lightingApply(next.lighting);
        look = next;
        backdropApply(next.backdrop);
        surfaceApply(next.surface);
        loopSync();
        renderRequest();
    };

    // Alt-drag turns the lights instead of the camera. It is taken in the
    // capture phase, before the orbit controls on the canvas see the press.
    const lightDragStart = (event: PointerEvent) => {
        if (!event.altKey || event.button !== 0) return;
        event.stopPropagation();
        event.preventDefault();
        host.setPointerCapture(event.pointerId);
        lightDrag = { x: event.clientX, angle: lightAngle };
    };
    const lightDragMove = (event: PointerEvent) => {
        if (lightDrag === undefined) return;
        lightAngle = lightDrag.angle + (event.clientX - lightDrag.x) * LIGHT_DRAG_RADIANS;
        anglesApply();
        renderRequest();
    };
    const lightDragEnd = (event: PointerEvent) => {
        if (lightDrag === undefined) return;
        lightDrag = undefined;
        if (host.hasPointerCapture(event.pointerId)) host.releasePointerCapture(event.pointerId);
    };
    host.addEventListener("pointerdown", lightDragStart, { capture: true });
    host.addEventListener("pointermove", lightDragMove);
    host.addEventListener("pointerup", lightDragEnd);
    host.addEventListener("pointercancel", lightDragEnd);

    const viewReset = () => {
        // Fit the whole bounding sphere through the narrower of the two angles.
        const vertical = (FIELD_OF_VIEW * Math.PI) / 180;
        const horizontal = 2 * Math.atan(Math.tan(vertical / 2) * camera.aspect);
        const distance = (radius / Math.sin(Math.min(vertical, horizontal) / 2)) * 1.05;
        camera.position.copy(VIEW_DIRECTION).multiplyScalar(distance);
        controls.target.set(0, 0, 0);
        controls.update();
        turntable.rotation.y = 0;
        lightAngle = 0;
        anglesApply();
        renderRequest();
    };

    const resize = () => {
        const width = Math.max(1, host.clientWidth);
        const height = Math.max(1, host.clientHeight);
        renderer.setSize(width, height, false);
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
        renderRequest();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(host);
    resize();
    lookApply(initialLook);
    viewReset();

    return {
        stats: statsOf(model),
        lookApply,
        viewReset,
        dispose: () => {
            if (frame !== 0) cancelAnimationFrame(frame);
            renderer.setAnimationLoop(null);
            mixer?.stopAllAction();
            observer.disconnect();
            host.removeEventListener("pointerdown", lightDragStart, { capture: true });
            host.removeEventListener("pointermove", lightDragMove);
            host.removeEventListener("pointerup", lightDragEnd);
            host.removeEventListener("pointercancel", lightDragEnd);
            controls.dispose();
            for (const [mesh, original] of originals) mesh.material = original;
            objectDispose(turntable);
            for (const material of Object.values(surfaces)) material.dispose();
            ground.geometry.dispose();
            (ground.material as Material).dispose();
            lightsDispose();
            for (const backdrop of backdrops.values()) backdrop.dispose();
            pmrem.dispose();
            renderer.dispose();
            renderer.forceContextLoss();
            canvas.remove();
        },
    };
}

/** Releases every GPU resource a model holds: geometry, materials, and their textures. */
function objectDispose(object: Object3D) {
    object.traverse((node) => {
        if (!(node instanceof Mesh || node instanceof Points || node instanceof LineSegments))
            return;
        (node.geometry as BufferGeometry).dispose();
        const materials: Material[] = Array.isArray(node.material)
            ? (node.material as Material[])
            : [node.material as Material];
        for (const material of materials) {
            for (const value of Object.values(material))
                if (value instanceof Texture) value.dispose();
            material.dispose();
        }
    });
}
