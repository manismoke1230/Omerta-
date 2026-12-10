/* The assembly section's 3D sideboard (spec B5): an optional three.js view of ASSEMBLY_MODEL that starts in the SVG
 * drawing's own projection, so it begins identical to the drawing it stands in for, then lifts into perspective and
 * builds the black lacquer cabinet. The page decides whether to use it (want3D), swaps it in over the SVG's parts and
 * drives it from the assembly timeline; the SVG stays as the fallback.
 *
 *   window.ezAssemblyGL({ frame, model, proj })
 *     -> Promise<{ canvas, render(G, timed), project([x, y, z]), stats(), setPixelRatio(r), dispose() }>
 *
 * frame  the .assembly__frame the canvas will cover; its SVG lays out the user units (viewBox, xMidYMid slice).
 * model  ASSEMBLY_MODEL: inches, with z running into the drawing (the scene flips it, as three.js is right-handed).
 * proj   ASSEMBLY_PROJ: its column-major matrix takes (x, y, -z, 1) to SVG user units, with z as the depth row.
 * G      each value 0-1:
 *          draw   the brass edges draw in through the parity camera, part after part in model.pen order
 *          left   per flight, 1 while it is still exploded. A part solidifies as it lands (opacity 1 - left), its edges
 *                 easing to 0.6, and the cam discs turn half a turn as theirs lands
 *          part   optional, by part name: that part's own left, in place of its flight's (one door can land alone)
 *          solid  the frame's progress: the hidden-line ghosts, which come in as the camera lifts, fade out as it goes to 1
 *          cam    the camera: to 1/3 it lifts from the parity camera into a three-quarter perspective, to 2/3 it orbits
 *                 from -30 to -18 degrees of yaw and dollies in 8%, to 1 it settles on a frontal pose like the photo's
 *          box    optional, [x0, y0, x1, y1] in SVG user units: where the frontal pose lands the assembled model, its
 *                 box corners' bounds centred on the box at the uniform scale that suits it best (the geometric mean
 *                 of the width and height ratios); without it the pose is FRONT as it stands
 *          dims   the dimensions draw in
 *          hinge  the doors swing open on their hinge lines, 1 being 25 degrees
 * render(G, true) also times the frame: it returns a promise of the ms until the GPU has finished it.
 * project takes a model point (inches, before the z flip, explode offset included) to SVG user units, through the
 * camera of the last render.
 * The promise rejects when three cannot be imported or no WebGL2 context is to be had. The canvas is not inserted:
 * the page places it.
 */
(() => {
  'use strict';
  const THREE_URL = 'https://cdn.jsdelivr.net/npm/three@0.187.0';
  const BRASS = 0xc9a24d, LACQUER = 0x141210, MUTED = 0xa49d91; // --brass, the black lacquer, --muted-ink (dimensions)
  const LINE_PX = { e: 1.5, d: 1.1, h: 0.9 }, DIM_PX = 1;       // CSS px: edges, door arches, drilled holes; as the SVG
  const DEPTH = 100;                            // inches either side of the depth origin that fit the depth range
  const ROUND = 20;                             // segments in a cylinder's rim (the drawing's prisms have 10 to 18)
  const HARDWARE = ['hinges', 'cams', 'pulls']; // brass; every other part is lacquer
  const GHOST = 0.24, FINISHED = 0.6;           // hidden-line ghost opacity; a landed part's edge opacity
  // the draw-in: each part draws over DRAW_LEN of G.draw, the starts spread over DRAW_SPREAD in pen order (the SVG's
  // own strokes take 1.1 of 1.6 units, starting over the first 0.5)
  const DRAW_LEN = 0.6875, DRAW_SPREAD = 0.3125;
  const SWING = 25 * Math.PI / 180;             // the doors' swing; each turns on the vertical line at its outer edge,
  const HINGE_LINES = { 'door-l': [0, -1], 'door-r': [60, 1] }; // [x, sense], on the back face (z = 0.75)
  // camera poses about the model's centre: yaw and pitch in degrees (negative yaw looks from the left, as the drawing
  // does), the distance in inches and the lens (lens / dist is the scale at the centre, in SVG units per inch); the
  // centre lands on (cx, cy) in SVG units
  const LIFT = { yaw: -30, pitch: 22, dist: 170, lens: 1564, cx: 600, cy: 452 };
  const ORBIT = { ...LIFT, yaw: -18, dist: LIFT.dist * 0.92 }; // dollied in 8% on the same lens
  const FRONT = { yaw: -6, pitch: 12, dist: 240, lens: 2640, cx: 600, cy: 470 };

  window.ezAssemblyGL = async ({ frame, model, proj }) => {
    const [THREE, { LineSegments2 }, { LineSegmentsGeometry }, { LineMaterial }] = await Promise.all([
      import(THREE_URL + '/+esm'),
      ...['LineSegments2', 'LineSegmentsGeometry', 'LineMaterial'].map(n => import(`${THREE_URL}/examples/jsm/lines/${n}.js/+esm`)),
    ]);

    // our own context: three logs an error before it throws, and a context failure is an ordinary fallback
    const canvas = document.createElement('canvas');
    canvas.className = 'assembly__gl';
    canvas.setAttribute('aria-hidden', 'true');
    const context = canvas.getContext('webgl2', { alpha: true, antialias: true, depth: true, premultipliedAlpha: true });
    if (!context) throw new Error('no WebGL2 context');
    let renderer = null;
    try {
      renderer = new THREE.WebGLRenderer({ canvas, context });
      return sideboard({ THREE, LineSegments2, LineSegmentsGeometry, LineMaterial }, renderer, frame, model, proj);
    } catch (err) {
      // a renderer or scene that fails half built gives its context back
      if (renderer) { renderer.dispose(); renderer.forceContextLoss(); }
      else context.getExtension('WEBGL_lose_context')?.loseContext();
      throw err;
    }
  };

  function sideboard({ THREE, LineSegments2, LineSegmentsGeometry, LineMaterial }, renderer, frame, model, proj) {
    const canvas = renderer.domElement, gl = renderer.getContext();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setClearColor(0x000000, 0);

    /* ---- the model, per part: its solids, its line segments by class (e edges of every solid, d arches, h holes) and
     * its draw-in lines (the exploded state's visible edges in pen order), in world space (z flipped) */
    const parts = new Map();
    const partOf = name => {
      if (!parts.has(name)) parts.set(name, { name, solids: [], lines: { e: [], d: [], h: [] }, poly: [], cyls: [], discs: [] });
      return parts.get(name);
    };
    const seg = (list, a, b) => list.push(a[0], a[1], -a[2], b[0], b[1], -b[2]);
    const polyline = (list, pts) => { for (let i = 1; i < pts.length; i++) seg(list, pts[i - 1], pts[i]); };
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity]; // the assembled model's box

    const box = (p, { min: [x0, y0, z0], max: [x1, y1, z1] }) => {
      const g = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0);
      g.translate((x0 + x1) / 2, (y0 + y1) / 2, -(z0 + z1) / 2);
      p.solids.push(g);
      const v = (i, j, k) => [[x0, x1][i], [y0, y1][j], [z0, z1][k]];
      for (const i of [0, 1]) for (const j of [0, 1]) {
        seg(p.lines.e, v(0, i, j), v(1, i, j));
        seg(p.lines.e, v(i, 0, j), v(i, 1, j));
        seg(p.lines.e, v(i, j, 0), v(i, j, 1));
      }
      [x0, y0, z0].forEach((c, i) => { lo[i] = Math.min(lo[i], c); });
      [x1, y1, z1].forEach((c, i) => { hi[i] = Math.max(hi[i], c); });
    };
    // a point on a cylinder's rim: angle t about its axis, at a along it
    const rim = ({ axis, centre, r }, t, a) => {
      const ax = 'xyz'.indexOf(axis), [u, w] = [0, 1, 2].filter(i => i !== ax), q = centre.slice();
      q[u] += r * Math.cos(t); q[w] += r * Math.sin(t); q[ax] = a;
      return q;
    };
    const cyl = (p, c) => {
      const { axis, centre, r, a0, a1 } = c, ax = 'xyz'.indexOf(axis);
      const g = new THREE.CylinderGeometry(r, r, a1 - a0, ROUND); // stands on y: turn it onto its axis
      if (axis === 'x') g.rotateZ(Math.PI / 2);
      else if (axis === 'z') g.rotateX(Math.PI / 2);
      const mid = centre.slice();
      mid[ax] = (a0 + a1) / 2;
      g.translate(mid[0], mid[1], -mid[2]);
      p.solids.push(g);
      for (let i = 0; i < ROUND; i++) {
        const t0 = 2 * Math.PI * i / ROUND, t1 = 2 * Math.PI * (i + 1) / ROUND;
        seg(p.lines.e, rim(c, t0, a0), rim(c, t1, a0));
        seg(p.lines.e, rim(c, t0, a1), rim(c, t1, a1));
      }
      p.cyls.push({ ...c, mid }); // its two silhouette lines follow the camera (sils)
      if (p.name === 'cams' && axis === 'y') p.discs.push(c); // a cam disc, which turns as it locks
    };
    // plane-local 2D points onto their axis plane: 'z' takes (x, y), 'x' takes (z, y), 'y' takes (x, z)
    const lift = (plane, value) => ([a, b]) => (plane === 'z' ? [a, b, value] : plane === 'x' ? [value, b, a] : [a, value, b]);
    const arch = ({ x0, x1, y0, y1 }) => {
      const r = (x1 - x0) / 2, ys = y1 - r, pts = [[x0, ys], [x0, y0], [x1, y0], [x1, ys]];
      for (let i = 0; i <= 60; i++) pts.push([x0 + r + r * Math.cos(Math.PI * i / 60), ys + r * Math.sin(Math.PI * i / 60)]); // 3 degree steps
      return pts;
    };
    const circle = ([a, b], r, n) => Array.from({ length: n + 1 }, (_, i) => [a + r * Math.cos(2 * Math.PI * i / n), b + r * Math.sin(2 * Math.PI * i / n)]);

    for (const s of model.prims) (s.kind === 'box' ? box : cyl)(partOf(s.part), s);
    for (const l of model.lines) {
      const p = partOf(l.part);
      if (l.kind === 'arch') polyline(p.lines[l.cls], arch(l).map(lift(l.plane, l.value)));
      else if (l.kind === 'circle') for (const c of l.c) polyline(p.lines[l.cls], circle(c, l.r, l.n).map(lift(l.plane, l.value)));
      else polyline(p.poly, l.pts);
    }
    // each cylinder's silhouette pair goes last, as placeholders rewritten for the camera of each render
    for (const p of parts.values()) {
      p.silAt = p.lines.e.length / 6;
      for (let i = 0; i < 2 * p.cyls.length; i++) p.lines.e.push(0, 0, 0, 0, 0, 1);
    }
    const centre = new THREE.Vector3((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, -(lo[2] + hi[2]) / 2);

    // one geometry per part: the solids' triangles end to end (three's own merge lives in another addon)
    const merge = geos => {
      const flat = geos.map(g => g.toNonIndexed()), out = new THREE.BufferGeometry();
      for (const name of ['position', 'normal']) {
        const arrays = flat.map(g => g.attributes[name].array), all = new Float32Array(arrays.reduce((n, a) => n + a.length, 0));
        let at = 0;
        for (const a of arrays) { all.set(a, at); at += a.length; }
        out.setAttribute(name, new THREE.BufferAttribute(all, 3));
      }
      [...geos, ...flat].forEach(g => g.dispose());
      return out;
    };
    // distances along a line set for its dashes: cumulative (a draw-in in segment order), or 0-1 on each segment
    const distances = (geo, each) => {
      const n = geo.attributes.instanceStart.count, d = new Float32Array(2 * n);
      if (each) for (let i = 0; i < n; i++) d[2 * i + 1] = 1;
      else {
        const a = new THREE.Vector3(), b = new THREE.Vector3();
        for (let i = 0; i < n; i++) {
          a.fromBufferAttribute(geo.attributes.instanceStart, i);
          b.fromBufferAttribute(geo.attributes.instanceEnd, i);
          d[2 * i] = i ? d[2 * i - 1] : 0;
          d[2 * i + 1] = d[2 * i] + a.distanceTo(b);
        }
        const total = d[2 * n - 1] || 1;
        for (let i = 0; i < 2 * n; i++) d[i] /= total;
      }
      const buf = new THREE.InstancedInterleavedBuffer(d, 2, 1);
      geo.setAttribute('instanceDistanceStart', new THREE.InterleavedBufferAttribute(buf, 1, 0));
      geo.setAttribute('instanceDistanceEnd', new THREE.InterleavedBufferAttribute(buf, 1, 1));
      return geo;
    };

    const scene = new THREE.Scene(), mats = [], geos = new Set();
    const lineMat = (cls, extra) => { const m = new LineMaterial({ color: BRASS, linewidth: LINE_PX[cls], transparent: true, ...extra }); mats.push(m); return m; };
    const lineObj = (geo, mat, order, into) => {
      geos.add(geo);
      const l = new LineSegments2(geo, mat);
      l.renderOrder = order; // the solids' depth first (0), then edges (1), ghosts (2) and dimensions (3)
      l.frustumCulled = false;
      into.push(l);
      return l;
    };
    const pen = model.pen;
    const sets = [];
    for (const p of parts.values()) {
      const brass = HARDWARE.includes(p.name), s = { p, final: [], drawIn: [], ghosts: [], edgeMats: [], ghostMats: [] };
      s.start = DRAW_SPREAD * Math.max(0, pen.indexOf(p.name)) / (pen.length - 1);
      // the explode offset moves the holder; a door turns inside it on its hinge line
      s.holder = new THREE.Group();
      let content = s.holder;
      if (HINGE_LINES[p.name]) {
        const [x, sense] = HINGE_LINES[p.name];
        s.swing = new THREE.Group();
        s.swing.position.set(x, 0, -0.75);
        s.sense = sense;
        content = new THREE.Group();
        content.position.set(-x, 0, 0.75);
        s.swing.add(content);
        s.holder.add(s.swing);
      }
      // black lacquer or brass, solid as the part lands; at opacity 0 it still writes the depth that hides edges behind it
      s.solidMat = new THREE.MeshStandardMaterial({ color: brass ? BRASS : LACQUER, roughness: 0.35, metalness: brass ? 0.5 : 0,
        transparent: true, opacity: 0, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
      mats.push(s.solidMat);
      const mesh = new THREE.Mesh(merge(p.solids), s.solidMat);
      geos.add(mesh.geometry);
      mesh.frustumCulled = false;
      content.add(mesh);
      const objs = [];
      for (const [cls, list] of Object.entries(p.lines)) {
        if (!list.length) continue;
        const geo = new LineSegmentsGeometry().setPositions(list);
        if (cls === 'e') s.edges = geo;
        const mat = lineMat(cls);
        s.edgeMats.push(mat);
        lineObj(geo, mat, 1, s.final);
        // the hidden-line ghost: the same edges where a solid is in front of them
        const ghost = lineMat(cls, { depthFunc: THREE.GreaterDepth, depthWrite: false });
        s.ghostMats.push(ghost);
        lineObj(geo, ghost, 2, s.ghosts);
        // arches and holes draw in as themselves; the edges draw in from the pen-order lines
        if (cls !== 'e') {
          const dash = lineMat(cls, { dashed: true, gapSize: 2 });
          s.edgeMats.push(dash);
          lineObj(distances(geo), dash, 1, s.drawIn);
        }
      }
      if (p.poly.length) {
        const dash = lineMat('e', { dashed: true, gapSize: 2 });
        s.edgeMats.push(dash);
        lineObj(distances(new LineSegmentsGeometry().setPositions(p.poly)), dash, 1, s.drawIn);
      }
      // a slot across each cam disc's top, to show it turn (the drawing has none: it comes in as the camera lifts)
      if (p.discs.length) {
        s.slotMat = lineMat('e');
        s.slot = lineObj(new LineSegmentsGeometry().setPositions(new Array(6 * p.discs.length).fill(0)), s.slotMat, 1, objs);
      }
      content.add(...s.final, ...s.ghosts, ...s.drawIn, ...objs);
      scene.add(s.holder);
      sets.push(s);
    }
    const byName = new Map(sets.map(s => [s.p.name, s]));
    const flights = model.flights.map(f => f.map(name => [byName.get(name), model.explode[name] || [0, 0, 0], name]));
    const camsFlight = model.flights.findIndex(f => f.includes('cams'));

    // the dimensions, for the assembled model: each line with its extension lines (from the model's box to just past
    // the line) and 45 degree ticks, every segment drawing in from its start
    const dimSegs = [];
    const add = (a, b) => dimSegs.push(a[0], a[1], -a[2], b[0], b[1], -b[2]);
    for (const { p0, p1 } of model.dims) {
      add(p0, p1);
      const len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]), dir = [0, 1, 2].map(i => (p1[i] - p0[i]) / len);
      // the axis on which the line stands off the model, and to which side
      const off = [0, 1, 2].map(i => (p0[i] > hi[i] ? p0[i] - hi[i] : p0[i] < lo[i] ? p0[i] - lo[i] : 0));
      const ax = off.reduce((k, v, i) => (Math.abs(v) > Math.abs(off[k]) ? i : k), 0), sign = Math.sign(off[ax]);
      for (const q of [p0, p1]) {
        const from = q.slice(), to = q.slice();
        from[ax] = (sign > 0 ? hi[ax] : lo[ax]) + sign * 0.8;
        to[ax] = q[ax] + sign * 0.8;
        add(from, to);
        const t = [0, 1, 2].map(i => 0.4 * (dir[i] + (i === ax ? sign : 0)));
        add(q.map((v, i) => v - t[i]), q.map((v, i) => v + t[i]));
      }
    }
    const dimMat = new LineMaterial({ color: MUTED, linewidth: DIM_PX, transparent: true, dashed: true, gapSize: 2, depthTest: false, depthWrite: false });
    mats.push(dimMat);
    const dims = lineObj(distances(new LineSegmentsGeometry().setPositions(dimSegs), true), dimMat, 3, []);
    scene.add(dims);

    // a warm key light from the upper left, a faint rim from behind on the right, and a low fill, so the black reads on ink
    const key = new THREE.DirectionalLight(0xffe4bf, 3.2);
    key.position.set(-1, 1.5, 1.1);
    const rimLight = new THREE.DirectionalLight(0xffdcaa, 0.9);
    rimLight.position.set(1.2, 0.7, -1.4);
    scene.add(key, rimLight, new THREE.HemisphereLight(0xfff2e0, 0x0d0c0a, 0.4));

    /* ---- the camera. Parity: world -> SVG user units is ASSEMBLY_PROJ; user units -> frame px is the SVG's own screen
     * matrix (viewBox, slice crop and scale as laid out); frame px -> NDC is the canvas covering the frame. The
     * perspective poses are built in the same user units, with w = 1 at the model's centre so that the clip matrices
     * lerp evenly (otherwise the lift is front-loaded) */
    const svg = frame.querySelector('svg');
    const camera = new THREE.Camera();
    const oblique = new THREE.Matrix4().fromArray(proj.matrix), toNdc = new THREE.Matrix4(), fromNdc = new THREE.Matrix4();
    const persp = new THREE.Matrix4(), userUnits = new THREE.Matrix4(), turn = new THREE.Matrix4(), step = new THREE.Matrix4();
    const mix = (a, b, k) => Object.fromEntries(Object.keys(a).map(n => [n, a[n] + (b[n] - a[n]) * k]));
    const perspective = ({ yaw, pitch, dist, lens, cx, cy }) => {
      const scale = lens / dist;
      // eye space: E = Rx(pitch) Ry(-yaw) (X - centre) - (0, 0, dist)
      persp.makeTranslation(0, 0, -dist)
        .multiply(turn.makeRotationX(pitch * Math.PI / 180))
        .multiply(turn.makeRotationY(-yaw * Math.PI / 180))
        .multiply(step.makeTranslation(-centre.x, -centre.y, -centre.z));
      // eye -> user units, homogeneous: w = depth / dist (1 at the centre), u = cx w + scale Ex, v = cy w - scale Ey,
      // and z / w running from -DEPTH at the near plane to DEPTH at the far one
      const n = dist - 90, f = dist + 90;
      userUnits.set(scale, 0, -cx / dist, 0,
        0, -scale, -cy / dist, 0,
        0, 0, -DEPTH * (f + n) / ((f - n) * dist), -2 * DEPTH * n * f / ((f - n) * dist),
        0, 0, -1 / dist, 0);
      return persp.premultiply(userUnits);
    };
    const blend = new THREE.Matrix4();
    // G.box: FRONT with its scale and centre moved so that the bounds of the assembled model's box corners, through
    // that pose, land on the box (worked out once per box)
    const ends = [], q = new THREE.Vector4();
    for (const s of model.prims) if (s.kind === 'box') for (const x of [s.min[0], s.max[0]]) for (const y of [s.min[1], s.max[1]]) for (const z of [s.min[2], s.max[2]]) ends.push([x, y, -z]);
    let landed = null;
    const front = box => {
      if (!box) return FRONT;
      if (landed && landed.key === box.join()) return landed.pose;
      const m = perspective({ ...FRONT, lens: FRONT.dist, cx: 0, cy: 0 }), lo = [Infinity, Infinity], hi = [-Infinity, -Infinity]; // scale 1 about (0, 0)
      for (const [x, y, z] of ends) {
        q.set(x, y, z, 1).applyMatrix4(m);
        [q.x / q.w, q.y / q.w].forEach((v, i) => { lo[i] = Math.min(lo[i], v); hi[i] = Math.max(hi[i], v); });
      }
      const [x0, y0, x1, y1] = box, k = Math.sqrt((x1 - x0) / (hi[0] - lo[0]) * (y1 - y0) / (hi[1] - lo[1]));
      landed = { key: box.join(), pose: { ...FRONT, lens: FRONT.dist * k, cx: (x0 + x1 - k * (lo[0] + hi[0])) / 2, cy: (y0 + y1 - k * (lo[1] + hi[1])) / 2 } };
      return landed.pose;
    };
    let lifted = 0; // how far the camera has left the parity projection (0-1)
    const aim = (cam, box) => {
      lifted = Math.min(1, cam * 3);
      const pose = cam <= 1 / 3 ? LIFT : cam <= 2 / 3 ? mix(LIFT, ORBIT, cam * 3 - 1) : mix(ORBIT, front(box), cam * 3 - 2);
      const p = perspective(pose).elements, o = oblique.elements;
      for (let i = 0; i < 16; i++) blend.elements[i] = o[i] + (p[i] - o[i]) * lifted;
      camera.projectionMatrix.multiplyMatrices(toNdc, blend);
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    };
    let size = [0, 0];
    const layout = () => {
      const f = frame.getBoundingClientRect(), c = svg.getScreenCTM();
      if (!c || !f.width || !f.height) return;
      if (f.width !== size[0] || f.height !== size[1]) {
        size = [f.width, f.height];
        renderer.setSize(f.width, f.height, false);
      }
      const sx = 2 / f.width, sy = 2 / f.height;
      toNdc.set(c.a * sx, 0, 0, (c.e - f.left) * sx - 1,
        0, -c.d * sy, 0, 1 - (c.f - f.top) * sy,
        0, 0, 1 / DEPTH, 0,
        0, 0, 0, 1);
      fromNdc.copy(toNdc).invert();
    };
    layout();
    aim(0);

    // where every ray of the projection meets: the null vector of its x, y and w rows (w = 0 is a direction, as for
    // the oblique); a cylinder's silhouette lines lie where its side turns from there
    const eye = () => {
      const e = camera.projectionMatrix.elements, row = k => [e[k], e[4 + k], e[8 + k], e[12 + k]], [a, b, c] = [row(0), row(1), row(3)];
      const det = (i, j, k) => a[i] * (b[j] * c[k] - b[k] * c[j]) - a[j] * (b[i] * c[k] - b[k] * c[i]) + a[k] * (b[i] * c[j] - b[j] * c[i]);
      return [det(1, 2, 3), -det(0, 2, 3), det(0, 1, 3), -det(0, 1, 2)];
    };
    const write = (array, at, a, b) => array.set([a[0], a[1], -a[2], b[0], b[1], -b[2]], at * 6);
    const sils = C => {
      for (const s of sets) {
        if (!s.p.cyls.length) continue;
        const data = s.edges.attributes.instanceStart.data, o = s.holder.position;
        s.p.cyls.forEach((c, k) => {
          const ax = 'xyz'.indexOf(c.axis), [u, w] = [0, 1, 2].filter(i => i !== ax);
          const X = [c.mid[0] + o.x, c.mid[1] + o.y, -c.mid[2] + o.z];
          const V = [C[0] - C[3] * X[0], C[1] - C[3] * X[1], -(C[2] - C[3] * X[2])]; // towards the eye, in model axes
          const t = Math.atan2(-V[u], V[w]);
          write(data.array, s.p.silAt + 2 * k, rim(c, t, c.a0), rim(c, t, c.a1));
          write(data.array, s.p.silAt + 2 * k + 1, rim(c, t + Math.PI, c.a0), rim(c, t + Math.PI, c.a1));
        });
        data.clearUpdateRanges();
        data.addUpdateRange(s.p.silAt * 6, s.p.cyls.length * 12);
        data.needsUpdate = true;
      }
    };
    const slots = (s, angle) => {
      const data = s.slot.geometry.attributes.instanceStart.data;
      s.p.discs.forEach((c, k) => {
        const r = 0.7 * c.r, dx = r * Math.cos(angle), dz = r * Math.sin(angle);
        write(data.array, k, [c.centre[0] - dx, c.a1, c.centre[2] - dz], [c.centre[0] + dx, c.a1, c.centre[2] + dz]);
      });
      data.needsUpdate = true;
    };

    let last = { calls: 0, triangles: 0 }, disposed = false;
    const clamp = v => Math.min(1, Math.max(0, v));
    const render = (G, timed) => {
      const t0 = performance.now();
      layout();
      aim(G.cam, G.box);
      const ghost = GHOST * lifted * (1 - G.solid);
      flights.forEach((f, i) => f.forEach(([s, e, name]) => {
        if (!s) return;
        const left = G.part?.[name] ?? G.left[i], solid = 1 - left, drawn = clamp((G.draw - s.start) / DRAW_LEN);
        s.holder.position.set(e[0] * left, e[1] * left, -e[2] * left);
        if (s.swing) s.swing.rotation.y = s.sense * SWING * G.hinge;
        s.solidMat.opacity = solid;
        for (const m of s.edgeMats) m.opacity = 1 - (1 - FINISHED) * solid;
        for (const m of s.ghostMats) m.opacity = ghost;
        for (const o of s.final) o.visible = drawn >= 1;
        for (const o of s.ghosts) o.visible = drawn >= 1 && ghost > 0;
        for (const o of s.drawIn) { o.visible = drawn > 0 && drawn < 1; o.material.dashSize = drawn; }
        if (s.slot) {
          s.slot.visible = drawn >= 1 && lifted > 0;
          s.slotMat.opacity = lifted * (1 - (1 - FINISHED) * solid);
          slots(s, Math.PI / 4 + Math.PI * (1 - G.left[camsFlight]));
        }
      }));
      sils(eye());
      dims.visible = G.dims > 0;
      dimMat.dashSize = G.dims;
      renderer.render(scene, camera);
      last = { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles };
      return timed ? finished(t0) : undefined;
    };
    // the GPU's own time: a fence after the frame, polled (its status only changes between tasks) until it signals
    const finished = t0 => new Promise(resolve => {
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) return; // never resolves: a disposed view's frames no longer count
        if (gl.getSyncParameter(sync, gl.SYNC_STATUS) !== gl.SIGNALED) { setTimeout(poll, 0); return; }
        gl.deleteSync(sync);
        resolve(performance.now() - t0);
      };
      setTimeout(poll, 0);
    });
    const v = new THREE.Vector3();
    const project = ([x, y, z]) => {
      v.set(x, y, -z).project(camera).applyMatrix4(fromNdc);
      return [v.x, v.y];
    };
    const dispose = () => {
      disposed = true;
      geos.forEach(g => g.dispose());
      mats.forEach(m => m.dispose());
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    };
    renderer.compile(scene, camera); // every program now, not mid-scroll when a set first shows
    return { canvas, render, project, stats: () => ({ ...last }), setPixelRatio: r => renderer.setPixelRatio(r), dispose };
  }
})();
