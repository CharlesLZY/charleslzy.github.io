// Easter egg: a pair of 3D dice lying on the page. They can roll anywhere on it.
//
//   - tap a die                     -> it hops and re-rolls
//   - drag a die                    -> it's lifted and follows the pointer; let go while moving to throw it
//   - press and hold a die          -> the other die jumps into your hand too: throw both, or let go to roll them
//   - shake while holding           -> the dice rattle and tumble in your hand
//   - Space / Enter on the anchor   -> both dice roll (keyboard)
//   - carry a die over the other     -> it parks just above it, lined up; let go to stack it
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
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  NeutralToneMapping,
  OrthographicCamera,
  PCFShadowMap,
  Plane,
  PlaneGeometry,
  PMREMGenerator,
  Quaternion,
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
const STACK_IN = 0.3;        // a held die parks over the other one when the pointer rests this close
                             // (in dice, on screen) to that die's top face...
const STACK_IN_SPEED = 3;    // ...moving slower than this (dice/s)...
const STACK_DWELL_MS = 120;  // ...for this long. A die swept across or thrown at it just hits it.
const STACK_OUT = 0.6;       // it comes back to the hand when the pointer goes this far away
const STACK_HOVER = 1;       // it hangs this far above the other die; letting go drops it onto it
const SHAKE_MIN = 0.25;      // shaking for less than this share of shakeFull (a wind-up, a wiggle) doesn't count
const SHAKE_DRAIN_S = 0.8;   // once the hand stops shaking, the shake "charge" drains in this long
const MAX_SPEED = 50;        // dice/s: nothing moves faster, so nothing can get through a wall
const MAX_SPIN = 80;         // rad/s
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
  const still = new Vector3();
  const lined = new CANNON.Quaternion();
  world.addEventListener("postStep", holdStep);
  world.addEventListener("postStep", capSpeeds);

  function holdStep() {
    if (!grab) return;
    // 0 = hand calm or just dragging, 1 = shaken hard
    const s = Math.max(0, (grab.shake - tune.shakeStart) / (1 - tune.shakeStart));
    // How long the dice have been shaken: fills while they're shaken, drains once the hand
    // settles. Dice shaken for a while come out of the hand rolling (see release).
    grab.charge = s > 0
      ? Math.min(1, grab.charge + (s * STEP) / tune.shakeFull)
      : Math.max(0, grab.charge - STEP / SHAKE_DRAIN_S);
    const t = performance.now() / 1000;
    const n = grab.dice.length;
    // The hand's speed is only known from move events: once they stop, the hand has stopped.
    // (Kept at its last value, it would keep pushing the dice ahead of the pointer.)
    const hand = performance.now() - grab.lastMoveTime > 40 ? still : grab.velocity;
    const k = tune.holdStiffness * (1 - 0.5 * s); // shaken dice sit looser in the hand
    const c = tune.holdDamping * (1 - 0.3 * s);
    grab.dice.forEach((die, i) => {
      const b = die.body;
      // Each die has its spot in the hand (side by side). Shaken dice slosh around it: a pair
      // moves closer and swings side to side in opposite directions, so the two knock together.
      const wobble = s * tune.shakeWobble;
      const side = i % 2 ? 1 : -1;
      const gap = tune.pairGap - 0.35 * s;
      let tx = grab.target.x + (i - (n - 1) / 2) * gap + side * Math.sin(t * 11) * wobble;
      let ty = grab.target.y + Math.abs(Math.sin(t * 9 + die.phase)) * wobble;
      let tz = grab.target.z + Math.cos(t * 8 + die.phase * 2) * wobble;
      let ref = hand; // the spring is damped relative to the hand's own motion...
      if (grab.stackOn) {
        // ...except while parked over the other die: then it holds still just above it
        const base = grab.stackOn.body.position;
        tx = base.x;
        ty = base.y + 1 + STACK_HOVER;
        tz = base.z;
        ref = still;
      }

      // Spring toward the spot, plus holding it up
      steer.set(
        k * (tx - b.position.x) + c * (ref.x - b.velocity.x),
        k * (ty - b.position.y) + c * (ref.y - b.velocity.y),
        k * (tz - b.position.z) + c * (ref.z - b.velocity.z),
      );
      const a = steer.length();
      if (a > HOLD_MAX_ACCEL) steer.scale(HOLD_MAX_ACCEL / a, steer);
      steer.y += tune.gravity;
      steer.scale(b.mass, steer);
      b.force.vadd(steer, b.force);

      if (grab.stackOn) {
        // Turn to line up with the die below, so it lands square on it
        alignedOn(die, grab.stackOn, lined);
        b.quaternion.slerp(lined, 0.15, b.quaternion);
        b.angularVelocity.set(0, 0, 0);
      } else if (s > 0) {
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

  // ---------- Keeping the dice on the table ----------

  // A speed limit, so that no collision, however violent, can shoot a die through a wall
  function capSpeeds() {
    for (const d of dice) {
      const v = d.body.velocity.length();
      if (v > MAX_SPEED) d.body.velocity.scale(MAX_SPEED / v, d.body.velocity);
      const w = d.body.angularVelocity.length();
      if (w > MAX_SPIN) d.body.angularVelocity.scale(MAX_SPIN / w, d.body.angularVelocity);
    }
  }

  // Last line of defence: a die that somehow ends up off the table (outside the walls, on the
  // lid, under the floor, or with broken numbers) is put back where it can be seen, dropping
  // into the middle of the screen (or into the hand, if it's held)
  function rescueLost() {
    for (const d of dice) {
      const b = d.body;
      const p = b.position;
      const q = b.quaternion;
      const v = b.velocity;
      const w = b.angularVelocity;
      const broken = ![p.x, p.y, p.z, q.x, q.y, q.z, q.w, v.x, v.y, v.z, w.x, w.y, w.z].every(Number.isFinite);
      const off = p.x < bounds.xMin - 0.3 || p.x > bounds.xMax + 0.3 || p.z < bounds.zMin - 0.3
        || p.z > bounds.zMax + 0.3 || p.y < -0.5 || p.y > CEILING + 0.6;
      if (!broken && !off) continue;
      console.warn("[dice] a die left the table and was put back", { x: p.x, y: p.y, z: p.z });
      const held = grab?.dice.includes(d);
      const x = held ? grab.target.x : (window.scrollX + window.innerWidth / 2) / px;
      const z = held ? grab.target.z : (window.scrollY + window.innerHeight / 2) / (px * COS);
      p.set(clampX(x + rand(-0.5, 0.5)), held ? tune.lift : 2, clampZ(z + rand(-0.5, 0.5)));
      if (!Number.isFinite(q.x + q.y + q.z + q.w)) q.set(0, 0, 0, 1);
      q.normalize();
      b.velocity.set(0, 0, 0);
      b.angularVelocity.set(0, 0, 0);
      b.force.set(0, 0, 0);
      b.torque.set(0, 0, 0);
      b.wakeUp();
    }
  }

  // ---------- Stacking ----------

  // While one die is held on its own: is the pointer over the other die (as seen on screen)?
  // Then the held die hangs right above it, lined up, and letting go drops it on (see release).
  // The angled view makes a die carried high look as if it's over the other one when it's
  // really in front of it, so the match is made where the eye makes it: on screen.
  // Runs on every move and every frame, so a pointer that stops dead on the target still parks
  function aimStack() {
    if (!grab) return;
    if (grab.dice.length !== 1) {
      grab.stackOn = null;
      return;
    }
    const held = grab.dice[0];
    const r = canvas.getBoundingClientRect();
    let best = null;
    let bestDist = Infinity;
    for (const d of dice) {
      if (d === held || d.body.velocity.length() > 1 || flatness(d) < FLAT_DOT) continue;
      onScreen.set(d.body.position.x, d.body.position.y + 0.5, d.body.position.z).project(camera);
      const dist = Math.hypot(
        grab.clientX - (r.left + ((onScreen.x + 1) / 2) * r.width),
        grab.clientY - (r.top + ((1 - onScreen.y) / 2) * r.height),
      ) / px;
      if (dist < bestDist) {
        bestDist = dist;
        best = d;
      }
    }
    // Picked up from on top of the other die: no parking until the pointer has left it once
    if (!grab.stackArmed) {
      grab.stackArmed = bestDist > STACK_OUT;
      return;
    }
    if (grab.stackOn) {
      if (best !== grab.stackOn || bestDist > STACK_OUT) grab.stackOn = null;
      return;
    }
    const now = performance.now();
    const speed = now - grab.lastMoveTime > 40 ? 0 : grab.velocity.length();
    if (!best || bestDist > STACK_IN || speed > STACK_IN_SPEED) {
      grab.stackAimSince = 0;
    } else if (!grab.stackAimSince) {
      grab.stackAimSince = now;
    } else if (now - grab.stackAimSince >= STACK_DWELL_MS) {
      grab.stackOn = best;
    }
  }

  // Orientation that puts `die` square on `base`: the face that's up now stays up, and its
  // sides turn the least way to line up with the base's sides. Written into a cannon quaternion.
  const ALL_AXES = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].map(([x, y, z]) => new Vector3(x, y, z));
  const qDie = new Quaternion();
  const qBase = new Quaternion();
  const qOut = new Quaternion();
  const mLocal = new Matrix4();
  const mWorld = new Matrix4();
  const UP = new Vector3(0, 1, 0);
  function alignedOn(die, base, out) {
    const q = die.body.quaternion;
    const qb = base.body.quaternion;
    qDie.set(q.x, q.y, q.z, q.w);
    qBase.set(qb.x, qb.y, qb.z, qb.w);
    const pick = (rot, score) => {
      let best = null;
      let bestScore = -Infinity;
      for (const a of ALL_AXES) {
        const w = a.clone().applyQuaternion(rot);
        const v = score(w, a);
        if (v > bestScore) {
          bestScore = v;
          best = { a, w };
        }
      }
      return best;
    };
    const up = pick(qDie, (w) => w.y).a; // the die's own axis that points up
    const side = Math.abs(up.x) > 0.5 ? new Vector3(0, 0, 1) : new Vector3(1, 0, 0);
    const facing = side.clone().applyQuaternion(qDie).setY(0).normalize();
    // the base's sides, flat on the floor: take the one closest to where the die's side faces
    const flat = pick(qBase, (w) => (Math.abs(w.y) > 0.5 ? -Infinity : w.setY(0).normalize().dot(facing)));
    if (!flat) return out.copy(q); // the base is up on an edge: leave the die as it is
    mLocal.makeBasis(side, up, new Vector3().crossVectors(side, up)).transpose();
    mWorld.makeBasis(flat.w, UP, new Vector3().crossVectors(flat.w, UP));
    qOut.setFromRotationMatrix(mWorld.multiply(mLocal)).normalize();
    if (![qOut.x, qOut.y, qOut.z, qOut.w].every(Number.isFinite)) return out.copy(q);
    return out.set(qOut.x, qOut.y, qOut.z, qOut.w);
  }

  // Two dice resting against each other (one on top of the other, or leaning on it): box-on-
  // box contacts jitter a little every step, which slowly walks the upper die off the edge and
  // can keep the pair from ever falling asleep. Once such a pair has been calm for a moment,
  // both go to sleep, so it stays put until something touches it.
  const pairCalm = new Map();
  function settleStacks(dt) {
    for (let i = 0; i < dice.length; i++) {
      for (let j = i + 1; j < dice.length; j++) {
        const a = dice[i].body;
        const b = dice[j].body;
        const key = i * 16 + j;
        const resting = a.position.distanceTo(b.position) < 1.6 && Math.max(a.position.y, b.position.y) > 0.6;
        const calm = resting
          && !grab?.dice.includes(dice[i]) && !grab?.dice.includes(dice[j])
          && (a.sleepState !== CANNON.Body.SLEEPING || b.sleepState !== CANNON.Body.SLEEPING)
          && [a, b].every((d) => d.velocity.length() < 0.8 && d.angularVelocity.length() < 1.2);
        const time = calm ? (pairCalm.get(key) || 0) + dt : 0;
        pairCalm.set(key, time);
        if (time > 0.25) {
          a.sleep();
          b.sleep();
          pairCalm.set(key, 0);
        }
      }
    }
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
    const T = 5; // thick walls (10 dice) so nothing fast can tunnel through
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
    aimStack();
    world.step(STEP, dt, 8);
    rescueLost();
    settleStacks(dt);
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
  }

  // ---------- Input (watched on window; only presses on a die are taken over) ----------

  const raycaster = new Raycaster();
  const ndc = new Vector2();
  const hit = new Vector3();
  const onScreen = new Vector3();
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
      charge: 0,          // how long the dice have been shaken, 0..1 (see holdStep)
      stackOn: null,      // the other die, while the held one is parked above it to be stacked
      stackArmed: false,  // stacking starts once the pointer has been away from the other die
      stackAimSince: 0,   // when the pointer came to rest on the other die (0: it isn't)
      clientX: e.clientX, // where the pointer is on screen
      clientY: e.clientY,
      scoopTimer: setTimeout(scoop, tune.scoopMs),
    };
    // A die resting on the other one sleeps (see settleStacks): wake both, so taking one off
    // the stack lets the other fall or move too
    dice.forEach((d) => d.body.wakeUp());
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
    grab.clientX = e.clientX;
    grab.clientY = e.clientY;
    aimStack();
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
    const { dice: held, downTime, samples, scoopTimer, pointerType, startX, startY, stackOn, charge, rawVelocity } = grab;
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
    let hand = inTime ? lastSwing : new Vector3();

    // Parked over the other die: letting go stacks it, unless the hand was flinging it
    const stack = stackOn && !(stillFor < 80 && lastSwing.length() > 6) ? stackOn : null;
    const tap = !stack && held.length === 1 && !moved && now - downTime < TAP_MS;
    // Dice shaken for a while come out rolling, however little the hand moves as it lets go:
    // after a shake, that last bit of movement is just the shake ending. The longer the shake,
    // the faster they leave the hand, and the more they roll over.
    const shaken = !stack && !tap && charge >= SHAKE_MIN ? charge : 0;
    if (shaken) {
      const least = handFor(tune.shakeRollMin + (tune.shakeRollMax - tune.shakeRollMin) * shaken, pointerType);
      if (hand.length() < least) hand = rollDirection(hand, lastSwing, rawVelocity).multiplyScalar(least);
    }
    const thrown = !stack && hand.length() > 2 && (inTime || shaken > 0);
    const pair = held.length > 1;

    stats.release = {
      kind: stack ? "Stacked" : tap ? "Tap" : thrown ? (shaken ? `Thrown (shaken ${Math.round(shaken * 100)}%)` : "Thrown")
        : !moved ? "Put down (didn't move)"
        : !inTime ? "Put down (held still too long)" : "Put down (hand too slow)",
      stillFor: Number.isFinite(stillFor) ? Math.round(stillFor) : null,
      handPx: lastSwing.length() * px, // shown even when it didn't count, to see what went wrong
      launch: 0,
    };
    // Where each die sits in the hand, from the middle (a pair spreads out from there, see launch)
    const midX = held.reduce((sum, d) => sum + d.body.position.x, 0) / held.length;
    const midZ = held.reduce((sum, d) => sum + d.body.position.z, 0) / held.length;
    for (const die of held) {
      const b = die.body;
      b.allowSleep = true;
      b.wakeUp();
      die.throwStyle = null;
      die.inHand = { x: b.position.x - midX, z: b.position.z - midZ };
      if (stack) {
        // Line it up right above the die below and let it drop onto it
        const base = stack.body;
        alignedOn(die, stack, b.quaternion);
        const top = base.position.y + 1;
        b.position.set(base.position.x, clamp(b.position.y, top + 0.02, top + STACK_HOVER + 0.15), base.position.z);
        b.velocity.set(0, 0, 0);
        b.angularVelocity.set(0, 0, 0);
      } else if (tap) {
        // Quick tap on a die: a little hop
        const k = pace();
        b.velocity.set(rand(-1.2, 1.2) * k, Math.sqrt(2 * tune.gravity * tune.hopHeight), rand(-1.2, 1.2) * k);
        b.angularVelocity.set(rand(-16, 16) * k, rand(-16, 16) * k, rand(-16, 16) * k);
      } else if (thrown) {
        launch(die, throwVelocity(hand, pointerType), pair, shaken);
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
    if (!stack && e && pointerType !== "touch" && end && (inTime || now - downTime < TAP_MS)) {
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

  // The hand speed that throwVelocity turns into a launch this fast
  function handFor(speed, pointerType) {
    const scale = pointerType === "touch" ? tune.throwTouch : tune.throwMouse;
    return (tune.throwMax * Math.atanh(Math.min(speed / tune.throwMax, 0.95))) / scale;
  }

  // Which way shaken dice go: the way the hand was last going, if it was going anywhere,
  // otherwise any way at all
  function rollDirection(...ways) {
    const way = ways.find((v) => v && Math.hypot(v.x, v.z) > 1);
    if (way) return new Vector3(way.x, 0, way.z).normalize();
    const angle = rand(0, Math.PI * 2);
    return new Vector3(Math.cos(angle), 0, Math.sin(angle));
  }

  // Send a die off with throw velocity v: a low arc, rolling forward like a thrown die (it
  // tumbles end over end, which is also what stops it). Any tumbling from a shake carries on.
  // Two dice thrown together spread out instead of running into each other: the one ahead
  // goes a little faster, and each veers off to its own side. The random parts are picked once
  // per throw, so a follow-through can update the throw without re-rolling them.
  // Dice that were shaken for a while (0..1, see release) roll forward harder.
  function launch(die, v, pair, shaken = 0) {
    const b = die.body;
    if (!die.throwStyle) {
      const len = Math.hypot(v.x, v.z) || 1;
      const ux = v.x / len;
      const uz = v.z / len;
      const at = die.inHand ?? { x: 0, z: 0 };
      const ahead = at.x * ux + at.z * uz; // along the throw, in dice
      const side = at.z * ux - at.x * uz;  // across it
      const veer = (Math.abs(side) > 0.05 ? Math.sign(side) : ahead >= 0 ? 1 : -1) * rand(0.8, 1.6);
      die.throwStyle = {
        scale: pair ? 1 + 0.08 * ahead + rand(-0.03, 0.03) : 1,
        dx: pair ? -uz * veer + rand(-0.4, 0.4) : 0,
        dz: pair ? ux * veer + rand(-0.4, 0.4) : 0,
        spin: b.angularVelocity.clone().scale(0.5).vadd(new CANNON.Vec3(rand(-3, 3), rand(-4, 4), rand(-3, 3))),
        roll: tune.throwSpin * (1 + tune.shakeRollSpin * shaken),
      };
    }
    const st = die.throwStyle;
    const vx = v.x * st.scale + st.dx;
    const vz = v.z * st.scale + st.dz;
    const speed = Math.hypot(vx, vz);
    const arc = Math.min(5, 1 + speed * tune.throwArc);
    b.velocity.set(vx, Math.max(b.velocity.y, arc), vz);
    b.angularVelocity.set(vz * st.roll + st.spin.x, st.spin.y, -vx * st.roll + st.spin.z);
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
      roll();
    }
  });

  // Haptic tick on phones that support it
  let lastBuzz = 0;
  function buzz(ms) {
    const now = performance.now();
    if (now - lastBuzz < 70 || !navigator.vibrate) return;
    lastBuzz = now;
    try { navigator.vibrate(ms); } catch { /* ignore */ }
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
