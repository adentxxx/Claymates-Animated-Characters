import * as THREE from 'three';

// Soft contact shadow under the character.
// One flat plane whose shader sums a few smooth spots: the body and each foot. The spots are
// placed from the current pose, so the shadow leans, steps and turns with the character, and
// spreads out and fades when it jumps. There is no shadow map and no extra render pass: it costs
// a single draw call, has no grain or hard edge, and looks the same on screen, in PNG / video
// exports and in embeds.
const SPOTS = 4, SIZE = 8;
const INK = new THREE.Color(0x1b1a33);

export function createShadow() {
  const spots = Array.from({ length: SPOTS }, () => new THREE.Vector4(0, 0, 1, 1)); // x, z, radius x, radius z
  const power = new Array(SPOTS).fill(0);
  const mat = new THREE.ShaderMaterial({
    uniforms: { uSpot: { value: spots }, uPower: { value: power }, uColor: { value: new THREE.Color() } },
    vertexShader: `
      varying vec2 vP; varying vec3 vDir;
      void main(){
        vP = position.xz;
        vec4 w = modelMatrix * vec4(position, 1.0);
        vDir = cameraPosition - w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: `
      uniform vec4 uSpot[${SPOTS}]; uniform float uPower[${SPOTS}]; uniform vec3 uColor;
      varying vec2 vP; varying vec3 vDir;
      float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      void main(){
        float light = 1.0;
        for (int i = 0; i < ${SPOTS}; i++) {
          vec2 q = (vP - uSpot[i].xy) / uSpot[i].zw;
          float k = max(0.0, 1.0 - dot(q, q));
          light *= 1.0 - uPower[i] * k * k * k;                  // smooth all the way to a zero edge
        }
        float a = (1.0 - light) * smoothstep(0.0, 0.05, normalize(vDir).y);   // gone when seen from floor level
        if (a < 0.002) discard;
        a += (hash(gl_FragCoord.xy) - 0.5) / 255.0;              // dither: no 8-bit banding in the gradient
        gl_FragColor = vec4(uColor, clamp(a, 0.0, 1.0));
        #include <colorspace_fragment>
      }`,
    transparent: true, depthWrite: false,
  });
  const geo = new THREE.PlaneGeometry(SIZE, SIZE).rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -50;          // over the glow halo, under the character
  mesh.visible = false;
  const tint = new THREE.Color();

  function spot(i, x, z, rx, rz, a) { spots[i].set(x, z, Math.max(rx, 0.01), Math.max(rz, 0.01)); power[i] = a; }

  return {
    mesh,
    dispose() { geo.dispose(); mat.dispose(); },
    /** call before drawing, once the character has its pose for the frame */
    update(hero, { on, color, glow }) {
      mesh.visible = Boolean(on && hero.box);
      if (!mesh.visible) return;
      const { box, root, pelvis } = hero;
      const s = root.scale.x;                                    // the intro pops the character in
      mesh.position.set(root.position.x, hero.baseY + 0.002, root.position.z);
      mesh.rotation.y = root.rotation.y;
      mesh.scale.setScalar(Math.max(s, 0.001));
      // a hint of the body colour, as if light bounced off the clay
      mat.uniforms.uColor.value.copy(INK).lerp(tint.set(color), glow ? 0.45 : 0.18);

      const up = Math.max(0, root.position.y - hero.baseY);      // height of the jump
      const H = box.max.y - box.min.y, hw = (box.max.x - box.min.x) / 2, hd = (box.max.z - box.min.z) / 2;
      const sq = hero.squash.scale.x;
      const gap = up + hero.legH;                                // from the floor to the belly
      const x = (box.max.x + box.min.x) / 2 - Math.sin(pelvis.rotation.z) * H * 0.35;
      const z = (box.max.z + box.min.z) / 2 + Math.sin(pelvis.rotation.x) * H * 0.35;
      const k = glow ? 0.6 : 1;
      const wide = 1.42 + 0.25 * gap;
      spot(0, x, z, hw * wide * sq, hd * wide * sq, k * 0.34 / (1 + 1.4 * gap));                  // soft, wide
      spot(1, x, z, hw * 1.12 * sq, hd * 1.15 * sq, k * 0.36 * Math.exp(-5 * gap));                // where the belly touches the floor
      for (let i = 0; i < 2; i++) {
        const leg = hero.legs[i];
        if (!leg) { spot(2 + i, 0, 0, 1, 1, 0); continue; }
        // the foot swings around the hip
        const a = leg.hip.rotation.x, { y: fy, z: fz } = leg.foot;
        const footY = leg.hip.position.y + fy * Math.cos(a) - fz * Math.sin(a);
        const footZ = leg.hip.position.z + fy * Math.sin(a) + fz * Math.cos(a);
        const lift = up + Math.max(0, footY - leg.footY0);
        const r = 1 + 1.2 * lift;
        spot(2 + i, leg.hip.position.x, footZ, leg.footR.x * 1.7 * r, leg.footR.z * 1.6 * r, k * 0.42 * Math.exp(-4 * lift));
      }
    },
  };
}
