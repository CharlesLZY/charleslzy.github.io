// Easter egg: a pair of 3D dice lying on the page. They can roll anywhere on it.
//
//   - tap a die                     -> it hops and re-rolls
//   - drag a die                    -> it's lifted and follows the pointer; let go while moving to throw it
//   - press and hold a die          -> the other die jumps into your hand too: throw both, or let go to roll them
//   - shake while holding           -> the dice rattle and tumble in your hand
//   - Space / Enter on the anchor   -> both dice roll (keyboard)
//   - dice thrown away from the anchor -> the anchor shows their empty spots; clicking it
//                                       (or Space / Enter) flies them back home
//
// How it fits into the page:
//   - The dice live in page coordinates: a point on the floor maps to a page pixel by a plain
//     scale, so the dice stay put relative to the text when you scroll, like objects lying on
//     the page. That needs a camera without perspective: an orthographic camera tilted
//     VIEW_ANGLE from straight down, so you still see the dice's front faces.
//   - The canvas is a "window" laid over the part of the page you're looking at (or over the
//     whole page when it's short). It's positioned in the page, so it scrolls natively with
//     the content; when you scroll near its edge, it's moved and redrawn in one go.
//   - The canvas ignores the pointer (pointer-events: none). Input is watched on window; only
//     a press that actually lands on a die is taken over. Links, text selection and scrolling
//     work as if the dice weren't there. Elements marked data-dice-ignore (the debug panel)
//     are never taken over.
//   - The dice start out resting on `anchor`, an empty spot next to the intro.
//
// The feel (throw strength, friction, bounce, shaking...) lives in diceTuning.js and can be
// tuned live with the debug panel (?debug). three.js renders, cannon-es does the physics.
// The render loop only runs while something moves.

import {
  CanvasTexture,
  DirectionalLight,
  HemisphereLight,
  Mesh,
  MeshStandardMaterial,
  NeutralToneMapping,
  OrthographicCamera,
  PCFShadowMap,
  Plane,
  PlaneGeometry,
  PMREMGenerator,
  Raycaster,
  Scene,
  ShadowMaterial,
  SRGBColorSpace,
  Vector2,
  Vector3,
  WebGLRenderer,
} from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import * as CANNON from "cannon-es";
import { DEFAULTS } from "./diceTuning.js";
import { useImpactFriction } from "./impactFriction.js";

// ---------- Fixed settings (the tunable ones are in diceTuning.js) ----------

const VIEW_ANGLE = (28 * Math.PI) / 180; // camera tilt from straight down
const COS = Math.cos(VIEW_ANGLE);
const TAN = Math.tan(VIEW_ANGLE);

const STEP = 1 / 120;        // physics step: small, so fast dice can't sink deep into each other
const CEILING = 4;           // invisible lid, high enough not to stop a throw
const HOLD_MAX_ACCEL = 1500; // cap on the hold spring, so a far-away die flies in fast but under control
const TAP_MS = 250;          // a press shorter than this without moving is a tap
const FLICK_MIN = 12;        // after a tap or a put-down, the pointer must speed past this (dice/s) to flick
const FLICK_SPAN_MS = 40;    // a flick's speed is measured over the pointer's last this-many ms
const FLAT_DOT = 0.94;       // a die is "flat" when one of its axes points this close to straight up
const MAX_NUDGES = 4;        // give up re-nudging a die that rests on an edge after this many tries
const REF_GRAVITY = 50;      // the tosses, hops and nudges below are written for this gravity (see pace())

const FULL_PAGE_SCREENS = 2.2; // a page up to this many screens tall gets one canvas over all of it
const WINDOW_SCREENS = 1.6;    // otherwise the canvas is this many screens tall and follows the scroll
const MAX_CANVAS_PX = 4096;    // keep the drawing buffer within what every GPU supports

const DIE_COLOR = "#3c3c3c";
const PIP_COLOR = "#fbbf24";

// Pips per face, in BoxGeometry's material order (+x, -x, +y, -y, +z, -z).
// Opposite faces add up to 7, like a real die.
const FACE_VALUES = [3, 4, 1, 6, 2, 5];
const PIPS = {
  1: [[0, 0]],
  2: [[-1, -1], [1, 1]],
  3: [[-1, -1], [0, 0], [1, 1]],
  4: [[-1, -1], [1, -1], [-1, 1], [1, 1]],
  5: [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]],
  6: [[-1, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [1, 1]],
};

const AXES = [new CANNON.Vec3(1, 0, 0), new CANNON.Vec3(0, 1, 0), new CANNON.Vec3(0, 0, 1)];

const rand = (min, max) => min + Math.random() * (max - min);
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

/** Angular velocity of the given size around a random axis */
function randomSpin(size) {
  const v = new CANNON.Vec3(rand(-1, 1), rand(-1, 1), rand(-1, 1));
  v.normalize();
  v.scale(size, v);
  return v;
}

/**
 * @param {{ anchor: HTMLElement, count?: number, tuning?: Partial<typeof DEFAULTS> }} options
 *   anchor: where the dice rest at first; also the keyboard target for rolling
 *   tuning: overrides for the values in diceTuning.js
 * @returns {{ roll(): void, tuning: typeof DEFAULTS, applyTuning(): void, getStats(): object }}
 *   Change values on `tuning`, then call applyTuning() to make them take effect.
 */
export function createDiceTray({ anchor, count = 2, tuning = {} }) {
  const tune = { ...DEFAULTS, ...tuning };

  // Live readouts for the debug panel. `release` explains the last let-go: what it became and why.
  const stats = { release: null };

  /** On-screen size of a die in CSS px: a bit smaller on phones */
  const diePixels = () => Math.round(clamp(window.innerWidth * 0.055, 36, 48) * tune.dieSize);

  // ---------- Layer, renderer, scene, camera ----------

  // Throws if WebGL is unavailable; the caller then simply leaves the dice out
  const renderer = new WebGLRenderer({ antialias: true, alpha: true, powerPreference: "low-power" });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  renderer.toneMapping = NeutralToneMapping;
  const canvas = renderer.domElement;

  const layer = document.createElement("div");
  layer.className = "dice-layer";
  layer.setAttribute("aria-hidden", "true");
  layer.appendChild(canvas);
  document.body.appendChild(layer);

  const scene = new Scene();
  const pmrem = new PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture; // soft reflections

  scene.add(new HemisphereLight(0xffffff, 0x2a2a2a, 0.7));
  const sun = new DirectionalLight(0xffffff, 2.4);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.radius = 4;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.02;
  scene.add(sun, sun.target);

  // Invisible floor that only shows shadows, so the dice sit right on the page
  const floor = new Mesh(new PlaneGeometry(400, 400), new ShadowMaterial({ opacity: 0.4 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  const camera = new OrthographicCamera(-1, 1, 1, -1, 0.1, 200);
  camera.up.set(0, 0, -1); // screen up = toward the top of the page
  const viewDir = new Vector3(0, Math.cos(VIEW_ANGLE), Math.sin(VIEW_ANGLE)); // from target to camera

  // ---------- Physics world ----------

  const world = new CANNON.World();
  world.allowSleep = true;
  useImpactFriction(world);
  world.solver.iterations = 20; // box-on-box contacts have several points; more iterations = cleaner hits
  // cannon-es caps each step's friction impulse at friction × |frictionGravity| × mass, i.e. it
  // treats a force as an impulse. Left at the default (the gravity vector) friction is ~1/STEP
  // times too strong at an impact: a struck die stays glued to the floor. Scaling by STEP makes
  // the cap the impulse that gravity's normal force allows per step. (Set in applyTuning.)
  world.frictionGravity = new CANNON.Vec3();

  const diceMat = new CANNON.Material("dice");
  const floorMat = new CANNON.Material("floor");
  const wallMat = new CANNON.Material("wall");
  // Friction and bounce come from the tuning (applyTuning). Stiff contacts keep hits crisp.
  const hard = { contactEquationStiffness: 1e8, contactEquationRelaxation: 3 };
  const floorContact = new CANNON.ContactMaterial(diceMat, floorMat, hard);
  const wallContact = new CANNON.ContactMaterial(diceMat, wallMat, { friction: 0.1, ...hard });
  const diceContact = new CANNON.ContactMaterial(diceMat, diceMat, hard);
  [floorContact, wallContact, diceContact].forEach((c) => world.addContactMaterial(c));

  const floorBody = new CANNON.Body({ mass: 0, material: floorMat, shape: new CANNON.Plane() });
  floorBody.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
  world.addBody(floorBody);

  let walls = [];
  let bounds = { xMin: 0, xMax: 10, zMin: 0, zMax: 10 };

  // Held dice hang on a spring toward their spot in the hand. Being a force (not a set
  // velocity), held dice still collide like normal dice instead of bulldozing the other one.
  // The force is added after each physics step (postStep), for the next one.
  let grab = null; // { dice: [...], pointerId, target, shake, ... } while dice are held
  const steer = new CANNON.Vec3();
  const spin = new CANNON.Vec3();
  world.addEventListener("postStep", holdStep);
  world.addEventListener("postStep", flyStep);

  function holdStep() {
    if (!grab) return;
    // 0 = hand calm or just dragging, 1 = shaken hard
    const s = Math.max(0, (grab.shake - tune.shakeStart) / (1 - tune.shakeStart));
    const t = performance.now() / 1000;
    const n = grab.dice.length;
    const hand = grab.velocity;
    const k = tune.holdStiffness * (1 - 0.5 * s); // shaken dice sit looser in the hand
    const c = tune.holdDamping * (1 - 0.3 * s);
    grab.dice.forEach((die, i) => {
      const b = die.body;
      // Each die has its spot in the hand (side by side). Shaken dice slosh around it: a pair
      // moves closer and swings side to side in opposite directions, so the two knock together.
      const wobble = s * tune.shakeWobble;
      const side = i % 2 ? 1 : -1;
      const gap = tune.pairGap - 0.35 * s;
      const tx = grab.target.x + (i - (n - 1) / 2) * gap + side * Math.sin(t * 11) * wobble;
      const ty = grab.target.y + Math.abs(Math.sin(t * 9 + die.phase)) * wobble;
      const tz = grab.target.z + Math.cos(t * 8 + die.phase * 2) * wobble;

      // Spring toward the spot, damped relative to the hand's own motion, plus holding it up
      steer.set(
        k * (tx - b.position.x) + c * (hand.x - b.velocity.x),
        k * (ty - b.position.y) + c * (hand.y - b.velocity.y),
        k * (tz - b.position.z) + c * (hand.z - b.velocity.z),
      );
      const a = steer.length();
      if (a > HOLD_MAX_ACCEL) steer.scale(HOLD_MAX_ACCEL / a, steer);
      steer.y += tune.gravity;
      steer.scale(b.mass, steer);
      b.force.vadd(steer, b.force);

      if (s > 0) {
        // Tumble toward this die's current spin, faster the harder the shake
        spin.copy(die.spin);
        spin.scale(s, spin);
        b.angularVelocity.lerp(spin, 0.12, b.angularVelocity);
      } else {
        // Calm hand: the dice settle and stay however they ended up
        b.angularVelocity.scale(0.9, b.angularVelocity);
      }
    });
    grab.shake *= Math.exp(-STEP / tune.shakeFade);
  }

  // ---------- Dice ----------

  const dieGeometry = new RoundedBoxGeometry(1, 1, 1, 4, 0.14);
  const dieShape = new CANNON.Box(new CANNON.Vec3(0.5, 0.5, 0.5));
  const dieMaterials = FACE_VALUES.map((v) => new MeshStandardMaterial({
    map: makeFaceTexture(v, renderer),
    roughness: 0.38,
    metalness: 0,
    envMapIntensity: 0.9,
  }));
  const dice = [];

  function addDie(x, z) {
    const mesh = new Mesh(dieGeometry, dieMaterials);
    mesh.castShadow = true;
    mesh.receiveShadow = true;

    const body = new CANNON.Body({
      mass: 1, shape: dieShape, material: diceMat,
      sleepSpeedLimit: 0.25, sleepTimeLimit: 0.35,
    });
    body.position.set(clampX(x), 1, clampZ(z));
    body.quaternion.setFromEuler(rand(0, 6.3), rand(0, 6.3), rand(0, 6.3));

    const die = { mesh, body, phase: rand(0, 6.3), spin: randomSpin(tune.shakeSpin) };
    mesh.userData.die = die;
    // A haptic tick on impact, longer for harder hits (dice knocking in a shaken hand count too)
    body.addEventListener("collide", (e) => {
      const impact = Math.abs(e.contact.getImpactVelocityAlongNormal());
      const inHand = grab?.dice.includes(die);
      if (impact > (inHand ? 1.5 : 5)) buzz(Math.round(clamp(impact * 1.5, 4, 20)));
    });
    scene.add(mesh);
    world.addBody(body);
    dice.push(die);
  }

  // How close the die is to lying flat on one of its faces (1 = perfectly flat)
  const axis = new CANNON.Vec3();
  function flatness(die) {
    let best = 0;
    for (const a of AXES) {
      die.body.quaternion.vmult(a, axis);
      best = Math.max(best, Math.abs(axis.y));
    }
    return best;
  }

  // ---------- Page <-> world ----------
  // World x = page x / px, world z = page y / (px * COS). One world unit is one die.

  let px = diePixels();                 // CSS px per world unit
  let pageWidth = 0;
  let pageHeight = 0;
  const view = { top: 0, height: 0 };   // the canvas window, in page px

  function measurePage() {
    px = diePixels();
    pageWidth = document.documentElement.clientWidth;
    // The body's box holds all the page content (the dice layer is absolute, so it doesn't count)
    pageHeight = Math.round(Math.max(document.body.getBoundingClientRect().bottom + window.scrollY, window.innerHeight));
  }

  // Walls around the whole page. The top wall sits low enough that a die touching the lid
  // is still drawn below the top of the page.
  function fitWorld() {
    const m = 0.05;
    bounds = {
      xMin: m,
      xMax: pageWidth / px - m,
      zMin: CEILING * TAN + m,
      zMax: pageHeight / (px * COS) - m,
    };
    buildWalls();
    for (const d of dice) {
      const p = d.body.position;
      if (p.x !== clampX(p.x) || p.z !== clampZ(p.z)) {
        p.set(clampX(p.x), Math.max(p.y, 1), clampZ(p.z));
        d.body.wakeUp();
      }
    }
  }

  // Positions a die's center can take without going through a wall
  const clampX = (x) => clamp(x, bounds.xMin + 0.55, bounds.xMax - 0.55);
  const clampZ = (z) => clamp(z, bounds.zMin + 0.55, bounds.zMax - 0.55);

  function buildWalls() {
    walls.forEach((b) => world.removeBody(b));
    const { xMin, xMax, zMin, zMax } = bounds;
    const cx = (xMin + xMax) / 2;
    const cz = (zMin + zMax) / 2;
    const hx = (xMax - xMin) / 2 + 1;
    const hz = (zMax - zMin) / 2 + 1;
    const T = 1; // thick walls so fast dice can't tunnel through
    const box = (x, y, z, ex, ey, ez) => {
      const b = new CANNON.Body({ mass: 0, material: wallMat, shape: new CANNON.Box(new CANNON.Vec3(ex, ey, ez)) });
      b.position.set(x, y, z);
      world.addBody(b);
      return b;
    };
    walls = [
      box(xMin - T, 5, cz, T, 10, hz),
      box(xMax + T, 5, cz, T, 10, hz),
      box(cx, 5, zMin - T, hx, 10, T),
      box(cx, 5, zMax + T, hx, 10, T),
      box(cx, CEILING + T, cz, hx, T, hz),
    ];
  }

  // Size the canvas window: the whole page if it's short, otherwise a band that follows the scroll
  function fitView() {
    const vh = window.innerHeight;
    view.height = pageHeight <= vh * FULL_PAGE_SCREENS ? pageHeight : Math.round(vh * WINDOW_SCREENS);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2, MAX_CANVAS_PX / view.height, MAX_CANVAS_PX / pageWidth));
    renderer.setSize(pageWidth, view.height); // also sets the canvas CSS size
    layer.style.height = `${view.height}px`;
    camera.left = -pageWidth / (2 * px);
    camera.right = pageWidth / (2 * px);
    camera.top = view.height / (2 * px);
    camera.bottom = -view.height / (2 * px);
    moveView(true);
  }

  // Keep the window over what's on screen. Moving it and redrawing happen together, so the
  // dice never jump.
  function moveView(force = false) {
    const vh = window.innerHeight;
    const y = window.scrollY;
    const pad = vh * 0.08;
    const needTop = Math.max(0, y - pad);
    const needBottom = Math.min(pageHeight, y + vh + pad);
    if (!force && view.top <= needTop && view.top + view.height >= needBottom) return;

    view.top = Math.round(clamp(y - (view.height - vh) / 2, 0, Math.max(0, pageHeight - view.height)));
    layer.style.top = `${view.top}px`;

    const tx = pageWidth / (2 * px);
    const tz = (view.top + view.height / 2) / (px * COS);
    camera.position.set(tx, 0, tz).addScaledVector(viewDir, 50);
    camera.lookAt(tx, 0, tz);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    floor.position.set(tx, 0, tz);
    render();
  }

  function relayout() {
    measurePage();
    fitWorld();
    fitView();
    if (!running) checkHome();
    wake();
  }

  // ---------- Tuning ----------

  const liftPlane = new Plane(new Vector3(0, 1, 0), 0);

  // Push the values in `tune` into the physics objects that hold a copy of them
  function applyTuning() {
    world.gravity.set(0, -tune.gravity, 0);
    world.frictionGravity.set(0, tune.gravity * STEP, 0);
    floorContact.friction = tune.floorFriction;
    floorContact.restitution = tune.floorBounce;
    diceContact.friction = tune.diceFriction;
    diceContact.restitution = tune.diceBounce;
    wallContact.restitution = tune.wallBounce;
    for (const d of dice) {
      d.body.linearDamping = tune.linearDamping;
      d.body.angularDamping = tune.angularDamping;
      d.body.wakeUp();
    }
    liftPlane.constant = -tune.lift;
    if (pageWidth && diePixels() !== px) relayout(); // die size changed
    wake();
  }

  // ---------- Rendering ----------

  // The shadow map only needs to cover the dice, wherever they are on the page
  function aimShadow() {
    if (!dice.length) return;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const d of dice) {
      const p = d.body.position;
      x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x);
      z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z);
    }
    const cx = (x0 + x1) / 2;
    const cz = (z0 + z1) / 2;
    const reach = Math.max(x1 - x0, z1 - z0) / 2 + 3;
    sun.target.position.set(cx, 0, cz);
    sun.position.set(cx - 6, 16, cz - 6); // light from the top left: shadows fall down-right
    const s = sun.shadow.camera;
    s.left = -reach; s.right = reach; s.top = reach; s.bottom = -reach;
    s.near = 1; s.far = 60;
    s.updateProjectionMatrix();
  }

  function render() {
    for (const d of dice) {
      d.mesh.position.copy(d.body.position);
      d.mesh.quaternion.copy(d.body.quaternion);
    }
    aimShadow();
    renderer.render(scene, camera);
  }

  // ---------- Rolling ----------

  let settling = false; // dice were thrown; check they end up flat once they stop
  let nudges = 0;

  // Gravity sets how quick everything is. The tosses, hops and nudges here are written for
  // REF_GRAVITY; scaling their speeds (and spins) by this keeps the same height and arc, and
  // the same turns in the air, at any gravity: they just play out faster.
  const pace = () => Math.sqrt(tune.gravity / REF_GRAVITY);

  function toss(die, power = 1) {
    const b = die.body;
    const k = power * pace();
    b.wakeUp();
    b.velocity.set(rand(-5, 5) * k, rand(7, 10) * k, rand(-3, 3) * k);
    b.angularVelocity.set(rand(-22, 22) * k, rand(-22, 22) * k, rand(-22, 22) * k);
  }

  function roll() {
    flights.forEach((_, d) => land(d));
    dice.forEach((d) => toss(d));
    buzz(10);
    afterThrow();
  }

  function afterThrow() {
    settling = true;
    nudges = 0;
    wake();
  }

  // Hop a die that came to rest on an edge, with a little random push
  function nudge(d) {
    const k = pace();
    d.body.wakeUp();
    d.body.velocity.set(rand(-1.5, 1.5) * k, 6 * k, rand(-1.5, 1.5) * k);
    d.body.angularVelocity.set(rand(-8, 8) * k, rand(-8, 8) * k, rand(-8, 8) * k);
  }

  // ---------- Loop (runs only while something moves) ----------

  let running = false;
  let lastTime = 0;

  function wake() {
    if (running) return;
    running = true;
    lastTime = performance.now();
    renderer.setAnimationLoop(frame);
  }

  function frame(now) {
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;
    world.step(STEP, dt, 8);
    render();

    const asleep = !grab && dice.every((d) => d.body.sleepState === CANNON.Body.SLEEPING);
    if (!asleep) return;

    if (settling) {
      settling = false;
      const tilted = dice.filter((d) => flatness(d) < FLAT_DOT);
      if (tilted.length && nudges < MAX_NUDGES) {
        nudges++;
        settling = true;
        tilted.forEach(nudge);
        return;
      }
    }
    running = false;
    renderer.setAnimationLoop(null);
    checkHome();
  }

  // ---------- Input (watched on window; only presses on a die are taken over) ----------

  const raycaster = new Raycaster();
  const ndc = new Vector2();
  const hit = new Vector3();
  const root = document.documentElement;
  let swallowClick = false; // the click that follows a press on a die must not reach the page

  const ignored = (e) => e.target instanceof Element && !!e.target.closest("[data-dice-ignore]");

  function aimRay(e) {
    const rect = canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    if (Math.abs(x) > 1 || Math.abs(y) > 1) return false;
    ndc.set(x, y);
    raycaster.setFromCamera(ndc, camera);
    return true;
  }

  // The die under a pointer event, if any
  function dieAt(e) {
    if (ignored(e) || !aimRay(e)) return null;
    return raycaster.intersectObjects(dice.map((d) => d.mesh), false)[0]?.object.userData.die ?? null;
  }

  // Where the pointer is on the lift plane (not kept inside the walls)
  function liftPoint(e) {
    return aimRay(e) && raycaster.ray.intersectPlane(liftPlane, hit) ? hit.clone() : null;
  }

  // Where the pointer is on the lift plane, kept so every held die stays inside the walls
  function handTarget(e, held) {
    if (!aimRay(e) || !raycaster.ray.intersectPlane(liftPlane, hit)) return null;
    return clampHand(hit.clone(), held);
  }

  function clampHand(target, held) {
    const spread = ((held - 1) / 2) * tune.pairGap;
    target.x = clamp(target.x, bounds.xMin + 0.55 + spread, bounds.xMax - 0.55 - spread);
    target.z = clampZ(target.z);
    target.y = tune.lift;
    return target;
  }

  window.addEventListener("pointerdown", (e) => {
    swallowClick = false;
    follow = null;
    if (!e.isPrimary || e.button !== 0) return; // left button / first finger only
    release(); // never start a second hold, even if an earlier release was missed

    const die = dieAt(e);
    if (!die) return; // not a die: leave it to the page
    land(die); // caught mid-flight home

    e.preventDefault(); // no text selection or focus change under the die
    swallowClick = true;
    // Times come from the events themselves (when the input happened), not from when this
    // code runs, so a busy page can't turn a flick into a drop
    const now = e.timeStamp;
    const target = handTarget(e, 1) ?? clampHand(new Vector3(die.body.position.x, 0, die.body.position.z), 1);
    grab = {
      dice: [die],
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      target,
      startX: e.clientX,
      startY: e.clientY,
      downTime: now,
      moved: false,
      last: target.clone(),
      lastTime: now,
      lastMoveTime: now, // last time the hand actually moved (not just an event)
      samples: [{ t: now, x: target.x, z: target.z }], // recent hand positions, for the throw
      velocity: new Vector3(),
      rawVelocity: null, // last unsmoothed hand velocity, for spotting shakes
      shake: 0,
      scoopTimer: setTimeout(scoop, tune.scoopMs),
    };
    die.body.allowSleep = false;
    die.body.wakeUp();
    root.classList.add("dice-grabbing");
    root.classList.remove("dice-hover");
    wake();
  }, true);

  // Holding a die still picks up the other one: it flies into your hand
  function scoop() {
    if (!grab || grab.moved) return;
    for (const d of dice) {
      if (grab.dice.includes(d)) continue;
      land(d);
      grab.dice.push(d);
      d.body.allowSleep = false;
      d.body.wakeUp();
    }
    clampHand(grab.target, grab.dice.length);
    buzz(15);
    wake();
  }

  // The hand reversed direction mid-shake: the dice bounce off the palm and tumble a new way
  function shakeBounce() {
    if (grab.shake < tune.shakeStart + 0.1) return;
    for (const d of grab.dice) d.spin = randomSpin(rand(0.55, 1) * tune.shakeSpin);
    buzz(grab.dice.length > 1 ? 12 : 6);
  }

  // A press on a die can sit on top of a link; don't let its click through
  window.addEventListener("click", (e) => {
    if (!swallowClick) return;
    swallowClick = false;
    e.preventDefault();
    e.stopPropagation();
  }, true);

  // Touch: once a die is held, stop the page from scrolling under the finger
  const holdTouch = (e) => { if (grab) e.preventDefault(); };
  window.addEventListener("touchstart", holdTouch, { passive: false, capture: true });
  window.addEventListener("touchmove", holdTouch, { passive: false, capture: true });

  let hoverQueued = false;
  let hoverEvent = null;

  window.addEventListener("pointermove", (e) => {
    if (!grab && follow && e.pointerId === follow.pointerId) followThrough(e);
    if (!grab) {
      // Mouse hover over a die shows a grab hand (checked at most once per frame)
      if (e.pointerType !== "mouse") return;
      hoverEvent = e;
      if (!hoverQueued) {
        hoverQueued = true;
        requestAnimationFrame(() => {
          hoverQueued = false;
          root.classList.toggle("dice-hover", !grab && !!dieAt(hoverEvent));
        });
      }
      return;
    }
    if (e.pointerId !== grab.pointerId) return;
    if (e.buttons === 0) {
      // The button is already up and we never heard about it: let go now
      release();
      return;
    }
    if (Math.hypot(e.clientX - grab.startX, e.clientY - grab.startY) > 6) grab.moved = true;
    const target = handTarget(e, grab.dice.length);
    if (!target) return;

    // Hand velocity: smoothed for the hold spring, raw for spotting shakes
    const now = e.timeStamp;
    const dt = Math.max(0.008, (now - grab.lastTime) / 1000);
    const v = target.clone().sub(grab.last).divideScalar(dt);
    if (grab.rawVelocity) {
      // Shaking = quick changes of direction: they build up `shake`, which then fades
      const change = Math.min(150, v.distanceTo(grab.rawVelocity));
      grab.shake = Math.min(1, grab.shake + change * tune.shakeGain);
      if (v.dot(grab.rawVelocity) < 0 && v.length() > 8) shakeBounce();
    }
    grab.rawVelocity = v.clone();
    grab.velocity.lerp(v, 0.5);
    // Only actual movement is kept for the throw: while the hand rests, the last swing stays
    // on record for as long as releaseGraceMs allows letting go
    if (target.distanceTo(grab.last) > 0.01) {
      grab.lastMoveTime = now;
      grab.samples.push({ t: now, x: target.x, z: target.z });
      while (grab.samples.length > 2 && now - grab.samples[0].t > 300) grab.samples.shift();
    }
    grab.last.copy(target);
    grab.lastTime = now;
    grab.target.copy(target);
    wake();
  });

  // `e` is the pointerup that ended the hold; without it (focus lost, etc.) the dice just drop.
  //
  // Throw or put down? What counts is how the hand was moving in its last stretch of
  // movement (releaseWindowMs), as long as it let go soon after (releaseGraceMs): on a
  // trackpad the cursor stops a moment before the click comes up, because macOS drops the
  // last bit of movement as the finger lifts. A put-down holds still for longer first.
  function release(e) {
    if (!grab) return;
    const { dice: held, downTime, samples, scoopTimer, pointerType, startX, startY } = grab;
    let { lastMoveTime } = grab;
    // A press too short for any move event in between still moved if it came up elsewhere
    const moved = grab.moved || (!!e && Math.hypot(e.clientX - startX, e.clientY - startY) > 6);
    grab = null;
    clearTimeout(scoopTimer);
    root.classList.remove("dice-grabbing");

    const now = e?.timeStamp ?? Infinity;
    // Where the pointer was let go counts too, if it moved since the last event
    const end = e && liftPoint(e);
    const lastSample = samples[samples.length - 1];
    if (end && Math.hypot(end.x - lastSample.x, end.z - lastSample.z) > 0.01) {
      samples.push({ t: now, x: end.x, z: end.z });
      lastMoveTime = now;
    }
    const stillFor = now - lastMoveTime; // how long the hand had stopped before letting go
    const inTime = moved && stillFor <= tune.releaseGraceMs;
    const lastSwing = handVelocity(samples, lastMoveTime); // the hand's last movement
    const hand = inTime ? lastSwing : new Vector3();

    const tap = held.length === 1 && !moved && now - downTime < TAP_MS;
    const thrown = inTime && hand.length() > 2;
    const pair = held.length > 1;

    stats.release = {
      kind: tap ? "Tap" : thrown ? "Thrown" : !moved ? "Put down (didn't move)"
        : !inTime ? "Put down (held still too long)" : "Put down (hand too slow)",
      stillFor: Number.isFinite(stillFor) ? Math.round(stillFor) : null,
      handPx: lastSwing.length() * px, // shown even when it didn't count, to see what went wrong
      launch: 0,
    };
    for (const die of held) {
      const b = die.body;
      b.allowSleep = true;
      b.wakeUp();
      die.throwStyle = null;
      if (tap) {
        // Quick tap on a die: a little hop
        const k = pace();
        b.velocity.set(rand(-1.2, 1.2) * k, Math.sqrt(2 * tune.gravity * tune.hopHeight), rand(-1.2, 1.2) * k);
        b.angularVelocity.set(rand(-16, 16) * k, rand(-16, 16) * k, rand(-16, 16) * k);
      } else if (thrown) {
        launch(die, throwVelocity(hand, pointerType), pair);
      } else if (pair) {
        // Let go of both without throwing: they tumble out of your hand and roll in place
        const k = pace();
        b.velocity.set(rand(-2, 2) * k, 3 * k, rand(-2, 2) * k);
        b.angularVelocity.set(rand(-15, 15) * k, rand(-15, 15) * k, rand(-15, 15) * k);
      } else {
        // Held one still, then let go: just put it down
        b.velocity.set(0, 0, 0);
        b.angularVelocity.set(rand(-3, 3), rand(-3, 3), rand(-3, 3));
      }
    }

    // Mouse/trackpad: the pointer keeps moving after the button comes up, and letting go
    // early in a swipe is natural: a quick flick can be a press at the start of the swipe,
    // released almost at once, with most of the swipe after it. For followMs that
    // follow-through still counts, so the throw goes as fast as the swipe.
    // Only if the hand was moving when it let go, or the press was quick: a deliberate
    // put-down (held still, then let go) stays put.
    if (e && pointerType !== "touch" && end && (inTime || now - downTime < TAP_MS)) {
      follow = {
        dice: held, pair, pointerId: e.pointerId, pointerType, t0: now, tapped: tap,
        samples: [{ t: now, x: end.x, z: end.z }],
        hand: hand.clone(), // the throw so far (zero if it wasn't one)
        // Which way the hand was going, if it went far enough to tell: a few pixels of
        // wobble while pressing say nothing about the direction of the swipe
        aim: handReach(samples, lastMoveTime) >= 0.5 ? lastSwing.clone() : null,
        // Speeding up an actual throw counts at any speed; turning a tap or a put-down
        // into a throw takes a real flick
        minSpeed: thrown ? 2 : FLICK_MIN,
      };
    }

    buzz(tap ? 8 : 10);
    afterThrow();
  }

  let follow = null; // { dice, pointerId, t0, from, hand, ... } just after letting go of a mouse/trackpad drag

  function followThrough(e) {
    const ms = e.timeStamp - follow.t0;
    if (ms > tune.followMs) {
      follow = null;
      return;
    }
    const p = liftPoint(e);
    if (!p) return;
    follow.samples.push({ t: e.timeStamp, x: p.x, z: p.z });
    // How fast the pointer is going now (a flick is often still speeding up)
    const swipe = swipeVelocity(follow.samples);
    if (!swipe) return;
    const speed = swipe.length();
    // It has to keep going the way the hand was going, and faster than the throw already is
    const sameWay = !follow.aim || swipe.dot(follow.aim) > 0.5 * speed * follow.aim.length();
    if (!sameWay || speed <= Math.max(follow.hand.length(), follow.minSpeed)) return;
    follow.hand = swipe;
    if (stats.release) {
      stats.release.kind = "Thrown (follow-through)";
      stats.release.handPx = speed * px;
    }
    for (const die of follow.dice) {
      // A tap already started a little hop: the throw replaces it
      if (follow.tapped) die.body.velocity.y = Math.min(die.body.velocity.y, 0);
      launch(die, throwVelocity(swipe, follow.pointerType), follow.pair);
    }
    follow.tapped = false;
    wake();
  }

  // Velocity over the pointer's last FLICK_SPAN_MS (or since letting go, if that's shorter)
  function swipeVelocity(samples) {
    const b = samples[samples.length - 1];
    let a = samples[0];
    for (let i = samples.length - 2; i >= 0; i--) {
      a = samples[i];
      if (b.t - a.t >= FLICK_SPAN_MS) break;
    }
    const dt = (b.t - a.t) / 1000;
    return dt < 0.008 ? null : new Vector3((b.x - a.x) / dt, 0, (b.z - a.z) / dt);
  }

  // How far the hand went (in dice) over the releaseWindowMs before `end`
  function handReach(samples, end) {
    const recent = samples.filter((p) => p.t <= end && end - p.t <= tune.releaseWindowMs);
    if (recent.length < 2) return 0;
    const a = recent[0];
    const b = recent[recent.length - 1];
    return Math.hypot(b.x - a.x, b.z - a.z);
  }

  // Average hand velocity over the releaseWindowMs before `end` (the hand's last movement).
  // With very few events in that window, the last two before `end` are used instead.
  function handVelocity(samples, end) {
    const upToEnd = samples.filter((p) => p.t <= end);
    let recent = upToEnd.filter((p) => end - p.t <= tune.releaseWindowMs);
    if (recent.length < 2) recent = upToEnd.slice(-2);
    if (recent.length < 2) return new Vector3();
    const a = recent[0];
    const b = recent[recent.length - 1];
    const dt = (b.t - a.t) / 1000;
    return dt < 0.008 ? new Vector3() : new Vector3((b.x - a.x) / dt, 0, (b.z - a.z) / dt);
  }

  // Release speed = hand speed × scale (touch or mouse), approaching throwMax smoothly
  function throwVelocity(hand, pointerType) {
    const v = hand.clone();
    const scale = pointerType === "touch" ? tune.throwTouch : tune.throwMouse;
    const speed = v.length() * scale;
    if (speed > 0) v.setLength(tune.throwMax * Math.tanh(speed / tune.throwMax));
    return v;
  }

  // Send a die off with throw velocity v: a low arc, rolling forward like a thrown die (it
  // tumbles end over end, which is also what stops it). Any tumbling from a shake carries on.
  // Two dice thrown together get slightly different speeds so they split up. The random parts
  // are picked once per throw, so a follow-through can update the throw without re-rolling them.
  function launch(die, v, pair) {
    const b = die.body;
    if (!die.throwStyle) {
      die.throwStyle = {
        scale: pair ? rand(0.93, 1.05) : 1,
        dx: pair ? rand(-1, 1) : 0,
        dz: pair ? rand(-1, 1) : 0,
        spin: b.angularVelocity.clone().scale(0.5).vadd(new CANNON.Vec3(rand(-3, 3), rand(-4, 4), rand(-3, 3))),
      };
    }
    const st = die.throwStyle;
    const vx = v.x * st.scale + st.dx;
    const vz = v.z * st.scale + st.dz;
    const speed = Math.hypot(vx, vz);
    const arc = Math.min(5, 1 + speed * tune.throwArc);
    b.velocity.set(vx, Math.max(b.velocity.y, arc), vz);
    b.angularVelocity.set(vz * tune.throwSpin + st.spin.x, st.spin.y, -vx * tune.throwSpin + st.spin.z);
    if (stats.release) {
      stats.release.launch = Math.max(stats.release.launch, speed);
      if (stats.release.kind === "Thrown" && stats.release.launch < 4) stats.release.kind = "Thrown (light)";
    }
  }

  // Every way a hold can end. Some of them (a context menu, switching apps) never send
  // a pointerup, which would otherwise leave dice stuck in the air.
  const endPointer = (e) => { if (grab && e.pointerId === grab.pointerId) release(e.type === "pointerup" ? e : undefined); };
  window.addEventListener("pointerup", endPointer);
  window.addEventListener("pointercancel", endPointer);
  window.addEventListener("contextmenu", (e) => {
    if (!grab) return;
    e.preventDefault();
    release();
  });
  window.addEventListener("blur", () => release());
  document.addEventListener("visibilitychange", () => { if (document.hidden) release(); });

  anchor.addEventListener("keydown", (e) => {
    if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      if (away) recall();
      else roll();
    }
  });
  // A click on the spot itself (not on a die: that click never gets here) calls them back
  anchor.addEventListener("click", () => { if (away) recall(); });

  // Haptic tick on phones that support it
  let lastBuzz = 0;
  function buzz(ms) {
    const now = performance.now();
    if (now - lastBuzz < 70 || !navigator.vibrate) return;
    lastBuzz = now;
    try { navigator.vibrate(ms); } catch { /* ignore */ }
  }

  // ---------- Calling the dice back ----------
  //
  // Thrown too far? While the dice rest away from the anchor, it shows dashed outlines where
  // they belong. Clicking it (or Space / Enter) flies them home: each die lifts off wherever
  // it is, arcs across the page tumbling, and drops onto its spot.

  const HOME_SPACING = 1.6; // dice centers apart at home, as at the start
  const LABEL_HOME = anchor.getAttribute("aria-label") || "";
  const LABEL_AWAY = "The dice are somewhere else on the page. Click or press Space to bring them back.";
  const flights = new Map(); // die -> { from, to, t, dur, rise }
  let away = false;

  const homeMark = document.createElement("div");
  homeMark.className = "dice-home";
  homeMark.setAttribute("aria-hidden", "true");
  const spotMarks = Array.from({ length: count }, () => homeMark.appendChild(document.createElement("span")));
  anchor.append(homeMark);

  // Where each die rests at home, on the floor
  function homeSpots() {
    const a = anchor.getBoundingClientRect();
    const x = (a.left + a.width / 2 + window.scrollX) / px;
    const z = (a.top + a.height / 2 + window.scrollY) / (px * COS);
    return Array.from({ length: count }, (_, i) => ({ x: x + (i - (count - 1) / 2) * HOME_SPACING, z }));
  }

  // Are the dice resting on the anchor? If not, show where they belong (outlines of their
  // footprints on the floor; a spot a die already sits on stays plain)
  function checkHome() {
    const a = anchor.getBoundingClientRect();
    const left = a.left + window.scrollX;
    const top = a.top + window.scrollY;
    const margin = px / 2;
    const onAnchor = (d) => {
      const x = d.body.position.x * px;
      const y = d.body.position.z * px * COS;
      return x > left - margin && x < left + a.width + margin && y > top - margin && y < top + a.height + margin;
    };
    away = !grab && flights.size === 0 && !dice.every(onAnchor);
    anchor.classList.toggle("dice-away", away);
    anchor.setAttribute("aria-label", away ? LABEL_AWAY : LABEL_HOME);
    if (!away) return;
    const w = px;
    const h = px * COS;
    homeSpots().forEach((spot, i) => {
      const mark = spotMarks[i];
      mark.style.left = `${a.width / 2 + (i - (count - 1) / 2) * HOME_SPACING * px - w / 2}px`;
      mark.style.top = `${a.height / 2 - h / 2}px`;
      mark.style.width = `${w}px`;
      mark.style.height = `${h}px`;
      mark.classList.toggle("taken", dice.some((d) => Math.hypot(d.body.position.x - spot.x, d.body.position.z - spot.z) < 0.9));
    });
  }

  function recall() {
    release();
    const spots = homeSpots();
    // The leftmost die takes the left spot, so their paths don't cross
    [...dice].sort((p, q) => p.body.position.x - q.body.position.x).forEach((die, i) => {
      const b = die.body;
      const to = spots[i];
      const dist = Math.hypot(to.x - b.position.x, to.z - b.position.z);
      flights.set(die, {
        from: b.position.clone(),
        to: new CANNON.Vec3(to.x, 1.2, to.z),
        t: 0,
        dur: clamp(0.45 + Math.sqrt(dist) * 0.1, 0.5, 1.2), // seconds: farther takes a bit longer
        rise: Math.min(2.2, 0.6 + dist * 0.06),            // arc height above the straight line
      });
      b.collisionResponse = false; // fly over everything, each other included
      b.allowSleep = false;
      b.wakeUp();
      b.angularVelocity.set(rand(-12, 12), rand(-12, 12), rand(-12, 12));
    });
    away = false;
    anchor.classList.remove("dice-away");
    anchor.setAttribute("aria-label", LABEL_HOME);
    buzz(10);
    afterThrow();
  }

  // Position along the flight at u (0..1; past 1 only to read the speed at the end)
  function flightAt(f, u, out) {
    const e = u * u * (3 - 2 * u); // ease in and out across the page
    return out.set(
      f.from.x + (f.to.x - f.from.x) * e,
      f.from.y + (f.to.y - f.from.y) * u + f.rise * Math.sin(Math.PI * u),
      f.from.z + (f.to.z - f.from.z) * e,
    );
  }

  const flyHere = new CANNON.Vec3();
  const flyNext = new CANNON.Vec3();
  function flyStep() {
    flights.forEach((f, die) => {
      const b = die.body;
      f.t += STEP;
      flightAt(f, Math.min(1, f.t / f.dur), flyHere);
      flightAt(f, (f.t + STEP) / f.dur, flyNext);
      b.position.copy(flyHere);
      // Velocity along the path, so the die drops on in a natural way when the flight ends
      flyNext.vsub(flyHere, b.velocity);
      b.velocity.scale(1 / STEP, b.velocity);
      if (f.t >= f.dur) land(die);
    });
  }

  // End a die's flight home (it arrived, or got caught or rolled on the way): physics again
  function land(die) {
    if (!flights.delete(die)) return;
    die.body.collisionResponse = true;
    die.body.allowSleep = true;
  }

  // ---------- Start ----------

  window.addEventListener("scroll", () => moveView(), { passive: true });

  // Re-fit on real size changes only: a phone's address bar showing/hiding changes the
  // height a little on every scroll, and that shouldn't move anything.
  let lastWidth = document.documentElement.clientWidth;
  let lastHeight = window.innerHeight;
  window.addEventListener("resize", () => {
    const w = document.documentElement.clientWidth;
    const h = window.innerHeight;
    if (w === lastWidth && Math.abs(h - lastHeight) < 120) return;
    lastWidth = w;
    lastHeight = h;
    relayout();
  });
  // The page itself can grow or shrink (fonts loading, content changes)
  let lastPageHeight = 0;
  new ResizeObserver(() => {
    const h = Math.round(document.body.getBoundingClientRect().height);
    if (h === lastPageHeight) return;
    lastPageHeight = h;
    relayout();
  }).observe(document.body);

  measurePage();
  fitWorld();

  // Dice start out resting on the anchor
  const a = anchor.getBoundingClientRect();
  const homeX = (a.left + a.width / 2 + window.scrollX) / px;
  const homeZ = (a.top + a.height / 2 + window.scrollY) / (px * COS);
  for (let i = 0; i < count; i++) addDie(homeX + (i - (count - 1) / 2) * 1.6, homeZ + rand(-0.3, 0.3));

  applyTuning();
  fitView();

  // A small tumble the first time they come into view, so it's clear they're real objects
  new IntersectionObserver((entries, observer) => {
    if (entries.some((en) => en.isIntersecting)) {
      observer.disconnect();
      dice.forEach((d) => toss(d, 0.4));
      afterThrow();
    }
  }).observe(anchor);

  return {
    roll,
    tuning: tune,
    applyTuning,
    getStats: () => ({ ...stats }),
  };
}

// A die face: charcoal with amber pips, matching the site's colors
function makeFaceTexture(value, renderer) {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const g = canvas.getContext("2d");
  g.fillStyle = DIE_COLOR;
  g.fillRect(0, 0, size, size);

  const gap = size * 0.25;
  const r = size * 0.085;
  for (const [px, py] of PIPS[value]) {
    const x = size / 2 + px * gap;
    const y = size / 2 + py * gap;
    // Darker rim + lighter center reads as a slightly sunken, painted pip
    const grad = g.createRadialGradient(x - r * 0.2, y - r * 0.2, r * 0.1, x, y, r);
    grad.addColorStop(0, "#ffd45e");
    grad.addColorStop(0.7, PIP_COLOR);
    grad.addColorStop(1, "#a87b12");
    g.fillStyle = grad;
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }

  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return texture;
}
