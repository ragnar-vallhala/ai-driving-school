// =====================================================================
//  view3d.js  —  draws the simulation in 3D with three.js.
//  The cars still drive on a flat 2D map (sim.js); this file only
//  turns that map into a 3D scene: road, kerbs, trees and cars.
//  sim x -> 3D x,  sim y -> 3D z,  height = 3D y
// =====================================================================
'use strict';

const View3D = (() => {
  const OX = W / 2, OZ = H / 2;               // put the track centre at the origin
  let renderer, scene, camera, carGroup, trackGroup, sensorLines, marker;
  let builtTrack = null, time = 0, gatesObj = null;
  const pool = [];
  const cam = { mode: 'orbit', theta: -0.55, phi: 0.9, dist: 820,
                pos: null, look: null };

  // shared shapes / materials
  let BODY, CABIN, WHEELS, GLASS, TYRE, TRUNK, LEAF, TRUNK_M, LEAF_M;

  function checkerTexture(a, b, cells = 2, size = 64) {
    const c = document.createElement('canvas'); c.width = c.height = size;
    const x = c.getContext('2d'), s = size / cells;
    for (let i = 0; i < cells; i++) for (let j = 0; j < cells; j++) {
      x.fillStyle = (i + j) % 2 ? b : a; x.fillRect(i * s, j * s, s, s);
    }
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.encoding = THREE.sRGBEncoding;
    return t;
  }

  function init(canvasEl) {
    THREE.ColorManagement.legacyMode = false;   // colours look the same as in CSS
    renderer = new THREE.WebGLRenderer({ canvas: canvasEl, antialias: true });
    renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    renderer.outputEncoding = THREE.sRGBEncoding;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    scene = new THREE.Scene();
    scene.background = new THREE.Color(0xa8d8ff);
    scene.fog = new THREE.Fog(0xa8d8ff, 1500, 3400);
    camera = new THREE.PerspectiveCamera(45, 1, 1, 8000);

    scene.add(new THREE.HemisphereLight(0xe4f3ff, 0x40602c, 0.8));
    const sun = new THREE.DirectionalLight(0xfff4e0, 0.95);
    sun.position.set(-450, 750, -350);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -700, right: 700, top: 520, bottom: -520, near: 100, far: 2200 });
    sun.shadow.bias = -0.0005;
    scene.add(sun);

    // grass
    const grassTex = checkerTexture('#2f6a3a', '#2b6236');
    grassTex.repeat.set(120, 120);
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(8000, 8000), new THREE.MeshLambertMaterial({ map: grassTex }));
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    scene.add(ground);

    // car parts (shared)
    BODY = new THREE.BoxGeometry(CAR_L, 4, CAR_W);
    CABIN = new THREE.BoxGeometry(9, 3.4, CAR_W - 1.6);
    WHEELS = new THREE.BoxGeometry(4.4, 3.6, CAR_W + 1.6);
    GLASS = new THREE.MeshStandardMaterial({ color: 0x1b2333, roughness: 0.2, metalness: 0.5 });
    TYRE = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.9 });
    // trees
    TRUNK = new THREE.CylinderGeometry(1.6, 2.2, 10, 6);
    LEAF = new THREE.ConeGeometry(11, 28, 7);
    TRUNK_M = new THREE.MeshLambertMaterial({ color: 0x6b4a2b });
    LEAF_M = new THREE.MeshLambertMaterial({ color: 0x1f7a3a });

    carGroup = new THREE.Group();
    scene.add(carGroup);

    // leader's sensor rays
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(RAY_ANGLES.length * 6), 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(RAY_ANGLES.length * 6), 3));
    sensorLines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ vertexColors: true }));
    sensorLines.frustumCulled = false;
    scene.add(sensorLines);

    // floating arrow above the leader
    marker = new THREE.Mesh(new THREE.ConeGeometry(4, 9, 4),
      new THREE.MeshStandardMaterial({ color: 0xffc83d, emissive: 0x7a5200 }));
    marker.rotation.x = Math.PI;
    scene.add(marker);

    bindMouse(canvasEl);
  }

  // ---------- track ----------
  function disposeGroup(g) {
    g.traverse(o => {
      if (o.geometry && ![TRUNK, LEAF].includes(o.geometry)) o.geometry.dispose();
      if (o.material && ![TRUNK_M, LEAF_M].includes(o.material)) {
        if (o.material.map) o.material.map.dispose();
        o.material.dispose();
      }
    });
  }

  function buildTrack(t) {
    if (trackGroup) { scene.remove(trackGroup); disposeGroup(trackGroup); }
    trackGroup = new THREE.Group();
    const n = t.n;

    // road surface
    const pos = [], idx = [];
    for (let i = 0; i < n; i++) {
      const L = t.left[i], R = t.right[i];
      pos.push(L[0] - OX, 0.4, L[1] - OZ, R[0] - OX, 0.4, R[1] - OZ);
      const a = 2 * i, b = a + 1, c = 2 * ((i + 1) % n), d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
    const rg = new THREE.BufferGeometry();
    rg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    rg.setIndex(idx);
    rg.computeVertexNormals();
    const road = new THREE.Mesh(rg, new THREE.MeshStandardMaterial({ color: 0x3a3e47, roughness: 0.95, side: THREE.DoubleSide }));
    road.receiveShadow = true;
    trackGroup.add(road);

    // dashed centre line
    const dash = [];
    for (let i = 0; i < n; i += 2) {
      const a = t.center[i], b = t.center[(i + 1) % n];
      const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1;
      const nx = -dy / L * 0.8, ny = dx / L * 0.8;
      const ex = a[0] + dx * 0.5, ey = a[1] + dy * 0.5;
      const q = [[a[0] + nx, a[1] + ny], [a[0] - nx, a[1] - ny], [ex - nx, ey - ny], [ex + nx, ey + ny]];
      for (const k of [0, 1, 2, 0, 2, 3]) dash.push(q[k][0] - OX, 0.5, q[k][1] - OZ);
    }
    const dg = new THREE.BufferGeometry();
    dg.setAttribute('position', new THREE.Float32BufferAttribute(dash, 3));
    trackGroup.add(new THREE.Mesh(dg, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.35, side: THREE.DoubleSide })));

    // red / white kerb walls along both edges
    const kp = [], kc = [], red = new THREE.Color(0xe0414f), white = new THREE.Color(0xf4f4f4);
    const KH = 4;
    for (const side of [t.left, t.right]) {
      for (let i = 0; i < n; i++) {
        const a = side[i], b = side[(i + 1) % n];
        const quad = [[a, 0], [b, 0], [b, KH], [a, 0], [b, KH], [a, KH]];
        const col = i % 2 ? red : white;
        for (const [p, h] of quad) { kp.push(p[0] - OX, h, p[1] - OZ); kc.push(col.r, col.g, col.b); }
      }
    }
    const kg = new THREE.BufferGeometry();
    kg.setAttribute('position', new THREE.Float32BufferAttribute(kp, 3));
    kg.setAttribute('color', new THREE.Float32BufferAttribute(kc, 3));
    kg.computeVertexNormals();
    const kerbs = new THREE.Mesh(kg, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
    kerbs.castShadow = true;
    trackGroup.add(kerbs);

    // checkpoint gates (the reward), hidden unless switched on
    const gp = [];
    for (let i = 1; i < n; i++) gp.push(t.left[i][0] - OX, 1, t.left[i][1] - OZ, t.right[i][0] - OX, 1, t.right[i][1] - OZ);
    const gg = new THREE.BufferGeometry();
    gg.setAttribute('position', new THREE.Float32BufferAttribute(gp, 3));
    gatesObj = new THREE.LineSegments(gg, new THREE.LineBasicMaterial({ color: 0xffc83d, transparent: true, opacity: 0.55 }));
    trackGroup.add(gatesObj);

    // chequered start line
    const L0 = t.left[0], R0 = t.right[0];
    const gx = R0[0] - L0[0], gz = R0[1] - L0[1];
    const tex = checkerTexture('#ffffff', '#111111', 8, 128);
    tex.repeat.set(1, 0.25);
    const start = new THREE.Mesh(new THREE.PlaneGeometry(Math.hypot(gx, gz), 8),
      new THREE.MeshStandardMaterial({ map: tex, roughness: 0.8 }));
    start.rotation.order = 'YXZ';
    start.rotation.set(-Math.PI / 2, -Math.atan2(gz, gx), 0);
    start.position.set((L0[0] + R0[0]) / 2 - OX, 0.6, (L0[1] + R0[1]) / 2 - OZ);
    start.receiveShadow = true;
    trackGroup.add(start);

    // a start gantry (arch) over the line
    const postGeo = new THREE.BoxGeometry(2.5, 26, 2.5), postM = new THREE.MeshStandardMaterial({ color: 0xdddddd });
    for (const p of [L0, R0]) {
      const nx = gx / Math.hypot(gx, gz) * 6 * (p === L0 ? -1 : 1), nz = gz / Math.hypot(gx, gz) * 6 * (p === L0 ? -1 : 1);
      const post = new THREE.Mesh(postGeo, postM);
      post.position.set(p[0] + nx - OX, 13, p[1] + nz - OZ); post.castShadow = true;
      trackGroup.add(post);
    }
    const banner = new THREE.Mesh(new THREE.BoxGeometry(Math.hypot(gx, gz) + 14, 6, 2),
      new THREE.MeshStandardMaterial({ color: 0xffc83d }));
    banner.rotation.y = -Math.atan2(gz, gx);
    banner.position.set((L0[0] + R0[0]) / 2 - OX, 26, (L0[1] + R0[1]) / 2 - OZ);
    banner.castShadow = true;
    trackGroup.add(banner);

    // trees, kept away from the road (same layout every time for a given track)
    let seed = n * 9301 + 49297;
    const rnd = () => (seed = (seed * 9301 + 49297) % 233280) / 233280;
    const clear = (x, y) => t.center.every(c => Math.hypot(c[0] - x, c[1] - y) > HW + 30);
    let placed = 0;
    for (let tries = 0; tries < 900 && placed < 110; tries++) {
      const x = -250 + rnd() * (W + 500), y = -200 + rnd() * (H + 400);
      if (!clear(x, y)) continue;
      const s = 0.7 + rnd() * 0.8;
      const trunk = new THREE.Mesh(TRUNK, TRUNK_M);
      trunk.position.set(x - OX, 5 * s, y - OZ); trunk.scale.setScalar(s);
      const leaf = new THREE.Mesh(LEAF, LEAF_M);
      leaf.position.set(x - OX, (10 + 14) * s, y - OZ); leaf.scale.setScalar(s);
      trunk.castShadow = leaf.castShadow = true;
      trackGroup.add(trunk, leaf);
      placed++;
    }

    scene.add(trackGroup);
    builtTrack = t;
  }

  // ---------- cars ----------
  function makeCar() {
    const grp = new THREE.Group();
    const paint = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4, metalness: 0.15, transparent: true });
    const body = new THREE.Mesh(BODY, paint); body.position.y = 4;
    const cabin = new THREE.Mesh(CABIN, GLASS); cabin.position.set(-1.5, 7.6, 0);
    const front = new THREE.Mesh(WHEELS, TYRE); front.position.set(6, 2, 0);
    const rear = new THREE.Mesh(WHEELS, TYRE); rear.position.set(-6, 2, 0);
    for (const m of [body, cabin, front, rear]) m.castShadow = true;
    grp.add(body, cabin, front, rear);
    grp.userData.paint = paint;
    carGroup.add(grp);
    return grp;
  }

  const GOLD = new THREE.Color(0xffc83d), BLUE = new THREE.Color(0x4da3ff), BLACK = new THREE.Color(0x000000);
  const LEAD_GLOW = new THREE.Color(0x5a3c00);
  const GREEN = new THREE.Color(0x3ddc97), PLAYER_GLOW = new THREE.Color(0x0b4a30);

  function updateCars(cars, lead, showDead) {
    while (pool.length < cars.length) pool.push(makeCar());
    for (let i = 0; i < pool.length; i++) {
      const m = pool[i], c = cars[i];
      if (!c || (!c.alive && !showDead)) { m.visible = false; continue; }
      m.visible = !(c.penalty > 0 && Math.floor(c.penalty / 5) % 2);   // blink after a crash
      m.position.set(c.x - OX, 0, c.y - OZ);
      m.rotation.y = -c.angle;
      const p = m.userData.paint;
      if (c.isPlayer) p.color.copy(GREEN);
      else if (c === lead) p.color.copy(GOLD);
      else if (c.kind === 'elite') p.color.copy(BLUE);
      else p.color.setHSL(c.hue / 360, 0.75, 0.55);
      p.emissive.copy(c.isPlayer ? PLAYER_GLOW : c === lead ? LEAD_GLOW : BLACK);
      p.opacity = c.alive ? 1 : 0.25;
      p.depthWrite = c.alive;
    }
  }

  function updateSensors(lead, show) {
    sensorLines.visible = show && lead.alive;
    marker.visible = lead.alive;
    marker.position.set(lead.x - OX, 24 + Math.sin(time * 4) * 2, lead.y - OZ);
    marker.rotation.y = time * 2;
    if (!sensorLines.visible) return;
    const P = sensorLines.geometry.attributes.position, C = sensorLines.geometry.attributes.color;
    const col = new THREE.Color();
    for (let r = 0; r < RAY_ANGLES.length; r++) {
      const a = lead.angle + RAY_ANGLES[r], d = lead.sensors[r] * RAY_LEN;
      P.setXYZ(2 * r, lead.x - OX, 5, lead.y - OZ);
      P.setXYZ(2 * r + 1, lead.x + Math.cos(a) * d - OX, 5, lead.y + Math.sin(a) * d - OZ);
      col.setHSL((1 - (1 - lead.sensors[r])) * 0.33, 0.9, 0.55);
      C.setXYZ(2 * r, col.r, col.g, col.b); C.setXYZ(2 * r + 1, col.r, col.g, col.b);
    }
    P.needsUpdate = C.needsUpdate = true;
  }

  // ---------- camera ----------
  function bindMouse(el) {
    let drag = null;
    el.addEventListener('pointerdown', e => { if (cam.mode === 'orbit') { drag = [e.clientX, e.clientY]; el.setPointerCapture(e.pointerId); } });
    el.addEventListener('pointermove', e => {
      if (!drag) return;
      cam.theta -= (e.clientX - drag[0]) * 0.006;
      cam.phi = Math.max(0.2, Math.min(1.45, cam.phi - (e.clientY - drag[1]) * 0.005));
      drag = [e.clientX, e.clientY];
    });
    el.addEventListener('pointerup', () => drag = null);
    el.addEventListener('wheel', e => {
      if (cam.mode !== 'orbit') return;
      e.preventDefault();
      cam.dist = Math.max(250, Math.min(2200, cam.dist * (e.deltaY > 0 ? 1.1 : 0.9)));
    }, { passive: false });
  }

  function updateCamera(lead) {
    let want, look;
    if (cam.mode === 'chase') {
      const fx = Math.cos(lead.angle), fz = Math.sin(lead.angle);
      want = new THREE.Vector3(lead.x - OX - fx * 70, 34, lead.y - OZ - fz * 70);
      look = new THREE.Vector3(lead.x - OX + fx * 40, 4, lead.y - OZ + fz * 40);
    } else {
      want = new THREE.Vector3(
        cam.dist * Math.sin(cam.phi) * Math.sin(cam.theta),
        cam.dist * Math.cos(cam.phi),
        cam.dist * Math.sin(cam.phi) * Math.cos(cam.theta));
      look = new THREE.Vector3(0, 0, 0);
    }
    if (!cam.pos) { cam.pos = want.clone(); cam.look = look.clone(); }
    const k = cam.mode === 'chase' ? 0.1 : 0.25;
    cam.pos.lerp(want, k); cam.look.lerp(look, k);
    camera.position.copy(cam.pos);
    camera.lookAt(cam.look);
  }

  // ---------- public ----------
  return {
    init,
    setMode(m) { cam.mode = m; },
    resize(w, h) {
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    },
    render(cars, lead, opts) {
      time += 1 / 60;
      if (sim.track !== builtTrack) buildTrack(sim.track);
      gatesObj.visible = opts.showGates;
      updateCars(cars, lead, opts.showDead);
      updateSensors(lead, opts.showSensors);
      updateCamera(lead);
      renderer.render(scene, camera);
    },
  };
})();
