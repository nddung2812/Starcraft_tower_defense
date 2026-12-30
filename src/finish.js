import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { WORLD, WORLD_NOISE, GRADE_GLSL } from './worldlight.js';

/*
 * The last pass in High. First it marches rays through the low air at half resolution: mist that is
 * bright where the sun reaches it and dark in a mountain's shadow, which is what makes the shafts
 * between ridges. The shadow comes from the light bake, the depth from the occlusion pass, so
 * neither is drawn twice. Then it puts the picture together: mist, tone mapping, the same colour
 * grade Eco has, a soft vignette and a breath of film grain.
 */
const VERT = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }';

export class FinishPass extends Pass {
  constructor(stage, depthTexture) {
    super();
    this.stage = stage;
    this.air = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
    const shared = { worldMaps: { value: WORLD.maps }, worldParams: { value: WORLD.params } };
    this.march = new THREE.ShaderMaterial({
      uniforms: { ...shared, tDepth: { value: depthTexture }, unproject: { value: new THREE.Matrix4() }, eye: { value: new THREE.Vector3() }, sunlight: { value: new THREE.Color() } },
      vertexShader: VERT, depthTest: false, depthWrite: false,
      fragmentShader: `
      uniform sampler2D worldMaps[ 2 ]; uniform vec4 worldParams[ 6 ];
      uniform sampler2D tDepth; uniform mat4 unproject; uniform vec3 eye, sunlight; varying vec2 vUv;
      ${WORLD_NOISE}
      void main() {
        vec4 at = unproject * vec4( vec3( vUv, texture2D( tDepth, vUv ).x ) * 2.0 - 1.0, 1.0 );
        vec3 end = at.xyz / at.w, ray = end - eye;
        float far = length( ray ); ray /= far;
        // only the layer of air between the canyon floor and the peaks holds any mist
        float enter = ray.y < 0.0 ? max( 0.0, ( 6.5 - eye.y ) / ray.y ) : 0.0;
        float leave = min( far, ray.y < 0.0 ? - eye.y / ray.y : far );
        float len = min( 46.0, leave - enter );
        gl_FragColor = vec4( 0.0, 0.0, 0.0, 1.0 );
        if ( len <= 0.0 || worldParams[ 0 ].w < 0.5 ) return;
        float jitter = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) );
        float toSun = max( 0.0, dot( ray, worldParams[ 1 ].xyz ) );
        vec3 light = sunlight * ( 0.55 + 2.2 * pow( toSun, 6.0 ) );
        float clear = 1.0; vec3 glow = vec3( 0.0 );
        const int N = 14;
        for ( int i = 0; i < N; i ++ ) {
          vec3 p = eye + ray * ( enter + len * ( float( i ) + jitter ) / float( N ) );
          vec2 map = p.xz * worldParams[ 0 ].xy;
          if ( map.x < 0.0 || map.y < 0.0 || map.x > 1.0 || map.y > 1.0 ) continue;
          vec4 m = texture2D( worldMaps[ 0 ], map );
          float sunny = smoothstep( -0.3, 0.3, p.y - m.g * worldParams[ 0 ].z + 2.0 );
          float bank = 0.35 + 1.1 * worldNoise( p.xz * 0.17 + worldParams[ 1 ].w * vec2( 0.05, 0.03 ) ) * worldNoise( p.xz * 0.43 - worldParams[ 1 ].w * 0.06 + p.y * 0.4 );
          float thick = worldParams[ 2 ].w * 0.075 * bank * exp( - max( 0.0, p.y ) * 0.42 ) * len / float( N );
          vec3 lit = worldParams[ 2 ].rgb * ( 0.3 * m.r + light * sunny ) + texture2D( worldMaps[ 1 ], map ).rgb * 0.25;
          glow += clear * thick * lit; clear *= exp( - thick );
        }
        gl_FragColor = vec4( glow, clear );
      }`
    });
    this.join = new THREE.ShaderMaterial({
      uniforms: { tDiffuse: { value: null }, tAir: { value: this.air.texture }, texel: { value: new THREE.Vector2() }, worldGrade: { value: WORLD.grade }, toneMappingExposure: { value: 1 }, time: { value: 0 } },
      vertexShader: VERT, depthTest: false, depthWrite: false, toneMapped: false,
      fragmentShader: `
      uniform sampler2D tDiffuse, tAir; uniform vec2 texel; uniform float time; varying vec2 vUv;
      ${THREE.ShaderChunk.tonemapping_pars_fragment}
      void main() {
        vec3 c = texture2D( tDiffuse, vUv ).rgb;
        vec4 air = ( texture2D( tAir, vUv ) * 2.0 + texture2D( tAir, vUv + texel ) + texture2D( tAir, vUv - texel )
          + texture2D( tAir, vUv + vec2( texel.x, - texel.y ) ) + texture2D( tAir, vUv + vec2( - texel.x, texel.y ) ) ) / 6.0;
        c = ACESFilmicToneMapping( c * air.a + air.rgb );
        vec2 q = vUv - 0.5;
        c *= 1.0 - smoothstep( 0.28, 0.95, dot( q, q ) * 2.0 ) * 0.42;
        gl_FragColor = linearToOutputTexel( vec4( c, 1.0 ) );
        gl_FragColor.rgb += ( fract( sin( dot( gl_FragCoord.xy + time, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ) - 0.5 ) * 0.014;
      }`
    });
    this.quad = new FullScreenQuad(this.march);
  }
  setSize(w, h) {
    const k = 2 * this.stage.renderer.getPixelRatio();
    this.air.setSize(Math.max(1, Math.round(w / k)), Math.max(1, Math.round(h / k)));
    this.join.uniforms.texel.value.set(1 / this.air.width, 1 / this.air.height);
  }
  render(renderer, writeBuffer, readBuffer) {
    const { camera, sun } = this.stage, u = this.march.uniforms, j = this.join.uniforms;
    u.unproject.value.multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse);
    u.eye.value.setFromMatrixPosition(camera.matrixWorld);
    u.sunlight.value.copy(sun.color).multiplyScalar(sun.intensity * 0.42);
    this.quad.material = this.march;
    renderer.setRenderTarget(this.air); this.quad.render(renderer);
    j.tDiffuse.value = readBuffer.texture;
    j.toneMappingExposure.value = renderer.toneMappingExposure;
    j.time.value = (j.time.value + 7.31) % 61;
    this.quad.material = this.join;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer); this.quad.render(renderer);
  }
  dispose() { this.air.dispose(); this.march.dispose(); this.join.dispose(); this.quad.dispose(); }
}
