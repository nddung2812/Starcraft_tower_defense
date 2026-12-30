import * as THREE from 'three';
import { WORLD_NOISE } from './worldlight.js';

/*
 * A small sculpting kit for living things. A creature is described once, as muscle, overlapping
 * plates, horns and glowing parts hung on a skeleton, and comes out as one skinned mesh that every
 * copy of it shares: one draw call a creature, two with wings.
 *
 *   tube()   muscle, limbs, horns: a round or flattened section swept along a curve
 *   ball()   joints, eyes, sacs
 *   plate()  a curved piece of armour with real thickness and a bevelled lip
 *   sheet()  a thin membrane between two curves
 *
 * Everything faces +X with its feet on y = 0. Each point also carries `hide`: how open to the sky
 * it is (baked here), how worn an edge it is, what it is made of, and how brightly it glows. The
 * shader at the bottom turns that into wet shell, flesh, horn, lit organs and membrane.
 */

export const FLESH = 0, SHELL = 1, BONE = 2, GLOW = 3, WEB = 4;

const vec = (p) => (p.isVector3 ? p.clone() : new THREE.Vector3(p[0], p[1], p[2]));
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const smooth = (a, b, v) => { const k = clamp((v - a) / (b - a)); return k * k * (3 - 2 * k); };
const UP = new THREE.Vector3(0, 1, 0), SIDE = new THREE.Vector3(0, 0, 1);

/** A value from evenly spaced stops, eased between them. Stops are numbers or [width, height]. */
function along(stops, t) {
  const n = stops.length - 1, at = clamp(t) * n, i = Math.min(n - 1, Math.floor(at)), f = at - i;
  const get = (k, c) => { const s = stops[clamp(k, 0, n)]; return Array.isArray(s) ? s[c] : s; };
  const one = (c) => {
    if (!n) return get(0, c);
    const a = get(i - 1, c), b = get(i, c), d = get(i + 1, c), e = get(i + 2, c);
    return Math.max(0, 0.5 * (2 * b + (d - a) * f + (2 * a - 5 * b + 4 * d - e) * f * f + (3 * b - a - 3 * d + e) * f * f * f));
  };
  return [one(0), one(1)];
}

const buffers = () => ({ pos: [], nor: [], col: [], hide: [], uv: [], bone: [], weight: [], index: [] });

export class Sculpt {
  constructor() {
    this.solid = buffers();
    this.web = buffers();
    this.bones = [];         // { name, parent, at, yaw } with `at` in creature space at rest
    this.balls = [];         // rough volumes, to work out which corners are dark
    this.here = null;
  }

  /** Add a joint. `yaw` turns its own X axis (a leg's joints point along the leg). */
  bone(name, parent, at, yaw = 0) {
    this.bones.push({ name, parent, at: vec(at), yaw });
    this.here = name;
    return this;
  }
  /** Later parts hang on this joint. */
  on(name) { this.here = name; return this; }
  slot(name) {
    const i = this.bones.findIndex((b) => b.name === name);
    if (i < 0) throw new Error(`sculpt: no bone ${name}`);
    return i;
  }
  /** Run a piece of building once for each side. */
  both(fn) { fn(1); fn(-1); return this; }

  /** Joint weights at `t`: one joint, or `chain: [[name, t], ...]` blended from one to the next. */
  binding(o, t) {
    if (!o.chain) return [this.slot(o.bone || this.here), 0, 1, 0];
    let k = 0;
    while (k < o.chain.length - 2 && t > o.chain[k + 1][1]) k++;
    const [a, ta] = o.chain[k], [b, tb] = o.chain[Math.min(k + 1, o.chain.length - 1)];
    const w = a === b ? 0 : smooth(ta, tb, t);
    return [this.slot(a), this.slot(b), 1 - w, w];
  }

  /** Put a grid of points into the mesh. `at(i, j)` gives { p, c, ao, ridge, u, v, t }. */
  grid(ni, nj, at, o, wrap) {
    const out = o.kind === WEB ? this.web : this.solid, base = out.pos.length / 3;
    const pts = [], spot = (i, j) => pts[i * (nj + 1) + j];
    for (let i = 0; i <= ni; i++) for (let j = 0; j <= nj; j++) pts.push(at(i, j));
    const du = new THREE.Vector3(), dv = new THREE.Vector3(), normals = [];
    for (let i = 0; i <= ni; i++) for (let j = 0; j <= nj; j++) {
      const j0 = j > 0 ? j - 1 : wrap ? nj - 1 : 0, j1 = j < nj ? j + 1 : wrap ? 1 : nj;
      du.copy(spot(Math.min(ni, i + 1), j).p).sub(spot(Math.max(0, i - 1), j).p);
      dv.copy(spot(i, j1).p).sub(spot(i, j0).p);
      normals.push(du.clone().cross(dv));
    }
    // a point or a closed end has no surface of its own to face: borrow from the ring next to it
    const tiny = 1e-9;
    for (const [i, from] of [[0, 1], [ni, ni - 1]]) for (let j = 0; j <= nj; j++) {
      const n = normals[i * (nj + 1) + j];
      if (n.lengthSq() < tiny * tiny || spot(i, 0).p.distanceToSquared(spot(i, nj >> 1).p) < 1e-10) n.copy(normals[from * (nj + 1) + j]);
    }
    pts.forEach(({ p, c, ao = 1, ridge = 0, u = 0, v = 0, t = 0, glow }, k) => {
      const n = normals[k].lengthSq() > 0 ? normals[k].normalize() : normals[k].copy(UP);
      out.pos.push(p.x, p.y, p.z); out.nor.push(n.x, n.y, n.z); out.col.push(c.r, c.g, c.b);
      out.hide.push(ao * (o.ao ?? 1), ridge, o.kind, glow ?? o.glow ?? 0);
      out.uv.push(u, v);
      const [a, b, wa, wb] = this.binding(o, t);
      out.bone.push(a, b, 0, 0); out.weight.push(wa, wb, 0, 0);
    });
    for (let i = 0; i < ni; i++) for (let j = 0; j < nj; j++) {
      const a = base + i * (nj + 1) + j, b = a + nj + 1;
      if (spot(i, j).p.distanceToSquared(spot(i, j + 1).p) > 1e-12) out.index.push(a, b, a + 1);
      if (spot(i + 1, j).p.distanceToSquared(spot(i + 1, j + 1).p) > 1e-12) out.index.push(a + 1, b, b + 1);
    }
  }

  /** Colour of a round part: `top` on its back, `low` underneath, `root` and `tip` toward its ends. */
  painter({ top = 0x808080, low = top, root = null, tip = null, tipAt = 0.45, rootTo = 0.3, bands = null }) {
    const T = new THREE.Color(top), L = new THREE.Color(low), R = root == null ? null : new THREE.Color(root);
    const E = tip == null ? null : new THREE.Color(tip), B = bands && new THREE.Color(bands.color);
    return (t, up) => {
      const c = L.clone().lerp(T, smooth(-0.55, 0.45, up));
      if (B) c.lerp(B, smooth(0.35, 0.65, 0.5 + 0.5 * Math.sin(t * Math.PI * 2 * bands.n + (bands.shift || 0))) * smooth(-0.2, 0.4, up));
      if (R) c.lerp(R, 1 - smooth(0, rootTo, t));
      if (E) c.lerp(E, smooth(tipAt, 1, t));
      return c;
    };
  }

  /**
   * Sweep a section along a curve through `path`.
   *   radius  stops along it: numbers, or [half width, half height]
   *   round   closes both ends like a pill; otherwise end the radius on 0 for a point
   *   rings   { n, amp } swells and pinches it into segments
   *   section (angle, t) => multiplier, for keels and flutes; angle π/2 is the top
   */
  tube(path, radius, o = {}) {
    o = { kind: FLESH, sides: 8, paint: {}, ...o };
    const pts = path.map(vec), curve = pts.length > 2 ? new THREE.CatmullRomCurve3(pts, false, 'centripetal') : new THREE.LineCurve3(pts[0], pts[1]);
    const steps = o.steps ?? (o.rings ? o.rings.n * 3 : (pts.length - 1) * 3), length = curve.getLength();
    const color = this.painter(o.paint), rows = [];
    let side = null;
    const up = o.up ? vec(o.up) : UP;
    for (let i = 0; i <= steps; i++) {
      const t = o.round ? (1 - Math.cos(Math.PI * i / steps)) / 2 : i / steps;
      const c = curve.getPoint(t), T = curve.getTangent(t).normalize();
      if (!side) {
        side = T.clone().cross(up);
        if (side.lengthSq() < 0.02) side = T.clone().cross(SIDE);
      }
      side.addScaledVector(T, -side.dot(T)).normalize();      // carried along the curve, so it never twists
      const N = side.clone().cross(T).normalize();
      let [w, h] = along(radius, t);
      if (!Array.isArray(radius[0])) h = w;
      if (o.round) { const cap = o.round === true ? 0.5 : o.round, e = Math.min(1, Math.min(t, 1 - t) / cap), k = Math.sqrt(Math.max(0, 1 - (1 - e) ** 2)); w *= k; h *= k; }
      let crest = 0;
      if (o.rings) { const s = (t * o.rings.n) % 1, k = Math.sin(Math.PI * Math.min(1, s * 1.05)) ** 0.7; w *= 1 - o.rings.amp * (1 - k); h *= 1 - o.rings.amp * (1 - k); crest = k; }
      rows.push({ t, c, S: side.clone(), N, w, h, crest });
      if (o.kind !== GLOW && o.kind !== WEB && Math.min(w, h) > 0.022) this.balls.push([c.x, c.y, c.z, Math.min(w, h) * 0.95]);
    }
    this.grid(steps, o.sides, (i, j) => {
      const r = rows[i], a = -Math.PI / 2 + (j / o.sides) * Math.PI * 2, k = o.section ? o.section(a, r.t) : 1;
      const p = r.c.clone().addScaledVector(r.S, Math.cos(a) * r.w * k).addScaledVector(r.N, Math.sin(a) * r.h * k);
      return {
        p, c: color(r.t, Math.sin(a)), t: r.t, u: r.t * length, v: (j / o.sides) * (r.w + r.h) * Math.PI,
        ao: o.rings ? 0.55 + 0.45 * r.crest : 1, ridge: o.ridge ? o.ridge * Math.max(0, k - 1) * 6 : 0,
        glow: o.glowAt ? o.glowAt(r.t, a) : undefined
      };
    }, o, true);
    return this;
  }

  /** An ellipsoid. `r` is a number or [x, y, z]. */
  ball(at, r, o = {}) {
    const c = vec(at), [rx, ry, rz] = Array.isArray(r) ? r : [r, r, r];
    return this.tube([[c.x - rx, c.y, c.z], [c.x + rx, c.y, c.z]], [[rz, ry]], { sides: 7, steps: 5, round: true, ...o });
  }

  /** A horn, claw or spine: thick at the root, curved through `path`, sharp at the tip. */
  horn(path, r, o = {}) {
    const flat = o.flat ?? 1;
    return this.tube(path, (o.profile || [1, 0.82, 0.5, 0]).map((k) => [k * r, k * r * flat]),
      { kind: BONE, sides: 5, steps: path.length > 2 ? 5 : 2, ...o });
  }

  /**
   * A plate of armour bent over a body that runs along X, open underneath.
   *   x      [front, rear]; y the axis it bends around; w, h its half width and height
   *   span   how far it wraps down each side, in degrees from the top
   *   front, rear   how tight the ends are (above 1 flares out over the next plate)
   *   point  how far the middle of the rear edge reaches back; teeth, cut  a notched rear edge
   *   keel   a raised ridge down the middle; thick  thickness of the lip
   *   at, turn   moves and turns the finished plate about its own middle
   */
  plate(o) {
    o = { kind: SHELL, y: 0, span: 100, front: 0.9, rear: 1.08, mid: 1, point: 0, teeth: 0, cut: 0, keel: 0, thick: 0.022, pow: 0.85, nu: 4, nv: 10, paint: {}, ...o };
    const [x0, x1] = o.x, S = o.span * Math.PI / 180, color = this.painter(o.paint);
    const us = Array.from({ length: o.nu }, (_, i) => [i / o.nu * 0.93, 0]);
    us.push([0.955, 0], [1, 0.12], [1.005, 0.7], [0.96, 1], [0.7, 1.25]);
    const vs = [[0.05, 1.1], [0.004, 0.75], [0, 0.12]];
    for (let j = 0; j <= o.nv; j++) vs.push([0.035 + 0.93 * j / o.nv, 0]);
    vs.push([1, 0.12], [0.996, 0.75], [0.95, 1.1]);
    const mid = new THREE.Vector3((x0 + x1) / 2, o.y, 0), big = Math.max(o.w, o.h);
    const turn = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...(o.turn || [0, 0, 0])));
    const move = o.at ? vec(o.at) : new THREE.Vector3();
    this.grid(us.length - 1, vs.length - 1, (i, j) => {
      const [u, du] = us[i], [v, dv] = vs[j], d = Math.max(du, dv), side = 2 * v - 1, a = Math.PI / 2 - side * S;
      const flare = u < 0.5 ? o.front + (o.mid - o.front) * smooth(0, 0.5, u) : o.mid + (o.rear - o.mid) * smooth(0.45, 1, u);
      const back = o.point * (1 - Math.abs(side) ** 1.6) - o.cut * Math.abs(Math.sin(v * Math.PI * o.teeth)) ;
      const k = flare * (1 + o.keel * Math.exp(-((side / 0.13) ** 2))) - (d * o.thick) / big;
      const cos = Math.cos(a), sin = Math.sin(a);
      const p = new THREE.Vector3(x0 + (x1 - x0) * u + Math.sign(x1 - x0) * back * u, sin * o.h * k, Math.sign(cos) * Math.abs(cos) ** o.pow * o.w * k);
      p.x -= mid.x; p.applyMatrix4(turn).add(mid).add(move);
      const lip = d > 0.9 ? 0 : Math.max(smooth(0.88, 0.99, u), smooth(0.9, 1, Math.abs(side)) * 0.8);
      const crest = o.keel ? Math.exp(-((side / 0.09) ** 2)) * 0.6 : 0;
      return { p, c: color(u, sin), t: u, u: u * Math.abs(x1 - x0), v: v * S * 2 * big, ao: d > 0.9 ? 0.3 : 0.72 + 0.28 * smooth(0, 0.4, u), ridge: Math.max(lip, crest) };
    }, o, false);
    return this;
  }

  /** A membrane between two curves (front edge, rear edge), both running root to tip. */
  sheet(front, rear, o = {}) {
    o = { kind: WEB, nu: 9, nv: 5, paint: {}, billow: 0, scallop: 0, ...o };
    const A = new THREE.CatmullRomCurve3(front.map(vec)), B = new THREE.CatmullRomCurve3(rear.map(vec)), color = this.painter(o.paint);
    const wide = A.getLength();
    this.grid(o.nu, o.nv, (i, j) => {
      const t = i / o.nu, k = j / o.nv, a = A.getPoint(t), b = B.getPoint(t);
      const pull = o.scallop ? 1 - o.scallop * Math.abs(Math.sin(t * Math.PI * (o.ribs || 3))) * k : 1;
      const p = a.clone().lerp(b, k * pull);
      p.y += Math.sin(k * Math.PI) * o.billow * (1 - t * 0.5);
      return { p, c: color(t, 1 - k * 1.4), t, u: t * wide, v: k };
    }, o, false);
    return this;
  }

  /** Darken corners: every point looks up at the volumes around it. */
  shade() {
    const { pos, nor, hide } = this.solid;
    for (let i = 0; i < pos.length / 3; i++) {
      if (hide[i * 4 + 2] === GLOW) continue;
      const x = pos[i * 3], y = pos[i * 3 + 1], z = pos[i * 3 + 2], nx = nor[i * 3], ny = nor[i * 3 + 1], nz = nor[i * 3 + 2];
      let open = 1;
      for (const [bx, by, bz, r] of this.balls) {
        const dx = bx - x, dy = by - y, dz = bz - z, d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > r * r * 20 || d2 < r * r * 0.5) continue;
        const face = (dx * nx + dy * ny + dz * nz) / Math.sqrt(d2);
        if (face > 0.05) open *= 1 - Math.min(0.5, face * r * r / d2 * 0.42);
      }
      hide[i * 4] *= clamp(open, 0.12, 1) * (0.6 + 0.4 * smooth(-0.9, 0.35, ny));
    }
  }

  /** Everything a copy needs: geometry, joints and size, built once per creature. */
  finish() {
    this.shade();
    const geometry = (b) => {
      if (!b.pos.length) return null;
      const g = new THREE.BufferGeometry();
      for (const [name, data, n] of [['position', b.pos, 3], ['normal', b.nor, 3], ['color', b.col, 3], ['hide', b.hide, 4], ['uv', b.uv, 2], ['skinWeight', b.weight, 4]]) {
        g.setAttribute(name, new THREE.Float32BufferAttribute(data, n));
      }
      g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(b.bone, 4));
      g.setIndex(b.index);
      g.computeBoundingBox();
      g.computeBoundingSphere();
      return g;
    };
    const solid = geometry(this.solid), web = geometry(this.web);
    const rest = this.bones.map((b) => new THREE.Matrix4().makeRotationY(b.yaw).setPosition(b.at));
    const joints = this.bones.map((b, i) => {
      const parent = b.parent ? this.slot(b.parent) : -1;
      const local = parent < 0 ? rest[i].clone() : rest[parent].clone().invert().multiply(rest[i]);
      return { name: b.name, parent, at: new THREE.Vector3().setFromMatrixPosition(local), yaw: b.yaw - (parent < 0 ? 0 : this.bones[parent].yaw) };
    });
    const box = solid.boundingBox.clone(), reach = solid.boundingSphere.clone();
    if (web) { box.union(web.boundingBox); reach.union(web.boundingSphere); }
    reach.radius *= 1.3;                                       // room to move without being culled
    return { solid, web, joints, inverses: rest.map((m) => m.invert()), box, reach, height: box.max.y };
  }
}

/** A new copy of a finished creature: `root` to place, `bones` by name to move. */
export function hatch(kit, skin, webSkin) {
  const root = new THREE.Group(), bones = {}, list = [];
  for (const j of kit.joints) {
    const b = new THREE.Bone();
    b.name = j.name;
    b.position.copy(j.at);
    b.rotation.y = j.yaw;
    b.userData = { at: j.at, yaw: j.yaw };
    (j.parent < 0 ? root : list[j.parent]).add(b);
    list.push(b);
    bones[j.name] = b;
  }
  const skeleton = new THREE.Skeleton(list, kit.inverses);
  for (const [geo, mat] of [[kit.solid, skin], [kit.web, webSkin]]) {
    if (!geo) continue;
    const mesh = new THREE.SkinnedMesh(geo, mat);
    mesh.castShadow = geo === kit.solid;
    mesh.receiveShadow = true;
    mesh.boundingSphere = kit.reach;                           // else three.js measures every point of every copy
    mesh.bind(skeleton, new THREE.Matrix4());
    root.add(mesh);
  }
  return { root, bones };
}

/* ------------------------------------------------------------------ */
/*  The skin                                                            */
/* ------------------------------------------------------------------ */

/**
 * Finish a material as the skin described above.
 *   rim    THREE.Color of the team-colour edge light, or null
 *   sheen  the colour shell turns toward at a glancing angle, like a beetle's back
 */
export function creatureSkin(material, { rim = null } = {}) {
  const sheen = new THREE.Color(material.userData.sheen ?? 0x4a6a9a), web = !!material.transparent;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.sheenColor = { value: sheen };
    if (rim) shader.uniforms.rimColor = { value: rim };
    shader.vertexShader = `attribute vec4 hide; varying vec4 vHide; varying vec3 vRest; varying vec2 vGrain;
      ` + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        vRest = position; vHide = hide; vGrain = uv;`);
    shader.fragmentShader = `varying vec4 vHide; varying vec3 vRest; varying vec2 vGrain;
      uniform vec3 sheenColor; ${rim ? 'uniform vec3 rimColor;' : ''}
      ${WORLD_NOISE}
      ` + shader.fragmentShader
      .replace('#include <color_fragment>', `#include <color_fragment>
        float openTo = vHide.x, ridge = vHide.y, glows = step( 2.5, vHide.z ) * step( vHide.z, 3.5 );
        float isShell = step( 0.5, vHide.z ) * step( vHide.z, 1.5 ), isBone = step( 1.5, vHide.z ) * step( vHide.z, 2.5 ), isFlesh = step( vHide.z, 0.5 );
        float restStep = length( fwidth( vRest ) ), nearby = 1.0 - smoothstep( 0.007, 0.03, restStep );
        // turned off the body's own axes, or the noise shows its grid
        vec3 at = mat3( 0.36, 0.48, -0.8, -0.8, 0.6, 0.0, 0.48, 0.64, 0.6 ) * vRest;
        float blot = worldNoise3( at * 6.0 + 3.0 ) * 0.65 + worldNoise3( at.zxy * 14.0 ) * 0.35;
        float speck = mix( 0.5, worldNoise3( at * 24.0 ) * 0.65 + worldNoise3( at.yzx * 52.0 ) * 0.35, nearby );
        float facing = abs( dot( normalize( vNormal ), normalize( vViewPosition ) ) );
        // branching veins: where a slow noise crosses its middle
        float vein = 1.0 - smoothstep( 0.0, 0.085, abs( worldNoise3( at * 10.0 + blot ) - 0.5 ) );
        float relief = speck * 0.35;
        ${web ? `
        float ribs = 1.0 - smoothstep( 0.03, 0.16, abs( fract( vGrain.y * 4.0 + sin( vGrain.x * 9.0 ) * 0.12 ) - 0.5 ) );
        float cross_ = 1.0 - smoothstep( 0.02, 0.12, abs( fract( vGrain.x * 9.0 + vGrain.y * 1.5 ) - 0.5 ) );
        float struts = max( ribs, cross_ * 0.7 ) * nearby;
        vec3 filmTint = mix( sheenColor, diffuseColor.rgb, 0.35 + 0.65 * facing );
        diffuseColor.rgb = mix( filmTint, diffuseColor.rgb * 0.25, struts );
        diffuseColor.a = mix( 0.42 + ( 1.0 - facing ) * 0.35, 0.92, struts );` : `
        // shell: growth lines, pits, blotches, a pale worn lip, and a second colour at a glancing angle
        float lines = 0.5 + 0.5 * sin( vGrain.x * 78.0 + blot * 9.0 ), pits = smoothstep( 0.52, 0.8, worldNoise3( at * 27.0 ) * 0.65 + worldNoise3( at.zxy * 41.0 ) * 0.35 );
        vec3 shell = diffuseColor.rgb * ( 0.6 + blot * 1.05 ) * ( 1.0 - 0.4 * pits * nearby ) * ( 1.0 - 0.22 * lines * nearby );
        shell = mix( shell, sheenColor * ( 0.35 + blot ), 0.62 * smoothstep( 0.25, 0.95, 1.0 - facing ) );
        float worn = ridge * smoothstep( 0.32, 0.62, speck * 0.5 + blot * 0.5 + ridge * 0.12 );
        shell = mix( shell, diffuseColor.rgb * 1.6 + vec3( 0.26, 0.2, 0.13 ), worn * 0.85 );
        // flesh: mottled, veined and folded
        vec3 flesh = diffuseColor.rgb * ( 0.6 + blot * 0.8 );
        flesh = mix( flesh, flesh * vec3( 0.42, 0.3, 0.5 ), vein * 0.65 );
        float folds = 0.5 + 0.5 * sin( vGrain.x * 74.0 + worldNoise3( at * 9.0 ) * 7.0 );
        // horn: long fibres, dark at the root where it leaves the skin
        float fibre = worldNoise3( vec3( vGrain.y * 60.0, vGrain.x * 9.0, 4.0 ) );
        vec3 horn = diffuseColor.rgb * ( 0.62 + fibre * 0.55 ) * ( 0.8 + blot * 0.35 );
        diffuseColor.rgb = shell * isShell + flesh * isFlesh + horn * isBone + diffuseColor.rgb * 0.3 * glows;
        relief += isShell * ( lines * 0.35 - pits * 0.6 ) + isFlesh * ( folds * 0.9 + vein * 0.7 ) + isBone * fibre * 0.8 + glows * vein * 0.6;
        float dirt = smoothstep( 0.5, 0.8, blot * 0.6 + speck * 0.4 ) * 0.3;
        diffuseColor.rgb *= ( 1.0 - dirt * ( 1.0 - glows ) ) * mix( 0.16, 1.0, openTo );`}
        float dusty = 0.0;
        #ifdef USE_FOG
          float offGround = worldPoint().y - worldLight( worldPoint() ).z;
          dusty = worldParams[ 5 ].w * 0.24 * ( 1.0 - smoothstep( 0.0, 0.34, offGround + ( blot - 0.4 ) * 0.3 ) ) * ( 1.0 - glows );
          diffuseColor.rgb = mix( diffuseColor.rgb, worldParams[ 5 ].rgb * 0.5, dusty );
        #endif`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = ${web ? '0.3' : `isShell * ( 0.2 + speck * 0.26 + ridge * 0.22 ) + isFlesh * ( 0.3 + speck * 0.35 ) + isBone * ( 0.36 + fibre * 0.25 ) + glows * 0.22`};
        roughnessFactor = clamp( mix( roughnessFactor + ( 1.0 - openTo ) * 0.3, 0.95, dusty ), 0.1, 1.0 );`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
        metalnessFactor = ${web ? '0.0' : '0.42 * isShell * ( 1.0 - ridge * 0.8 ) * ( 1.0 - dusty )'};`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        ${web ? '' : `if ( nearby > 0.0 ) {
          vec3 sx = dFdx( - vViewPosition ), sy = dFdy( - vViewPosition ), r1 = cross( sy, normal ), r2 = cross( normal, sx );
          float det = dot( sx, r1 ) * faceDirection, size = length( sx ) / max( length( dFdx( vRest ) ), 1e-6 );
          normal = normalize( abs( det ) * normal - sign( det ) * nearby * 0.0034 * size * ( dFdx( relief ) * r1 + dFdy( relief ) * r2 ) );
        }`}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        float beat = 0.5;
        #ifdef USE_FOG
          beat = 0.5 + 0.5 * sin( worldParams[ 1 ].w * 2.6 + vRest.x * 5.0 );
        #endif
        ${web ? 'totalEmissiveRadiance += diffuseColor.rgb * 0.12;' : `
        // a soft organ shows its veins and is brightest through the middle; a small hot part is just hot
        float organ = 1.0 - smoothstep( 1.1, 1.6, vHide.w );
        totalEmissiveRadiance += vColor * vHide.w * glows * ( 0.86 + 0.28 * beat ) * mix( 1.0, ( 0.3 + 0.7 * facing * facing ) * ( 0.55 + blot * 0.8 ) * ( 1.0 - vein * 0.72 ), organ );`}
        ${rim ? `{ float away = 1.0 - clamp( dot( normal, normalize( vViewPosition ) ), 0.0, 1.0 ), lift = ( vec4( normal, 0.0 ) * viewMatrix ).y;
          totalEmissiveRadiance += rimColor * pow( away, 3.0 ) * openTo * ( 1.0 - glows ) * ( 0.3 + 1.1 * smoothstep( -0.2, 0.8, lift ) ); }` : ''}`);
  };
  material.onBeforeCompile.worn = true;                        // wear.js leaves it alone
  material.customProgramCacheKey = () => `creature:${web}:${!!rim}`;
  return material;
}

/** Skins for one creature: a few near-identical coats so a pack is not a row of clones. */
export function coats(sheen, tints = [0xffffff]) {
  return tints.map((tint) => {
    const m = new THREE.MeshStandardMaterial({ color: tint, vertexColors: true, roughness: 0.35 });
    m.userData.sheen = sheen;
    m.userData.finish = creatureSkin;
    return creatureSkin(m);
  });
}
export function film(sheen) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, transparent: true, side: THREE.DoubleSide, depthWrite: false, roughness: 0.3 });
  m.userData.sheen = sheen;
  return creatureSkin(m);
}
