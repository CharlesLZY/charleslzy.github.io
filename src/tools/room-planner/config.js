// Drag snap step in cm
export const SNAP = 5;

// Canvas padding around the room, leaves space for ruler labels
export const PAD = 40;

// Preset furniture format:
//   w × h      size in cm (unrotated). The front edge is the bottom edge at rot 0.
//   rot        clockwise degrees
//   left / top distance from the rotated outline to the left / top wall

const LIVING_ROOM_PRESETS = [
  { label: "电视柜",       w: 180, h: 40, left: 70,  top: 0,   rot: 0,   color: "#a98467" },
  { label: "双人沙发",     w: 160, h: 85, left: 80,  top: 265, rot: 180, color: "#8fb3e8" },
  { label: "单人躺椅沙发", w: 90,  h: 95, left: 0,   top: 120, rot: 270, color: "#7fa7d9" },
  { label: "办公桌",       w: 160, h: 70, left: 380, top: 0,   rot: 0,   color: "#c9b28f" },
  { label: "人体工学椅",   w: 65,  h: 65, left: 430, top: 80,  rot: 180, color: "#6c757d" },
  { label: "餐桌",         w: 90,  h: 80, left: 450, top: 220, rot: 0,   color: "#d4a373" },
  { label: "餐椅",         w: 45,  h: 50, left: 472, top: 168, rot: 0,   color: "#e9c46a" },
  { label: "餐椅",         w: 45,  h: 50, left: 472, top: 300, rot: 180, color: "#e9c46a" },
];

// Full-size bed = US full mattress, 54" × 75" ≈ 137 × 191 cm. Headboard against the top wall.
const BEDROOM_PRESETS = [
  { label: "Full 床", w: 137, h: 191, left: 75, top: 0, rot: 0, color: "#9db4c0" },
  { label: "床头柜",  w: 50,  h: 40,  left: 20, top: 0, rot: 0, color: "#a98467" },
];

// One tab per room. Each room keeps its own size, furniture and selection.
// To add a room, append an entry here.
export const ROOMS = [
  { id: "living",  name: "客厅", w: 540, h: 350, presets: LIVING_ROOM_PRESETS },
  { id: "bedroom", name: "卧室", w: 290, h: 370, presets: BEDROOM_PRESETS },
];
