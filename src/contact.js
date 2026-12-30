import * as THREE from 'three';

/*
 * Soft shadows under everything in Eco, which has no shadow maps: one instanced quad per unit, bug,
 * building and rock, stretched away from the sun. One draw call. High has real shadows, so there
 * this hides itself. Optional layer: without it things simply have no shadow in Eco.
 */
const MAX = 900;
export function installContactShadows(game, stage) {
  const geo = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    vertexShader: 'varying vec2 at; void main() { at = position.xz; gl_Position = projectionMatrix * viewMatrix * instanceMatrix * vec4( position, 1.0 ); }',
    fragmentShader: 'varying vec2 at; void main() { float d = length( at ); gl_FragColor = vec4( 0.015, 0.018, 0.03, 0.62 * smoothstep( 1.0, 0.25, d ) ); }'
  });
  const mesh = new THREE.InstancedMesh(geo, mat, MAX);
  mesh.name = 'contact-shadows';
  mesh.frustumCulled = false; mesh.renderOrder = -1; mesh.count = 0;
  stage.scene.add(mesh);
  const m = new THREE.Matrix4();
  const put = (x, z, y, r, long) => {
    if (mesh.count >= MAX) return;
    const s = stage.sunOffset, flat = Math.hypot(s.x, s.z) || 1, ux = -s.x / flat, uz = -s.z / flat, run = Math.min(1.6, flat / s.y);
    const reach = r + long * run * 0.5, cx = x + ux * long * run * 0.45, cz = z + uz * long * run * 0.45;
    m.set(ux * reach, 0, -uz * r, cx, 0, 1, 0, y + 0.02, uz * reach, 0, ux * r, cz, 0, 0, 0, 1);
    mesh.setMatrixAt(mesh.count++, m);
  };
  const before = stage.scene.onBeforeRender;
  stage.scene.onBeforeRender = (...args) => {
    before?.apply(stage.scene, args);
    mesh.visible = stage.quality !== 'high';
    if (!mesh.visible) return;
    mesh.count = 0;
    const seen = (x, z) => Math.abs(x - stage.focus.x) < stage.dist * 2 && Math.abs(z - stage.focus.z) < stage.dist * 2;
    for (const u of game.gunners) {
      if (u.garrisoned || !u.obj?.visible || !seen(u.x, u.z)) continue;
      // aircraft throw theirs on the ground far below them
      const big = u.kind === 'tank' ? 0.85 : u.kind === 'cruiser' ? 1.7 : u.kind === 'falcon' ? 0.8 : u.kind === 'goliath' ? 0.62 : 0.4;
      put(u.x, u.z, game.heightAt?.(u.x, u.z) ?? 0, big, big * 1.2);
    }
    for (const z of game.zerglings) if (!z.dead && z.obj?.visible && seen(z.x, z.z)) put(z.x, z.z, 0, 0.42 * (z.obj.scale.x || 1), 0.45);
    for (const w of game.walls) put(w.tx + 0.5, w.ty + 0.5, 0, 0.62, 0.75);
    for (const b of game.bunkers) put(b.tx + 0.5, b.ty + 0.5, 0, 0.85, 0.8);
    if (game.core) put(game.grid.core.x + 1, game.grid.core.y + 1, 0, 1.6, 1.8);
    if (game.scv && !game.scv.dead) put(game.scv.x, game.scv.z, 0, 0.42, 0.4);
    for (const h of game.hives) if (!h.dead) put(h.obj.position.x, h.obj.position.z, 0, 1.4, 1.6);
    for (const r of game.rockGroup.children) if (r.position.y >= -0.05 && r.position.y < 0.2 && seen(r.position.x, r.position.z)) put(r.position.x, r.position.z, 0, 0.6 * r.scale.x, 0.5);
    mesh.instanceMatrix.needsUpdate = true;
  };
  return mesh;
}
