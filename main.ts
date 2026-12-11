// One Image: The Fridge at 3 A.M.
// A dependency-free Node program that draws one 1024x1024 PNG: the inside
// of a fridge at night, where the food is awake. The milk stands guard
// with a flashlight, the cake is missing a slice and looking guilty, and
// the leftovers are holding a meeting under the ketchup bottle's speech.
// One frame, three small stories, no words.

import { deflateSync } from "node:zlib";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const W = 1024;
const H = 1024;

// ---------------------------------------------------------------- PNG out
const crcTable = new Int32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c;
}

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function encodePng(pixels: Uint8Array): Buffer {
  const raw = Buffer.alloc(H * (1 + W * 3));
  for (let y = 0; y < H; y++) {
    raw[y * (1 + W * 3)] = 0; // filter: none
    raw.set(pixels.subarray(y * W * 3, (y + 1) * W * 3), y * (1 + W * 3) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0);
  ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type: truecolour RGB
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------- drawing
type RGB = [number, number, number];
const px = new Uint8Array(W * H * 3);

function set(x: number, y: number, c: RGB): void {
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  const i = (y * W + x) * 3;
  px[i] = c[0];
  px[i + 1] = c[1];
  px[i + 2] = c[2];
}

function blend(x: number, y: number, c: RGB, a: number): void {
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  const i = (y * W + x) * 3;
  px[i] = Math.round(px[i] + (c[0] - px[i]) * a);
  px[i + 1] = Math.round(px[i + 1] + (c[1] - px[i + 1]) * a);
  px[i + 2] = Math.round(px[i + 2] + (c[2] - px[i + 2]) * a);
}

function rect(x0: number, y0: number, x1: number, y1: number, c: RGB): void {
  for (let y = Math.max(0, y0); y < Math.min(H, y1); y++)
    for (let x = Math.max(0, x0); x < Math.min(W, x1); x++) set(x, y, c);
}

function rrect(
  x0: number, y0: number, x1: number, y1: number, r: number, c: RGB,
): void {
  for (let y = y0; y < y1; y++)
    for (let x = x0; x < x1; x++) {
      const cx = Math.max(x0 + r, Math.min(x, x1 - r - 1));
      const cy = Math.max(y0 + r, Math.min(y, y1 - r - 1));
      if ((x - cx) * (x - cx) + (y - cy) * (y - cy) <= r * r) set(x, y, c);
    }
}

function circle(cx: number, cy: number, r: number, c: RGB): void {
  for (let y = cy - r; y <= cy + r; y++)
    for (let x = cx - r; x <= cx + r; x++)
      if ((x - cx) * (x - cx) + (y - cy) * (y - cy) <= r * r) set(x, y, c);
}

function ellipse(cx: number, cy: number, rx: number, ry: number, c: RGB): void {
  for (let y = cy - ry; y <= cy + ry; y++)
    for (let x = cx - rx; x <= cx + rx; x++) {
      const dx = (x - cx) / rx;
      const dy = (y - cy) / ry;
      if (dx * dx + dy * dy <= 1) set(x, y, c);
    }
}

function ellipseBlend(
  cx: number, cy: number, rx: number, ry: number, c: RGB, a: number,
): void {
  for (let y = cy - ry; y <= cy + ry; y++)
    for (let x = cx - rx; x <= cx + rx; x++) {
      const dx = (x - cx) / rx;
      const dy = (y - cy) / ry;
      const d = dx * dx + dy * dy;
      if (d <= 1) blend(x, y, c, a * (1 - d * 0.55));
    }
}

function tri(
  ax: number, ay: number, bx: number, by: number,
  cx: number, cy: number, c: RGB, alpha = 1,
): void {
  const minX = Math.floor(Math.min(ax, bx, cx));
  const maxX = Math.ceil(Math.max(ax, bx, cx));
  const minY = Math.floor(Math.min(ay, by, cy));
  const maxY = Math.ceil(Math.max(ay, by, cy));
  const den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
  for (let y = minY; y <= maxY; y++)
    for (let x = minX; x <= maxX; x++) {
      const w0 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / den;
      const w1 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / den;
      const w2 = 1 - w0 - w1;
      if (w0 >= 0 && w1 >= 0 && w2 >= 0) {
        if (alpha >= 1) set(x, y, c);
        else blend(x, y, c, alpha);
      }
    }
}

function line(
  x0: number, y0: number, x1: number, y1: number, w: number, c: RGB,
): void {
  const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
  for (let i = 0; i <= steps; i++) {
    const x = Math.round(x0 + ((x1 - x0) * i) / steps);
    const y = Math.round(y0 + ((y1 - y0) * i) / steps);
    circle(x, y, Math.max(1, Math.floor(w / 2)), c);
  }
}

// arc of a circle, angles in radians, stamped with a round brush
function arc(
  cx: number, cy: number, r: number, a0: number, a1: number,
  w: number, c: RGB,
): void {
  const steps = Math.max(8, Math.floor(Math.abs(a1 - a0) * r));
  for (let i = 0; i <= steps; i++) {
    const a = a0 + ((a1 - a0) * i) / steps;
    circle(
      Math.round(cx + Math.cos(a) * r),
      Math.round(cy + Math.sin(a) * r),
      Math.max(1, Math.floor(w / 2)),
      c,
    );
  }
}

const INK: RGB = [32, 38, 56];
const WHITE: RGB = [250, 252, 253];

// an eye: white, pupil pushed toward (lookX, lookY) in -1..1
function eye(cx: number, cy: number, r: number, lookX: number, lookY: number): void {
  circle(cx, cy, r, WHITE);
  circle(
    Math.round(cx + lookX * r * 0.45),
    Math.round(cy + lookY * r * 0.45),
    Math.max(3, Math.floor(r * 0.48)),
    INK,
  );
}

function shadow(cx: number, cy: number, rx: number): void {
  ellipseBlend(cx, cy, rx, Math.max(8, Math.floor(rx * 0.16)), [70, 100, 125], 0.4);
}

// deterministic pseudo-random for condensation droplets
let seed = 20261211;
function rand(): number {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed / 0x7fffffff;
}

// ---------------------------------------------------------------- palette
const NIGHT_TOP: RGB = [8, 13, 34];
const NIGHT_BOT: RGB = [20, 30, 58];
const STEEL: RGB = [96, 118, 140];
const STEEL_DARK: RGB = [64, 84, 106];
const WALL_TOP: RGB = [226, 240, 246];
const WALL_BOT: RGB = [188, 216, 230];
const SHELF: RGB = [150, 190, 210];
const SHELF_EDGE: RGB = [222, 240, 248];
const GLOW: RGB = [255, 238, 178];

// ---------------------------------------------------------------- the room
for (let y = 0; y < H; y++) {
  const t = y / H;
  rect(0, y, W, y + 1, [
    Math.round(NIGHT_TOP[0] + (NIGHT_BOT[0] - NIGHT_TOP[0]) * t),
    Math.round(NIGHT_TOP[1] + (NIGHT_BOT[1] - NIGHT_TOP[1]) * t),
    Math.round(NIGHT_TOP[2] + (NIGHT_BOT[2] - NIGHT_TOP[2]) * t),
  ]);
}
// cold light spilling onto the kitchen floor
ellipseBlend(512, 992, 430, 44, [190, 220, 240], 0.35);
ellipseBlend(512, 984, 300, 30, [215, 238, 250], 0.35);

// ---------------------------------------------------------------- the fridge
rrect(66, 40, 958, 984, 34, STEEL_DARK);
rrect(78, 52, 946, 972, 28, STEEL);
for (let y = 84; y < 944; y++) {
  const t = (y - 84) / 860;
  rect(106, y, 918, y + 1, [
    Math.round(WALL_TOP[0] + (WALL_BOT[0] - WALL_TOP[0]) * t),
    Math.round(WALL_TOP[1] + (WALL_BOT[1] - WALL_TOP[1]) * t),
    Math.round(WALL_TOP[2] + (WALL_BOT[2] - WALL_TOP[2]) * t),
  ]);
}
// inner side shading
for (let x = 106; x < 150; x++)
  for (let y = 84; y < 944; y++) blend(x, y, [90, 125, 150], 0.35 * (1 - (x - 106) / 44));
for (let x = 874; x < 918; x++)
  for (let y = 84; y < 944; y++) blend(x, y, [90, 125, 150], 0.35 * ((x - 874) / 44));

// bulb and its glow
ellipseBlend(512, 150, 360, 190, GLOW, 0.5);
ellipseBlend(512, 128, 190, 105, GLOW, 0.55);
rrect(478, 84, 546, 116, 12, [240, 246, 248]);
ellipse(512, 116, 26, 14, [255, 246, 200]);

// shelves: surfaces at y = 372, 632, 892
const SHELVES = [372, 632, 892];
for (const y of SHELVES) {
  for (let yy = y + 16; yy < y + 44; yy++)
    for (let x = 124; x < 900; x++)
      blend(x, yy, [90, 125, 150], 0.28 * (1 - (yy - y - 16) / 28));
  rect(124, y, 900, y + 16, SHELF);
  rect(124, y, 900, y + 5, SHELF_EDGE);
}

// condensation droplets on the cold walls
for (let i = 0; i < 90; i++) {
  const x = 120 + Math.floor(rand() * 784);
  const y = 100 + Math.floor(rand() * 820);
  const r = 2 + Math.floor(rand() * 4);
  for (let yy = y - r; yy <= y + r; yy++)
    for (let xx = x - r; xx <= x + r; xx++)
      if ((xx - x) * (xx - x) + (yy - y) * (yy - y) <= r * r)
        blend(xx, yy, WHITE, 0.35);
}

// ---------------------------------------------------------------- clock: 3:00
const CLOCK_X = 806;
const CLOCK_Y = 200;
circle(CLOCK_X, CLOCK_Y, 66, INK);
circle(CLOCK_X, CLOCK_Y, 58, WHITE);
for (let i = 0; i < 12; i++) {
  const a = (i / 12) * Math.PI * 2;
  circle(
    Math.round(CLOCK_X + Math.sin(a) * 47),
    Math.round(CLOCK_Y - Math.cos(a) * 47),
    i % 3 === 0 ? 5 : 3,
    INK,
  );
}
line(CLOCK_X, CLOCK_Y, CLOCK_X, CLOCK_Y - 42, 8, INK); // minute hand up
line(CLOCK_X, CLOCK_Y, CLOCK_X + 34, CLOCK_Y, 10, INK); // hour hand on 3
circle(CLOCK_X, CLOCK_Y, 7, [205, 48, 44]);

// ---------------------------------------------------------------- top shelf
// the milk carton, on guard
shadow(318, 374, 105);
const MILK: RGB = [246, 249, 251];
const MILK_SHADE: RGB = [206, 224, 236];
tri(238, 208, 318, 138, 398, 208, MILK); // gable
tri(318, 138, 398, 208, 398, 208, MILK_SHADE);
rect(238, 208, 398, 372, MILK);
rect(356, 208, 398, 372, MILK_SHADE);
rect(238, 318, 398, 352, [58, 120, 196]); // blue label band
rect(238, 318, 398, 326, [205, 48, 44]); // red stripe on the band
line(318, 138, 318, 208, 5, MILK_SHADE); // gable fold
// stern face, eyes slid sideways toward the dark
eye(288, 262, 17, 0.95, 0.1);
eye(348, 262, 17, 0.95, 0.1);
line(264, 232, 306, 242, 8, INK); // brows angled down
line(372, 232, 330, 242, 8, INK);
line(300, 300, 338, 300, 7, INK); // flat unimpressed mouth
// arm out, holding the flashlight
line(398, 292, 452, 312, 13, MILK_SHADE);
line(398, 292, 452, 312, 7, MILK);
// flashlight beam, drawn before the torch so the torch sits on top
tri(478, 306, 792, 196, 792, 446, GLOW, 0.22);
tri(478, 306, 760, 238, 760, 404, GLOW, 0.2);
// the torch itself
line(446, 306, 486, 300, 22, [52, 60, 78]);
circle(490, 300, 15, [255, 246, 200]);
circle(490, 300, 8, WHITE);

// pickle jar caught in the beam, trying to look innocent
shadow(824, 374, 52);
rrect(782, 262, 866, 372, 14, [122, 178, 96]);
rrect(782, 262, 866, 372, 14, [122, 178, 96]);
rect(778, 240, 870, 264, [64, 120, 62]); // lid
ellipse(812, 322, 17, 38, [88, 150, 70]); // pickles inside
ellipse(842, 322, 15, 38, [96, 160, 76]);
eye(808, 300, 11, -0.9, -0.2);
eye(840, 300, 11, -0.9, -0.2);
arc(824, 326, 12, Math.PI * 0.15, Math.PI * 0.85, 5, INK); // small o mouth

// ---------------------------------------------------------------- middle shelf
// sleepy cheese wedge, far left, eyes shut
shadow(196, 634, 66);
tri(132, 632, 262, 632, 262, 552, [248, 196, 74]);
tri(132, 632, 262, 632, 196, 590, [240, 178, 54]);
circle(222, 606, 12, [240, 178, 54]); // holes
circle(248, 622, 8, [240, 178, 54]);
arc(196, 598, 13, Math.PI * 0.1, Math.PI * 0.9, 6, INK); // closed eye
arc(238, 598, 13, Math.PI * 0.1, Math.PI * 0.9, 6, INK);

// the cake, one slice gone, fork still leaning there
shadow(486, 640, 245);
ellipse(486, 622, 238, 34, [232, 240, 244]); // plate
ellipse(486, 616, 238, 34, WHITE);
const CAKE: RGB = [244, 172, 194];
const FROST: RGB = [252, 216, 228];
const SPONGE: RGB = [255, 233, 190];
rrect(302, 492, 670, 618, 18, CAKE);
ellipse(486, 494, 184, 48, FROST); // frosting top
// drips down the front
for (const [dx, len] of [[330, 34], [392, 52], [452, 30], [520, 46]] as const) {
  rect(dx, 500, dx + 26, 500 + len, FROST);
  circle(dx + 13, 500 + len, 13, FROST);
}
// the missing slice: wedge cut from the top, sponge faces exposed
tri(486, 494, 670, 452, 670, 540, [206, 228, 238]); // empty wedge on top
tri(486, 494, 670, 540, 670, 618, SPONGE); // cut face, right
tri(486, 494, 670, 618, 486, 618, [250, 222, 168]); // cut face, front
line(486, 494, 670, 452, 6, FROST);
line(486, 494, 670, 540, 6, FROST);
// crumbs where the slice used to be
for (const [cx, cy, r] of [[648, 626, 7], [676, 618, 5], [622, 632, 5], [700, 628, 4]] as const)
  circle(cx, cy, r, SPONGE);
// cherry, untouched, which somehow makes it worse
circle(392, 462, 21, [205, 48, 44]);
circle(385, 455, 7, [240, 140, 130]);
arc(392, 446, 20, -Math.PI * 0.55, Math.PI * 0.05, 5, [90, 60, 40]);
// guilty face, eyes slid away from the missing slice
eye(408, 556, 18, -0.95, -0.35);
eye(472, 556, 18, -0.95, -0.35);
line(382, 524, 424, 516, 7, INK); // worried brows
line(498, 524, 456, 516, 7, INK);
// wavy mouth
for (let i = 0; i < 4; i++)
  arc(414 + i * 18, 592, 9, i % 2 ? Math.PI : 0, i % 2 ? Math.PI * 2 : Math.PI, 6, INK);
// one sweat drop
ellipse(548, 528, 9, 14, [140, 200, 240]);
tri(539, 522, 557, 522, 548, 502, [140, 200, 240]);
// the fork, leaning against the plate like evidence
line(716, 626, 772, 486, 13, [150, 162, 176]);
line(716, 626, 772, 486, 6, [196, 208, 220]);
for (let i = -1; i <= 1; i++)
  line(772 + i * 13, 486, 780 + i * 15, 442, 7, [196, 208, 220]);

// ---------------------------------------------------------------- bottom shelf
// the leftovers' meeting: ketchup bottle addressing the containers
shadow(512, 894, 78);
const KETCHUP: RGB = [205, 48, 44];
rrect(456, 730, 568, 892, 20, KETCHUP);
tri(456, 736, 568, 736, 540, 684, KETCHUP); // shoulders
tri(456, 736, 540, 684, 484, 684, KETCHUP);
rect(484, 656, 540, 690, KETCHUP); // neck
rrect(478, 628, 546, 660, 8, [250, 196, 74]); // cap
rect(456, 800, 568, 856, [250, 240, 220]); // label
circle(512, 828, 17, KETCHUP); // tomato on the label
eye(488, 762, 15, 0.15, 0.55); // looking down at the audience
eye(536, 762, 15, -0.15, 0.55);
ellipse(512, 792, 11, 14, INK); // mid-speech open mouth
line(568, 776, 622, 724, 12, KETCHUP); // arm raised, making a point
circle(626, 720, 11, KETCHUP);
line(456, 790, 412, 830, 12, KETCHUP); // other arm out

// speech bubble: dots only, the words are theirs
ellipse(688, 652, 82, 44, WHITE);
tri(628, 678, 660, 690, 616, 706, WHITE);
circle(652, 652, 9, INK);
circle(688, 652, 9, INK);
circle(724, 652, 9, INK);

// audience: three containers in a semicircle, all attention on the bottle
// left: leftover pasta tub
shadow(286, 894, 76);
rrect(214, 772, 358, 892, 16, [240, 226, 196]);
rect(206, 748, 366, 778, [214, 120, 70]); // lid
ellipse(286, 830, 52, 30, [250, 204, 120]); // pasta showing through
eye(262, 812, 13, 0.85, -0.5);
eye(310, 812, 13, 0.85, -0.5);
arc(286, 846, 14, Math.PI * 0.15, Math.PI * 0.85, 6, INK); // smiling
line(358, 820, 398, 776, 11, [214, 120, 70]); // hand up with a question
circle(401, 772, 10, [214, 120, 70]);

// right: jam jar
shadow(738, 894, 66);
rrect(676, 764, 800, 892, 18, [168, 52, 92]);
rect(670, 738, 806, 768, [250, 196, 74]); // lid
ellipse(712, 830, 20, 34, [196, 84, 124]);
eye(714, 812, 13, -0.85, -0.5);
eye(762, 812, 13, -0.85, -0.5);
arc(738, 850, 13, Math.PI * 0.15, Math.PI * 0.85, 6, INK);

// front row: small yogurt cup, closest to the speaker
shadow(512, 896, 62);
tri(452, 806, 572, 806, 548, 892, [120, 180, 230]);
tri(452, 806, 548, 892, 476, 892, [96, 158, 214]);
ellipse(512, 806, 60, 15, [226, 240, 250]); // foil top
eye(488, 842, 12, 0.1, -0.9);
eye(536, 842, 12, -0.1, -0.9);
arc(512, 866, 12, Math.PI * 0.15, Math.PI * 0.85, 6, INK);

// a strip of light under the fridge door
rect(150, 950, 874, 960, [215, 238, 250]);

// ---------------------------------------------------------------- write out
if (W !== 1024 || H !== 1024) throw new Error(`canvas must be 1024x1024, got ${W}x${H}`);
const outDir =
  process.env.MAKEFUN_OUTPUT_DIR ??
  join(dirname(fileURLToPath(import.meta.url)), "output");
mkdirSync(outDir, { recursive: true });
const outPath = join(outDir, "entry.png");
writeFileSync(outPath, encodePng(px));

// read back and verify: PNG signature, IHDR dimensions, size cap
const written = readFileSync(outPath);
const signature = [137, 80, 78, 71, 13, 10, 26, 10];
for (let i = 0; i < signature.length; i++) {
  if (written[i] !== signature[i]) throw new Error("entry.png: bad PNG signature");
}
const ihdrWidth = written.readUInt32BE(16);
const ihdrHeight = written.readUInt32BE(20);
if (ihdrWidth !== 1024 || ihdrHeight !== 1024) {
  throw new Error(`entry.png: IHDR says ${ihdrWidth}x${ihdrHeight}, want 1024x1024`);
}
const size = statSync(outPath).size;
if (size > 1024 * 1024) throw new Error(`entry.png: ${size} bytes, over the 1 MiB cap`);
console.log(`entry.png written: 1024x1024, ${size} bytes`);
