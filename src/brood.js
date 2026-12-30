import * as THREE from 'three';
import { Sculpt, hatch, coats, film, FLESH, SHELL, BONE, GLOW } from './sculpt.js';

/*
 * The Rift Brood: every enemy the swarm sends, sculpted with the kit in sculpt.js. All designs are
 * original. Each creature is a recipe that returns its finished sculpture plus how it stands and
 * moves; the first one hatched pays for the build and every later copy shares it.
 *
 * Contract with the game: `userData.swarm.pose({ gait, run, swing, air, time, dead })` puts the
 * body in position, and `userData.height` is how tall it stands. Shape and colour only: health,
 * damage and reach are in config.js.
 */

const RAD = Math.PI / 180;
const lerp = (a, b, k) => a + (b - a) * k;
const ease = (k) => k * k * (3 - 2 * k);

/**
 * One jointed leg: a thick thigh up to the knee, an armoured shin down to two claws.
 *   at     hip; `splay` degrees out from straight ahead; `reach` hip to foot
 *   knee   [out, up] from the hip; r thickness; spurs on the shin
 */
function leg(s, body, name, side, { at, splay, reach, knee, r, toes = 2, spurs = 2, thigh = 1.35, shin = 1, paint, claw, plated = true }) {
  const hip = new THREE.Vector3(at[0], at[1], at[2] * side), yaw = -side * splay * RAD;
  const out = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw)), across = new THREE.Vector3(-out.z, 0, out.x);
  const spot = (x, y, z = 0) => hip.clone().addScaledVector(out, x).addScaledVector(across, z).add(new THREE.Vector3(0, y, 0));
  const K = spot(knee[0], knee[1]), drop = -hip.y, ankle = K.clone().lerp(spot(reach, drop), 0.74);
  s.bone(name, body, hip, yaw);
  s.ball(hip, r * 1.25, { paint: { top: paint.flesh }, sides: 6, steps: 4 });
  s.tube([hip, spot(knee[0] * 0.45, knee[1] * 0.62 + r * 0.35), K], [r * 0.95, r * thigh, r * thigh * 0.95, r * 0.7],
    { kind: SHELL, sides: 6, steps: 5, paint: { top: paint.top, low: paint.low, root: paint.flesh, rootTo: 0.25 }, section: plated ? (a) => 1 + 0.16 * Math.max(0, Math.sin(a)) ** 6 : null, ridge: 1 });
  s.bone(name + 'k', name, K, yaw);
  s.ball(K, r * 0.82, { paint: { top: paint.flesh }, sides: 6, steps: 4 });
  s.horn([K, spot(knee[0] - r * 0.7, knee[1] + r * 1.9)], r * 0.42, { paint: { top: paint.top, tip: claw }, sides: 4 });       // knee spur
  s.tube([K, K.clone().lerp(ankle, 0.4).addScaledVector(out, r * 0.35), ankle], [r * 0.72, r * 0.95 * shin, r * 0.6 * shin, r * 0.42],
    { kind: SHELL, sides: 5, steps: 4, paint: { top: paint.top, low: paint.low, tip: paint.top } });
  for (let i = 0; i < spurs; i++) {
    const p = K.clone().lerp(ankle, 0.35 + i * 0.32).addScaledVector(out, r * 0.4);
    s.horn([p, p.clone().addScaledVector(out, r * 1.7).add(new THREE.Vector3(0, -r * 0.5, 0))], r * 0.28, { paint: { top: claw }, sides: 3, steps: 1 });
  }
  for (let i = 0; i < toes; i++) {
    const w = (i - (toes - 1) / 2) * r * 1.9;
    s.horn([ankle, spot(reach - r * 0.2, drop + r * 0.75, w * 0.7), spot(reach + r * 1.1, drop, w)], r * 0.44, { paint: { top: claw, root: paint.top }, sides: 4, steps: 3 });
  }
}

/** Pairs of legs, front to rear, stepping as two alternating tripods. */
function legs(s, body, pairs, common) {
  const rig = [];
  pairs.forEach((pair, i) => s.both((side) => {
    const name = `leg${i}${side > 0 ? 'r' : 'l'}`;
    leg(s, body, name, side, { ...common, ...pair, paint: { ...common.paint, ...pair.paint } });
    rig.push({ name, side, phase: ((i + (side > 0 ? 0 : 1)) % 2) * Math.PI, hind: i === pairs.length - 1, swing: pair.swing ?? 1 });
  }));
  return rig;
}

/** An eye sunk in a dark socket under a hooded brow. */
function eye(s, at, r, color, power = 2.2) {
  const [x, y, z] = at, side = Math.sign(z) || 1;
  s.ball([x - r * 0.25, y - r * 0.05, z - side * r * 0.3], r * 1.45, { kind: SHELL, paint: { top: 0x0b0710 }, sides: 6, steps: 4, ao: 0.5 });
  s.ball([x + r * 0.25, y + r * 0.1, z + side * r * 0.15], r * 1.25, { kind: GLOW, glow: power, paint: { top: color }, sides: 6, steps: 4 });
}

/** Light leaking out from under a plate: an arc across the back. */
function seam(s, x, y, w, h, color, power = 1.3, span = 78, r = 0.008) {
  const path = Array.from({ length: 7 }, (_, i) => { const a = (90 + (i / 6 * 2 - 1) * span) * RAD; return [x, y + Math.sin(a) * h, Math.cos(a) * w]; });
  s.tube(path, [0, r, r * 1.2, r, 0], { kind: GLOW, glow: power, paint: { top: color }, sides: 4, steps: 8, up: [1, 0, 0] });
}

/* ------------------------------------------------------------------ */
/*  Ground strains                                                      */
/* ------------------------------------------------------------------ */

/* Ripper: the common runner. A low, long skull under two swept horns, folded killing arms, a forked tail. */
function ripper() {
  const s = new Sculpt(), top = 0x3a1850, low = 0x6e3560, flesh = 0x7d2c3c, claw = 0xe8d5a6, glow = 0xffa31c;
  const paint = { top, low, flesh };
  s.bone('body', null, [0, 0.25, 0]);
  s.tube([[0.24, 0.265, 0], [0.05, 0.285, 0], [-0.14, 0.27, 0], [-0.34, 0.245, 0], [-0.46, 0.25, 0]], [[0.06, 0.06], [0.1, 0.085], [0.085, 0.08], [0.1, 0.09], [0.04, 0.04]],
    { sides: 8, steps: 10, paint: { top: flesh, low: 0xb77a78 } });
  // back plates, each lip riding over the next, with a blade swept back from it
  [[0.19, 0.01, 0.128, 0.112], [0.045, -0.13, 0.122, 0.112], [-0.09, -0.25, 0.114, 0.1], [-0.215, -0.36, 0.098, 0.086], [-0.33, -0.455, 0.074, 0.07]].forEach(([a, b, w, h], i) => {
    s.plate({ x: [a, b], y: 0.258, w, h, span: 98, point: 0.03, keel: 0.1, rear: 1.13, nv: 8, nu: 3, turn: [0, 0, 0.07], paint: { top, low } });
    const x = (a + b) / 2 - 0.03, y = 0.258 + h * 1.02, k = 1 - i * 0.14;
    s.horn([[x, y - 0.01, 0], [x - 0.045 * k, y + 0.06 * k, 0], [x - 0.13 * k, y + 0.095 * k, 0]], 0.019 * k, { flat: 0.5, paint: { top: claw, root: top }, sides: 4, steps: 3 });
  });
  seam(s, -0.025, 0.256, 0.118, 0.112, glow, 2, 62, 0.008); seam(s, -0.29, 0.256, 0.098, 0.088, glow, 2, 62, 0.007);
  // head
  s.bone('head', 'body', [0.2, 0.275, 0]);
  s.tube([[0.18, 0.28, 0], [0.31, 0.29, 0], [0.45, 0.25, 0], [0.55, 0.205, 0]], [[0.055, 0.05], [0.09, 0.062], [0.066, 0.044], [0.018, 0.014]], { kind: SHELL, sides: 8, steps: 7, paint: { top, low }, section: (a) => 1 + 0.12 * Math.max(0, Math.sin(a)) ** 8, ridge: 1 });
  s.tube([[0.27, 0.235, 0], [0.4, 0.21, 0], [0.5, 0.185, 0]], [[0.05, 0.03], [0.045, 0.024], [0.01, 0.008]], { sides: 6, steps: 4, paint: { top: 0x4a1220, low: 0xa65a5c } });
  s.both((d) => {
    eye(s, [0.415, 0.277, d * 0.056], 0.0165, glow); eye(s, [0.35, 0.312, d * 0.066], 0.0125, glow);
    s.horn([[0.3, 0.325, d * 0.045], [0.2, 0.41, d * 0.085], [0.03, 0.465, d * 0.105]], 0.026, { flat: 0.7, paint: { top: claw, root: top } });
    s.horn([[0.32, 0.28, d * 0.08], [0.25, 0.27, d * 0.14], [0.16, 0.29, d * 0.17]], 0.018, { paint: { top: claw, root: top }, sides: 4, steps: 3 });
    s.bone(d > 0 ? 'jawR' : 'jawL', 'head', [0.44, 0.215, d * 0.045]);
    s.horn([[0.43, 0.215, d * 0.045], [0.54, 0.205, d * 0.1], [0.66, 0.19, d * 0.02]], 0.02, { flat: 0.65, paint: { top: claw, root: top } });
    s.horn([[0.55, 0.203, d * 0.088], [0.575, 0.2, d * 0.03]], 0.009, { paint: { top: claw }, sides: 3, steps: 1 });
  });
  // killing arms, carried folded above the head
  s.both((d) => {
    const n = d > 0 ? 'armR' : 'armL', S = [0.17, 0.29, d * 0.1], E = [0.24, 0.46, d * 0.215];
    s.bone(n, 'body', S);
    s.ball(S, 0.036, { paint: { top: flesh }, sides: 6, steps: 4 });
    s.tube([S, [0.17, 0.39, d * 0.185], E], [0.03, 0.036, 0.022], { kind: SHELL, sides: 6, steps: 4, paint: { top, low } });
    s.bone(n + 'k', n, E);
    s.ball(E, 0.026, { paint: { top: flesh }, sides: 6, steps: 4 });
    s.tube([E, [0.37, 0.47, d * 0.21], [0.5, 0.37, d * 0.17], [0.57, 0.2, d * 0.125]], [[0.012, 0.022], [0.011, 0.044], [0.009, 0.034], [0, 0]], { kind: BONE, sides: 6, steps: 7, paint: { top: claw, low: claw, root: top, rootTo: 0.35 } });
    for (const [x, y, z] of [[0.36, 0.44, 0.208], [0.43, 0.395, 0.193], [0.49, 0.335, 0.172]]) s.horn([[x, y, d * z], [x - 0.018, y - 0.05, d * z]], 0.009, { paint: { top: claw }, sides: 3, steps: 1 });
  });
  const rig = legs(s, 'body', [
    { at: [0.12, 0.235, 0.085], splay: 48, reach: 0.31, knee: [0.15, 0.12] },
    { at: [-0.02, 0.235, 0.09], splay: 90, reach: 0.33, knee: [0.16, 0.13] },
    { at: [-0.16, 0.235, 0.08], splay: 134, reach: 0.36, knee: [0.18, 0.15] }
  ], { r: 0.027, spurs: 1, paint, claw });
  // tail
  s.bone('tail0', 'body', [-0.43, 0.25, 0]).bone('tail1', 'tail0', [-0.58, 0.285, 0]);
  s.tube([[-0.42, 0.25, 0], [-0.58, 0.285, 0], [-0.7, 0.35, 0]], [0.044, 0.034, 0.024], { kind: SHELL, sides: 6, rings: { n: 4, amp: 0.3 }, paint: { top, low }, chain: [['body', 0], ['tail0', 0.3], ['tail1', 0.75]] });
  s.both((d) => s.horn([[-0.69, 0.345, d * 0.008], [-0.79, 0.41, d * 0.07], [-0.92, 0.49, d * 0.012]], 0.02, { flat: 0.6, paint: { top: claw, root: top } }));
  return { s, ride: 0.25, back: 0.2, legs: rig, jaws: 0.5, arms: { raise: 0.25, strike: -1.15, reach: -0.5 }, tail: ['tail0', 'tail1'], lunge: 0.14, sheen: 0x2f6f9e, tints: [0xffffff, 0xf2d6e4, 0xd3dcf4] };
}

/* Leaper: a gaunt vaulter. Knees higher than its back, tattered wing cases, a hooked beak, long feelers. */
function leaper() {
  const s = new Sculpt(), top = 0x6b2a08, low = 0xb8662a, flesh = 0x8c3a20, claw = 0xf3e2b8, glow = 0x5fe8ff;
  const paint = { top, low, flesh }, bands = { color: 0x1f0d08, n: 4 };
  s.bone('body', null, [0, 0.27, 0]);
  s.tube([[0.2, 0.33, 0], [0.06, 0.31, 0], [-0.12, 0.275, 0], [-0.36, 0.23, 0], [-0.58, 0.19, 0]], [[0.05, 0.05], [0.08, 0.088], [0.066, 0.07], [0.07, 0.074], [0.02, 0.02]], { kind: SHELL, sides: 8, rings: { n: 8, amp: 0.16 }, paint: { top: low, low: 0xe9c68a, bands } });
  s.plate({ x: [0.22, 0.0], y: 0.305, w: 0.1, h: 0.1, span: 105, point: 0.05, keel: 0.22, rear: 1.16, turn: [0, 0, 0.2], nv: 8, paint: { top, low } });
  s.horn([[0.02, 0.41, 0], [-0.05, 0.47, 0], [-0.17, 0.49, 0]], 0.024, { flat: 0.45, paint: { top: claw, root: top } });
  s.both((d) => {
    // wing cases sprung half open over ragged wings
    s.tube([[0.03, 0.375, d * 0.05], [-0.18, 0.4, d * 0.11], [-0.44, 0.37, d * 0.15], [-0.6, 0.32, d * 0.155]], [[0.03, 0.012], [0.062, 0.018], [0.05, 0.014], [0, 0]], { kind: SHELL, sides: 8, steps: 8, up: [0, 1, d * 0.75], paint: { top, low, bands: { color: 0x1f0d08, n: 3, shift: 1 } }, section: (a) => 1 + 0.35 * Math.max(0, Math.sin(a)) ** 6, ridge: 0.6 });
    s.sheet([[0.0, 0.37, d * 0.055], [-0.25, 0.385, d * 0.18], [-0.56, 0.36, d * 0.27]], [[-0.08, 0.34, d * 0.02], [-0.36, 0.31, d * 0.07], [-0.66, 0.31, d * 0.15]], { nu: 6, nv: 3, scallop: 0.3, paint: { top: 0xffd9a0 } });
  });
  s.bone('head', 'body', [0.2, 0.34, 0]);
  s.tube([[0.18, 0.335, 0], [0.28, 0.365, 0], [0.37, 0.33, 0], [0.43, 0.26, 0]], [[0.04, 0.042], [0.066, 0.06], [0.044, 0.042], [0, 0]], { kind: SHELL, sides: 8, steps: 7, paint: { top, low, tip: claw, tipAt: 0.7 } });
  s.both((d) => {
    s.ball([0.305, 0.37, d * 0.052], [0.036, 0.03, 0.026], { kind: GLOW, glow: 1.55, paint: { top: glow }, sides: 8, steps: 5 });
    s.horn([[0.28, 0.41, d * 0.03], [0.2, 0.55, d * 0.1], [-0.02, 0.63, d * 0.17], [-0.24, 0.6, d * 0.2]], 0.011, { paint: { top: claw, root: top }, sides: 4, steps: 7, profile: [1, 0.7, 0.45, 0] });
    s.bone(d > 0 ? 'jawR' : 'jawL', 'head', [0.35, 0.3, d * 0.035]);
    s.horn([[0.345, 0.3, d * 0.035], [0.42, 0.265, d * 0.065], [0.47, 0.215, d * 0.012]], 0.015, { paint: { top: claw, root: top }, sides: 4 });
  });
  const rig = legs(s, 'body', [
    { at: [0.14, 0.285, 0.065], splay: 38, reach: 0.27, knee: [0.13, 0.1] },
    { at: [0.02, 0.275, 0.07], splay: 82, reach: 0.29, knee: [0.14, 0.11] },
    { at: [-0.1, 0.27, 0.07], splay: 147, reach: 0.46, knee: [0.27, 0.36], r: 0.036, thigh: 1.9, shin: 0.75, spurs: 3 }
  ], { r: 0.02, spurs: 1, paint, claw });
  s.on('body').horn([[-0.55, 0.195, 0], [-0.68, 0.19, 0], [-0.82, 0.235, 0]], 0.021, { paint: { top: claw, root: 0x1f0d08 } });
  return { s, ride: 0.27, back: 0.2, legs: rig, jaws: 0.45, hindLeap: true, lunge: 0.16, sheen: 0x8f9a2a, tints: [0xffffff, 0xffe2bd, 0xe6c3b4] };
}

/* Brute: a walking wedge. One wide head shield with a forked ram, slabs of plate, club tail, embers underneath. */
function brute() {
  const s = new Sculpt(), top = 0x2b2440, low = 0x51456b, flesh = 0x5d2530, claw = 0xdcc9a0, glow = 0xff4a1e;
  const paint = { top, low, flesh };
  s.bone('body', null, [0, 0.28, 0]);
  s.tube([[0.3, 0.26, 0], [0.1, 0.29, 0], [-0.15, 0.29, 0], [-0.42, 0.25, 0]], [[0.12, 0.09], [0.19, 0.14], [0.19, 0.145], [0.06, 0.06]], { sides: 9, steps: 8, paint: { top: flesh, low: 0x8f6a72 } });
  [[0.27, 0.06, 0.245, 0.2, 98], [0.1, -0.12, 0.25, 0.21, 98], [-0.07, -0.28, 0.232, 0.19, 96], [-0.23, -0.42, 0.185, 0.15, 95], [-0.37, -0.51, 0.12, 0.1, 95]].forEach(([a, b, w, h, span], i) => {
    s.plate({ x: [a, b], y: 0.262, w, h, span, point: 0.025, teeth: 3, cut: 0.018, keel: 0.07, thick: 0.034, rear: 1.12, front: 0.88, pow: 0.72, nv: 10, nu: 3, turn: [0, 0, 0.06], paint: { top, low } });
    if (i < 4) {
      const x = b + 0.055, k = 1 - i * 0.12;
      s.both((d) => {
        s.horn([[x, 0.262 + h * 0.8, d * w * 0.62], [x - 0.04, 0.262 + h * 0.8 + 0.09 * k, d * (w * 0.62 + 0.05)], [x - 0.12, 0.262 + h * 0.8 + 0.12 * k, d * (w * 0.62 + 0.06)]], 0.03 * k, { paint: { top: claw, root: top }, steps: 3 });
        s.horn([[x, 0.27, d * w * 1.0], [x - 0.03, 0.265, d * (w + 0.075)], [x - 0.09, 0.28, d * (w + 0.12)]], 0.03 * k, { flat: 0.6, paint: { top: claw, root: top }, sides: 4, steps: 3 });
      });
      seam(s, b - 0.04, 0.262, w * 0.985, h * 0.985, glow, 2.2, 66, 0.013);
    }
  });
  s.bone('head', 'body', [0.27, 0.25, 0]);
  s.tube([[0.24, 0.22, 0], [0.38, 0.2, 0], [0.5, 0.17, 0]], [[0.13, 0.08], [0.11, 0.06], [0.03, 0.02]], { sides: 8, steps: 5, paint: { top: flesh, low: 0x8f6a72 } });
  s.plate({ x: [0.51, 0.2], y: 0.19, w: 0.2, h: 0.13, span: 92, front: 0.42, mid: 0.9, rear: 1.22, point: 0.03, teeth: 4, cut: 0.03, keel: 0.2, thick: 0.034, nv: 12, nu: 5, turn: [0, 0, -0.18], paint: { top, low } });
  // the ram: one thick horn that forks
  s.tube([[0.4, 0.29, 0], [0.55, 0.36, 0], [0.66, 0.48, 0]], [[0.05, 0.055], [0.04, 0.045], [0.028, 0.03]], { kind: BONE, sides: 7, steps: 5, paint: { top: claw, root: top, rootTo: 0.5 } });
  s.both((d) => {
    s.horn([[0.65, 0.465, 0], [0.7, 0.55, d * 0.06], [0.78, 0.62, d * 0.075]], 0.03, { paint: { top: claw }, steps: 4 });
    s.horn([[0.3, 0.24, d * 0.19], [0.38, 0.21, d * 0.29], [0.52, 0.2, d * 0.32]], 0.036, { paint: { top: claw, root: top } });
    eye(s, [0.475, 0.215, d * 0.086], 0.017, glow, 2.6);
    s.bone(d > 0 ? 'jawR' : 'jawL', 'head', [0.43, 0.15, d * 0.07]);
    s.horn([[0.42, 0.15, d * 0.07], [0.54, 0.13, d * 0.115], [0.63, 0.125, d * 0.03]], 0.028, { flat: 0.7, paint: { top: claw, root: top } });
  });
  const rig = legs(s, 'body', [
    { at: [0.17, 0.25, 0.16], splay: 50, reach: 0.31, knee: [0.16, 0.08] },
    { at: [-0.05, 0.25, 0.17], splay: 90, reach: 0.31, knee: [0.16, 0.08] },
    { at: [-0.25, 0.25, 0.14], splay: 130, reach: 0.33, knee: [0.17, 0.08] }
  ], { r: 0.047, spurs: 1, toes: 3, paint, claw });
  s.bone('tail0', 'body', [-0.46, 0.26, 0]).bone('tail1', 'tail0', [-0.62, 0.29, 0]);
  s.tube([[-0.45, 0.255, 0], [-0.62, 0.29, 0], [-0.76, 0.35, 0]], [0.06, 0.045, 0.04], { kind: SHELL, sides: 7, rings: { n: 4, amp: 0.3 }, paint: { top, low }, chain: [['body', 0], ['tail0', 0.3], ['tail1', 0.75]] });
  s.ball([-0.8, 0.365, 0], [0.09, 0.075, 0.08], { kind: SHELL, paint: { top, low }, sides: 8, steps: 6 });
  for (const [x, y, z] of [[0, 1, 0], [-1, 0.3, 0], [-0.4, 0.5, 0.9], [-0.4, 0.5, -0.9], [0.3, 0.3, 1], [0.3, 0.3, -1]]) {
    const d = new THREE.Vector3(x, y, z).normalize(), c = new THREE.Vector3(-0.8, 0.365, 0);
    s.horn([c.clone().addScaledVector(d, 0.05), c.clone().addScaledVector(d, 0.17)], 0.028, { paint: { top: claw, root: top }, sides: 5 });
  }
  return { s, ride: 0.28, back: 0.22, legs: rig, jaws: 0.35, tail: ['tail0', 'tail1'], lunge: 0.26, sheen: 0x4a5f86, tints: [0xffffff, 0xe8d8d0, 0xd2dcea] };
}

/* Corroder: a living acid tank. A straining translucent sac in a cage of ribs, and a hose of a snout. */
function corroder() {
  const s = new Sculpt(), top = 0x16301c, low = 0x3f6a34, flesh = 0x55702e, claw = 0xe2dfae, glow = 0x9be01c;
  const paint = { top, low, flesh };
  s.bone('body', null, [0, 0.23, 0]);
  s.tube([[0.26, 0.2, 0], [0.1, 0.22, 0], [-0.06, 0.2, 0], [-0.26, 0.16, 0], [-0.44, 0.15, 0]], [[0.07, 0.06], [0.12, 0.09], [0.13, 0.08], [0.12, 0.06], [0.03, 0.03]], { sides: 8, steps: 9, paint: { top: flesh, low: 0xa9b878 } });
  s.plate({ x: [0.26, 0.06], y: 0.21, w: 0.15, h: 0.13, span: 100, point: 0.03, keel: 0.12, rear: 1.18, thick: 0.028, turn: [0, 0, 0.1], paint: { top, low } });
  s.plate({ x: [0.12, -0.04], y: 0.22, w: 0.16, h: 0.15, span: 98, rear: 1.2, thick: 0.028, turn: [0, 0, 0.35], paint: { top, low } });
  // sac, ribs and the spine they hang from
  s.bone('sac', 'body', [-0.2, 0.34, 0]);
  s.ball([-0.2, 0.34, 0], [0.245, 0.195, 0.215], { kind: GLOW, glow: 0.95, paint: { top: glow, low: 0x4f8a10 }, sides: 14, steps: 11 });
  s.ball([-0.4, 0.27, 0.1], 0.07, { kind: GLOW, glow: 0.8, paint: { top: glow, low: 0x4f8a10 } }); s.ball([-0.38, 0.27, -0.12], 0.06, { kind: GLOW, glow: 0.8, paint: { top: glow, low: 0x4f8a10 } });
  s.on('body');
  for (const [x, r, h] of [[-0.03, 0.195, 0.19], [-0.14, 0.232, 0.215], [-0.26, 0.232, 0.215], [-0.37, 0.18, 0.175]]) s.both((d) => {
    const path = [88, 60, 25, -15, -48].map((a, i) => [x - i * 0.012, 0.335 + Math.sin(a * RAD) * h * 1.03, d * Math.cos(a * RAD) * r * 1.03]);
    s.tube(path, [0.026, 0.02, 0.018, 0.014, 0], { kind: BONE, sides: 5, steps: 8, up: [1, 0, 0], paint: { top: claw, root: top, tip: 0x8d8a55 } });
  });
  s.tube([[0.03, 0.42, 0], [-0.1, 0.56, 0], [-0.25, 0.565, 0], [-0.4, 0.47, 0], [-0.47, 0.32, 0]], [0.03, 0.036, 0.034, 0.028, 0.015], { kind: SHELL, sides: 6, rings: { n: 6, amp: 0.3 }, paint: { top, low } });
  [[-0.07, 0.57], [-0.19, 0.59], [-0.31, 0.555]].forEach(([x, y], i) => s.horn([[x, y - 0.01, 0], [x - 0.03, y + 0.07, 0], [x - 0.1, y + 0.1 - i * 0.01, 0]], 0.021, { flat: 0.55, paint: { top: claw, root: top }, sides: 4, steps: 3 }));
  // head: a hooded skull behind a ringed snout
  s.bone('head', 'body', [0.23, 0.22, 0]);
  s.plate({ x: [0.38, 0.18], y: 0.2, w: 0.1, h: 0.085, span: 105, front: 0.6, rear: 1.25, point: 0.03, teeth: 2, cut: 0.02, nv: 8, paint: { top, low } });
  s.tube([[0.24, 0.2, 0], [0.34, 0.205, 0], [0.46, 0.225, 0], [0.55, 0.27, 0]], [[0.08, 0.06], [0.07, 0.055], 0.044, 0.05].map((r) => (Array.isArray(r) ? r : [r, r])), { sides: 8, rings: { n: 5, amp: 0.2 }, paint: { top: flesh, low: 0xa9b878, tip: top } });
  s.ball([0.555, 0.273, 0], [0.018, 0.036, 0.036], { kind: GLOW, glow: 2, paint: { top: 0xc8ff3a } });
  s.both((d) => {
    eye(s, [0.35, 0.25, d * 0.068], 0.015, 0xd8ff3a);
    s.ball([0.27, 0.15, d * 0.055], [0.05, 0.035, 0.035], { kind: GLOW, glow: 0.75, paint: { top: glow } });
    s.bone(d > 0 ? 'jawR' : 'jawL', 'head', [0.5, 0.22, d * 0.04]);
    s.horn([[0.5, 0.225, d * 0.045], [0.58, 0.2, d * 0.075], [0.645, 0.2, d * 0.03]], 0.016, { paint: { top: claw, root: top }, sides: 4 });
  });
  const rig = legs(s, 'body', [
    { at: [0.15, 0.2, 0.11], splay: 48, reach: 0.27, knee: [0.14, 0.09] },
    { at: [0.0, 0.19, 0.13], splay: 88, reach: 0.29, knee: [0.15, 0.1] },
    { at: [-0.17, 0.18, 0.12], splay: 128, reach: 0.31, knee: [0.16, 0.11] }
  ], { r: 0.036, spurs: 1, paint, claw });
  return { s, ride: 0.23, back: 0.3, legs: rig, jaws: 0.4, sac: 'sac', lunge: -0.12, sheen: 0x9aa62a, tints: [0xffffff, 0xe2f0c8] };
}

/* Needler: a living catapult. Its tail arches over its back and ends in a flower of throwing spines. */
function needler() {
  const s = new Sculpt(), top = 0x4b1226, low = 0x8a3a44, flesh = 0xa34a3c, claw = 0xf0dfb4, glow = 0xff8a1c;
  const paint = { top, low, flesh };
  s.bone('body', null, [0, 0.22, 0]);
  s.tube([[0.28, 0.2, 0], [0.12, 0.22, 0], [-0.08, 0.22, 0], [-0.26, 0.23, 0]], [[0.05, 0.045], [0.105, 0.075], [0.1, 0.075], [0.055, 0.055]], { sides: 8, steps: 7, paint: { top: flesh, low: 0xd59a80 } });
  [[0.24, 0.07, 0.125, 0.1], [0.1, -0.06, 0.125, 0.105], [-0.03, -0.18, 0.108, 0.095], [-0.15, -0.28, 0.085, 0.082]].forEach(([a, b, w, h]) =>
    s.plate({ x: [a, b], y: 0.215, w, h, span: 98, point: 0.02, keel: 0.08, rear: 1.13, nv: 8, nu: 3, turn: [0, 0, 0.07], paint: { top, low } }));
  s.bone('head', 'body', [0.24, 0.21, 0]);
  s.plate({ x: [0.42, 0.2], y: 0.195, w: 0.095, h: 0.075, span: 105, front: 0.5, rear: 1.22, point: 0.02, keel: 0.15, nv: 8, paint: { top, low } });
  s.tube([[0.24, 0.19, 0], [0.36, 0.185, 0], [0.45, 0.16, 0]], [[0.07, 0.045], [0.06, 0.04], [0.01, 0.01]], { sides: 7, steps: 4, paint: { top: flesh, low: 0xd59a80 } });
  s.both((d) => {
    eye(s, [0.405, 0.218, d * 0.038], 0.015, glow); eye(s, [0.355, 0.24, d * 0.062], 0.011, glow);
    s.bone(d > 0 ? 'jawR' : 'jawL', 'head', [0.4, 0.165, d * 0.045]);
    s.horn([[0.4, 0.165, d * 0.045], [0.5, 0.15, d * 0.09], [0.58, 0.14, d * 0.025]], 0.017, { paint: { top: claw, root: top }, sides: 4 });
    // short bracing pincers
    const n = d > 0 ? 'armR' : 'armL';
    s.bone(n, 'body', [0.2, 0.2, d * 0.09]);
    s.tube([[0.2, 0.2, d * 0.09], [0.32, 0.25, d * 0.2], [0.42, 0.2, d * 0.235]], [0.026, 0.026, 0.03], { kind: SHELL, sides: 6, steps: 5, paint: { top, low } });
    s.horn([[0.41, 0.205, d * 0.24], [0.52, 0.19, d * 0.265], [0.6, 0.15, d * 0.2]], 0.026, { flat: 0.6, paint: { top: claw, root: top }, sides: 5 });
    s.horn([[0.42, 0.2, d * 0.225], [0.5, 0.18, d * 0.2], [0.57, 0.15, d * 0.185]], 0.016, { paint: { top: claw, root: top }, sides: 4, steps: 3 });
  });
  const rig = legs(s, 'body', [
    { at: [0.12, 0.2, 0.085], splay: 55, reach: 0.37, knee: [0.19, 0.17] },
    { at: [0.0, 0.2, 0.09], splay: 85, reach: 0.4, knee: [0.2, 0.19] },
    { at: [-0.14, 0.2, 0.08], splay: 125, reach: 0.43, knee: [0.21, 0.2] }
  ], { r: 0.022, spurs: 1, paint, claw });
  // the catapult
  const arch = [[-0.24, 0.24, 0], [-0.44, 0.34, 0], [-0.52, 0.53, 0], [-0.42, 0.72, 0], [-0.22, 0.79, 0], [-0.06, 0.76, 0]];
  s.bone('tail0', 'body', arch[0]).bone('tail1', 'tail0', arch[2]).bone('tail2', 'tail1', arch[4]);
  const chain = [['body', 0], ['tail0', 0.12], ['tail1', 0.5], ['tail2', 0.85]];
  s.tube(arch, [0.055, 0.06, 0.058, 0.062, 0.085, 0.06], { kind: SHELL, sides: 8, rings: { n: 8, amp: 0.32 }, paint: { top: low, low: top }, chain });
  s.on('tail2');
  s.ball([-0.17, 0.79, 0], [0.12, 0.085, 0.09], { kind: GLOW, glow: 0.85, paint: { top: glow, low: 0xa82a10 }, sides: 9, steps: 7 });
  s.plate({ x: [0.0, -0.27], y: 0.795, w: 0.1, h: 0.09, span: 78, front: 0.75, rear: 1.15, keel: 0.15, nv: 8, paint: { top, low } });
  for (let i = 0; i < 11; i++) {
    const a = i / 11 * Math.PI * 2 + 0.2, ring = i % 2, w = Math.cos(a), h = Math.sin(a), r = ring ? 0.035 : 0.06, open = ring ? 0.07 : 0.16, far = ring ? 0.3 : 0.2;
    s.horn([[-0.09, 0.775 + h * r, w * r], [far * 0.4, 0.77 + h * (r + open * 0.55), w * (r + open * 0.55)], [far, 0.745 + h * (r + open), w * (r + open)]], ring ? 0.018 : 0.015, { paint: { top: claw, root: 0x7a1a16, rootTo: 0.5 }, sides: 4, steps: 3 });
  }
  s.on('tail1');
  s.both((d) => [[-0.5, 0.58], [-0.46, 0.67]].forEach(([x, y]) => s.horn([[x, y, d * 0.03], [x - 0.08, y + 0.05, d * 0.08], [x - 0.15, y + 0.12, d * 0.1]], 0.014, { paint: { top: claw, root: top }, sides: 4, steps: 3 })));
  return { s, ride: 0.22, back: 0.24, legs: rig, jaws: 0.35, arms: { raise: 0, strike: 0.25, reach: 0 }, whip: ['tail0', 'tail1', 'tail2'], lunge: -0.08, sheen: 0x7a2f86, tints: [0xffffff, 0xffdcc8, 0xe8d0e0] };
}

/* Behemoth: a fortress on six pillars. Great toothed pincers sweep whole squads aside. */
function behemoth() {
  const s = new Sculpt(), top = 0x2d1f3d, low = 0x5b4468, flesh = 0x6a2836, claw = 0xe4d2a8, glow = 0xff5a1c;
  const paint = { top, low, flesh };
  s.bone('body', null, [0, 0.62, 0]);
  s.tube([[0.62, 0.62, 0], [0.3, 0.68, 0], [-0.15, 0.68, 0], [-0.6, 0.6, 0], [-0.88, 0.5, 0]], [[0.2, 0.18], [0.34, 0.3], [0.36, 0.32], [0.26, 0.24], [0.08, 0.08]], { sides: 11, steps: 12, paint: { top: flesh, low: 0xa27478 } });
  [[0.56, 0.22, 0.42, 0.38], [0.3, -0.05, 0.445, 0.42], [0.03, -0.31, 0.44, 0.41], [-0.23, -0.55, 0.395, 0.36], [-0.47, -0.76, 0.31, 0.28], [-0.68, -0.93, 0.2, 0.19]].forEach(([a, b, w, h], i) => {
    s.plate({ x: [a, b], y: 0.64, w, h, span: 100, point: 0.05, teeth: 5, cut: 0.035, keel: 0.11, thick: 0.05, rear: 1.13, front: 0.88, pow: 0.74, nv: 16, nu: 4, turn: [0, 0, 0.07], paint: { top, low } });
    seam(s, b - 0.065, 0.64, w * 0.97, h * 0.985, glow, 2.2, 62, 0.02);
    const x = b + 0.1, k = 1 - i * 0.09, y = 0.64 + h * 1.1;
    s.horn([[x, y - 0.04, 0], [x - 0.06, y + 0.15 * k, 0], [x - 0.24 * k, y + 0.27 * k, 0]], 0.062 * k, { flat: 0.5, paint: { top: claw, root: top }, sides: 6, steps: 5 });
    s.both((d) => {
      s.horn([[x, 0.64 + h * 0.72, d * w * 0.82], [x - 0.05, 0.66 + h * 0.86, d * (w * 0.82 + 0.13 * k)], [x - 0.18, 0.68 + h * 1.05, d * (w * 0.82 + 0.19 * k)]], 0.045 * k, { paint: { top: claw, root: top }, steps: 4 });
      if (i < 5) s.horn([[x, 0.6, d * w], [x - 0.04, 0.58, d * (w + 0.13 * k)], [x - 0.13, 0.6, d * (w + 0.2 * k)]], 0.045 * k, { flat: 0.6, paint: { top: claw, root: top }, steps: 4 });
    });
  });
  s.bone('head', 'body', [0.56, 0.58, 0]);
  s.tube([[0.5, 0.56, 0], [0.75, 0.52, 0], [0.98, 0.44, 0]], [[0.22, 0.17], [0.2, 0.13], [0.06, 0.04]], { sides: 9, steps: 7, paint: { top: flesh, low: 0xa27478 } });
  s.plate({ x: [1.02, 0.46], y: 0.5, w: 0.31, h: 0.25, span: 98, front: 0.34, mid: 0.88, rear: 1.24, point: 0.06, teeth: 5, cut: 0.05, keel: 0.2, thick: 0.05, nv: 16, nu: 6, turn: [0, 0, -0.12], paint: { top, low } });
  s.horn([[0.86, 0.68, 0], [1.0, 0.84, 0], [1.06, 1.08, 0]], 0.075, { paint: { top: claw, root: top, rootTo: 0.5 }, sides: 8, steps: 6 });
  s.horn([[0.7, 0.78, 0], [0.74, 0.9, 0], [0.72, 1.04, 0]], 0.05, { paint: { top: claw, root: top }, sides: 6, steps: 5 });
  s.tube([[0.66, 0.42, 0], [0.84, 0.38, 0], [0.96, 0.38, 0]], [[0.13, 0.06], [0.11, 0.05], [0.03, 0.02]], { kind: GLOW, glow: 0.9, paint: { top: 0xff4a14, low: 0x8a1a08 }, sides: 8, steps: 5 });
  s.both((d) => {
    eye(s, [0.93, 0.555, d * 0.14], 0.026, 0xffb03a, 2.6); eye(s, [0.84, 0.61, d * 0.19], 0.02, 0xffb03a, 2.6);
    // the pincers
    s.bone(d > 0 ? 'jawR' : 'jawL', 'head', [0.72, 0.46, d * 0.23]);
    s.ball([0.72, 0.46, d * 0.23], 0.11, { paint: { top: flesh }, sides: 8, steps: 6 });
    s.tube([[0.7, 0.46, d * 0.22], [0.92, 0.46, d * 0.47], [1.25, 0.47, d * 0.5], [1.5, 0.5, d * 0.32], [1.62, 0.53, d * 0.08]], [[0.09, 0.08], [0.105, 0.085], [0.095, 0.065], [0.06, 0.042], [0, 0]], { kind: BONE, sides: 8, steps: 13, paint: { top: claw, low: 0xb59a70, root: top, rootTo: 0.42 } });
    for (const [x, z, k] of [[1.02, 0.42, 1], [1.2, 0.42, 1.2], [1.36, 0.36, 1], [1.48, 0.26, 0.8]]) s.horn([[x, 0.47, d * z], [x + 0.03, 0.46, d * (z - 0.13 * k)]], 0.035 * k, { paint: { top: claw }, sides: 5 });
    s.horn([[0.62, 0.64, d * 0.29], [0.72, 0.72, d * 0.44], [0.92, 0.84, d * 0.5]], 0.055, { paint: { top: claw, root: top }, sides: 6 });
  });
  const rig = legs(s, 'body', [
    { at: [0.38, 0.56, 0.31], splay: 58, reach: 0.38, knee: [0.23, 0.08], swing: 0.8 },
    { at: [-0.06, 0.56, 0.34], splay: 90, reach: 0.38, knee: [0.23, 0.08], swing: 0.8 },
    { at: [-0.5, 0.54, 0.26], splay: 122, reach: 0.42, knee: [0.26, 0.08], swing: 0.8 }
  ], { r: 0.092, spurs: 2, toes: 3, shin: 1.15, paint, claw });
  s.bone('tail0', 'body', [-0.86, 0.52, 0]).bone('tail1', 'tail0', [-1.05, 0.5, 0]);
  s.tube([[-0.84, 0.51, 0], [-1.05, 0.5, 0], [-1.24, 0.56, 0]], [0.11, 0.075, 0.04], { kind: SHELL, sides: 8, rings: { n: 5, amp: 0.3 }, paint: { top, low }, chain: [['body', 0], ['tail0', 0.3], ['tail1', 0.75]] });
  s.both((d) => s.horn([[-1.2, 0.55, d * 0.02], [-1.32, 0.62, d * 0.12], [-1.44, 0.72, d * 0.1]], 0.04, { paint: { top: claw, root: top } }));
  return { s, ride: 0.62, back: 0.46, legs: rig, jaws: 0.42, stride: 0.42, tail: ['tail0', 'tail1'], lunge: 0.1, headSwing: 0.4, sheen: 0x5a4f8a, tints: [0xffffff, 0xe6d6cc] };
}

/* ------------------------------------------------------------------ */
/*  Flyers                                                              */
/* ------------------------------------------------------------------ */

/* Wraith: a hornet the size of a man. Four glass wings, a wasp waist, a lance for a mouth. */
function wraith() {
  const s = new Sculpt(), top = 0x241640, low = 0x7a4aa0, flesh = 0x7d3a6e, claw = 0xf0e2ba, glow = 0xffb02a;
  const y = 0.3, bands = { color: 0xd8902a, n: 5 };
  s.bone('body', null, [0, y, 0]);
  s.ball([0.05, y, 0], [0.18, 0.115, 0.115], { paint: { top: flesh, low: 0xc090b0 }, sides: 9, steps: 7 });
  s.plate({ x: [0.23, 0.02], y: y - 0.01, w: 0.135, h: 0.135, span: 102, point: 0.03, keel: 0.14, rear: 1.12, nv: 8, paint: { top, low } });
  s.plate({ x: [0.07, -0.13], y: y - 0.01, w: 0.12, h: 0.125, span: 100, point: 0.04, rear: 1.1, nv: 8, nu: 3, paint: { top, low } });
  s.both((d) => s.horn([[0.12, y + 0.08, d * 0.1], [0.04, y + 0.15, d * 0.17], [-0.1, y + 0.18, d * 0.2]], 0.024, { paint: { top: claw, root: top }, sides: 4, steps: 4 }));
  // waist and curled abdomen
  s.bone('tail0', 'body', [-0.13, y, 0]).bone('tail1', 'tail0', [-0.36, y + 0.02, 0]);
  s.tube([[-0.1, y, 0], [-0.18, y + 0.01, 0], [-0.32, y + 0.02, 0], [-0.5, y - 0.04, 0], [-0.62, y - 0.17, 0], [-0.62, y - 0.3, 0]], [0.034, 0.024, 0.105, 0.092, 0.06, 0.016],
    { kind: SHELL, sides: 9, rings: { n: 8, amp: 0.2 }, paint: { top, low, bands }, chain: [['body', 0], ['tail0', 0.15], ['tail1', 0.55]] });
  s.horn([[-0.62, y - 0.28, 0], [-0.59, y - 0.39, 0], [-0.5, y - 0.49, 0]], 0.02, { paint: { top: claw, root: 0x120818 } });
  seam(s, -0.33, y + 0.02, 0.106, 0.106, glow, 1.6, 82, 0.007); 
  s.bone('head', 'body', [0.22, y, 0]);
  s.ball([0.29, y - 0.005, 0], [0.09, 0.075, 0.085], { kind: SHELL, paint: { top, low }, sides: 8, steps: 6 });
  s.both((d) => {
    s.ball([0.315, y + 0.02, d * 0.066], [0.056, 0.046, 0.034], { kind: GLOW, glow: 1.5, paint: { top: glow, low: 0xc04a10 }, sides: 8, steps: 6 });
    s.horn([[0.33, y + 0.06, d * 0.03], [0.42, y + 0.16, d * 0.08], [0.56, y + 0.18, d * 0.13]], 0.011, { paint: { top: claw, root: top }, sides: 4 });
    s.horn([[0.34, y - 0.05, d * 0.045], [0.41, y - 0.09, d * 0.07], [0.47, y - 0.1, d * 0.02]], 0.017, { paint: { top: claw, root: top }, sides: 4 });
    // legs trailing beneath, hooks ready
    for (const [i, x] of [0.14, 0.04, -0.06].entries()) {
      s.on('body').tube([[x, y - 0.08, d * 0.06], [x + 0.03, y - 0.17, d * 0.16], [x - 0.08, y - 0.27, d * 0.14]], [0.017, 0.015, 0.01], { kind: SHELL, sides: 5, steps: 4, paint: { top, low } });
      s.horn([[x - 0.075, y - 0.265, d * 0.14], [x - 0.12, y - 0.34 - i * 0.01, d * 0.12], [x - 0.08, y - 0.4, d * 0.1]], 0.011, { paint: { top: claw }, sides: 4, steps: 3 });
    }
    s.on('head');
  });
  s.horn([[0.36, y - 0.03, 0], [0.52, y - 0.08, 0], [0.72, y - 0.17, 0]], 0.021, { paint: { top: claw, root: top }, sides: 6 });
  const wings = [];
  s.both((d) => [[0.1, 0.12, 1.12, 0.17, 0.0], [-0.02, 0.1, 0.86, -0.3, 1.1]].forEach(([x, h, len, sweep, phase], i) => {
    const n = `wing${i}${d > 0 ? 'r' : 'l'}`, Y = y + h, z = (k) => d * (0.08 + len * k), at = (k, dx) => [x + sweep * k * 1.1 + dx, Y, z(k)];
    s.bone(n, 'body', [x, Y, d * 0.08]);
    s.sheet([at(0, 0.02), at(0.35, 0.1), at(0.7, 0.09), at(1, -0.04)], [at(0, -0.05), at(0.35, -0.19), at(0.75, -0.17), at(1, -0.05)], { nu: 9, nv: 4, billow: 0.012, paint: { top: 0xbfa2e0, low: 0xe6d4ff } });
    s.tube([at(0, 0.02), at(0.35, 0.1), at(0.7, 0.09), at(1, -0.04)], [0.018, 0.012, 0.008, 0], { kind: SHELL, sides: 4, steps: 7, paint: { top, low } });
    wings.push({ name: n, side: d, phase });
  }));
  return { s, ride: y, back: 0.1, wings, beat: 21, flap: 0.55, rest: 0.14, bob: 0.035, tail: ['tail0', 'tail1'], lunge: 0.1, sheen: 0x3f7fd0, tints: [0xffffff, 0xf0d8ec] };
}

/* Brood Ray: a bomber made of meat. Broad ribbed fins, a horned prow, acid slung underneath. */
function broodRay() {
  const s = new Sculpt(), top = 0x14281c, low = 0x47703c, flesh = 0x4f6a38, claw = 0xe6e2b6, glow = 0xa6e822;
  const y = 0.3;
  s.bone('body', null, [0, y, 0]);
  s.tube([[0.44, y, 0], [0.22, y + 0.01, 0], [-0.08, y, 0], [-0.4, y, 0], [-0.62, y, 0]], [[0.1, 0.05], [0.24, 0.12], [0.27, 0.13], [0.15, 0.08], [0.04, 0.035]], { sides: 10, steps: 10, paint: { top: flesh, low: 0xb2bd84 } });
  [[0.4, 0.12, 0.25, 0.14], [0.17, -0.1, 0.285, 0.165], [-0.05, -0.31, 0.26, 0.15], [-0.26, -0.49, 0.19, 0.115], [-0.44, -0.63, 0.115, 0.08]].forEach(([a, b, w, h], i) => {
    s.plate({ x: [a, b], y: y + 0.01, w, h, span: 86, point: 0.05, keel: 0.15, rear: 1.12, front: i ? 0.88 : 0.55, thick: 0.03, nv: 10, nu: 3, turn: [0, 0, 0.05], paint: { top, low } });
    if (i < 4) { seam(s, b - 0.055, y + 0.01, w * 0.95, h * 0.97, glow, 1.9, 58, 0.012); s.horn([[b + 0.08, y + h, 0], [b + 0.03, y + h + 0.09, 0], [b - 0.09, y + h + 0.14, 0]], 0.03, { flat: 0.5, paint: { top: claw, root: top }, sides: 5, steps: 4 }); }
  });
  s.bone('head', 'body', [0.36, y, 0]);
  s.both((d) => {
    s.horn([[0.36, y, d * 0.13], [0.58, y - 0.03, d * 0.21], [0.82, y - 0.05, d * 0.09]], 0.052, { flat: 0.65, paint: { top: claw, root: top, rootTo: 0.45 }, sides: 6 });
    eye(s, [0.4, y + 0.055, d * 0.115], 0.023, 0xd8ff3a, 2.4); eye(s, [0.45, y + 0.035, d * 0.075], 0.015, 0xd8ff3a, 2.4);
    s.horn([[0.45, y - 0.04, d * 0.05], [0.53, y - 0.08, d * 0.06], [0.58, y - 0.13, d * 0.02]], 0.016, { paint: { top: claw }, sides: 4, steps: 3 });
  });
  s.ball([0.46, y - 0.02, 0], [0.04, 0.024, 0.075], { kind: GLOW, glow: 1.9, paint: { top: glow } });
  // acid slung under the belly
  s.on('body');
  s.both((d) => s.ball([0.06, y - 0.12, d * 0.14], [0.2, 0.1, 0.11], { kind: GLOW, glow: 0.85, paint: { top: 0x5f9a14, low: glow }, sides: 9, steps: 7 }));
  s.ball([-0.22, y - 0.1, 0], [0.18, 0.085, 0.13], { kind: GLOW, glow: 0.85, paint: { top: 0x5f9a14, low: glow }, sides: 9, steps: 7 });
  // fins: a fleshy shoulder, bone fingers and a membrane that trails off them
  const wings = [];
  s.both((d) => {
    const n = d > 0 ? 'wing0r' : 'wing0l', Z = (z) => d * z;
    s.bone(n, 'body', [0, y, Z(0.2)]); const tipN = n + 't'; s.bone(tipN, n, [-0.05, y, Z(0.72)]);
    const chain = [[n, 0], [n, 0.35], [tipN, 0.95]];
    s.tube([[0.03, y, Z(0.12)], [0.05, y + 0.02, Z(0.5)], [-0.06, y + 0.02, Z(0.86)], [-0.3, y, Z(1.14)]], [[0.24, 0.075], [0.2, 0.05], [0.13, 0.03], [0, 0]], { kind: SHELL, sides: 10, steps: 11, paint: { top, low, tip: low }, chain, section: (a) => 1 + 0.1 * Math.abs(Math.cos(a)) ** 8, ridge: 1.6 });
    s.tube([[0.2, y, Z(0.16)], [0.26, y + 0.01, Z(0.5)], [0.1, y + 0.01, Z(0.86)], [-0.34, y, Z(1.2)]], [0.042, 0.034, 0.024, 0], { kind: BONE, sides: 6, steps: 9, paint: { top: claw, root: top }, chain });
    s.sheet([[-0.12, y + 0.01, Z(0.14)], [-0.1, y + 0.01, Z(0.5)], [-0.16, y + 0.01, Z(0.86)], [-0.32, y, Z(1.16)]], [[-0.5, y - 0.01, Z(0.1)], [-0.5, y - 0.02, Z(0.5)], [-0.46, y - 0.02, Z(0.86)], [-0.4, y, Z(1.18)]], { nu: 12, nv: 4, scallop: 0.26, ribs: 4, chain, paint: { top: 0x8ab04a, low: 0xc6da7a } });
    for (const [z, x] of [[0.3, -0.5], [0.55, -0.52], [0.8, -0.47]]) s.horn([[0.0, y + 0.035, Z(z * 0.85)], [-0.25, y + 0.03, Z(z)], [x, y - 0.01, Z(z * 1.04)]], 0.024, { bone: z > 0.6 ? tipN : n, paint: { top: low, root: top, tip: claw }, sides: 5 });
    wings.push({ name: n, side: d, phase: 0, tip: tipN });
  });
  s.bone('tail0', 'body', [-0.6, y, 0]).bone('tail1', 'tail0', [-0.88, y + 0.01, 0]);
  s.tube([[-0.58, y, 0], [-0.88, y + 0.02, 0], [-1.2, y - 0.02, 0]], [0.05, 0.032, 0.016], { kind: SHELL, sides: 6, rings: { n: 6, amp: 0.3 }, paint: { top, low }, chain: [['body', 0], ['tail0', 0.2], ['tail1', 0.65]] });
  s.both((d) => s.horn([[-1.17, y - 0.02, 0], [-1.28, y + 0.01, d * 0.05], [-1.4, y - 0.05, d * 0.03]], 0.02, { paint: { top: claw, root: top }, sides: 4 }));
  return { s, ride: y, back: 0.12, wings, beat: 5.5, flap: 0.34, rest: 0.06, bob: 0.04, tail: ['tail0', 'tail1'], lunge: 0.08, sheen: 0x7f9a30, tints: [0xffffff, 0xdce8c8] };
}

/* ------------------------------------------------------------------ */
/*  Bosses                                                              */
/* ------------------------------------------------------------------ */

/* Rift Warden: a crab-shouldered guardian with rift crystal grown through its back. */
function warden() {
  const s = new Sculpt(), top = 0x232a44, low = 0x4c5778, flesh = 0x4a2f63, claw = 0xcfc6d8, glow = 0x9a4dff;
  const paint = { top, low, flesh };
  s.bone('body', null, [0, 0.36, 0]);
  s.tube([[0.4, 0.34, 0], [0.16, 0.38, 0], [-0.16, 0.38, 0], [-0.5, 0.33, 0], [-0.68, 0.32, 0]], [[0.13, 0.1], [0.23, 0.17], [0.23, 0.18], [0.13, 0.11], [0.04, 0.04]], { sides: 10, steps: 11, paint: { top: flesh, low: 0x8a78a0 } });
  [[0.38, 0.12, 0.29, 0.225], [0.17, -0.07, 0.3, 0.245], [-0.02, -0.26, 0.285, 0.235], [-0.2, -0.42, 0.24, 0.195], [-0.36, -0.56, 0.175, 0.145], [-0.5, -0.68, 0.115, 0.1]].forEach(([a, b, w, h], i) => {
    s.plate({ x: [a, b], y: 0.35, w, h, span: 98, point: 0.03, teeth: 4, cut: 0.024, keel: 0.05, thick: 0.034, rear: 1.13, front: 0.87, pow: 0.75, nv: 14, nu: 4, turn: [0, 0, 0.06], paint: { top, low } });
    seam(s, b - 0.045, 0.35, w * 0.97, h * 0.98, glow, 2, 66, 0.014);
    if (i < 5) s.both((d) => s.horn([[b + 0.06, 0.34, d * w], [b + 0.03, 0.325, d * (w + 0.09)], [b - 0.05, 0.33, d * (w + 0.14)]], 0.034 * (1 - i * 0.1), { flat: 0.6, paint: { top: claw, root: top }, sides: 5, steps: 4 }));
  });
  // crystals: six-sided, dark at the root and lit from inside
  const shard = (x, y, z, dx, dy, dz, len, r) => {
    const a = new THREE.Vector3(x, y, z), d = new THREE.Vector3(dx, dy, dz).normalize(), at = (k) => a.clone().addScaledVector(d, len * k);
    s.tube([at(-0.1), at(1)], [r * 0.8, r, r * 0.96, r * 0.86, 0], { kind: GLOW, sides: 5, steps: 5, paint: { top: 0xb98aff, low: glow, root: 0x2a1450, rootTo: 0.35, tip: 0xf0dcff, tipAt: 0.75 }, glowAt: (t) => 0.35 + t * 1.15 });
  };
  [[0.12, 0.57, 0, -0.35, 1, 0.05, 0.36, 0.05], [-0.06, 0.58, 0.02, -0.5, 1, -0.1, 0.46, 0.062], [-0.24, 0.55, -0.01, -0.7, 1, 0.08, 0.38, 0.054], [-0.4, 0.48, 0, -0.9, 0.9, 0, 0.28, 0.042]].forEach((c) => shard(...c));
  s.both((d) => [[0.08, 0.53, 0.13, -0.3, 1, 0.55, 0.26, 0.038], [-0.1, 0.53, 0.15, -0.5, 1, 0.75, 0.32, 0.044], [-0.28, 0.48, 0.12, -0.8, 0.9, 0.6, 0.24, 0.036], [0.0, 0.51, 0.19, 0, 0.8, 1, 0.17, 0.028]].forEach(([x, y, z, a, b, c, l, r]) => shard(x, y, z * d, a, b, c * d, l, r)));
  s.bone('head', 'body', [0.36, 0.33, 0]);
  s.tube([[0.34, 0.3, 0], [0.5, 0.29, 0], [0.62, 0.25, 0]], [[0.12, 0.08], [0.1, 0.06], [0.03, 0.02]], { sides: 8, steps: 5, paint: { top: flesh, low: 0x8a78a0 } });
  s.plate({ x: [0.64, 0.32], y: 0.285, w: 0.16, h: 0.12, span: 100, front: 0.4, mid: 0.9, rear: 1.2, point: 0.03, teeth: 3, cut: 0.03, keel: 0.16, thick: 0.03, nv: 12, nu: 5, turn: [0, 0, -0.1], paint: { top, low } });
  s.both((d) => {
    eye(s, [0.585, 0.32, d * 0.06], 0.018, 0xd9b0ff, 2.6); eye(s, [0.53, 0.35, d * 0.094], 0.014, 0xd9b0ff, 2.6);
    s.horn([[0.42, 0.38, d * 0.12], [0.42, 0.5, d * 0.21], [0.34, 0.62, d * 0.23]], 0.032, { paint: { top: claw, root: top } });
    s.bone(d > 0 ? 'jawR' : 'jawL', 'head', [0.57, 0.24, d * 0.06]);
    s.horn([[0.56, 0.24, d * 0.06], [0.66, 0.22, d * 0.1], [0.74, 0.21, d * 0.02]], 0.022, { paint: { top: claw, root: top } });
    // one-piece hammer claws
    const n = d > 0 ? 'armR' : 'armL', S = [0.3, 0.33, d * 0.22], E = [0.46, 0.44, d * 0.46];
    s.bone(n, 'body', S);
    s.ball(S, 0.075, { paint: { top: flesh }, sides: 7, steps: 5 });
    s.tube([S, [0.36, 0.43, d * 0.36], E], [0.06, 0.075, 0.05], { kind: SHELL, sides: 7, steps: 5, paint: { top, low } });
    s.bone(n + 'k', n, E);
    s.ball(E, 0.06, { paint: { top: flesh }, sides: 7, steps: 5 });
    s.tube([E, [0.6, 0.42, d * 0.52], [0.76, 0.34, d * 0.48]], [[0.05, 0.05], [0.095, 0.115], [0.07, 0.09]], { kind: SHELL, sides: 9, steps: 6, paint: { top, low }, section: (a) => 1 + 0.12 * Math.max(0, Math.sin(a)) ** 6, ridge: 1 });
    s.horn([[0.74, 0.37, d * 0.49], [0.9, 0.36, d * 0.47], [1.0, 0.27, d * 0.37]], 0.062, { flat: 1.2, paint: { top: claw, root: top }, sides: 7 });
    s.horn([[0.74, 0.29, d * 0.47], [0.86, 0.23, d * 0.45], [0.96, 0.23, d * 0.37]], 0.044, { paint: { top: claw, root: top }, sides: 6 });
    for (const [x, y] of [[0.55, 0.53], [0.64, 0.52], [0.72, 0.46]]) s.horn([[x, y - 0.02, d * 0.52], [x - 0.02, y + 0.08, d * 0.56]], 0.026, { paint: { top: claw, root: top }, sides: 5 });
  });
  const rig = legs(s, 'body', [
    { at: [0.14, 0.32, 0.2], splay: 66, reach: 0.44, knee: [0.23, 0.15] },
    { at: [-0.08, 0.32, 0.21], splay: 92, reach: 0.45, knee: [0.23, 0.16] },
    { at: [-0.28, 0.31, 0.17], splay: 116, reach: 0.46, knee: [0.24, 0.16] },
    { at: [-0.44, 0.31, 0.12], splay: 142, reach: 0.44, knee: [0.23, 0.15] }
  ], { r: 0.043, spurs: 2, paint, claw });
  return { s, ride: 0.36, back: 0.34, legs: rig, jaws: 0.35, stride: 0.6, arms: { raise: 0, strike: -0.5, reach: 0.35 }, lunge: 0.14, sheen: 0x6a5ad0, tints: [0xffffff] };
}

/* The Breacher: a battering ram that breathes. All shoulder and skull, built to come through a wall. */
function breacher() {
  const s = new Sculpt(), top = 0x4a1218, low = 0x84352c, flesh = 0x7c2a22, claw = 0xe9d8ae, glow = 0xff5a14;
  const paint = { top, low, flesh };
  s.bone('body', null, [0, 0.46, 0]);
  s.tube([[0.46, 0.5, 0], [0.22, 0.56, 0], [-0.12, 0.48, 0], [-0.44, 0.37, 0], [-0.66, 0.33, 0]], [[0.18, 0.17], [0.29, 0.26], [0.23, 0.21], [0.14, 0.13], [0.04, 0.04]], { sides: 10, steps: 11, paint: { top: flesh, low: 0xb07858 } });
  [[0.48, 0.18, 0.36, 0.33, 0.52, 0.0], [0.24, -0.05, 0.36, 0.33, 0.5, 0.18], [0.0, -0.25, 0.3, 0.28, 0.455, 0.25], [-0.2, -0.43, 0.235, 0.22, 0.4, 0.22], [-0.38, -0.6, 0.165, 0.155, 0.355, 0.14]].forEach(([a, b, w, h, y, tilt], i) => {
    s.plate({ x: [a, b], y, w, h, span: 100, point: 0.05, teeth: 4, cut: 0.03, keel: 0.12, thick: 0.045, rear: 1.13, front: 0.86, pow: 0.76, nv: 14, nu: 4, turn: [0, 0, tilt], paint: { top, low } });
    seam(s, b - 0.06, y - tilt * 0.22, w * 0.95, h * 0.96, glow, 2.2, 62, 0.018);
    const k = 1 - i * 0.13;
    s.both((d) => s.horn([[b + 0.1, y + h * 0.86, d * w * 0.45], [b + 0.05, y + h * 0.86 + 0.17 * k, d * (w * 0.45 + 0.05)], [b - 0.1 * k, y + h * 0.86 + 0.27 * k, d * (w * 0.45 + 0.04)]], 0.05 * k, { paint: { top: claw, root: top }, sides: 6 }));
  });
  s.bone('head', 'body', [0.46, 0.46, 0]);
  s.tube([[0.42, 0.44, 0], [0.62, 0.4, 0], [0.8, 0.33, 0]], [[0.19, 0.16], [0.17, 0.13], [0.07, 0.05]], { sides: 9, steps: 6, paint: { top: flesh, low: 0xb07858 } });
  // the ram: a slab of brow standing up in front of the eyes
  s.plate({ x: [0.88, 0.4], y: 0.37, w: 0.27, h: 0.25, span: 94, front: 0.62, mid: 1.0, rear: 1.18, point: 0.05, teeth: 4, cut: 0.045, keel: 0.1, thick: 0.055, pow: 0.62, nv: 16, nu: 6, turn: [0, 0, -0.3], paint: { top, low } });
  s.tube([[0.8, 0.5, -0.17], [0.89, 0.49, 0], [0.8, 0.5, 0.17]], [[0.03, 0.05], [0.055, 0.085], [0.055, 0.085], [0.03, 0.05]], { kind: BONE, sides: 8, steps: 8, paint: { top: claw, low: 0xa88a5c }, section: (a, t) => 1 + 0.12 * Math.sin(t * 40) });
  s.ball([0.74, 0.29, 0], [0.12, 0.05, 0.1], { kind: GLOW, glow: 1.0, paint: { top: 0xffa030, low: 0xc22a08 }, sides: 9, steps: 6 });
  s.both((d) => {
    eye(s, [0.79, 0.4, d * 0.15], 0.024, 0xffc040, 2.8);
    s.horn([[0.6, 0.38, d * 0.24], [0.78, 0.36, d * 0.41], [1.04, 0.48, d * 0.37]], 0.066, { paint: { top: claw, root: top, rootTo: 0.45 }, sides: 7, steps: 7 });
    s.horn([[0.56, 0.56, d * 0.2], [0.56, 0.72, d * 0.34], [0.7, 0.86, d * 0.42]], 0.05, { paint: { top: claw, root: top }, sides: 6 });
    s.bone(d > 0 ? 'jawR' : 'jawL', 'head', [0.7, 0.29, d * 0.12]);
    s.horn([[0.7, 0.28, d * 0.12], [0.86, 0.24, d * 0.17], [0.98, 0.25, d * 0.04]], 0.038, { paint: { top: claw, root: top }, sides: 6 });
    for (const [x, z] of [[0.68, 0.09], [0.75, 0.08], [0.82, 0.05]]) s.horn([[x, 0.345, d * z], [x + 0.02, 0.27, d * z]], 0.015, { paint: { top: claw }, sides: 4, steps: 2 });
  });
  const rig = legs(s, 'body', [
    { at: [0.3, 0.46, 0.27], splay: 48, reach: 0.44, knee: [0.27, 0.12], r: 0.085, swing: 0.9 },
    { at: [-0.02, 0.42, 0.22], splay: 96, reach: 0.38, knee: [0.21, 0.09], swing: 0.9 },
    { at: [-0.32, 0.36, 0.15], splay: 134, reach: 0.38, knee: [0.2, 0.12], swing: 0.9 }
  ], { r: 0.06, spurs: 2, toes: 3, shin: 1.15, paint, claw });
  s.bone('tail0', 'body', [-0.62, 0.34, 0]).bone('tail1', 'tail0', [-0.82, 0.35, 0]);
  s.tube([[-0.6, 0.335, 0], [-0.82, 0.35, 0], [-1.0, 0.42, 0]], [0.07, 0.05, 0.03], { kind: SHELL, sides: 7, rings: { n: 5, amp: 0.3 }, paint: { top, low }, chain: [['body', 0], ['tail0', 0.3], ['tail1', 0.75]] });
  s.horn([[-0.98, 0.41, 0], [-1.08, 0.5, 0], [-1.12, 0.63, 0]], 0.036, { flat: 0.6, paint: { top: claw, root: top } });
  return { s, ride: 0.46, back: 0.4, legs: rig, jaws: 0.35, stride: 0.55, tail: ['tail0', 'tail1'], lunge: 0.2, headSwing: 0.12, sheen: 0xa04a2a, tints: [0xffffff] };
}

/* The Hollow Queen: pale and tall on eight needle legs, a crown of spines, a swollen lit brood sac. */
function queen() {
  const s = new Sculpt(), top = 0xb7a88c, low = 0x7c6a5e, flesh = 0x6e2c3a, claw = 0xf4ead0, glow = 0xff2848;
  const paint = { top, low: 0x5a4844, flesh };
  s.bone('body', null, [0, 0.62, 0]);
  s.ball([0.1, 0.62, 0], [0.24, 0.13, 0.15], { paint: { top: flesh, low: 0xa86a6c }, sides: 9, steps: 7 });
  s.plate({ x: [0.34, 0.06], y: 0.61, w: 0.19, h: 0.17, span: 100, point: 0.05, teeth: 3, cut: 0.03, keel: 0.14, rear: 1.18, thick: 0.03, nv: 12, paint: { top, low } });
  s.plate({ x: [0.12, -0.13], y: 0.61, w: 0.17, h: 0.16, span: 98, point: 0.05, keel: 0.1, rear: 1.1, thick: 0.03, nv: 10, paint: { top, low } });
  // brood sac: lit from within, held in a cage of pale plates
  s.bone('tail0', 'body', [-0.12, 0.62, 0]);
  s.bone('sac', 'tail0', [-0.52, 0.72, 0]);
  s.tube([[-0.1, 0.62, 0], [-0.3, 0.7, 0], [-0.6, 0.72, 0], [-0.88, 0.6, 0], [-1.02, 0.46, 0]], [[0.05, 0.05], [0.2, 0.19], [0.255, 0.24], [0.16, 0.16], [0.02, 0.02]], { kind: GLOW, glow: 0.8, paint: { top: 0xd8203a, low: 0xff7a5a }, sides: 13, steps: 13 });
  s.on('tail0');
  [[-0.16, -0.38, 0.2, 0.2, 0.66], [-0.36, -0.6, 0.27, 0.255, 0.7], [-0.57, -0.8, 0.255, 0.25, 0.69], [-0.77, -0.97, 0.18, 0.185, 0.63]].forEach(([a, b, w, h, y], i) => {
    s.plate({ x: [a, b], y, w, h, span: 58, point: 0.06, teeth: 3, cut: 0.05, keel: 0.12, rear: 1.12, front: i ? 0.94 : 0.75, thick: 0.03, nv: 10, nu: 4, turn: [0, 0, i * 0.12 - 0.1], paint: { top, low } });
    s.horn([[b + 0.08, y + h, 0], [b + 0.03, y + h + 0.12, 0], [b - 0.1, y + h + 0.19, 0]], 0.032, { flat: 0.5, paint: { top: claw, root: low }, sides: 5 });
  });
  s.horn([[-0.98, 0.5, 0], [-1.08, 0.38, 0], [-1.06, 0.22, 0]], 0.036, { paint: { top: claw, root: low } });
  // head: narrow mask under a fan of spines
  s.bone('head', 'body', [0.3, 0.64, 0]);
  s.tube([[0.28, 0.63, 0], [0.42, 0.67, 0], [0.54, 0.6, 0], [0.62, 0.48, 0]], [[0.07, 0.07], [0.105, 0.09], [0.08, 0.065], [0.015, 0.015]], { kind: SHELL, sides: 9, steps: 8, paint: { top, low }, section: (a) => 1 + 0.14 * Math.max(0, Math.sin(a)) ** 8, ridge: 1 });
  s.horn([[0.4, 0.74, 0], [0.34, 0.92, 0], [0.18, 1.08, 0]], 0.036, { flat: 0.55, paint: { top: claw, root: low } });
  s.both((d) => {
    [[0.03, 0.86, 0.06, 0.33, 1.03, 0.16, 0.19], [0.055, 0.8, 0.13, 0.31, 0.93, 0.29, 0.2], [0.075, 0.73, 0.17, 0.3, 0.8, 0.36, 0.22]].forEach(([z, y1, z1, , y2, z2, x2], i) => s.horn([[0.39, 0.72 - i * 0.02, d * z], [0.34, y1 + 0.02, d * z1], [x2, y2, d * z2]], 0.03 - i * 0.004, { flat: 0.6, paint: { top: claw, root: low } }));
    [[0.52, 0.665, 0.05, 0.02], [0.475, 0.7, 0.075, 0.016], [0.545, 0.625, 0.034, 0.012], [0.44, 0.69, 0.096, 0.011]].forEach(([x, y, z, r]) => eye(s, [x, y, d * z], r, glow, 2.8));
    s.bone(d > 0 ? 'jawR' : 'jawL', 'head', [0.55, 0.55, d * 0.045]);
    s.horn([[0.54, 0.55, d * 0.045], [0.66, 0.47, d * 0.1], [0.7, 0.34, d * 0.03]], 0.028, { paint: { top: claw, root: low } });
    const n = d > 0 ? 'armR' : 'armL', S = [0.3, 0.58, d * 0.12], E = [0.54, 0.72, d * 0.3];
    s.bone(n, 'body', S);
    s.tube([S, [0.4, 0.7, d * 0.24], E], [0.03, 0.034, 0.022], { kind: SHELL, sides: 6, steps: 5, paint: { top, low } });
    s.bone(n + 'k', n, E);
    s.ball(E, 0.028, { paint: { top: flesh }, sides: 6, steps: 4 });
    s.tube([E, [0.72, 0.7, d * 0.29], [0.9, 0.52, d * 0.22], [0.96, 0.26, d * 0.16]], [[0.014, 0.024], [0.013, 0.052], [0.01, 0.042], [0, 0]], { kind: BONE, sides: 6, steps: 8, paint: { top: claw, root: low } });
  });
  const pair = (x, splay, reach, knee) => ({ at: [x, 0.6, 0.13], splay, reach, knee });
  const rig = legs(s, 'body', [pair(0.24, 40, 0.66, [0.3, 0.33]), pair(0.13, 72, 0.7, [0.32, 0.37]), pair(0.02, 104, 0.72, [0.32, 0.38]), pair(-0.08, 138, 0.78, [0.34, 0.36])], { r: 0.031, spurs: 3, toes: 1, paint, claw });
  return { s, ride: 0.62, back: 0.3, legs: rig, jaws: 0.35, stride: 0.6, tail: ['tail0'], sac: 'sac', arms: { raise: 0.15, strike: -0.8, reach: -0.3 }, lunge: 0.12, sheen: 0x9a5a7a, tints: [0xffffff] };
}

/* The World Eater: a furnace with teeth. Black slag plates, magma under every seam, a mouth that opens four ways. */
function eater() {
  const s = new Sculpt(), top = 0x1c181e, low = 0x40343a, flesh = 0x5a1a10, claw = 0xd9c39a, glow = 0xff6a14;
  const paint = { top, low, flesh };
  s.bone('body', null, [0, 0.46, 0]);
  s.tube([[0.5, 0.5, 0], [0.2, 0.52, 0], [-0.16, 0.5, 0], [-0.5, 0.42, 0], [-0.78, 0.36, 0]], [[0.24, 0.23], [0.3, 0.27], [0.28, 0.25], [0.19, 0.17], [0.06, 0.06]], { sides: 11, steps: 12, paint: { top: flesh, low: 0x8a4a30 } });
  [[0.52, 0.24, 0.36, 0.33, 0.49], [0.29, 0.02, 0.37, 0.35, 0.49], [0.07, -0.2, 0.35, 0.33, 0.48], [-0.15, -0.41, 0.3, 0.28, 0.45], [-0.36, -0.6, 0.235, 0.22, 0.41], [-0.55, -0.78, 0.165, 0.155, 0.375]].forEach(([a, b, w, h, y], i) => {
    s.plate({ x: [a, b], y, w, h, span: 100, point: 0.05, teeth: 6, cut: 0.04, keel: 0.08, thick: 0.05, rear: 1.15, front: 0.86, pow: 0.7, nv: 18, nu: 4, turn: [0, 0, 0.08], paint: { top, low } });
    seam(s, b - 0.065, y - 0.01, w * 0.96, h * 0.975, glow, 2.6, 68, 0.024);
    const k = 1 - i * 0.11;
    // vents: hollow stacks glowing at the lip
    s.both((d) => {
      const x = b + 0.1, z = w * 0.42, Y = y + h * 0.9;
      if (i < 4) {
        s.tube([[x, Y - 0.04, d * z], [x - 0.04, Y + 0.1 * k, d * (z + 0.03)], [x - 0.11, Y + 0.2 * k, d * (z + 0.05)]], [0.062 * k, 0.05 * k, 0.042 * k], { kind: SHELL, sides: 7, steps: 5, rings: { n: 3, amp: 0.2 }, paint: { top, low } });
        s.ball([x - 0.115, Y + 0.205 * k, d * (z + 0.052)], [0.034 * k, 0.034 * k, 0.036 * k], { kind: GLOW, glow: 2.2, paint: { top: 0xffb040 } });
      }
      s.horn([[b + 0.08, y + 0.02, d * w], [b + 0.05, y, d * (w + 0.14 * k)], [b - 0.08, y + 0.06, d * (w + 0.22 * k)]], 0.05 * k, { flat: 0.65, paint: { top: claw, root: top }, sides: 6 });
    });
    s.horn([[b + 0.09, y + h * 1.06, 0], [b + 0.04, y + h * 1.06 + 0.16 * k, 0], [b - 0.12 * k, y + h * 1.06 + 0.26 * k, 0]], 0.05 * k, { flat: 0.5, paint: { top: claw, root: top }, sides: 6 });
  });
  // the mouth: a molten throat, a ring of teeth and four hooked petals
  s.bone('head', 'body', [0.5, 0.49, 0]);
  s.tube([[0.44, 0.49, 0], [0.58, 0.485, 0], [0.7, 0.48, 0]], [0.25, 0.27, 0.235], { sides: 12, steps: 5, paint: { top: flesh, low: 0x8a4a30 } });
  s.ball([0.66, 0.48, 0], [0.1, 0.2, 0.2], { kind: GLOW, glow: 1.7, paint: { top: 0xff7a18, low: 0xffb848 }, sides: 12, steps: 7 });
  for (let i = 0; i < 12; i++) {
    const a = i / 12 * Math.PI * 2, y = Math.sin(a), z = Math.cos(a), k = i % 2 ? 1 : 0.75;
    s.horn([[0.69, 0.48 + y * 0.215, z * 0.215], [0.8, 0.48 + y * 0.19, z * 0.19], [0.85, 0.48 + y * (0.21 - 0.11 * k), z * (0.21 - 0.11 * k)]], 0.03 * k, { paint: { top: claw, root: flesh }, sides: 4, steps: 3 });
  }
  s.plate({ x: [0.78, 0.42], y: 0.5, w: 0.31, h: 0.31, span: 100, front: 0.84, rear: 1.18, point: 0.04, teeth: 4, cut: 0.05, keel: 0.12, thick: 0.05, pow: 0.8, nv: 16, nu: 5, turn: [0, 0, -0.05], paint: { top, low } });
  const petals = [];
  for (let i = 0; i < 4; i++) {
    const a = (i * 90 + 45) * RAD, y = Math.sin(a), z = Math.cos(a), n = `petal${i}`, at = (x, r) => [x, 0.48 + y * r, z * r];
    s.bone(n, 'head', at(0.68, 0.25));
    s.tube([at(0.66, 0.25), at(0.84, 0.36), at(1.04, 0.3), at(1.16, 0.12)], [[0.1, 0.045], [0.115, 0.055], [0.075, 0.04], [0, 0]], { kind: SHELL, sides: 8, steps: 9, up: [0, y, z], paint: { top, low: flesh, tip: claw, tipAt: 0.55 }, section: (b) => 1 + 0.16 * Math.max(0, Math.sin(b)) ** 6, ridge: 1 });
    for (const [x, r] of [[0.84, 0.31], [0.94, 0.295], [1.03, 0.255]]) s.horn([at(x, r), at(x + 0.02, r - 0.09)], 0.018, { paint: { top: claw }, sides: 4, steps: 2 });
    petals.push({ name: n, y, z });
  }
  s.on('head').both((d) => {
    eye(s, [0.76, 0.68, d * 0.17], 0.025, 0xffd050, 3); eye(s, [0.69, 0.72, d * 0.23], 0.018, 0xffd050, 3);
    s.horn([[0.56, 0.72, d * 0.2], [0.62, 0.9, d * 0.33], [0.82, 1.02, d * 0.37]], 0.056, { paint: { top: claw, root: top }, sides: 6, steps: 6 });
    s.horn([[0.56, 0.56, d * 0.3], [0.7, 0.6, d * 0.5], [0.96, 0.66, d * 0.55]], 0.056, { paint: { top: claw, root: top }, sides: 6, steps: 6 });
  });
  const rig = legs(s, 'body', [
    { at: [0.3, 0.44, 0.28], splay: 55, reach: 0.46, knee: [0.28, 0.13], swing: 0.85 },
    { at: [0.0, 0.44, 0.29], splay: 88, reach: 0.46, knee: [0.28, 0.13], swing: 0.85 },
    { at: [-0.34, 0.4, 0.21], splay: 126, reach: 0.47, knee: [0.27, 0.14], swing: 0.85 }
  ], { r: 0.078, spurs: 2, toes: 3, shin: 1.15, paint, claw });
  s.bone('tail0', 'body', [-0.74, 0.37, 0]).bone('tail1', 'tail0', [-0.98, 0.38, 0]);
  s.tube([[-0.72, 0.37, 0], [-0.98, 0.39, 0], [-1.2, 0.48, 0]], [0.1, 0.07, 0.04], { kind: SHELL, sides: 8, rings: { n: 6, amp: 0.32 }, paint: { top, low }, chain: [['body', 0], ['tail0', 0.3], ['tail1', 0.75]] });
  s.both((d) => s.horn([[-1.17, 0.47, d * 0.02], [-1.3, 0.56, d * 0.12], [-1.36, 0.72, d * 0.08]], 0.04, { paint: { top: claw, root: top } }));
  return { s, ride: 0.46, back: 0.42, legs: rig, petals, stride: 0.5, tail: ['tail0', 'tail1'], lunge: 0.12, headSwing: 0.1, sheen: 0x7a3a2a, tints: [0xffffff] };
}

/* ------------------------------------------------------------------ */
/*  Hatching and moving                                                 */
/* ------------------------------------------------------------------ */

const RECIPES = {
  zergling: ripper, hopper: leaper, warrior: brute, tanker: corroder, needler, ultralisk: behemoth,
  skyhunter: wraith, broodray: broodRay, warden, breacher, queen, eater
};
export const isBrood = (kind) => kind in RECIPES;

const cache = {};
function kitFor(kind) {
  if (cache[kind]) return cache[kind];
  const { s, ...rig } = RECIPES[kind]();
  return (cache[kind] = { ...rig, kit: s.finish(), skins: coats(rig.sheen, rig.tints), film: film(rig.sheen) });
}

/** One creature of the brood. `userData.swarm.pose()` moves it. */
export function buildBrood(kind) {
  const k = kitFor(kind), { root, bones: b } = hatch(k.kit, k.skins[Math.floor(Math.random() * k.skins.length)], k.film);
  const own = Math.random() * 6;             // so a pack never breathes or beats its wings in step
  const turn = (name, x, y, z) => { const j = b[name]; if (j) j.rotation.set(x, j.userData.yaw + y, z); };
  const arms = b.armR ? [['armR', 1], ['armL', -1]] : [], stride = k.stride ?? 1;

  /** gait: stride phase · run: 0-1 pace · swing: 1 at the start of a bite · air: mid-leap · time: seconds · dead: 0-1 */
  const pose = ({ gait = 0, run = 0, swing = 0, air = false, time = 0, dead = 0 }) => {
    const step = gait * stride, live = 1 - dead, breath = Math.sin(time * 2.1 + own) * live, hit = Math.sin(Math.min(1, swing) * Math.PI * 0.5);
    for (const leg of k.legs || []) {
      const ph = step + leg.phase, lift = Math.max(0, Math.cos(ph)) * run * live, kick = air && k.hindLeap && leg.hind;
      const reach = Math.sin(ph) * 0.42 * leg.swing * (0.1 + run) * live * (air ? 0.2 : 1);
      // the knee folds as the foot comes forward; in the air legs tuck, jumping legs trail; the dead curl up
      const hip = kick ? -0.35 : air ? 0.45 : lift * 0.36, knee = kick ? 0.75 : air ? -0.7 : -lift * 0.42;
      turn(leg.name, 0, leg.side * reach, lerp(hip, 0.75, dead));
      turn(leg.name + 'k', 0, 0, lerp(knee, -1.5, dead));
    }
    const body = b.body, roll = ease(Math.min(1, dead * 1.15));
    const bob = k.wings ? Math.sin(time * (k.beat > 10 ? 3.4 : 1.8) + own) * k.bob * live : Math.abs(Math.sin(step)) * 0.05 * k.ride * run + breath * 0.02 * k.ride;
    body.position.set(0, lerp(k.ride + bob, k.back, roll) + Math.sin(roll * Math.PI) * 0.16 * live, 0);
    body.rotation.set(Math.sin(step) * 0.05 * run + roll * 2.75, 0, Math.sin(step * 2) * 0.022 * run - hit * k.lunge + (k.wings ? Math.sin(time * 1.3 + own) * 0.05 * live : 0));
    turn('head', 0, Math.sin(time * 0.9 + own) * 0.1 * live + (k.headSwing ? Math.sin(swing * Math.PI * 2) * k.headSwing : 0), hit * 0.12 + breath * 0.03 + dead * 0.4);
    for (const [name, side] of [['jawR', 1], ['jawL', -1]]) turn(name, 0, side * -(hit * (k.jaws || 0) * 1.4 - 0.12 + Math.sin(time * 5 + own + side) * 0.05 * live), 0);
    for (const p of k.petals || []) {
      const open = 0.12 + hit * 0.55 + Math.sin(time * 2.4 + own) * 0.08 * live;
      b[p.name].rotation.set(0, -p.z * open, p.y * open);
    }
    for (const [name, side] of arms) {
      const idle = Math.sin(time * 1.7 + own + side) * 0.05 * live + Math.sin(step + (side > 0 ? 0 : Math.PI)) * 0.08 * run;
      turn(name, 0, side * hit * 0.25, k.arms.raise + idle + hit * k.arms.strike + dead * 0.5);
      turn(name + 'k', 0, side * hit * 0.2, hit * k.arms.reach + idle * 0.6 - dead * 0.8);
    }
    const sway = (Math.sin(step * 0.6 + time * 1.3 + own) * 0.24 * (0.35 + run)) * live;
    (k.tail || []).forEach((name, i) => turn(name, 0, sway * (i ? 0.9 : 1), (i ? 0.08 : -0.05) * breath + hit * 0.2 - dead * 0.2));
    // a throwing tail winds back, then snaps over
    (k.whip || []).forEach((name, i) => turn(name, sway * 0.3, sway * 0.5, breath * 0.04 - hit * [0.12, 0.3, 0.42][i] + dead * 0.4));
    for (const w of k.wings || []) {
      const beat = dead ? 0.8 : Math.sin(time * k.beat + own + w.phase) * k.flap + k.rest;
      turn(w.name, -w.side * beat, 0, 0);
      if (w.tip) turn(w.tip, -w.side * (dead ? 0.5 : Math.sin(time * k.beat + own - 0.9) * k.flap * 0.9), 0, 0);
    }
    if (k.sac) { const g = 1 + hit * 0.1 + Math.sin(time * 3.1 + own) * 0.03 * live - dead * 0.25; b[k.sac].scale.set(g, g, g); }
  };
  pose({});
  const weapon = new THREE.Group();
  weapon.userData.muzzle = new THREE.Vector3(0.55, k.ride, 0);
  root.add(weapon);
  root.userData = { torso: b.body, body: b.body, weapon, sac: k.sac ? b[k.sac] : null, height: k.kit.height, swarm: { strain: kind, pose, flyer: !!k.wings } };
  return root;
}

/* ------------------------------------------------------------------ */
/*  Tunnel Maw                                                          */
/* ------------------------------------------------------------------ */

/**
 * The burrower: a ringed trunk that comes up through churned earth and opens in four petals lined
 * with teeth. maw.js moves it through `userData.maw`: the ring joints, the jaws and how tall it is.
 */
export function buildTunnelMaw() {
  const RINGS = 8, k = (cache.maw ||= (() => {
    const s = new Sculpt(), top = 0x4a2a44, low = 0x7d5068, flesh = 0x8c2f34, claw = 0xe9d9b0;
    s.bone('ground', null, [0, 0, 0]);
    for (let i = 0; i < 15; i++) {                             // the lip of broken earth stays put
      const a = i * 0.42 + (i % 3) * 0.05, r = 0.47 + (i % 4) * 0.055, h = 0.07 + ((i * 7) % 5) * 0.026;
      s.tube([[Math.cos(a) * (r + 0.16), -0.02, Math.sin(a) * (r + 0.16)], [Math.cos(a) * r, h * 0.8, Math.sin(a) * r], [Math.cos(a) * (r - 0.06), h * 1.7, Math.sin(a) * (r - 0.06)]], [[0.1, 0.06], [0.12, 0.07], [0.03, 0.02]], { kind: FLESH, sides: 5, steps: 3, paint: { top: 0x4a3a2c, low: 0x2c2119 } });
    }
    s.bone('trunk', null, [0, 0, 0]);
    const joints = [];
    let y = 0;
    for (let i = 0; i < RINGS; i++) { y += i ? 0.19 : 0.1; s.bone(`ring${i}`, i ? `ring${i - 1}` : 'trunk', [0, y, 0]); joints.push([`ring${i}`, i / (RINGS - 1) * 0.94]); }
    const top_ = y + 0.17;
    s.tube([[0, 0, 0], [0, top_ * 0.5, 0], [0, top_, 0]], [0.36, 0.34, 0.32, 0.27], { kind: FLESH, sides: 14, steps: 30, up: [1, 0, 0], rings: { n: 10, amp: 0.13 }, paint: { top: low, low: 0xa8788a }, chain: joints });
    // armoured collars that slide over each other, each with digging hooks
    for (let i = 0; i < RINGS; i++) {
      const at = 0.1 + i * 0.19, r = 0.385 - i * 0.012;
      s.on(`ring${i}`);
      s.tube([[0, at - 0.075, 0], [0, at + 0.02, 0], [0, at + 0.1, 0]], [r * 0.9, r * 1.02, r * 1.05, r * 0.9], { kind: SHELL, sides: 16, steps: 6, up: [1, 0, 0], paint: { top, low: top }, section: (a, t) => 1 + 0.05 * Math.cos(a * 8) * t, ridge: 3 });
      const n = i % 2 ? 6 : 5;
      for (let j = 0; j < n; j++) {
        const a = j / n * Math.PI * 2 + i * 0.7, c = Math.cos(a), d = Math.sin(a);
        s.horn([[c * r, at + 0.03, d * r], [c * (r + 0.09), at, d * (r + 0.09)], [c * (r + 0.13), at - 0.09, d * (r + 0.13)]], 0.028, { paint: { top: claw, root: top }, sides: 5, steps: 4 });
      }
    }
    s.bone('head', `ring${RINGS - 1}`, [0, top_, 0]);
    s.ball([0, top_ + 0.0, 0], [0.24, 0.09, 0.24], { kind: GLOW, glow: 1.0, paint: { top: 0xff5a1c, low: 0x7a1408 }, sides: 12, steps: 8 });
    for (let ring = 0; ring < 2; ring++) for (let i = 0; i < 10; i++) {
      const a = (i + ring * 0.5) / 10 * Math.PI * 2, r = 0.24 - ring * 0.07, h = top_ + 0.02 + ring * 0.02, c = Math.cos(a), d = Math.sin(a);
      s.horn([[c * r, h, d * r], [c * (r - 0.03), h + 0.1, d * (r - 0.03)], [c * (r - 0.1), h + 0.13, d * (r - 0.1)]], 0.022, { paint: { top: claw, root: flesh }, sides: 4, steps: 3 });
    }
    for (let i = 0; i < 4; i++) {
      const yaw = i * Math.PI / 2 + Math.PI / 4;
      s.bone(`hinge${i}`, 'head', [0, top_ + 0.03, 0], yaw);
      const out = new THREE.Vector3(Math.sin(yaw), 0, Math.cos(yaw)), side = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
      const at = (r, h, w = 0) => out.clone().multiplyScalar(r).addScaledVector(side, w).add(new THREE.Vector3(0, top_ + 0.03 + h, 0));
      s.bone(`jaw${i}`, `hinge${i}`, at(0.21, 0), yaw);
      s.tube([at(0.21, -0.03), at(0.27, 0.2), at(0.25, 0.42), at(0.12, 0.66)], [[0.17, 0.05], [0.175, 0.06], [0.11, 0.045], [0, 0]], { kind: SHELL, sides: 9, steps: 9, up: out, paint: { top, low: flesh, tip: claw, tipAt: 0.72 }, section: (a) => 1 + 0.18 * Math.max(0, Math.sin(a)) ** 6, ridge: 1 });
      for (const [h, w] of [[0.1, 0.13], [0.21, 0.13], [0.32, 0.1], [0.43, 0.06]]) s.both((d) => s.horn([at(0.235, h, d * w), at(0.13, h + 0.05, d * w * 0.85)], 0.021, { paint: { top: claw, root: flesh }, sides: 4, steps: 2 }));
    }
    const kit = s.finish();
    kit.reach.radius += 1.6;                                   // it slides up out of the ground
    return { kit, skins: coats(0x7a4a8a, [0xffffff, 0xecd8d0]), height: top_ + 0.6 };
  })());
  const { root, bones } = hatch(k.kit, k.skins[Math.floor(Math.random() * k.skins.length)], null);
  root.userData = {
    torso: bones.trunk, weapon: bones.head, height: k.height,
    maw: { rings: Array.from({ length: RINGS }, (_, i) => bones[`ring${i}`]), jaws: [0, 1, 2, 3].map((i) => bones[`jaw${i}`]), mound: bones.ground, height: k.height }
  };
  bones.head.userData.muzzle = new THREE.Vector3(0, 0.3, 0);
  for (const jaw of root.userData.maw.jaws) jaw.rotation.x = 0.55;
  return root;
}
