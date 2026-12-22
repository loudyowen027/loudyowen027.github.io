// Interaksi: zoom, terbang ke bulan, dan masuk ke peta OpenStreetMap
import * as THREE from 'three';

const EARTH = { radius: 1, near: 0.45 };            // near = ketinggian terdekat dari permukaan
const MOON = { radius: 0.12, near: 0.07, far: 1.3 };
const MAP_EXIT_ZOOM = 4;                            // zoom out sampai sini berarti balik ke bumi
const { clamp, smoothstep, degToRad, radToDeg } = THREE.MathUtils;

export function createExplorer({ camera, controls, canvas, earth, clouds, moon, sun, calm, texture }) {
  const $ = (id) => document.getElementById(id);
  const root = document.documentElement;
  const state = { paused: false, drift: 1, moonDrift: 1 };
  const moonAt = new THREE.Vector3(), moonBefore = new THREE.Vector3(), v = new THREE.Vector3();
  const ray = new THREE.Raycaster(), ball = new THREE.Sphere();
  let focus = 'earth', home = 0, altitude = 0, wanted = 0, shift = 1, flight = null, mapping = false, sharp = false;

  const body = () => (focus === 'moon' ? MOON : EARTH);
  const arrive = () => Math.min(0.4 / Math.min(camera.aspect, 1), 1.1); // layar tegak butuh jarak lebih jauh
  const far = () => (focus === 'moon' ? MOON.far : home - 1);
  moon.getWorldPosition(moonBefore);

  /* Zoom */
  function zoom(factor) {
    if (flight || mapping) return;
    const next = wanted * factor;
    // Sudah paling dekat dan masih di-zoom: lanjut ke peta
    if (focus === 'earth' && next < EARTH.near && altitude < EARTH.near * 1.15) { openMap(); return; }
    wanted = clamp(next, body().near, far());
    if (focus === 'earth' && wanted < 1.8) prepare();
  }
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const pixels = e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? innerHeight : 1);
    zoom(Math.exp(clamp(pixels, -240, 240) * (e.ctrlKey ? 0.01 : 0.0018)));
  }, { passive: false });
  $('zoom-in').addEventListener('click', () => zoom(0.6));
  $('zoom-out').addEventListener('click', () => zoom(1 / 0.6));

  /* Klik, cubit, dan geser */
  const fingers = new Map();
  let press = null, pinch = 0;
  const spread = () => { const [a, b] = [...fingers.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  canvas.addEventListener('pointerdown', (e) => {
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    press = fingers.size === 1 && e.button === 0 ? { x: e.clientX, y: e.clientY } : null;
    if (fingers.size === 2) pinch = spread();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (fingers.has(e.pointerId)) {
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 6) press = null;
      if (fingers.size === 2) { const now = spread(); if (now > 0 && pinch > 0) zoom(pinch / now); pinch = now; }
    } else if (e.pointerType === 'mouse') canvas.classList.toggle('over', !!hit(e.clientX, e.clientY));
  });
  function release(e) {
    fingers.delete(e.pointerId);
    if (e.type === 'pointerup' && press) click(press.x, press.y);
    press = null;
  }
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('pointercancel', release);

  function hit(x, y) {
    ray.setFromCamera(v.set((x / innerWidth) * 2 - 1, 1 - (y / innerHeight) * 2, 0), camera);
    ball.center.set(0, 0, 0); ball.radius = 1;
    const onEarth = ray.ray.intersectSphere(ball, new THREE.Vector3());
    ball.center.copy(moonBefore); ball.radius = MOON.radius * 1.25; // sedikit lebih besar supaya gampang diklik
    const onMoon = ray.ray.intersectSphere(ball, new THREE.Vector3());
    const eye = ray.ray.origin;
    if (onMoon && (!onEarth || eye.distanceTo(onMoon) < eye.distanceTo(onEarth))) return { name: 'moon' };
    return onEarth && { name: 'earth', point: onEarth };
  }
  function click(x, y) {
    const target = !flight && hit(x, y);
    if (!target) return;
    if (target.name !== focus) go(target.name);
    else if (focus === 'earth') dive(earth.worldToLocal(target.point.clone()).normalize());
  }

  /* Penerbangan kamera */
  function fly(seconds, step, done) {
    controls.enabled = false;
    flight = { age: 0, seconds: calm ? 0.01 : seconds, step, done };
  }
  function go(name) {
    if (flight || name === focus) return;
    const start = camera.position.clone(), look = controls.target.clone();
    // Di bulan, datang dari sisi yang kena matahari
    const side = name === 'moon' ? sun.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), 0.6) : start.clone().setY(start.y * 0.3).normalize();
    focus = name;
    $('go-earth').setAttribute('aria-pressed', name === 'earth');
    $('go-moon').setAttribute('aria-pressed', name === 'moon');
    const end = new THREE.Vector3();
    fly(2, (k) => {
      if (name === 'moon') end.copy(moonAt).addScaledVector(side, MOON.radius + arrive());
      else end.copy(side).multiplyScalar(home);
      controls.target.lerpVectors(look, name === 'moon' ? moonAt : v.set(0, 0, 0), k);
      camera.position.lerpVectors(start, end, k);
      if (camera.position.length() < 1.6) camera.position.setLength(1.6); // jangan menembus bumi
    }, () => { altitude = wanted = name === 'moon' ? arrive() : home - 1; });
  }
  // Putar ke titik yang diklik sambil mendekat, lalu buka peta di sana
  function dive(local) {
    prepare();
    const start = camera.position.clone().normalize(), from = altitude, turn = new THREE.Quaternion(), still = new THREE.Quaternion();
    fly(1.5, (k) => {
      turn.setFromUnitVectors(start, earth.localToWorld(v.copy(local)).normalize());
      altitude = wanted = from + (EARTH.near - from) * k;
      camera.position.copy(start).applyQuaternion(still.identity().slerp(turn, k)).multiplyScalar(1 + altitude);
    }, openMap);
  }
  $('go-earth').addEventListener('click', () => (focus === 'earth' ? !flight && (wanted = home - 1) : go('earth')));
  $('go-moon').addEventListener('click', () => go('moon'));

  /* Peta */
  let leaflet, map;
  function prepare() {
    if (!sharp) {
      sharp = true;
      const u = earth.material.uniforms;
      const t = texture('earth_day_5400.jpg');
      u.sharp.value = t;
    }
    return (leaflet ??= new Promise((ok, no) => {
      const css = document.createElement('link');
      css.rel = 'stylesheet'; css.href = './vendor/leaflet/leaflet.css';
      const js = document.createElement('script');
      js.src = './vendor/leaflet/leaflet.js';
      js.onerror = no;
      css.onload = () => { js.onload = () => ok(window.L); document.head.append(js); };
      css.onerror = no;
      document.head.append(css);
    }).catch((err) => { leaflet = null; throw err; }));
  }
  function center() {
    const d = earth.worldToLocal(v.copy(camera.position)).normalize();
    const lng = radToDeg(Math.atan2(d.z, -d.x));
    return { lat: clamp(radToDeg(Math.asin(d.y)), -84, 84), lng: (lng < 0 ? lng + 360 : lng) - 180 };
  }
  async function openMap() {
    if (mapping) return;
    mapping = true;
    controls.enabled = false;
    let L;
    try { L = await prepare(); } catch {
      mapping = false;
      controls.enabled = true;
      notice('The map could not be loaded. Check your connection and try again.');
      return;
    }
    const at = center();
    // Samakan skala peta dengan bumi yang sedang terlihat
    const seen = 2 * altitude * Math.tan(degToRad(camera.fov / 2));
    const level = Math.round(Math.log2((innerHeight * 2 * Math.PI * Math.cos(degToRad(at.lat))) / (seen * 256)));
    if (!map) {
      map = L.map('canvas-map', { zoomControl: false, minZoom: MAP_EXIT_ZOOM, worldCopyJump: true, maxBounds: [[-85.05, -Infinity], [85.05, Infinity]] });
      L.control.zoom({ position: 'topright', zoomInTitle: 'Zoom in', zoomOutTitle: 'Zoom out' }).addTo(map);
      L.control.scale({ imperial: false }).addTo(map);
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      }).addTo(map);
      map.on('zoomend', () => { if (root.classList.contains('mapping') && map.getZoom() <= MAP_EXIT_ZOOM) closeMap(); });
    }
    map.invalidateSize();
    map.setView([at.lat, at.lng], clamp(level, MAP_EXIT_ZOOM + 1, 8), { animate: false });
    root.classList.add('mapping');
    $('back').focus({ preventScroll: true });
    setTimeout(() => { if (mapping) state.paused = true; }, 700);
  }
  function closeMap() {
    if (!root.classList.contains('mapping')) return;
    // Lanjut dari tempat terakhir yang dilihat di peta
    const c = map.getCenter().wrap(), lat = degToRad(c.lat), lng = degToRad(c.lng + 180);
    v.set(-Math.cos(lng) * Math.cos(lat), Math.sin(lat), Math.sin(lng) * Math.cos(lat));
    altitude = EARTH.near;
    wanted = Math.min(1.3, home - 1);
    camera.position.copy(earth.localToWorld(v).normalize()).multiplyScalar(1 + altitude);
    root.classList.remove('mapping');
    mapping = state.paused = false;
    controls.enabled = true;
    $('zoom-in').focus({ preventScroll: true });
  }
  $('back').addEventListener('click', closeMap);
  addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (mapping) closeMap(); else if (focus === 'moon') go('earth');
  });

  let noticeTimer;
  function notice(text) {
    $('notice').textContent = text;
    $('notice').hidden = false;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => { $('notice').hidden = true; }, 6000);
  }

  if (matchMedia('(pointer: coarse)').matches) $('hint').textContent = 'Drag to rotate, pinch to zoom, tap the Earth to open the map.';

  return Object.assign(state, {
    setHome(distance) {
      const atHome = !home || (focus === 'earth' && wanted >= home - 1.001);
      if (!home) { camera.position.set(0, 0.09, 1).setLength(distance); altitude = distance - 1; }
      home = distance;
      wanted = atHome && focus === 'earth' ? home - 1 : Math.min(wanted, far());
    },
    update(dt) {
      moon.getWorldPosition(moonAt);
      if (flight) {
        const f = flight;
        f.age += dt;
        const k = Math.min(f.age / f.seconds, 1);
        f.step(k * k * (3 - 2 * k));
        if (k === 1) { flight = null; controls.enabled = true; f.done(); }
      } else {
        // Kamera ikut bergerak bersama bulan
        if (focus === 'moon') { camera.position.add(moonAt).sub(moonBefore); controls.target.copy(moonAt); }
        altitude += (wanted - altitude) * (calm ? 1 : 1 - Math.exp(-dt * 7));
        camera.position.sub(controls.target).setLength(body().radius + altitude).add(controls.target);
      }
      moonBefore.copy(moonAt);

      // Makin dekat: putaran dan geseran makin pelan, awan menipis, tekstur tajam muncul
      const height = focus === 'moon' ? altitude / MOON.far : altitude / (home - 1);
      controls.rotateSpeed = clamp(height, 0.12, 1) * 0.5;
      const near = focus === 'earth' ? 1 - smoothstep(altitude, EARTH.near, 1.8) : 0;
      state.drift = flight || mapping ? 0 : (1 - near) ** 2;
      state.moonDrift = focus === 'moon' ? 0.15 : 1;
      clouds.material.uniforms.cover.value = 0.92 - near * 0.6;
      const u = earth.material.uniforms;
      if (u.sharp.value?.image) u.sharpMix.value = Math.min(1, u.sharpMix.value + dt * 1.5);

      // Di posisi awal bumi digeser ke samping supaya teks kebaca, saat menjelajah di tengah
      const exploring = focus === 'moon' || altitude < (home - 1) * 0.8;
      root.classList.toggle('exploring', exploring);
      const aim = focus === 'moon' ? 0 : smoothstep(altitude, 0.9, home - 1);
      shift += (aim - shift) * (calm ? 1 : 1 - Math.exp(-dt * 6));
      const w = innerWidth, h = innerHeight, narrow = w <= 760;
      camera.setViewOffset(w, h, narrow ? 0 : -w * 0.2 * shift, narrow ? -h * 0.12 * shift : 0, w, h);

      $('zoom-out').disabled = !flight && wanted >= far() - 0.001;
      $('zoom-in').disabled = focus === 'moon' && !flight && wanted <= MOON.near + 0.001;
      controls.update();
    },
  });
}
