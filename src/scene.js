import * as THREE from 'three';
import { surfaced } from './scenery.js';
import { FinishPass } from './finish.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { mapDimensions } from './config.js';

/*
 * What metal, water and wet shell reflect: the sky of this time of day over the floor of this
 * environment, with a sun far brighter than white so edges and curves really glint.
 */
function environment(renderer, { zenith, horizon, floor, sun, dir }) {
  const w = 128, h = 64, data = new Uint16Array(w * h * 4), half = THREE.DataUtils.toHalfFloat, c = new THREE.Color();
  const to = dir.clone().normalize(), v = new THREE.Vector3();
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const phi = (i + 0.5) / w * Math.PI * 2 - Math.PI, lat = (j + 0.5) / h * Math.PI - Math.PI / 2;
    v.set(Math.cos(lat) * Math.cos(phi), Math.sin(lat), Math.cos(lat) * Math.sin(phi));
    if (v.y > 0) c.copy(horizon).lerp(zenith, Math.sqrt(v.y));
    else c.copy(horizon).multiplyScalar(0.6).lerp(floor, Math.min(1, -v.y * 5));
    const k = Math.max(0, v.dot(to)), glow = 0.6 * k ** 24 + (k > 0.992 ? 22 : 0);
    const o = (j * w + i) * 4;
    data[o] = half(c.r + sun.r * glow); data[o + 1] = half(c.g + sun.g * glow); data[o + 2] = half(c.b + sun.b * glow); data[o + 3] = half(1);
  }
  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.minFilter = tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  const pmrem = new THREE.PMREMGenerator(renderer), target = pmrem.fromEquirectangular(tex);
  pmrem.dispose(); tex.dispose();
  return target;
}

function gridTexture(cols, rows) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const x = c.getContext('2d');
  x.clearRect(0, 0, 128, 128);
  x.strokeStyle = 'rgba(150,200,230,.5)';
  x.lineWidth = 3;
  x.strokeRect(1.5, 1.5, 125, 125);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(cols, rows);
  return tex;
}

export class Stage {
  constructor(canvas) {
    const initialMap = mapDimensions(1);
    this.cols = initialMap.cols;
    this.rows = initialMap.rows;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'low-power' });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    this.renderer.shadowMap.enabled = false;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.42;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x0a0f16);
    this.scene.fog = new THREE.Fog(0x0a0f16, 30, 62);
    this.scene.environmentIntensity = 0.62;

    this.camera = new THREE.PerspectiveCamera(42, 1, 0.5, 200);
    this.yaw = Math.PI / 2;
    this.pitch = 0.82;
    this.dist = 18;
    // Keep units readable and enough ground visible at either zoom limit.
    this.minDist = 10;
    this.maxDist = 36;
    this.focus = new THREE.Vector3(this.cols / 2, 0, this.rows / 2);
    this.homeFocus = this.focus.clone();
    this.shake = 0;
    this.updateCamera();

    this.buildLights();
    this.setEnvironment({ zenith: 0x3f6a9c, horizon: 0xb8c4cc, floor: 0x5a4632, sun: 0xffe0b4 });
    this.buildGround();

    // Eco renders directly. Allocate expensive post-processing only if High is selected.
    this.composer = null;
    this.gtao = null;
    this.bloom = null;
    this.quality = 'low';

    this.raycaster = new THREE.Raycaster();
    this.groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  }

  buildPostProcessing() {
    // multisampled targets: the renderer's own antialias does not reach post-processing
    const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(this.renderer, target);
    this.composer.addPass(new RenderPass(this.scene, this.camera));

    // ambient occlusion: dark contact shadows in creases and where things meet the ground
    this.gtao = new GTAOPass(this.scene, this.camera, 1, 1,
      undefined,
      { radius: 0.55, distanceExponent: 1.6, thickness: 1.2, scale: 1.15, samples: 16, distanceFallOff: 1, screenSpaceRadius: false },
      { lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 16 });
    this.gtao.blendIntensity = 0.85;
    // Soft contact shadows need fewer pixels than the sharp scene underneath.
    // Keep AO at CSS-pixel resolution on Retina displays; the final image stays native.
    const renderer = this.renderer;
    this.gtao.setSize = function (width, height) {
      const ratio = renderer.getPixelRatio();
      GTAOPass.prototype.setSize.call(this, Math.max(1, Math.ceil(width / ratio)), Math.max(1, Math.ceil(height / ratio)));
    };
    // health bars, rings, decals and particles are see-through: keep them out of the occlusion buffers
    this.gtao.overrideVisibility = function () {
      const cache = this._visibilityCache;
      this.scene.traverse((o) => {
        cache.set(o, o.visible);
        const m = o.material;
        if (o.isPoints || o.isLine || o.isSprite || (o.isMesh && m && (m.transparent || m.depthWrite === false))) o.visible = false;
      });
    };
    this.composer.addPass(this.gtao);

    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.3, 0.6, 1.0);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new FinishPass(this, this.gtao.depthTexture));
  }

  buildLights() {
    const CX = this.cols / 2, CZ = this.rows / 2;
    this.scene.add(new THREE.HemisphereLight(0xa5c7e8, 0x3a2a1c, 0.42));
    this.scene.add(new THREE.AmbientLight(0x2e3c4c, 0.2));

    const sun = new THREE.DirectionalLight(0xffe0b4, 2.2);
    sun.position.set(CX - 13, 15, CZ + 6);
    sun.target.position.set(CX, 0, CZ);
    sun.castShadow = true;
    // the shadow box follows the camera (see updateCamera): a big map can't be shadowed all at once
    sun.shadow.mapSize.set(2048, 2048);
    this.sunOffset = new THREE.Vector3(-13, 15, 6);
    this.shadowSpan = 0;
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 50;
    sun.shadow.bias = -0.0012;
    sun.shadow.normalBias = 0.022;
    this.scene.add(sun, sun.target);
    this.sun = sun;

    // cool rim light so the blue armour pops against the dirt
    const rim = new THREE.DirectionalLight(0x6ab6ff, 0.75);
    rim.position.set(CX + 13, 9, CZ - 12);
    rim.target.position.set(CX, 0, CZ);
    this.scene.add(rim, rim.target);
    this.rim = rim;
  }

  /** Reflections for this sky and floor (colours as hex or THREE.Color). */
  setEnvironment({ zenith, horizon, floor, sun }) {
    const color = (v) => new THREE.Color(v);
    const next = environment(this.renderer, { zenith: color(zenith), horizon: color(horizon), floor: color(floor), sun: color(sun), dir: this.sunOffset });
    this.envTarget?.dispose();
    this.envTarget = next;
    this.scene.environment = next.texture;
  }

  /** Where the sun stands, as an offset from what the camera looks at. The rim light goes opposite. */
  setSun(x, y, z) {
    this.sunOffset.set(x, y, z);
    this.rim.position.set(this.rim.target.position.x - x, 9, this.rim.target.position.z - Math.abs(z) - 6);
    this.updateCamera();
  }

  buildGround() {
    const g = new THREE.Mesh(
      new THREE.PlaneGeometry(this.cols, this.rows),
      surfaced(new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 }), 'floor')
    );
    g.rotation.x = -Math.PI / 2;
    g.position.set(this.cols / 2, 0, this.rows / 2);
    g.receiveShadow = true;
    this.scene.add(g);
    this.ground = g;

    const grid = new THREE.Mesh(
      new THREE.PlaneGeometry(this.cols, this.rows),
      new THREE.MeshBasicMaterial({ map: gridTexture(this.cols, this.rows), transparent: true, opacity: 0.045, depthWrite: false })
    );
    grid.rotation.x = -Math.PI / 2;
    grid.position.set(this.cols / 2, 0.012, this.rows / 2);
    this.scene.add(grid);
    this.grid = grid;

    this.boundary = new THREE.LineLoop(new THREE.BufferGeometry(),
      new THREE.LineBasicMaterial({ color: 0x5f91a5, transparent: true, opacity: 0.55 }));
    this.scene.add(this.boundary);
    this.setMapSize(this.cols, this.rows);
  }

  setMapSize(cols, rows) {
    this.cols = cols; this.rows = rows;
    this.dist = Math.max(this.minDist, Math.min(this.maxDist, this.dist));
    this.camera.far = Math.max(150, Math.max(cols, rows) * 3);
    this.camera.updateProjectionMatrix();
    for (const mesh of [this.ground, this.grid]) {
      mesh.geometry.dispose();
      mesh.geometry = new THREE.PlaneGeometry(cols, rows);
      mesh.position.x = cols / 2;
      mesh.position.z = rows / 2;
    }
    this.grid.material.map.repeat.set(cols, rows);
    this.boundary.geometry.dispose();
    this.boundary.geometry = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0.03, 0), new THREE.Vector3(cols, 0.03, 0),
      new THREE.Vector3(cols, 0.03, rows), new THREE.Vector3(0, 0.03, rows)
    ]);
  }

  updateCamera() {
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    this.camera.position.set(
      this.focus.x + Math.cos(this.yaw) * cp * this.dist,
      this.focus.y + sp * this.dist,
      this.focus.z + Math.sin(this.yaw) * cp * this.dist
    );
    this.camera.lookAt(this.focus);
    // Pointer events can arrive between renders; picking needs the current transform.
    this.camera.updateMatrixWorld();

    // keep sun shadows centred on what you are looking at, sized to the zoom
    if (this.sun && this.sunOffset) {
      this.sun.position.copy(this.focus).add(this.sunOffset);
      this.sun.target.position.copy(this.focus);
      const span = Math.round(Math.min(70, Math.max(16, this.dist * 1.15)));
      if (span !== this.shadowSpan) {
        this.shadowSpan = span;
        const cam = this.sun.shadow.camera;
        cam.left = -span; cam.right = span; cam.top = span; cam.bottom = -span;
        cam.far = 60 + span;
        cam.updateProjectionMatrix();
      }
    }
    // see further when zoomed out
    if (this.scene.fog) {
      this.scene.fog.near = 22 + this.dist * 1.1;
      this.scene.fog.far = 48 + this.dist * 2.2;
    }
  }

  applyShake(dt) {
    if (this.shake > 0.02) {
      this.shake *= Math.pow(0.0015, dt);
      const s = this.shake * 0.05;
      this.camera.position.x += (Math.random() - 0.5) * s;
      this.camera.position.y += (Math.random() - 0.5) * s;
      this.camera.position.z += (Math.random() - 0.5) * s;
    } else this.shake = 0;
  }

  kick(a) { this.shake = Math.min(9, this.shake + a); }

  /** Screen point (NDC) -> world position on the ground plane. */
  pick(ndc) {
    this.raycaster.setFromCamera(ndc, this.camera);
    const hit = new THREE.Vector3();
    return this.raycaster.ray.intersectPlane(this.groundPlane, hit) ? hit : null;
  }

  /** Distance at which the whole playfield fits the current viewport. */
  fitDistance() {
    const tanV = Math.tan((this.camera.fov * Math.PI / 180) / 2);
    const tanH = tanV * this.camera.aspect;
    const needV = (this.rows * Math.sin(this.pitch) + 4) / 2;
    const needH = (this.cols + 3) / 2;
    return Math.max(needV / tanV, needH / tanH) * 1.06;
  }

  zoomBy(factor) {
    this.userZoomed = true;
    this.dist = Math.max(this.minDist, Math.min(this.maxDist, this.dist * factor));
  }

  spin(delta) { this.yaw += delta; }

  /** Pan focus in screen space: +sx = right, +sy = down. */
  pan(sx, sy) {
    const fx = Math.cos(this.yaw), fz = Math.sin(this.yaw);
    this.focus.x += fx * sy + fz * sx;
    this.focus.z += fz * sy - fx * sx;
    this.focus.x = Math.max(0, Math.min(this.cols, this.focus.x));
    this.focus.z = Math.max(0, Math.min(this.rows, this.focus.z));
  }

  resetView() {
    this.yaw = Math.PI / 2;
    this.pitch = 0.82;
    this.dist = 14;   // the distance every round opens at
    this.focus.copy(this.homeFocus);
    this.userZoomed = true;
  }

  resize(w, h) {
    if (w <= 0 || h <= 0) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    if (this.width !== w || this.height !== h || this.renderer.getPixelRatio() !== ratio) {
      this.width = w; this.height = h;
      if (this.renderer.getPixelRatio() !== ratio) this.renderer.setPixelRatio(ratio);
      this.renderer.setSize(w, h, false);
      if (this.composer) {
        if (this.composerRatio !== ratio) this.composer.setPixelRatio(ratio);
        this.composerRatio = ratio;
        this.composer.setSize(w, h);
      }
    }
    this.dist = Math.max(this.minDist, Math.min(this.maxDist, this.dist));
  }

  /** Both modes use sharp native pixels (up to 2×); Eco keeps effects off and 30 fps. */
  setQuality(q) {
    const quality = q === 'high' ? 'high' : 'low';
    if (this.quality === quality && (quality === 'low' || this.composer)) return;
    this.quality = quality;
    const high = this.quality === 'high';
    this.renderer.shadowMap.enabled = high;
    if (high && !this.composer) this.buildPostProcessing();
    if (!high && this.composer) {
      for (const pass of this.composer.passes) pass.dispose();
      // r169's GTAOPass.dispose omits its main shader material.
      this.gtao.gtaoMaterial.dispose();
      this.composer.dispose();
      this.composer = this.gtao = this.bloom = null;
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    } else if (high) {
      const size = this.renderer.getSize(new THREE.Vector2());
      this.composerRatio = this.renderer.getPixelRatio();
      this.composer.setPixelRatio(this.composerRatio);
      this.composer.setSize(size.x, size.y);
    }
  }

  render() {
    if (this.quality === 'high') this.composer.render();
    else this.renderer.render(this.scene, this.camera);
  }
}
