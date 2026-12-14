// How the dice easter egg feels. The physics values listed in PANEL at the bottom (bounce,
// gravity, friction) can be tuned live in the debug panel: open the page with ?debug
// (e.g. http://localhost:5173/?debug). Everything else is tuned here.
//
// Units: one world unit = one die. Speeds are in dice per second.

export const DEFAULTS = {
  // ---- Throwing
  throwMouse: 1.2,       // release speed per unit of cursor speed (mouse/trackpad; the OS speeds the cursor up on fast moves)
  throwTouch: 1.2,       // release speed per unit of finger speed (phone)
  throwMax: 24,          // release speed is capped softly at this
  throwSpin: 1.75,       // forward rolling spin per unit of release speed: a flicked die leaves the hand
                         // rolling forward, so it lands rolling and tumbles on over its edges
  throwArc: 0.05,        // upward speed per unit of release speed (a low arc)
  followMs: 300,         // mouse/trackpad: after letting go, a pointer that keeps going still speeds up the
                         // throw this long (a quick flick: press, let go almost at once, keep swiping).
                         // 0 = off: only the movement while holding counts
  releaseWindowMs: 100,  // a throw uses the hand's average velocity over its last this-many ms of movement
  releaseGraceMs: 1000,  // letting go up to this long after the hand stopped still throws (a trackpad
                         // drops the last bit of movement as the finger lifts). To put a die down
                         // gently, hold still longer than this before letting go
  hopHeight: 0.5,        // how high a tapped die hops, in die heights

  // ---- Collisions and the floor
  gravity: 120,          // how heavy and quick everything is. Tosses, hops and nudges keep their
                         // height at any gravity; they just happen faster
  floorFriction: 0.75,   // grip: a thrown die catches its edges and tumbles instead of sliding
  floorBounce: 0.36,
  diceFriction: 0.4,     // between the two dice: turns glancing hits into spin
  diceBounce: 0.5,
  wallBounce: 0.5,       // the page edges
  linearDamping: 0.04,   // air drag on movement
  angularDamping: 0.08,  // air drag on spinning

  // ---- Holding
  lift: 3,               // height a held die floats at (its center; it rests at 0.5)
  holdStiffness: 320,    // spring pulling a held die toward the pointer
  holdDamping: 36,       // damping on that spring (about critically damped at 2·√stiffness)
  pairGap: 1.45,         // center distance of two dice held together
  scoopMs: 750,          // holding a die still this long picks up the other one too (a deliberate long
                         // press, so a short pause before a throw doesn't grab both)

  // ---- Shaking
  shakeGain: 0.015,      // how fast shaking builds up per change in hand velocity
  shakeStart: 0.3,       // shake level below which it's just dragging
  shakeSpin: 26,         // tumbling speed of dice shaken hard (rad/s)
  shakeWobble: 0.35,     // how far shaken dice slosh around inside the hand
  shakeFade: 0.3,        // seconds for shaking to die down once the hand moves smoothly
  shakeFull: 1.2,        // seconds of hard shaking for the liveliest roll once the dice are let go
  shakeRollMin: 10,      // dice shaken for a while leave the hand at least this fast (dice/s)...
  shakeRollMax: 16,      // ...up to this fast after a long shake...
  shakeRollSpin: 1.2,    // ...and then roll forward this much harder (+120%), tumbling over and over

  // ---- Look
  dieSize: 0.75,         // scale on the dice's on-screen size
};

// What the debug panel shows: just the physics, as groups of [key, label, min, max, step].
export const PANEL = [
  {
    title: "Physics",
    items: [
      ["floorBounce", "Floor bounce", 0, 0.9, 0.01],
      ["wallBounce", "Page-edge bounce", 0, 0.95, 0.01],
      ["gravity", "Gravity (higher = quicker, heavier)", 20, 300, 5],
      ["floorFriction", "Floor friction", 0, 1.5, 0.01],
    ],
  },
];
