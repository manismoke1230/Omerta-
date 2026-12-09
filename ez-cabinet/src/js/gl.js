/* The assembly section's 3D sideboard (spec B5): an optional three.js view of ASSEMBLY_MODEL drawn through the SVG
 * drawing's own projection, so it starts identical to the drawing it stands in for. The page decides whether to use
 * it (want3D), swaps it in over the SVG's parts and drives it from the assembly timeline; the SVG stays as the fallback.
 *
 *   window.ezAssemblyGL({ frame, model, proj }) -> Promise<{ canvas, render(G), project([x, y, z]), stats(), dispose() }>
 *
 * frame  the .assembly__frame the canvas will cover; its SVG lays out the user units (viewBox, xMidYMid slice).
 * model  ASSEMBLY_MODEL: inches, with z running into the drawing (the scene flips it, as three.js is right-handed).
 * proj   ASSEMBLY_PROJ: its column-major matrix takes (x, y, -z, 1) to SVG user units, with z as the depth row.
 * G      { draw, left: [per flight], solid, cam, dims, hinge }, each 0-1; left 1 is a flight still exploded.
 * project takes a model point (inches, before the z flip, explode offset included) to SVG user units.
 * The promise rejects when three cannot be imported or no WebGL2 context is to be had. The canvas is not inserted:
 * the page places it.
 */
(() => {
  'use strict';
  const THREE_URL = 'https://cdn.jsdelivr.net/npm/three@0.187.0';
  const BRASS = 0xc9a24d;                       // --brass
  const LINE_PX = { e: 1.5, d: 1.1, h: 0.9 };   // CSS px: edges, door arches and drilled holes, in the SVG's ratios
  const DEPTH = 100;                            // inches either side of z = 0 that fit the depth range
  const ROUND = 20;                             // segments in a cylinder's rim (the drawing's prisms have 10 to 18)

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
    const renderer = new THREE.WebGLRenderer({ canvas, context });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.setClearColor(0x000000, 0);

    /* ---- the model, per part: its solids (for depth only, so edges behind them are hidden as in the drawing) and
     * its line segments by class (e edges of every solid, d arches, h holes) in world space (z flipped) */
    const parts = new Map();
    const partOf = name => {
      if (!parts.has(name)) parts.set(name, { solids: [], lines: { e: [], d: [], h: [] } });
      return parts.get(name);
    };
    const seg = (list, a, b) => list.push(a[0], a[1], -a[2], b[0], b[1], -b[2]);
    const polyline = (list, pts) => { for (let i = 1; i < pts.length; i++) seg(list, pts[i - 1], pts[i]); };

    // the view direction, the one along which nothing moves on screen: the cross product of the projection's x and y
    // rows, taken in model axes (z's column negated). A cylinder's two silhouette lines lie where it grazes the side.
    const m = proj.matrix, rx = [m[0], m[4], -m[8]], ry = [m[1], m[5], -m[9]];
    const look = [rx[1] * ry[2] - rx[2] * ry[1], rx[2] * ry[0] - rx[0] * ry[2], rx[0] * ry[1] - rx[1] * ry[0]];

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
    };
    const cyl = (p, { axis, centre, r, a0, a1 }) => {
      const ax = 'xyz'.indexOf(axis), [u, w] = [0, 1, 2].filter(i => i !== ax);
      const at = (t, a) => { const q = centre.slice(); q[u] += r * Math.cos(t); q[w] += r * Math.sin(t); q[ax] = a; return q; };
      const g = new THREE.CylinderGeometry(r, r, a1 - a0, ROUND); // stands on y: turn it onto its axis
      if (axis === 'x') g.rotateZ(Math.PI / 2);
      else if (axis === 'z') g.rotateX(Math.PI / 2);
      const mid = centre.slice();
      mid[ax] = (a0 + a1) / 2;
      g.translate(mid[0], mid[1], -mid[2]);
      p.solids.push(g);
      for (let i = 0; i < ROUND; i++) {
        const t0 = 2 * Math.PI * i / ROUND, t1 = 2 * Math.PI * (i + 1) / ROUND;
        seg(p.lines.e, at(t0, a0), at(t1, a0));
        seg(p.lines.e, at(t0, a1), at(t1, a1));
      }
      const t = Math.atan2(-look[u], look[w]);
      if (look[u] || look[w]) for (const s of [t, t + Math.PI]) seg(p.lines.e, at(s, a0), at(s, a1));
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
      const list = partOf(l.part).lines[l.cls];
      if (l.kind === 'arch') polyline(list, arch(l).map(lift(l.plane, l.value)));
      else if (l.kind === 'circle') for (const c of l.c) polyline(list, circle(c, l.r, l.n).map(lift(l.plane, l.value)));
      // 'poly' lines are the exploded state's visible subset of the solids' edges, in pen order, for a draw-in
    }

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
    const scene = new THREE.Scene();
    const depthOnly = new THREE.MeshBasicMaterial({ colorWrite: false, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
    const lineMats = [];
    for (const p of parts.values()) {
      p.group = new THREE.Group();
      const solid = new THREE.Mesh(merge(p.solids), depthOnly);
      solid.frustumCulled = false;
      p.group.add(solid);
      for (const [cls, list] of Object.entries(p.lines)) {
        if (!list.length) continue;
        const mat = new LineMaterial({ color: BRASS, linewidth: LINE_PX[cls], transparent: true });
        const line = new LineSegments2(new LineSegmentsGeometry().setPositions(list), mat);
        line.renderOrder = 1; // after the depth of every solid is in
        line.frustumCulled = false;
        p.group.add(line);
        lineMats.push(mat);
      }
      scene.add(p.group);
    }

    /* ---- the parity camera: world -> SVG user units is ASSEMBLY_PROJ; user units -> frame px is the SVG's own screen
     * matrix (viewBox, slice crop and scale as laid out); frame px -> NDC is the canvas covering the frame */
    const svg = frame.querySelector('svg');
    const camera = new THREE.Camera();
    const view = new THREE.Matrix4().fromArray(m), toNdc = new THREE.Matrix4(), fromNdc = new THREE.Matrix4();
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
      camera.projectionMatrix.multiplyMatrices(toNdc, view);
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    };
    layout();

    const flights = model.flights.map(f => f.map(name => [parts.get(name), model.explode[name] || [0, 0, 0]]));
    let last = { calls: 0, triangles: 0 };
    const render = G => {
      layout();
      flights.forEach((f, i) => f.forEach(([p, e]) => p && p.group.position.set(e[0] * G.left[i], e[1] * G.left[i], -e[2] * G.left[i])));
      for (const mat of lineMats) mat.opacity = G.draw;
      renderer.render(scene, camera);
      last = { calls: renderer.info.render.calls, triangles: renderer.info.render.triangles };
    };
    const v = new THREE.Vector3();
    const project = ([x, y, z]) => {
      v.set(x, y, -z).project(camera).applyMatrix4(fromNdc);
      return [v.x, v.y];
    };
    const dispose = () => {
      scene.traverse(o => { if (o.geometry) o.geometry.dispose(); });
      [depthOnly, ...lineMats].forEach(mat => mat.dispose());
      renderer.dispose();
      canvas.remove();
    };
    return { canvas, render, project, stats: () => ({ ...last }), dispose };
  };
})();
