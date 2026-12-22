import * as THREE from 'three';
import { OrbitControls } from './vendor/OrbitControls.js';
import { createExplorer } from './explore.js';

const canvas = document.getElementById('scene');
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
} catch (err) {
  document.getElementById('hint').textContent = 'This browser does not support 3D graphics (WebGL).';
  throw err;
}
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(40, 1, 0.02, 400);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.enablePan = false;
controls.enableZoom = false;

// Arah matahari: menyinari bumi dari kiri atas, di belakang kamera awal
const sun = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(80), THREE.MathUtils.degToRad(-43));
const loader = new THREE.TextureLoader();
function texture(name, color = true) {
  const t = loader.load(`./textures/${name}`);
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  return t;
}

const surfaceVertex = `
  varying vec2 vUv; varying vec3 vN; varying vec3 vP;
  void main() {
    vUv = uv;
    vN = mat3(modelMatrix) * normal;
    vec4 p = modelMatrix * vec4(position, 1.0);
    vP = p.xyz;
    gl_Position = projectionMatrix * viewMatrix * p;
  }`;

const noiseGLSL = `
      float hash(vec3 p) { p = fract(p * 0.3183 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
      float noise(vec3 x) {
        vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
                   mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
      }
`;

// Awan: peta awan asli yang terbawa angin, plus noise supaya tumbuh dan menipis.
// Dipakai bersama oleh lapisan awan dan bayangannya di permukaan bumi.
const weatherGLSL = `
  uniform sampler2D relief; uniform vec3 sun; uniform float weather;
  varying vec2 vUv; varying vec3 vN; varying vec3 vP; varying vec3 vO; varying vec3 vSun;
  ${noiseGLSL}
  float cloudMap(vec2 uv, vec2 wind) {
    float a = fract(weather / 40.0), b = fract(a + 0.5);
    float ca = texture2D(relief, uv - wind * (a - 0.5)).b;
    float cb = texture2D(relief, uv - wind * (b - 0.5)).b;
    return mix(ca, cb, abs(2.0 * a - 1.0));
  }
  vec2 windAt(vec3 o) {
    vec2 swirl = vec2(noise(o * 4.0 + weather * 0.02), noise(o * 4.0 + 17.0 - weather * 0.02)) - 0.5;
    return swirl * vec2(0.11, 0.09) + vec2(0.035 * -cos(o.y * 5.0), 0.0);
  }
  float growth(vec3 o) {
    return noise(o * 6.0 + weather * 0.05) * 0.6 + noise(o * 19.0 - weather * 0.08) * 0.28 + noise(o * 47.0 + weather * 0.1) * 0.12;
  }
  float density(float map, float grow) { return smoothstep(0.12, 0.85, map * (0.45 + 1.1 * grow)); }
  // Arah timur dan utara di permukaan bola
  vec3 eastAt(vec3 o) { return normalize(vec3(o.z, 0.0, -o.x) + vec3(1e-5, 0.0, 0.0)); }
  float cosLat(vec3 o) { return max(length(o.xz), 0.08); }
  vec2 towardSun(vec3 o) {
    vec3 e = eastAt(o);
    return vec2(dot(vSun, e) / (6.2832 * cosLat(o)), dot(vSun, cross(o, e)) / 3.1416);
  }`;

const weather = { value: 100 };
const relief = { value: texture('earth_relief_clouds_4096.jpg', false) };
relief.value.wrapS = THREE.RepeatWrapping;
const RELIEF = 0.01; // tinggi gunung

// Permukaan bumi: gunung timbul dari data ketinggian, lampu kota di sisi malam
const tilt = new THREE.Group();
tilt.rotation.z = -0.41;
scene.add(tilt);

const reliefVertex = `
  uniform sampler2D relief; uniform vec3 sun; uniform float lift;
  varying vec2 vUv; varying vec3 vN; varying vec3 vP; varying vec3 vO; varying vec3 vSun;
  void main() {
    vUv = uv;
    vO = normalize(position);
    vN = mat3(modelMatrix) * vO;
    vSun = transpose(mat3(modelMatrix)) * sun;
    float h = lift > 0.0 ? textureLod(relief, uv, 3.0).r * lift : 0.0;
    vec4 p = modelMatrix * vec4(position + vO * h, 1.0);
    vP = p.xyz;
    gl_Position = projectionMatrix * viewMatrix * p;
  }`;

const earth = new THREE.Mesh(
  new THREE.SphereGeometry(1, 400, 200),
  new THREE.ShaderMaterial({
    uniforms: {
      day: { value: texture('earth_atmos_2048.jpg') },
      sharp: { value: null }, sharpMix: { value: 0 }, // versi tajam, dimuat saat di-zoom
      night: { value: texture('earth_lights_2048.png') },
      relief, weather,
      lift: { value: RELIEF },
      sun: { value: sun },
    },
    vertexShader: reliefVertex,
    fragmentShader: `
      uniform sampler2D day, night, sharp; uniform float lift, sharpMix;
      ${weatherGLSL}
      void main() {
        vec3 o = normalize(vO), n = normalize(vN), v = normalize(cameraPosition - vP);
        float light = dot(n, sun);
        float lit = smoothstep(-0.15, 0.3, light);

        // Kemiringan lereng dari data ketinggian
        vec2 e = vec2(1.0 / 2048.0, 1.0 / 1024.0);
        float dx = texture2D(relief, vUv + vec2(e.x, 0.0), 1.5).r - texture2D(relief, vUv - vec2(e.x, 0.0), 1.5).r;
        float dy = texture2D(relief, vUv + vec2(0.0, e.y), 1.5).r - texture2D(relief, vUv - vec2(0.0, e.y), 1.5).r;
        vec3 east = eastAt(o), north = cross(o, east);
        vec3 slope = east * dx / (12.566 * e.x * cosLat(o)) + north * dy / (6.2832 * e.y);
        vec3 bumped = normalize(o - slope * lift * 2.0);
        float shade = max(dot(bumped, vSun), 0.0) * smoothstep(-0.05, 0.12, light);

        // Bayangan awan jatuh menjauhi matahari
        vec2 wind = windAt(o);
        float shadow = density(cloudMap(vUv + towardSun(o) * 0.02, wind), growth(o));
        vec3 ground = texture2D(day, vUv).rgb;
        if (sharpMix > 0.0) ground = mix(ground, texture2D(sharp, vUv).rgb, sharpMix);
        vec3 c = ground * (0.012 + 1.8 * shade * (1.0 - 0.55 * shadow));

        // Lampu kota: tiap daerah langsung nyala begitu masuk gelap
        float dusk = 0.02 + 0.09 * noise(o * 70.0);
        float on = 1.0 - smoothstep(dusk - 0.012, dusk + 0.012, light);
        c += texture2D(night, vUv).rgb * vec3(1.0, 0.74, 0.42) * 2.8 * on;

        float sea = 1.0 - smoothstep(0.1, 0.4, texture2D(relief, vUv).g);
        float glint = pow(max(dot(n, normalize(sun + v)), 0.0), 90.0);
        c += vec3(1.0, 0.9, 0.75) * glint * sea * 0.16 * (1.0 - shadow);
        float rim = pow(1.0 - max(dot(n, v), 0.0), 3.0);
        c += vec3(0.12, 0.4, 1.0) * rim * (0.05 + lit);
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
  }),
);
earth.rotation.y = -3.75; // mulai dari sekitar Indonesia
tilt.add(earth);

const clouds = new THREE.Mesh(
  new THREE.SphereGeometry(1.01, 128, 96),
  new THREE.ShaderMaterial({
    uniforms: { relief, weather, lift: { value: 0 }, sun: { value: sun }, cover: { value: 0.92 } },
    vertexShader: reliefVertex,
    fragmentShader: `
      uniform float cover;
      ${weatherGLSL}
      void main() {
        vec3 o = normalize(vO);
        vec2 wind = windAt(o);
        float grow = growth(o);
        float d = density(cloudMap(vUv, wind), grow);
        // Sisi awan yang membelakangi matahari lebih gelap, jadi kelihatan tebal
        float ahead = density(cloudMap(vUv + towardSun(o) * 0.012, wind), grow);
        float light = max(dot(normalize(vN), sun), 0.0);
        float shade = clamp(1.0 - 0.9 * (ahead - d * 0.6), 0.35, 1.1);
        gl_FragColor = vec4(vec3(0.006, 0.01, 0.02) + 1.6 * light * shade, d * cover);
        #include <colorspace_fragment>
      }`,
    transparent: true,
    depthWrite: false,
  }),
);
earth.add(clouds);

// Cahaya atmosfer di pinggiran bumi
scene.add(new THREE.Mesh(
  new THREE.SphereGeometry(1.18, 96, 64),
  new THREE.ShaderMaterial({
    uniforms: { sun: { value: sun } },
    vertexShader: surfaceVertex,
    fragmentShader: `
      uniform vec3 sun; varying vec3 vN; varying vec3 vP;
      void main() {
        vec3 n = normalize(vN), v = normalize(cameraPosition - vP);
        float edge = pow(clamp(-dot(n, v) * 1.75, 0.0, 1.0), 4.0);
        float lit = smoothstep(-0.5, 0.7, dot(n, sun));
        gl_FragColor = vec4(vec3(0.2, 0.5, 1.0) * edge * (0.08 + lit), 1.0);
      }`,
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
  }),
));

// Bulan, sisi yang sama selalu menghadap bumi
const moonPlane = new THREE.Group();
const moonOrbit = new THREE.Group();
moonOrbit.rotation.y = 2.6;
const moon = new THREE.Mesh(
  new THREE.SphereGeometry(0.12, 96, 64),
  new THREE.ShaderMaterial({
    uniforms: { map: { value: texture('moon_2048.jpg') }, sun: { value: sun } },
    vertexShader: surfaceVertex,
    fragmentShader: `
      uniform sampler2D map; uniform vec3 sun; varying vec2 vUv; varying vec3 vN;
      void main() {
        float light = smoothstep(-0.03, 0.9, dot(normalize(vN), sun));
        gl_FragColor = vec4(texture2D(map, vUv).rgb * (0.015 + 0.95 * light), 1.0);
        #include <colorspace_fragment>
      }`,
  }),
);
moon.position.x = 2;
moon.rotation.y = Math.PI; // sisi dekat bulan menghadap bumi
moonOrbit.add(moon);
moonPlane.add(moonOrbit);
scene.add(moonPlane);

// Matahari, jauh di arah datangnya cahaya. Bumi dan bulan bisa menutupinya.
const sunGlow = new THREE.Mesh(
  new THREE.PlaneGeometry(130, 130),
  new THREE.ShaderMaterial({
    vertexShader: 'varying vec2 vQ; void main() { vQ = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `
      varying vec2 vQ;
      void main() {
        float r = length(vQ), a = atan(vQ.y, vQ.x);
        float fade = pow(max(1.0 - r, 0.0), 2.0);
        float core = 1.0 - smoothstep(0.075, 0.09, r);
        float rays = 0.8 + 0.12 * sin(a * 7.0 + 1.0) + 0.08 * sin(a * 13.0);
        vec3 c = vec3(1.0, 0.96, 0.86) * core * 1.5;
        c += vec3(1.0, 0.74, 0.4) * fade * 0.085 / (r + 0.06) * rays;
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
  }),
);
sunGlow.position.copy(sun).multiplyScalar(120);
scene.add(sunGlow);

// Kabut nebula tipis di latar
const sky = new THREE.Mesh(
  new THREE.SphereGeometry(200, 32, 24),
  new THREE.ShaderMaterial({
    vertexShader: `varying vec3 vD; void main() { vD = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `
      varying vec3 vD;
      ${noiseGLSL}
      float fbm(vec3 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * noise(p); p = p * 2.1 + 3.7; a *= 0.5; } return s; }
      void main() {
        vec3 d = normalize(vD);
        float band = exp(-pow(dot(d, normalize(vec3(0.45, 0.8, 0.3))) * 2.6, 2.0));
        float gas = smoothstep(0.32, 0.8, fbm(d * 3.5 + 8.0)) * band;
        vec3 tint = mix(vec3(0.07, 0.13, 0.32), vec3(0.3, 0.11, 0.26), fbm(d * 2.0 + 20.0));
        vec3 c = vec3(0.007, 0.013, 0.035) + tint * gas * 1.5;
        c += (hash(d * 913.0) - 0.5) / 255.0;
        gl_FragColor = vec4(c, 1.0);
      }`,
    side: THREE.BackSide,
    depthWrite: false,
  }),
);
scene.add(sky);

// Bintang berkelip, sebagian mengumpul di pita galaksi
const COUNT = 11000;
const pos = new Float32Array(COUNT * 3), col = new Float32Array(COUNT * 3);
const size = new Float32Array(COUNT), phase = new Float32Array(COUNT);
const pole = new THREE.Vector3(0.45, 0.8, 0.3).normalize();
const palette = ['#ffffff', '#cfe0ff', '#9fc0ff', '#ffe6c4', '#ffc999'].map((c) => new THREE.Color(c));
const p = new THREE.Vector3();
for (let i = 0; i < COUNT; i++) {
  p.randomDirection();
  if (i % 5 < 2) p.addScaledVector(pole, -p.dot(pole) * 0.8).normalize();
  p.multiplyScalar(150).toArray(pos, i * 3);
  palette[Math.floor(Math.random() * palette.length)].toArray(col, i * 3);
  size[i] = 2.0 + Math.pow(Math.random(), 12) * 6;
  phase[i] = Math.random() * 6.283;
}
const starGeometry = new THREE.BufferGeometry();
starGeometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
starGeometry.setAttribute('color', new THREE.BufferAttribute(col, 3));
starGeometry.setAttribute('size', new THREE.BufferAttribute(size, 1));
starGeometry.setAttribute('phase', new THREE.BufferAttribute(phase, 1));
const stars = new THREE.Points(starGeometry, new THREE.ShaderMaterial({
  uniforms: { time: { value: 0 }, ratio: { value: renderer.getPixelRatio() } },
  vertexShader: `
    attribute vec3 color; attribute float size, phase; uniform float time, ratio;
    varying vec3 vC; varying float vA;
    void main() {
      vC = color;
      vA = 0.7 + 0.3 * sin(time * (0.6 + fract(phase) * 1.8) + phase);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      gl_PointSize = size * ratio;
    }`,
  fragmentShader: `
    varying vec3 vC; varying float vA;
    void main() {
      float d = length(gl_PointCoord - 0.5) * 2.0;
      gl_FragColor = vec4(vC, vA * pow(max(1.0 - d, 0.0), 1.2) * 1.5);
    }`,
  blending: THREE.AdditiveBlending,
  transparent: true,
  depthWrite: false,
}));
scene.add(stars);

// Bintang jatuh, posisinya mengikuti arah kamera supaya selalu kelihatan
const meteorGeometry = new THREE.BufferGeometry();
meteorGeometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
meteorGeometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array([1, 1, 1, 0, 0, 0]), 3));
const meteor = new THREE.Line(meteorGeometry, new THREE.LineBasicMaterial({
  vertexColors: true, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
}));
meteor.frustumCulled = false;
meteor.visible = false;
camera.add(meteor);
scene.add(camera);
const from = new THREE.Vector3(), dir = new THREE.Vector3();
let meteorAge = 0, nextMeteor = 2.5;
function updateMeteor(dt) {
  if (!meteor.visible) {
    nextMeteor -= dt;
    if (nextMeteor > 0) return;
    from.set(THREE.MathUtils.randFloatSpread(50) * camera.aspect, THREE.MathUtils.randFloat(8, 30), -90);
    dir.set(Math.random() < 0.5 ? -1 : 1, -THREE.MathUtils.randFloat(0.35, 0.7), 0).normalize();
    meteorAge = 0;
    meteor.visible = true;
  }
  meteorAge += dt;
  const life = meteorAge / 0.9, a = meteorGeometry.attributes.position;
  const head = meteorAge * 45, tail = Math.max(0, head - 11);
  a.setXYZ(0, from.x + dir.x * head, from.y + dir.y * head, from.z);
  a.setXYZ(1, from.x + dir.x * tail, from.y + dir.y * tail, from.z);
  a.needsUpdate = true;
  meteor.material.opacity = Math.max(0, Math.sin(Math.min(life, 1) * Math.PI));
  if (life >= 1) { meteor.visible = false; nextMeteor = THREE.MathUtils.randFloat(3, 8); }
}

function resize() {
  const w = innerWidth, h = innerHeight, narrow = w <= 760;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  // Kemiringan orbit bulan: di HP lebih tegak supaya bulan tidak keluar layar
  moonPlane.rotation.z = narrow ? -1.1 : -0.5;
  const distance = Math.max(3.9, 3.5 / Math.min(camera.aspect, 1));
  explorer.setHome(Math.min(distance, 8));
}
const explorer = createExplorer({ camera, controls, canvas, earth, clouds, moon, sun, calm, texture });
addEventListener('resize', resize);
resize();

const clock = new THREE.Clock();
let time = 0;
renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.1);
  // Kecepatan putar bumi: 0.04 = satu putaran sekitar 2,5 menit
  if (explorer.paused) return; // peta sedang menutupi layar
  earth.rotation.y += dt * 0.04 * explorer.drift;
  weather.value += dt; // kecepatan cuaca
  moonOrbit.rotation.y += dt * 0.1 * explorer.moonDrift; // satu orbit bulan sekitar 1 menit
  if (!calm) {
    time += dt;
    stars.rotation.y += dt * 0.004;
    stars.material.uniforms.time.value = time;
    updateMeteor(dt);
  }
  explorer.update(dt);
  sunGlow.quaternion.copy(camera.quaternion);
  renderer.render(scene, camera);
});
