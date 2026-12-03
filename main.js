(() => {
  'use strict';

  /* ------------------------------------------------------------------ *
   * Settings
   * ------------------------------------------------------------------ */

  // Midnight at the start of 13 December 2026, in the viewer's own time zone.
  // (Months are 0-based: 11 = December.)
  const TARGET = new Date(2026, 11, 13, 0, 0, 0);

  const TAU = Math.PI * 2;
  const GOLDEN = Math.PI * (3 - Math.sqrt(5));

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const smallScreen = Math.min(window.innerWidth, window.innerHeight) < 620;

  // Fewer, larger numbers on phones so each one still reads as a digit.
  const DENSITY = smallScreen ? 0.6 : 1;
  const SIZE_BOOST = smallScreen ? 1.3 : 1;
  const SPACING = 0.046 / Math.sqrt(DENSITY);

  const ROTATION_SPEED = reduceMotion ? 0.05 : 0.3; // radians per second
  const SPIN_SCALE = reduceMotion ? 0.2 : 1;
  const TILT = 0.45;
  const CAMERA_DISTANCE = 5;
  const FLIP_MS = 580;

  /* ------------------------------------------------------------------ *
   * Small helpers
   * ------------------------------------------------------------------ */

  function mulberry32(seed) {
    let a = seed;
    return () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const rand = mulberry32(13122026);
  const rr = (a, b) => a + (b - a) * rand();
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const smooth = (t) => {
    const c = clamp(t);
    return c * c * (3 - 2 * c);
  };
  const easeOutCubic = (t) => 1 - Math.pow(1 - clamp(t), 3);
  const easeInOutCubic = (t) => {
    const c = clamp(t);
    return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
  };

  // Every number spins about its own upright axis, like a two-sided sign:
  // its width swings through cos(angle) and it reads correctly from both faces.
  const spinScaleX = (angle) => Math.max(0.12, Math.abs(Math.cos(angle)));

  const cross = (a, b) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
  const norm = (a) => {
    const l = Math.hypot(a[0], a[1], a[2]) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
  };
  // Direction from a polar angle (0 = straight up) and an azimuth around the Y axis.
  const sph = (polar, az) => [
    Math.sin(polar) * Math.cos(az),
    Math.cos(polar),
    Math.sin(polar) * Math.sin(az),
  ];
  const along = (p, d, k) => [p[0] + d[0] * k, p[1] + d[1] * k, p[2] + d[2] * k];

  /* ------------------------------------------------------------------ *
   * Palette + glyph atlas
   *
   * Every particle on the page is one of these sprites: a digit 0-9 in
   * one of the palette colours, pre-rendered once with a soft glow.
   * ------------------------------------------------------------------ */

  const RAMPS = {
    crimson: ['#6a0f2b', '#d0224b', '#ff7d95'],
    pink: ['#a52a58', '#f0648f', '#ffc3d2'],
    blush: ['#d97a92', '#ffb9c6', '#fff1ea'],
    peach: ['#c9593a', '#ff9a6b', '#ffe0bd'],
    lilac: ['#5a3fa0', '#9b7be0', '#e4d3ff'],
    gold: ['#b9791a', '#f3bf4a', '#fff0b8'],
    green: ['#1b4f33', '#3f9a5c', '#a8e6a1'],
    white: ['#a9b6c9', '#e6ecf5', '#ffffff'],
    paper: ['#6b4a47', '#c9a190', '#ffeede'],
  };
  const RAMP_NAMES = Object.keys(RAMPS);
  const STEPS = 7;
  const ATLAS_CELL = 64;

  function hexToRgb(hex) {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function rampColor(name, t) {
    const stops = RAMPS[name].map(hexToRgb);
    const x = clamp(t) * (stops.length - 1);
    const i = Math.min(stops.length - 2, Math.floor(x));
    const f = x - i;
    const c = stops[i].map((v, k) => Math.round(lerp(v, stops[i + 1][k], f)));
    return `rgb(${c[0]},${c[1]},${c[2]})`;
  }

  function rowFor(ramp, shade) {
    return RAMP_NAMES.indexOf(ramp) * STEPS + Math.round(clamp(shade) * (STEPS - 1));
  }

  function buildAtlas(fontFamily) {
    const cell = ATLAS_CELL;
    const canvas = document.createElement('canvas');
    canvas.width = cell * 10;
    canvas.height = cell * RAMP_NAMES.length * STEPS;
    const g = canvas.getContext('2d');
    g.textAlign = 'center';
    g.textBaseline = 'alphabetic';
    g.font = `700 ${Math.round(cell * 0.6)}px ${fontFamily}`;
    const ascent = g.measureText('0').actualBoundingBoxAscent || cell * 0.44;

    RAMP_NAMES.forEach((name, r) => {
      for (let s = 0; s < STEPS; s++) {
        const color = rampColor(name, s / (STEPS - 1));
        const y = (r * STEPS + s) * cell + cell / 2 + ascent / 2;
        g.fillStyle = color;
        for (let d = 0; d < 10; d++) {
          const x = d * cell + cell / 2;
          g.shadowColor = color;
          g.shadowBlur = cell * 0.1;
          g.fillText(String(d), x, y);
          g.shadowBlur = 0;
          g.fillText(String(d), x, y);
        }
      }
    });
    return canvas;
  }

  /* ------------------------------------------------------------------ *
   * The bouquet: a cloud of digit particles with 3D home positions
   * ------------------------------------------------------------------ */

  const particles = [];
  const BIND = [0, -0.6, 0]; // where the ribbon ties the stems together

  function addParticle(pos, origin, opt) {
    particles.push({
      x: pos[0],
      y: pos[1],
      z: pos[2],
      ox: origin[0],
      oy: origin[1],
      oz: origin[2],
      // Ring destinations filled after the bouquet is built.
      tx: pos[0],
      ty: pos[1],
      tz: pos[2],
      size: opt.size * SIZE_BOOST * rr(0.86, 1.14),
      row: rowFor(opt.ramp, opt.shade),
      digit: (rand() * 10) | 0,
      rot: rr(-0.7, 0.7),
      rotV: rr(0.5, 1.3),
      flip: rr(0, TAU),
      flipV: rr(1.1, 3) * (rand() < 0.5 ? -1 : 1),
      delay: opt.delay || 0,
      alpha: opt.alpha === undefined ? 1 : opt.alpha,
      breath: opt.breath || 0,
      phase: opt.phase || 0,
      free: false,
      loose: !!opt.loose,
      role: opt.role || 'flower',
      lod: rand(),
    });
  }

  // Each flower kind emits points in the flower's own frame:
  // (a, b) across the face, h along the direction the flower looks.
  const FLOWERS = {
    // Concentric, overlapping petal arcs: tight and tall in the middle, open at the rim.
    rose(put, R, ramp) {
      const layers = 6;
      for (let k = 0; k < layers; k++) {
        const q = k / (layers - 1);
        const rk = R * (0.13 + 0.87 * q);
        const petals = 1 + Math.round(q * 3.4);
        const span = petals === 1 ? 5.2 : (TAU / petals) * 1.25;
        const rows = q > 0.3 ? 2 : 1;
        for (let p = 0; p < petals; p++) {
          const a0 = k * 2.4 + (p * TAU) / petals;
          for (let row = 0; row < rows; row++) {
            const rad0 = rk - row * SPACING * 0.9;
            if (rad0 <= 0) continue;
            const count = Math.max(3, Math.round((span * rad0) / SPACING));
            for (let j = 0; j < count; j++) {
              const s = (j + 0.5) / count;
              const theta = a0 + (s - 0.5) * span;
              const bulge = Math.sin(Math.PI * s);
              const rad = rad0 * (0.84 + 0.16 * bulge);
              const h = R * (0.42 * (1 - q * q) + 0.12 * q * bulge - 0.12) - row * R * 0.05;
              const shade = 0.16 + 0.45 * q + 0.34 * bulge - row * 0.24 + rr(-0.06, 0.06);
              put(Math.cos(theta) * rad, Math.sin(theta) * rad, h, shade, ramp, q);
            }
          }
        }
      }
    },

    // A full, ruffled dome laid out on a sunflower spiral.
    peony(put, R, ramp) {
      const n = Math.round((1.55 * Math.PI * R * R) / (SPACING * SPACING));
      for (let i = 0; i < n; i++) {
        const f = (i + 0.5) / n;
        const theta = i * GOLDEN;
        const r = R * Math.sqrt(f) * (1 + 0.07 * Math.sin(theta * 5 + f * 8));
        const h = R * (0.6 * Math.sqrt(1 - 0.92 * f) - 0.2);
        const ring = Math.floor(f * 5) % 2;
        const shade = 0.12 + 0.7 * f + (ring ? 0.12 : -0.05) + rr(-0.07, 0.07);
        put(Math.cos(theta) * r, Math.sin(theta) * r, h, shade, ramp, f);
      }
    },

    // Thirteen slim petals around a golden eye.
    daisy(put, R, ramp) {
      const petals = 13;
      const inner = R * 0.26;
      const steps = Math.max(4, Math.round(((R - inner) / SPACING) * 1.15));
      for (let p = 0; p < petals; p++) {
        const theta = (p / petals) * TAU;
        const ct = Math.cos(theta);
        const st = Math.sin(theta);
        for (let i = 0; i < steps; i++) {
          const t = (i + 0.5) / steps;
          const r = inner + (R - inner) * t;
          const w = R * 0.11 * Math.pow(Math.sin(Math.PI * (0.12 + 0.8 * t)), 0.6);
          const lateral = w > SPACING * 0.45 ? [-0.55, 0.55] : [0];
          for (const s of lateral) {
            put(ct * r - st * s * w, st * r + ct * s * w, R * (0.02 + 0.2 * t * t), 0.5 + 0.5 * t, ramp, 0.3 + 0.7 * t);
          }
        }
      }
      const eye = Math.round(18 * DENSITY + 8);
      for (let i = 0; i < eye; i++) {
        const f = (i + 0.5) / eye;
        const theta = i * GOLDEN;
        const r = inner * 0.95 * Math.sqrt(f);
        put(Math.cos(theta) * r, Math.sin(theta) * r, R * (0.1 + 0.1 * (1 - f)), rr(0.3, 0.95), 'gold', 0, 0.85);
      }
    },

    // A closed cup of three petals with pointed tips.
    tulip(put, R, ramp) {
      const rings = Math.max(6, Math.round(((1.5 * R) / SPACING) * 0.95));
      for (let ti = 0; ti < rings; ti++) {
        const t = ti / (rings - 1);
        const rho = R * 0.66 * Math.pow(Math.sin(Math.PI * (0.1 + 0.68 * t)), 0.75);
        const h0 = R * (-0.3 + 1.55 * t);
        const count = Math.max(3, Math.round((TAU * rho) / SPACING));
        for (let j = 0; j < count; j++) {
          const theta = (j / count) * TAU + ti * 0.5;
          const lift = t > 0.55 ? (R * 0.2 * Math.cos(3 * theta) * (t - 0.55)) / 0.45 : 0;
          put(Math.cos(theta) * rho, Math.sin(theta) * rho, h0 + lift, 0.15 + 0.75 * t + rr(-0.06, 0.06), ramp, t);
        }
      }
    },

    // A hydrangea-like ball of tiny florets.
    cluster(put, R, ramp) {
      const n = Math.round((1.75 * Math.PI * R * R) / (SPACING * SPACING));
      for (let i = 0; i < n; i++) {
        const yy = 1 - ((i + 0.5) / n) * 1.35;
        const rad = Math.sqrt(Math.max(0, 1 - yy * yy));
        const theta = i * GOLDEN;
        const rho = R * rr(0.82, 1);
        const shade = 0.25 + 0.5 * (yy * 0.5 + 0.5) + rr(-0.2, 0.25);
        put(Math.cos(theta) * rad * rho, Math.sin(theta) * rad * rho, (yy * 0.75 + 0.05) * rho, shade, ramp, 1 - yy, 0.92);
      }
    },
  };

  function addFlower(head, order) {
    const dir = sph(head.polar, head.az);
    const c = along(BIND, dir, head.len);
    const n = norm([dir[0], dir[1] + 0.55, dir[2]]);
    const up = Math.abs(n[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0];
    const u = norm(cross(up, n));
    const v = cross(n, u);
    const phase = rr(0, TAU);

    FLOWERS[head.kind](
      (a, b, h, shade, ramp, frac, sizeMul = 1) => {
        addParticle(
          [
            c[0] + u[0] * a + v[0] * b + n[0] * h,
            c[1] + u[1] * a + v[1] * b + n[1] * h,
            c[2] + u[2] * a + v[2] * b + n[2] * h,
          ],
          c,
          {
            size: 0.09 * sizeMul,
            ramp,
            shade,
            delay: 1.15 + order * 0.07 + frac * 0.7,
            breath: 0.035,
            phase,
            role: 'flower',
          }
        );
      },
      head.R,
      head.ramp
    );

    addStem(c, dir, head.az);
  }

  function addStem(headCenter, n, az) {
    const start = [BIND[0] + Math.cos(az) * 0.045, BIND[1], BIND[2] + Math.sin(az) * 0.045];
    const end = along(headCenter, n, -0.03);
    const dist = Math.hypot(end[0] - start[0], end[1] - start[1], end[2] - start[2]);
    const ctrl = [start[0], start[1] + dist * 0.55, start[2]];
    const foot = [
      Math.cos(az + 1.3) * rr(0.03, 0.085),
      rr(-1.22, -1.14),
      Math.sin(az + 1.3) * rr(0.03, 0.085),
    ];
    const yMin = -1.22;
    const yRange = 1.8;

    // Above the ribbon: a gentle curve out to the flower head.
    const upper = Math.max(6, Math.round((dist / SPACING) * 0.6));
    for (let i = 1; i <= upper; i++) {
      const t = i / (upper + 1);
      const k = 1 - t;
      const pos = [
        k * k * start[0] + 2 * k * t * ctrl[0] + t * t * end[0],
        k * k * start[1] + 2 * k * t * ctrl[1] + t * t * end[1],
        k * k * start[2] + 2 * k * t * ctrl[2] + t * t * end[2],
      ];
      addParticle(pos, foot, {
        size: 0.068,
        ramp: 'green',
        shade: rr(0.15, 0.6),
        delay: ((pos[1] - yMin) / yRange) * 0.9,
        role: 'stem',
      });
    }

    // Below the ribbon: the handle, fanning out slightly.
    const lower = Math.max(6, Math.round((0.58 / SPACING) * 0.9));
    for (let i = 0; i <= lower; i++) {
      const t = i / lower;
      const pos = [lerp(start[0], foot[0], t), lerp(start[1], foot[1], t), lerp(start[2], foot[2], t)];
      addParticle(pos, foot, {
        size: 0.068,
        ramp: 'green',
        shade: rr(0.2, 0.7),
        delay: ((pos[1] - yMin) / yRange) * 0.9,
        role: 'stem',
      });
    }
  }

  function addLeaf(polar, az, length, width, droop) {
    const d = sph(polar, az);
    const lat = norm(cross(d, [0, 1, 0]));
    const nrm = cross(lat, d);
    const start = [BIND[0], BIND[1] + 0.1, BIND[2]];
    const steps = Math.max(8, Math.round((length * 0.62) / SPACING));
    for (let i = 0; i < steps; i++) {
      const f = (i + 0.5) / steps;
      const u = 0.38 + 0.62 * f;
      const mid = along(start, d, length * u);
      mid[1] -= droop * u * u;
      const w = width * Math.pow(Math.sin(Math.PI * Math.pow(f, 0.8)), 0.85);
      const m = Math.max(0, Math.round(w / SPACING));
      for (let k = -m; k <= m; k++) {
        const s = m ? k / m : 0;
        const fold = Math.abs(s) * w * 0.4;
        addParticle(
          [
            mid[0] + lat[0] * s * w + nrm[0] * fold,
            mid[1] + lat[1] * s * w + nrm[1] * fold,
            mid[2] + lat[2] * s * w + nrm[2] * fold,
          ],
          start,
          {
            size: 0.074,
            ramp: 'green',
            shade: 0.18 + 0.45 * u + (k === 0 ? 0.3 : 0) + rr(-0.06, 0.06),
            delay: 0.7 + u * 0.6,
            role: 'leaf',
          }
        );
      }
    }
  }

  // A cone of wrapping paper from the ribbon up to a wavy rim under the blooms.
  function addPaper() {
    const slant = 0.76;
    const rings = Math.max(8, Math.round(slant / (SPACING * 1.2)));
    for (let ri = 0; ri < rings; ri++) {
      const t = (ri + 0.5) / rings;
      const radius = 0.085 + 0.53 * Math.pow(t, 1.1);
      const count = Math.max(6, Math.round((TAU * radius) / (SPACING * 1.25)));
      for (let j = 0; j < count; j++) {
        const theta = ((j + (ri % 2) * 0.5) / count) * TAU;
        const r = radius + 0.035 * t * Math.sin(7 * theta);
        const y = BIND[1] - 0.03 + 0.56 * t + 0.06 * t * t * Math.sin(4 * theta + 1);
        addParticle([Math.cos(theta) * r, y, Math.sin(theta) * r], BIND, {
          size: 0.07,
          ramp: 'paper',
          shade: 0.38 + 0.42 * t + 0.2 * Math.sin(7 * theta) + rr(-0.06, 0.06),
          delay: 0.5 + t * 0.6,
          alpha: 0.9,
          role: 'paper',
        });
      }
    }
  }

  function addRibbon() {
    const opt = (shade) => ({
      size: 0.066,
      ramp: 'pink',
      shade: Math.max(0.45, shade),
      delay: 0.95 + rand() * 0.3,
      role: 'ribbon',
    });

    // The band around the stems.
    const perRing = Math.round(20 * Math.sqrt(DENSITY));
    for (let ring = -1; ring <= 1; ring++) {
      for (let i = 0; i < perRing; i++) {
        const a = (i / perRing) * TAU + ring * 0.16;
        addParticle([Math.cos(a) * 0.105, BIND[1] + ring * 0.042, Math.sin(a) * 0.105], BIND, opt(rr(0.35, 0.95)));
      }
    }

    // A bow: two loops of a figure-eight, plus two tails.
    const az = 0.5;
    const radial = [Math.cos(az), 0, Math.sin(az)];
    const tangent = [-Math.sin(az), 0, Math.cos(az)];
    const knot = along(BIND, radial, 0.12);
    const loopPoints = Math.round(46 * Math.sqrt(DENSITY));
    for (let i = 0; i < loopPoints; i++) {
      const t = (i / loopPoints) * TAU;
      const denom = 1 + Math.sin(t) * Math.sin(t);
      const a = (0.25 * Math.cos(t)) / denom;
      const b = (0.3 * Math.sin(t) * Math.cos(t)) / denom;
      const out = 0.035 * Math.abs(Math.cos(t));
      addParticle(
        [
          knot[0] + tangent[0] * a + radial[0] * out,
          knot[1] + b + 0.015,
          knot[2] + tangent[2] * a + radial[2] * out,
        ],
        knot,
        opt(0.45 + 0.5 * Math.abs(Math.cos(t)))
      );
    }
    const tailPoints = Math.round(11 * Math.sqrt(DENSITY));
    for (const side of [-1, 1]) {
      for (let i = 0; i < tailPoints; i++) {
        const t = (i + 1) / tailPoints;
        const a = side * (0.03 + 0.13 * t);
        const out = 0.02 + 0.025 * Math.sin(t * 5);
        addParticle(
          [
            knot[0] + tangent[0] * a + radial[0] * out,
            knot[1] - 0.03 - 0.34 * t,
            knot[2] + tangent[2] * a + radial[2] * out,
          ],
          knot,
          opt(0.85 - 0.5 * t)
        );
      }
    }
  }

  // Sprigs of tiny white numbers tucked between and just above the blooms.
  function addBabysBreath() {
    const sprigs = Math.round(30 * DENSITY);
    for (let i = 0; i < sprigs; i++) {
      const polar = rr(0.15, 0.92);
      const d = sph(polar, rr(0, TAU));
      const tip = along(BIND, d, lerp(1.26, 1.08, polar / 0.92) + rr(0, 0.08));
      const delay = 2.3 + rand() * 0.7;
      for (let k = 0; k < 5; k++) {
        addParticle([tip[0] + rr(-0.05, 0.05), tip[1] + rr(-0.05, 0.05), tip[2] + rr(-0.05, 0.05)], tip, {
          size: 0.05,
          ramp: 'white',
          shade: rr(0.5, 1),
          delay,
          alpha: 0.9,
          loose: true,
          role: 'sprig',
        });
      }
    }
  }

  // Loose numbers drifting down around the bouquet like fallen petals.
  function addDrift() {
    const count = Math.round(54 * DENSITY);
    for (let i = 0; i < count; i++) {
      const a = rr(0, TAU);
      const r = rr(1.15, 2.1);
      particles.push({
        x: Math.cos(a) * r,
        y: 0,
        z: Math.sin(a) * r,
        ox: 0,
        oy: 0,
        oz: 0,
        tx: Math.cos(a) * r,
        ty: 0,
        tz: Math.sin(a) * r,
        size: rr(0.05, 0.085) * SIZE_BOOST,
        row: rowFor(rand() < 0.5 ? 'pink' : 'blush', rr(0.4, 1)),
        digit: (rand() * 10) | 0,
        rot: rr(-1.2, 1.2),
        rotV: rr(0.4, 1.1),
        flip: rr(0, TAU),
        flipV: rr(0.8, 2.2),
        delay: 0,
        alpha: rr(0.25, 0.55),
        breath: 0,
        phase: rr(0, 3),
        speed: rr(0.04, 0.11),
        free: true,
        loose: false,
        role: 'drift',
        lod: rand(),
      });
    }
  }

  function buildBouquet() {
    const heads = [{ polar: 0.06, az: 0.4, len: 1.1, R: 0.27, kind: 'rose', ramp: 'crimson' }];

    const inner = [
      ['peony', 'blush'],
      ['rose', 'pink'],
      ['cluster', 'lilac'],
      ['rose', 'peach'],
      ['daisy', 'white'],
    ];
    inner.forEach(([kind, ramp], i) => {
      heads.push({
        polar: 0.42 + rr(-0.025, 0.025),
        az: (i / inner.length) * TAU + 0.35 + rr(-0.06, 0.06),
        len: 0.98 + rr(-0.02, 0.03),
        R: kind === 'daisy' ? 0.26 : rr(0.225, 0.245),
        kind,
        ramp,
      });
    });

    const outer = [
      ['tulip', 'pink'],
      ['rose', 'crimson'],
      ['daisy', 'white'],
      ['peony', 'peach'],
      ['tulip', 'lilac'],
      ['rose', 'pink'],
      ['cluster', 'lilac'],
      ['peony', 'blush'],
    ];
    outer.forEach(([kind, ramp], i) => {
      heads.push({
        polar: 0.73 + rr(-0.03, 0.03),
        az: (i / outer.length) * TAU + rr(-0.05, 0.05),
        len: 0.93 + rr(-0.02, 0.03),
        R: kind === 'daisy' ? 0.23 : rr(0.195, 0.215),
        kind,
        ramp,
      });
    });

    heads.forEach((head, i) => addFlower(head, i));

    for (let i = 0; i < 8; i++) {
      addLeaf(0.9 + rr(-0.04, 0.04), ((i + 0.5) / 8) * TAU + rr(-0.08, 0.08), rr(0.98, 1.08), 0.11, rr(0.04, 0.12));
    }
    for (let i = 0; i < 5; i++) {
      addLeaf(0.58 + rr(-0.04, 0.04), ((i + 0.5) / 5) * TAU + 0.35, rr(1.02, 1.1), 0.085, 0.02);
    }

    addPaper();
    addRibbon();
    addBabysBreath();
    addDrift();
  }

  // Map every particle to a point on a ring band, or into a flower diamond on top.
  function assignRingTargets() {
    const band = [];
    const gem = [];
    for (const p of particles) {
      if (p.role === 'flower' || p.role === 'sprig') gem.push(p);
      else band.push(p);
    }

    // Shuffle so neighbouring bouquet particles do not clump on the ring.
    const scramble = mulberry32(413);
    for (let i = band.length - 1; i > 0; i--) {
      const j = (scramble() * (i + 1)) | 0;
      [band[i], band[j]] = [band[j], band[i]];
    }
    for (let i = gem.length - 1; i > 0; i--) {
      const j = (scramble() * (i + 1)) | 0;
      [gem[i], gem[j]] = [gem[j], gem[i]];
    }

    // Band: a torus standing in the XY plane, facing the camera.
    const R = 0.92;
    const tube = 0.13;
    for (let i = 0; i < band.length; i++) {
      const p = band[i];
      const u = (i + 0.5) / band.length;
      const theta = u * TAU;
      const phi = i * GOLDEN;
      const tr = tube * (0.55 + 0.45 * ((scramble() + scramble()) * 0.5));
      const cx = Math.cos(theta) * R;
      const cy = Math.sin(theta) * R;
      p.tx = cx + Math.cos(theta) * Math.cos(phi) * tr;
      p.ty = cy + Math.sin(theta) * Math.cos(phi) * tr;
      p.tz = Math.sin(phi) * tr;
      p.breath = 0.012;
      if (p.free) {
        p.free = false;
        p.ox = p.x;
        p.oy = p.y;
        p.oz = p.z;
        p.alpha = Math.max(p.alpha, 0.55);
      }
    }

    // Diamond: a faceted brilliant sitting on the crest of the band.
    // Built from the flower particles so the gem is literally flowers.
    const tip = [0, R + 0.02, 0];
    const tableY = tip[1] + 0.48;
    const girdleY = tip[1] + 0.2;
    const culetY = tip[1] - 0.04;
    const tableR = 0.09;
    const girdleR = 0.3;
    const facets = 8;

    for (let i = 0; i < gem.length; i++) {
      const p = gem[i];
      const u = (i + 0.5) / gem.length;
      let pos;

      if (u < 0.22) {
        // Table: flat top face.
        const f = u / 0.22;
        const a = i * GOLDEN;
        const r = tableR * Math.sqrt(f);
        pos = [Math.cos(a) * r, tableY + rr(-0.01, 0.01), Math.sin(a) * r * 0.55];
      } else if (u < 0.55) {
        // Crown facets: table down to the girdle.
        const f = (u - 0.22) / 0.33;
        const face = i % facets;
        const a0 = (face / facets) * TAU;
        const a1 = ((face + 1) / facets) * TAU;
        const a = lerp(a0, a1, (scramble() * 0.7 + 0.15));
        const r = lerp(tableR, girdleR, f);
        const y = lerp(tableY, girdleY, f);
        pos = [Math.cos(a) * r, y, Math.sin(a) * r * 0.55];
      } else if (u < 0.88) {
        // Pavilion: girdle down toward the culet, nestled into the band.
        const f = (u - 0.55) / 0.33;
        const face = i % facets;
        const a0 = (face / facets) * TAU + TAU / (facets * 2);
        const a1 = ((face + 1) / facets) * TAU + TAU / (facets * 2);
        const a = lerp(a0, a1, (scramble() * 0.7 + 0.15));
        const r = girdleR * (1 - f) * (1 - f * 0.15);
        const y = lerp(girdleY, culetY, f);
        pos = [Math.cos(a) * r, y, Math.sin(a) * r * 0.55];
      } else {
        // Prongs: short arcs of flower-numbers gripping the girdle.
        const f = (u - 0.88) / 0.12;
        const prong = i % 4;
        const a = (prong / 4) * TAU + Math.PI / 4;
        const lift = girdleY + 0.02 + f * 0.1;
        const r = girdleR * (0.92 + 0.08 * Math.sin(f * Math.PI));
        pos = [Math.cos(a) * r, lift, Math.sin(a) * r * 0.55];
      }

      p.tx = pos[0] + rr(-0.008, 0.008);
      p.ty = pos[1] + rr(-0.008, 0.008);
      p.tz = pos[2] + rr(-0.008, 0.008);
      p.breath = 0.018;
      p.loose = false;
    }
  }

  /* ------------------------------------------------------------------ *
   * Bouquet rendering
   * ------------------------------------------------------------------ */

  const canvas = document.getElementById('bouquet');
  const ctx = canvas.getContext('2d');
  const stage = document.getElementById('stage');

  let atlas = null;
  let dpr = 1;
  let viewW = 0;
  let viewH = 0;
  let order = [];
  let depth = new Float32Array(0);
  let screenX = new Float32Array(0);
  let screenY = new Float32Array(0);
  let screenS = new Float32Array(0);
  let screenA = new Float32Array(0);

  // Extents of the bouquet as it turns, measured once after it is built.
  const bounds = { radius: 1, top: 1, bottom: -1 };

  function measureBouquet() {
    let radius = 0;
    let top = -Infinity;
    let bottom = Infinity;
    const cosT = Math.cos(TILT);
    const sinT = Math.sin(TILT);
    for (const p of particles) {
      // Stray sprigs are allowed to spill past the edge of the stage.
      if (p.free || p.loose) continue;
      const r = Math.hypot(p.x, p.z);
      radius = Math.max(radius, r);
      top = Math.max(top, p.y * cosT + r * sinT);
      bottom = Math.min(bottom, p.y * cosT - r * sinT);
    }
    bounds.radius = radius;
    bounds.top = top;
    bounds.bottom = bottom;
  }

  let rotation = -0.6;
  let rotationVel = ROTATION_SPEED;
  let dragging = false;
  let lastDragX = 0;
  let lastDragT = 0;
  let pointerMoved = 0;

  // 0 = bouquet, 1 = fully a ring. Bee clicks toggle between the two.
  let morph = 0;
  let morphFrom = 0;
  let morphTarget = 0;
  let morphing = false;
  let morphStart = 0;
  const MORPH_SECONDS = reduceMotion ? 0.01 : 2.8;
  let bouquetReforming = false;

  // Sheds a share of the particles if the device cannot keep up.
  let lodLimit = 1;
  let frameCount = 0;
  let frameTimeSum = 0;

  // Camera framing lerps from the bouquet bounds toward the ring bounds.
  const ringBounds = { radius: 1.2, top: 1.55, bottom: -1.05 };
  let viewUnit = 100;
  let viewCx = 0;
  let viewCy = 0;

  function resizeCanvas() {
    dpr = Math.min(window.devicePixelRatio || 1, smallScreen ? 3 : 2);
    viewW = window.innerWidth;
    viewH = window.innerHeight;
    canvas.width = Math.round(viewW * dpr);
    canvas.height = Math.round(viewH * dpr);
  }

  function drawBouquet(t, dt) {
    if (morphing) {
      const u = easeInOutCubic((t - morphStart) / MORPH_SECONDS);
      morph = lerp(morphFrom, morphTarget, u);
      if (u >= 1) {
        morph = morphTarget;
        morphing = false;
      }
    }

    const rect = stage.getBoundingClientRect();
    const top = lerp(bounds.top, ringBounds.top, morph);
    const bottom = lerp(bounds.bottom, ringBounds.bottom, morph);
    const radius = lerp(bounds.radius, ringBounds.radius, morph);
    const unit = Math.max(60, Math.min(rect.height / ((top - bottom) * 1.04), rect.width / (radius * 2 * 1.03)));
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2 + ((top + bottom) / 2) * unit;
    viewUnit = unit;
    viewCx = cx;
    viewCy = cy;

    if (!dragging) {
      const speed = ROTATION_SPEED * (morph > 0.2 ? 0.7 : 1);
      rotationVel += (speed - rotationVel) * Math.min(1, dt * 1.6);
      rotation += rotationVel * dt;
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // During the secret bee storm, only bees remain on the canvas.
    if (beeStormActive) return;

    // A warm halo behind the flowers / ring.
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const haloY = cy - unit * (0.25 - morph * 0.05);
    const halo = ctx.createRadialGradient(cx, haloY, 0, cx, haloY, unit * 1.5);
    halo.addColorStop(0, `rgba(255, 96, 140, ${0.2 + morph * 0.08})`);
    halo.addColorStop(0.5, 'rgba(180, 60, 120, 0.08)');
    halo.addColorStop(1, 'rgba(120, 40, 100, 0)');
    ctx.fillStyle = halo;
    ctx.fillRect(cx - unit * 1.5, haloY - unit * 1.5, unit * 3, unit * 3);

    const cosR = Math.cos(rotation);
    const sinR = Math.sin(rotation);
    const cosD = Math.cos(rotation * 0.35);
    const sinD = Math.sin(rotation * 0.35);
    const cosT = Math.cos(TILT);
    const sinT = Math.sin(TILT);
    const n = particles.length;
    const m = morph;

    for (let i = 0; i < n; i++) {
      const p = particles[i];
      let x;
      let y;
      let z;
      let alpha = p.alpha;
      let cr = cosR;
      let sr = sinR;

      if (p.knocked) {
        // Boss hit this number — it flies off, then drifts home when the fight ends.
        if (bouquetReforming) {
          p.reformT = (p.reformT || 0) + dt;
          const u = easeInOutCubic(p.reformT / 1.2);
          x = lerp(p.kx, p.ox + (p.x - p.ox), u);
          y = lerp(p.ky, p.oy + (p.y - p.oy), u);
          z = lerp(p.kz, p.oz + (p.z - p.oz), u);
          if (u >= 1) {
            p.knocked = false;
            p.reformT = 0;
          }
        } else {
          p.kvy -= 0.35 * dt;
          p.kvx *= Math.pow(0.992, dt * 60);
          p.kvy *= Math.pow(0.992, dt * 60);
          p.kvz *= Math.pow(0.992, dt * 60);
          p.kx += p.kvx * dt;
          p.ky += p.kvy * dt;
          p.kz += p.kvz * dt;
          x = p.kx;
          y = p.ky;
          z = p.kz;
        }
        alpha *= 0.92;
      } else if (p.free && m < 0.001) {
        const fall = (p.speed * t + p.phase) % 3;
        y = 1.55 - fall;
        x = p.x + Math.sin(t * 0.4 + p.rot) * 0.08;
        z = p.z;
        alpha *= smooth(fall / 0.5) * smooth((3 - fall) / 0.6) * smooth(t / 3);
        cr = cosD;
        sr = sinD;
      } else {
        const e = reduceMotion || m > 0 || boss.active ? 1 : easeOutCubic((t - p.delay) / 1.15);
        if (e <= 0) {
          screenA[i] = 0;
          depth[i] = 0;
          continue;
        }
        const breath = 1 + p.breath * Math.sin(t * 0.9 + p.phase);
        const bloomX = p.ox + (p.x - p.ox) * e * breath;
        const bloomY = p.oy + (p.y - p.oy) * e * breath;
        const bloomZ = p.oz + (p.z - p.oz) * e * breath;
        x = bloomX + (p.tx - bloomX) * m;
        y = bloomY + (p.ty - bloomY) * m;
        z = bloomZ + (p.tz - bloomZ) * m;
        alpha *= Math.min(1, e * 2.5);
      }

      const rx = x * cr + z * sr;
      const rz = -x * sr + z * cr;
      const ty = y * cosT - rz * sinT;
      const tz = y * sinT + rz * cosT;
      const persp = CAMERA_DISTANCE / (CAMERA_DISTANCE - tz);

      depth[i] = tz;
      screenX[i] = cx + rx * persp * unit;
      screenY[i] = cy - ty * persp * unit;
      screenS[i] = p.size * persp * unit;
      // Numbers on the far side fade back into the dark.
      screenA[i] = alpha * (0.1 + 0.9 * smooth((rz + 0.6) / 1.2));
    }

    order.sort((a, b) => depth[a] - depth[b]);

    const cell = ATLAS_CELL;
    const spinT = t * SPIN_SCALE;
    for (let o = 0; o < n; o++) {
      const i = order[o];
      const a = screenA[i];
      if (a < 0.02) continue;
      const p = particles[i];
      if (p.lod > lodLimit) continue;

      const size = screenS[i] * dpr;
      const ang = p.rot + 0.3 * Math.sin(p.rotV * spinT + p.flip);
      const flip = spinScaleX(p.flip + p.flipV * spinT);
      const c = Math.cos(ang) * size;
      const s = Math.sin(ang) * size;
      ctx.setTransform(c * flip, s * flip, -s, c, screenX[i] * dpr, screenY[i] * dpr);
      ctx.globalAlpha = a;
      ctx.drawImage(atlas, p.digit * cell, p.row * cell, cell, cell, -0.5, -0.5, 1, 1);
    }
    ctx.globalAlpha = 1;

    // Now and then a few numbers change their minds.
    for (let k = 0; k < 6; k++) {
      particles[(Math.random() * n) | 0].digit = (Math.random() * 10) | 0;
    }
  }

  function bindDrag() {
    stage.addEventListener('pointerdown', (ev) => {
      dragging = true;
      pointerMoved = 0;
      lastDragX = ev.clientX;
      lastDragT = performance.now();
      rotationVel = 0;
      stage.classList.add('is-dragging');
      if (stage.setPointerCapture) stage.setPointerCapture(ev.pointerId);
    });
    stage.addEventListener('pointermove', (ev) => {
      if (!dragging) return;
      const now = performance.now();
      const dx = ev.clientX - lastDragX;
      pointerMoved += Math.abs(dx);
      const delta = dx * 0.009;
      const dt = Math.max(1, now - lastDragT) / 1000;
      rotation += delta;
      rotationVel = clamp(delta / dt, -6, 6);
      lastDragX = ev.clientX;
      lastDragT = now;
    });
    const release = () => {
      dragging = false;
      stage.classList.remove('is-dragging');
    };
    stage.addEventListener('pointerup', release);
    stage.addEventListener('pointercancel', release);
  }

  /* ------------------------------------------------------------------ *
   * Bee: floats upright, can be thrown, rarely says "click me", and
   * toggles the bouquet <-> ring morph on a tap.
   * ------------------------------------------------------------------ */

  const beeBtn = document.getElementById('bee');
  const titleEl = document.getElementById('title');
  const missDialog = document.getElementById('miss-dialog');
  const missYes = document.getElementById('miss-yes');
  const missNo = document.getElementById('miss-no');
  const bee = {
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    facing: 1,
    wing: 0,
    visible: false,
    mode: 'float', // float | drag | throw | return
    ring: false,
    appearAt: reduceMotion ? 0.4 : 3.4,
    trail: [],
    trailAcc: 0,
    pathT: 0,
    dragMoved: 0,
    dragSamples: [],
    returnFrom: null,
    returnTo: null,
    returnAge: 0,
    pointerId: null,
  };

  // Mini bees that burst out of the name, then fly back to spell it again.
  const nameBees = [];
  let nameRestoreTimer = 0;
  let nameReforming = false;

  function sampleNamePoints(origin, count) {
    const scale = 2;
    const w = Math.max(8, Math.ceil(origin.w * scale));
    const h = Math.max(8, Math.ceil(origin.h * scale));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d');
    g.clearRect(0, 0, w, h);
    g.fillStyle = '#fff';
    g.font = `italic 500 ${Math.round(origin.h * 0.82 * scale)}px "Cormorant Garamond", Georgia, serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('Ildiko', w / 2, h / 2 + origin.h * 0.04 * scale);
    const data = g.getImageData(0, 0, w, h).data;
    const hits = [];
    const step = Math.max(2, Math.round(3 * scale));
    for (let y = 0; y < h; y += step) {
      for (let x = 0; x < w; x += step) {
        if (data[(y * w + x) * 4 + 3] > 60) {
          hits.push({
            x: origin.x - origin.w / 2 + x / scale,
            y: origin.y - origin.h / 2 + y / scale,
          });
        }
      }
    }
    if (!hits.length) {
      for (let i = 0; i < count; i++) {
        hits.push({
          x: origin.x + (i / Math.max(1, count - 1) - 0.5) * origin.w * 0.9,
          y: origin.y,
        });
      }
    }
    const points = [];
    for (let i = 0; i < count; i++) {
      points.push(hits[Math.floor((i / count) * hits.length) % hits.length]);
    }
    return points;
  }

  function explodeNameIntoBees(origin) {
    const name = titleEl.querySelector('.name-btn');
    if (!name || !origin) return;

    name.classList.add('is-exploding');
    nameReforming = true;
    window.clearTimeout(nameRestoreTimer);
    nameBees.length = 0;

    const count = reduceMotion ? 14 : smallScreen ? 32 : 48;
    const homes = sampleNamePoints(origin, count);
    for (let i = 0; i < count; i++) {
      const a = ((i + Math.random()) / count) * TAU;
      const speed = (reduceMotion ? 140 : 240) + Math.random() * (reduceMotion ? 160 : 520);
      nameBees.push({
        x: origin.x + (Math.random() - 0.5) * origin.w * 0.7,
        y: origin.y + (Math.random() - 0.5) * origin.h * 0.55,
        vx: Math.cos(a) * speed,
        vy: Math.sin(a) * speed - 100 - Math.random() * 140,
        hx: homes[i].x,
        hy: homes[i].y,
        facing: Math.cos(a) >= 0 ? 1 : -1,
        wing: Math.random() * TAU,
        wingV: 20 + Math.random() * 24,
        scale: 0.22 + Math.random() * 0.42,
        age: 0,
        phase: 'burst', // burst -> home -> settle
        homeT: 0,
        settleT: 0,
        burstFor: (reduceMotion ? 0.45 : 0.85) + Math.random() * 0.35,
        alpha: 1,
      });
    }
  }

  function finishNameReform() {
    nameBees.length = 0;
    nameReforming = false;
    const again = titleEl.querySelector('.name-btn');
    if (again) again.classList.remove('is-exploding');
  }

  function updateNameBees(dt) {
    if (!nameBees.length) return;
    let settling = 0;
    for (let i = nameBees.length - 1; i >= 0; i--) {
      const b = nameBees[i];
      b.age += dt;
      b.wing += dt * b.wingV;

      if (b.phase === 'burst') {
        b.vy += 220 * dt;
        b.vx *= Math.pow(0.987, dt * 60);
        b.vy *= Math.pow(0.994, dt * 60);
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        if (Math.abs(b.vx) > 18) b.facing = b.vx >= 0 ? 1 : -1;
        if (b.age >= b.burstFor) {
          b.phase = 'home';
          b.homeT = 0;
          b.fromX = b.x;
          b.fromY = b.y;
        }
      } else if (b.phase === 'home') {
        b.homeT += dt;
        const u = easeInOutCubic(b.homeT / (reduceMotion ? 0.55 : 1.15));
        b.x = lerp(b.fromX, b.hx, u);
        b.y = lerp(b.fromY, b.hy, u);
        b.facing = b.hx >= b.fromX ? 1 : -1;
        b.scale = lerp(b.scale, 0.28, 0.04);
        if (u >= 1) {
          b.phase = 'settle';
          b.settleT = 0;
          b.x = b.hx;
          b.y = b.hy;
        }
      } else {
        b.settleT += dt;
        settling += 1;
        // Soft hover while the letters hold, then fade as the name returns.
        b.y = b.hy + Math.sin(b.settleT * 6 + b.wing) * 1.2;
        if (b.settleT > (reduceMotion ? 0.15 : 0.45)) {
          b.alpha = 1 - (b.settleT - (reduceMotion ? 0.15 : 0.45)) / 0.35;
        }
      }
    }

    if (nameReforming && settling === nameBees.length && nameBees.every((b) => b.alpha <= 0)) {
      finishNameReform();
    }
  }

  function drawNameBees() {
    for (const b of nameBees) {
      let fade = b.alpha;
      if (b.phase === 'burst' && b.age < 0.08) fade *= b.age / 0.08;
      drawBeeBody(b.x, b.y, b.facing, b.wing, b.scale, fade);
    }
  }

  function beePath(pathT) {
    // A soft garden path: slow loops with a little hover, not frantic zigzags.
    const u = pathT * 0.16;
    const breathe = 0.92 + 0.08 * Math.sin(pathT * 0.7);
    const localX =
      (Math.sin(u) * 0.38 + Math.sin(u * 0.37 + 0.6) * 0.1) * viewUnit * breathe;
    const localY =
      (Math.sin(u * 2) * 0.18 + Math.cos(u * 0.55) * 0.08) * viewUnit - viewUnit * 0.06;
    const dx = Math.cos(u) * 0.38 + Math.cos(u * 0.37 + 0.6) * 0.04;
    return {
      x: viewCx + localX,
      y: viewCy + localY,
      facing: dx >= 0 ? 1 : -1,
    };
  }

  function lerpAngle(a, b, t) {
    let d = ((b - a + Math.PI) % TAU) - Math.PI;
    if (d < -Math.PI) d += TAU;
    return a + d * t;
  }

  // Shared "real bee" motion: curved wander on a short leash around a home bloom.
  function stepNaturalBee(b, dt) {
    b.t = (b.t || 0) + dt;
    b.wing += dt * (b.wingV || 20);

    // Heading drifts through layered slow waves — like searching flowers.
    const turn =
      Math.sin(b.t * b.w1) * b.a1 +
      Math.sin(b.t * b.w2 + 1.3) * b.a2 +
      Math.sin(b.t * b.w3 + 2.8) * b.a3;
    b.heading += turn * dt;

    // Occasional pause / hover over a bloom.
    const hover = 0.55 + 0.45 * (0.5 + 0.5 * Math.sin(b.t * b.pulse));
    const speed = b.cruise * hover;

    const hx = b.homeX - b.x;
    const hy = b.homeY - b.y;
    const dist = Math.hypot(hx, hy);
    if (dist > b.leash * 0.65) {
      b.heading = lerpAngle(b.heading, Math.atan2(hy, hx), clamp(0.015 + (dist / b.leash) * 0.04, 0, 0.08));
    }

    b.vx = Math.cos(b.heading) * speed;
    b.vy = Math.sin(b.heading) * speed * 0.7;
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    // Tiny vertical bob while "inspecting" a flower.
    b.y += Math.sin(b.t * 3.2 + b.bob) * 4 * dt * 18;
    if (Math.abs(b.vx) > 6) b.facing = b.vx >= 0 ? 1 : -1;
  }

  function makeNaturalBee(x, y, homeX, homeY, scale) {
    return {
      x,
      y,
      homeX,
      homeY,
      heading: Math.random() * TAU,
      facing: Math.random() < 0.5 ? 1 : -1,
      wing: Math.random() * TAU,
      wingV: 14 + Math.random() * 10,
      scale,
      t: Math.random() * 20,
      bob: Math.random() * TAU,
      cruise: 28 + Math.random() * 42,
      pulse: 0.35 + Math.random() * 0.55,
      leash: 50 + Math.random() * 90,
      w1: 0.55 + Math.random() * 0.45,
      w2: 1.1 + Math.random() * 0.7,
      w3: 1.8 + Math.random() * 0.9,
      a1: 0.55 + Math.random() * 0.5,
      a2: 0.25 + Math.random() * 0.35,
      a3: 0.12 + Math.random() * 0.2,
      vx: 0,
      vy: 0,
    };
  }

  function drawBeeBody(x, y, facing, wingPhase, scale, alpha = 1) {
    const s = scale * dpr;
    const base = clamp(alpha);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.translate(x * dpr, y * dpr);
    // Stay upright: only mirror left/right, never tip with the flight path.
    ctx.scale(s * facing, s);

    const flap = Math.sin(wingPhase) * 0.55;
    // Wings
    ctx.globalAlpha = 0.55 * base;
    ctx.fillStyle = 'rgba(230, 245, 255, 0.9)';
    ctx.beginPath();
    ctx.ellipse(-2, -10 - flap * 4, 9, 5.5, -0.5 - flap * 0.4, 0, TAU);
    ctx.ellipse(4, -10 + flap * 4, 8, 5, 0.45 + flap * 0.4, 0, TAU);
    ctx.fill();

    // Body
    ctx.globalAlpha = base;
    ctx.fillStyle = '#f2c94c';
    ctx.beginPath();
    ctx.ellipse(0, 0, 14, 9, 0, 0, TAU);
    ctx.fill();

    // Stripes
    ctx.fillStyle = '#1a120c';
    for (const ox of [-5, 1, 7]) {
      ctx.fillRect(ox - 1.4, -8, 2.8, 16);
    }

    // Head
    ctx.fillStyle = '#1a120c';
    ctx.beginPath();
    ctx.arc(-14, 0, 5.5, 0, TAU);
    ctx.fill();

    // Eye
    ctx.fillStyle = '#fff6e8';
    ctx.beginPath();
    ctx.arc(-15.5, -1.5, 1.6, 0, TAU);
    ctx.fill();

    // Stinger
    ctx.fillStyle = '#1a120c';
    ctx.beginPath();
    ctx.moveTo(12, 0);
    ctx.lineTo(18, -2);
    ctx.lineTo(18, 2);
    ctx.closePath();
    ctx.fill();

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
  }

  function drawBeeTrail(dt) {
    const alive = [];
    for (const bit of bee.trail) {
      bit.age += dt;
      bit.x += bit.vx * dt;
      bit.y += bit.vy * dt;
      if (bit.age < bit.life) alive.push(bit);
    }
    bee.trail = alive;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const bit of bee.trail) {
      const fade = 1 - bit.age / bit.life;
      ctx.globalAlpha = Math.pow(fade, 0.75) * bit.alpha;
      ctx.fillStyle = bit.color;
      ctx.font = bit.font;
      ctx.save();
      ctx.translate(bit.x, bit.y);
      ctx.rotate(bit.rot);
      ctx.shadowColor = bit.color;
      ctx.shadowBlur = 6;
      ctx.fillText(bit.text, 0, 0);
      ctx.restore();
    }
    ctx.globalAlpha = 1;
    ctx.shadowBlur = 0;
  }

  function maybeLeaveClickMe() {
    // One soft label every few seconds — never a spam trail.
    if (bee.mode !== 'float' || bee.trail.length > 0) return;
    bee.trail.push({
      x: bee.x,
      y: bee.y - 36,
      vx: 0,
      vy: -10,
      rot: 0,
      age: 0,
      life: 2.2,
      text: 'click me',
      alpha: 0.85,
      font: 'italic 600 17px "Cormorant Garamond", Georgia, serif',
      color: '#ffe0ea',
    });
  }

  function clampBeeToViewport() {
    const pad = 40;
    const maxX = viewW - pad;
    const maxY = viewH - pad;
    if (bee.x < pad) {
      bee.x = pad;
      bee.vx = Math.abs(bee.vx) * 0.65;
    } else if (bee.x > maxX) {
      bee.x = maxX;
      bee.vx = -Math.abs(bee.vx) * 0.65;
    }
    if (bee.y < pad) {
      bee.y = pad;
      bee.vy = Math.abs(bee.vy) * 0.55;
    } else if (bee.y > maxY) {
      bee.y = maxY;
      bee.vy = -Math.abs(bee.vy) * 0.55;
    }
  }

  function startBeeReturn() {
    bee.mode = 'return';
    bee.returnAge = 0;
    bee.returnFrom = { x: bee.x, y: bee.y };
    bee.returnTo = beePath(bee.pathT);
    bee.vx = 0;
    bee.vy = 0;
  }

  function updateBee(t, dt) {
    if (t < bee.appearAt) {
      beeBtn.hidden = true;
      bee.visible = false;
      // The name can still explode into bees before the main bee arrives.
      updateNameBees(dt);
      drawNameBees();
      updateBoss(dt);
      drawBoss();
      updateBeeStorm(dt);
      drawBeeStorm();
      return;
    }
    bee.visible = true;
    beeBtn.hidden = false;
    bee.wing += dt * (bee.mode === 'drag' ? 34 : 22);

    if (bee.mode === 'float') {
      bee.pathT += dt;
      const path = beePath(bee.pathT);
      bee.x = path.x;
      bee.y = path.y;
      bee.facing = path.facing;

      bee.trailAcc += dt;
      if (bee.trailAcc > 2.8) {
        bee.trailAcc = 0;
        maybeLeaveClickMe();
      }
    } else if (bee.mode === 'drag') {
      // Position is driven by the pointer handlers.
      bee.trailAcc = 0;
    } else if (bee.mode === 'throw') {
      bee.vy += 520 * dt; // light gravity
      bee.vx *= Math.pow(0.86, dt * 60);
      bee.vy *= Math.pow(0.92, dt * 60);
      bee.x += bee.vx * dt;
      bee.y += bee.vy * dt;
      if (Math.abs(bee.vx) > 12) bee.facing = bee.vx >= 0 ? 1 : -1;
      clampBeeToViewport();
      if (Math.hypot(bee.vx, bee.vy) < 45) startBeeReturn();
    } else if (bee.mode === 'return') {
      bee.returnAge += dt;
      const u = easeInOutCubic(bee.returnAge / 0.7);
      const path = beePath(bee.pathT);
      bee.returnTo = path;
      bee.x = lerp(bee.returnFrom.x, path.x, u);
      bee.y = lerp(bee.returnFrom.y, path.y, u);
      bee.facing = path.facing;
      if (u >= 1) {
        bee.mode = 'float';
        bee.x = path.x;
        bee.y = path.y;
      }
    }

    beeBtn.style.transform = `translate(${bee.x}px, ${bee.y}px)`;
    beeBtn.classList.toggle('is-dragging', bee.mode === 'drag');

    drawBeeTrail(dt);
    updateNameBees(dt);
    drawNameBees();
    updateBoss(dt);
    drawBoss();
    updateBeeStorm(dt);
    drawBeeStorm();
    if (bee.visible && !beeStormActive) {
      drawBeeBody(bee.x, bee.y, bee.facing, bee.wing, smallScreen ? 0.92 : 1.05);
    }
  }

  function setTitleForState(toRing) {
    titleEl.classList.add('is-changing');
    window.setTimeout(() => {
      if (toRing) {
        titleEl.innerHTML = 'see you soon';
        document.title = 'see you soon';
        stage.setAttribute(
          'aria-label',
          'A slowly turning ring made of numbers, with a diamond of flower numbers on top'
        );
      } else {
        titleEl.innerHTML =
          'I miss you, <em><button type="button" class="name-btn" id="name-btn">Ildiko</button></em>';
        document.title = 'I miss you, Ildiko';
        stage.setAttribute(
          'aria-label',
          'A slowly turning bouquet of flowers made entirely of spinning numbers'
        );
      }
      titleEl.classList.remove('is-changing');
    }, reduceMotion ? 0 : 420);
  }

  function toggleMorph(nowT) {
    const toRing = !bee.ring;
    bee.ring = toRing;
    morphFrom = morph;
    morphTarget = toRing ? 1 : 0;
    morphing = true;
    morphStart = nowT;
    if (reduceMotion) {
      morph = morphTarget;
      morphing = false;
    }

    beeBtn.setAttribute(
      'aria-label',
      toRing ? 'Click the bee to bring the bouquet back' : 'Click the bee'
    );
    setTitleForState(toRing);
  }

  function resetMissDialog() {
    missNo.textContent = 'no';
    missNo.classList.remove('is-yes');
    missNo.setAttribute('aria-label', 'no');
  }

  function closeMissDialog() {
    if (missDialog.open) missDialog.close();
    resetMissDialog();
  }

  function openMissDialog() {
    // Only when the name is on screen (bouquet title), not "see you soon".
    if (!titleEl.querySelector('.name-btn')) return;
    resetMissDialog();
    if (typeof missDialog.showModal === 'function') missDialog.showModal();
    else missDialog.setAttribute('open', '');
    missYes.focus();
  }

  function answerMissYes() {
    const name = titleEl.querySelector('.name-btn');
    const rect = name ? name.getBoundingClientRect() : null;
    const origin = rect
      ? {
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2,
          w: rect.width,
          h: rect.height,
        }
      : null;
    closeMissDialog();
    // Wait a beat so the dialog is gone, then burst the name into bees.
    window.requestAnimationFrame(() => explodeNameIntoBees(origin));
  }

  /* ------------------------------------------------------------------ *
   * Boss bee: scroll down for "click me", then tap down a giant bee once
   * ------------------------------------------------------------------ */

  const bossZone = document.getElementById('boss-zone');
  const bossSummon = document.getElementById('boss-summon');
  const bossHud = document.getElementById('boss-hud');
  const bossFill = document.getElementById('boss-fill');
  const bossHealthText = document.getElementById('boss-health-text');
  const bossHit = document.getElementById('boss-hit');

  const boss = {
    active: false,
    used: false, // once per page load — never respawns until refresh
    hp: 0,
    maxHp: smallScreen ? 8 : 10,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    facing: 1,
    wing: 0,
    scale: smallScreen ? 2.4 : 3.2,
    flash: 0,
    shake: 0,
    attackCd: 0,
    diving: false,
  };

  const bossBurst = []; // bees from the boss itself
  const victoryFlowers = []; // flower bursts that pop on defeat
  const titleBees = []; // bees that linger around the title after victory
  const floatCards = []; // countdown cards drifting in zero-g
  const floatBits = []; // title letters, kickers, labels in zero-g
  let cardsZeroG = false;
  let bossButtonMode = 'summon'; // summon | revert

  function setBossHud() {
    const ratio = boss.maxHp ? boss.hp / boss.maxHp : 0;
    bossFill.style.transform = `scaleX(${Math.max(0, ratio)})`;
    bossHealthText.textContent = `Boss bee health ${Math.max(0, boss.hp)} of ${boss.maxHp}`;
    if (boss.hp <= 0) bossHud.hidden = true;
  }

  function knockBouquetNumbers(strength) {
    // Convert boss screen position into bouquet space and blast nearby numbers away.
    const strengthScale = strength || 1;
    let hit = 0;
    const budget = Math.round((smallScreen ? 90 : 140) * strengthScale);
    for (const p of particles) {
      if (p.free || p.knocked) continue;
      if (p.role !== 'flower' && p.role !== 'sprig' && Math.random() > 0.55) continue;
      const homeX = p.ox + (p.x - p.ox);
      const homeY = p.oy + (p.y - p.oy);
      const homeZ = p.oz + (p.z - p.oz);
      p.knocked = true;
      p.reformT = 0;
      p.kx = homeX;
      p.ky = homeY;
      p.kz = homeZ;
      const a = Math.random() * TAU;
      const up = 0.8 + Math.random() * 1.6;
      p.kvx = Math.cos(a) * (1.2 + Math.random() * 2.4) * strengthScale;
      p.kvy = up * strengthScale;
      p.kvz = Math.sin(a) * (1.2 + Math.random() * 2.4) * strengthScale;
      hit += 1;
      if (hit >= budget) break;
    }
  }

  function reformBouquet() {
    bouquetReforming = true;
    for (const p of particles) {
      if (!p.knocked) continue;
      p.reformT = 0;
    }
    window.setTimeout(() => {
      bouquetReforming = false;
      for (const p of particles) {
        if (p.knocked) {
          p.knocked = false;
          p.reformT = 0;
        }
      }
    }, reduceMotion ? 400 : 1400);
  }

  function spawnVictoryFlowers(originX, originY) {
    const count = reduceMotion ? 10 : smallScreen ? 18 : 26;
    const ramps = ['crimson', 'pink', 'blush', 'peach', 'lilac'];
    for (let i = 0; i < count; i++) {
      const a = ((i + Math.random()) / count) * TAU;
      const speed = 120 + Math.random() * 380;
      victoryFlowers.push({
        x: originX,
        y: originY,
        vx: Math.cos(a) * speed,
        vy: Math.sin(a) * speed - 140,
        age: 0,
        life: 1.6 + Math.random() * 1.1,
        scale: 0.55 + Math.random() * 0.55,
        wing: Math.random() * TAU,
        digits: Array.from({ length: 10 }, () => ({
          dx: (Math.random() - 0.5) * 36,
          dy: (Math.random() - 0.5) * 36,
          digit: (Math.random() * 10) | 0,
          row: rowFor(ramps[(Math.random() * ramps.length) | 0], 0.4 + Math.random() * 0.6),
          rot: Math.random() * TAU,
        })),
      });
    }
  }

  function spawnTitleBees() {
    const rect = titleEl.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const count = reduceMotion ? 10 : smallScreen ? 16 : 24;
    titleBees.length = 0;
    for (let i = 0; i < count; i++) {
      const slot = (i / count) * TAU;
      const hx = cx + Math.cos(slot) * Math.min(110, rect.width * 0.4);
      const hy = cy + Math.sin(slot * 2) * 16;
      const bee = makeNaturalBee(
        hx + (Math.random() - 0.5) * 20,
        hy + (Math.random() - 0.5) * 16,
        hx,
        hy,
        0.32 + Math.random() * 0.32
      );
      bee.slot = slot;
      bee.cruise = 18 + Math.random() * 28;
      bee.leash = 28 + Math.random() * 36;
      titleBees.push(bee);
    }
  }

  function spawnFloatBit(text, rect, opt = {}) {
    const el = document.createElement('span');
    el.className = opt.className || 'float-letter';
    el.textContent = text;
    el.style.left = `${rect.left}px`;
    el.style.top = `${rect.top}px`;
    el.style.fontSize = opt.fontSize || `${Math.max(14, rect.height * 0.92)}px`;
    el.style.lineHeight = '1';
    document.body.appendChild(el);
    floatBits.push({
      el,
      x: rect.left,
      y: rect.top,
      vx: (Math.random() - 0.5) * 140,
      vy: (Math.random() - 0.5) * 140,
      rot: (Math.random() - 0.5) * 24,
      vr: (Math.random() - 0.5) * 60,
    });
  }

  function releaseTextToZeroG() {
    // Title: every visible letter becomes its own floating chip.
    const title = document.getElementById('title');
    if (title) {
      const walker = document.createTreeWalker(title, NodeFilter.SHOW_TEXT);
      const textNodes = [];
      while (walker.nextNode()) textNodes.push(walker.currentNode);
      for (const node of textNodes) {
        const raw = node.nodeValue || '';
        if (!raw.trim() && raw.length === 0) continue;
        const parent = node.parentElement;
        const isName = !!(parent && parent.closest && parent.closest('.name-btn'));
        // Measure via a temporary range per character.
        for (let i = 0; i < raw.length; i++) {
          const ch = raw[i];
          if (ch === ' ' || ch === '\n') continue;
          const range = document.createRange();
          range.setStart(node, i);
          range.setEnd(node, i + 1);
          const rect = range.getBoundingClientRect();
          if (rect.width < 1 && rect.height < 1) continue;
          spawnFloatBit(ch, rect, {
            className: isName ? 'float-letter is-name' : 'float-letter',
            fontSize: `${Math.max(18, rect.height)}px`,
          });
        }
      }
    }

    // Kicker and unit labels as whole chips.
    const chips = [
      document.getElementById('kicker'),
      ...document.querySelectorAll('.unit__label'),
    ].filter(Boolean);
    for (const chip of chips) {
      const rect = chip.getBoundingClientRect();
      if (rect.width < 2) continue;
      spawnFloatBit(chip.textContent.trim(), rect, {
        className: 'float-chip',
        fontSize: getComputedStyle(chip).fontSize,
      });
    }
  }

  function releaseCardsToZeroG() {
    if (cardsZeroG) return;
    cardsZeroG = true;
    document.body.classList.add('zero-g');
    floatCards.length = 0;
    floatBits.length = 0;

    releaseTextToZeroG();

    for (const card of cards) {
      const r = card.el.getBoundingClientRect();
      card.el.classList.add('is-floating');
      card.el.style.left = `${r.left}px`;
      card.el.style.top = `${r.top}px`;
      card.el.style.width = `${r.width}px`;
      card.el.style.height = `${r.height}px`;
      const f = {
        el: card.el,
        card,
        homeX: r.left,
        homeY: r.top,
        w: r.width,
        h: r.height,
        x: r.left,
        y: r.top,
        vx: (Math.random() - 0.5) * 120,
        vy: (Math.random() - 0.5) * 120,
        rot: (Math.random() - 0.5) * 18,
        vr: (Math.random() - 0.5) * 50,
        dragging: false,
        pointerId: null,
        moved: 0,
        samples: [],
      };
      floatCards.push(f);
      bindFloatCardDrag(f);
    }
  }

  function bindFloatCardDrag(f) {
    f.el.addEventListener('pointerdown', (ev) => {
      if (!cardsZeroG) return;
      ev.preventDefault();
      ev.stopPropagation();
      f.dragging = true;
      f.pointerId = ev.pointerId;
      f.moved = 0;
      f.samples = [{ x: ev.clientX, y: ev.clientY, t: performance.now() }];
      f.vx = 0;
      f.vy = 0;
      f.el.classList.add('is-dragging');
      f.el.style.zIndex = '12';
      if (f.el.setPointerCapture) f.el.setPointerCapture(ev.pointerId);
    });

    f.el.addEventListener('pointermove', (ev) => {
      if (!f.dragging || ev.pointerId !== f.pointerId) return;
      const dx = ev.clientX - (f.samples.length ? f.samples[f.samples.length - 1].x : ev.clientX);
      const dy = ev.clientY - (f.samples.length ? f.samples[f.samples.length - 1].y : ev.clientY);
      f.moved += Math.hypot(dx, dy);
      f.x += dx;
      f.y += dy;
      f.samples.push({ x: ev.clientX, y: ev.clientY, t: performance.now() });
      if (f.samples.length > 6) f.samples.shift();
      f.el.style.left = `${f.x}px`;
      f.el.style.top = `${f.y}px`;
      f.el.style.transform = `rotate(${f.rot}deg)`;
    });

    const endDrag = (ev) => {
      if (!f.dragging || (ev && ev.pointerId !== f.pointerId)) return;
      f.dragging = false;
      f.pointerId = null;
      f.el.classList.remove('is-dragging');
      f.el.style.zIndex = '';

      // Fling from recent pointer samples.
      const samples = f.samples;
      if (samples.length >= 2) {
        const latest = samples[samples.length - 1];
        let earlier = samples[0];
        for (let i = samples.length - 2; i >= 0; i--) {
          if (latest.t - samples[i].t >= 32) {
            earlier = samples[i];
            break;
          }
        }
        const dt = Math.max(16, latest.t - earlier.t) / 1000;
        f.vx = clamp((latest.x - earlier.x) / dt, -900, 900);
        f.vy = clamp((latest.y - earlier.y) / dt, -900, 900);
        f.vr += (Math.random() - 0.5) * 30;
      }
    };

    f.el.addEventListener('pointerup', endDrag);
    f.el.addEventListener('pointercancel', endDrag);
  }

  function resolveFloatCollisions() {
    for (let i = 0; i < floatCards.length; i++) {
      const a = floatCards[i];
      for (let j = i + 1; j < floatCards.length; j++) {
        const b = floatCards[j];
        const ax = a.x + a.w / 2;
        const ay = a.y + a.h / 2;
        const bx = b.x + b.w / 2;
        const by = b.y + b.h / 2;
        const dx = bx - ax;
        const dy = by - ay;
        const minDistX = (a.w + b.w) * 0.5 * 0.92;
        const minDistY = (a.h + b.h) * 0.5 * 0.92;
        if (Math.abs(dx) >= minDistX || Math.abs(dy) >= minDistY) continue;

        // Push apart along the shallow overlap axis.
        const overlapX = minDistX - Math.abs(dx);
        const overlapY = minDistY - Math.abs(dy);
        let nx = 0;
        let ny = 0;
        if (overlapX < overlapY) {
          nx = dx === 0 ? 1 : Math.sign(dx);
          const push = overlapX / 2 + 0.5;
          if (!a.dragging) a.x -= nx * push;
          if (!b.dragging) b.x += nx * push;
        } else {
          ny = dy === 0 ? 1 : Math.sign(dy);
          const push = overlapY / 2 + 0.5;
          if (!a.dragging) a.y -= ny * push;
          if (!b.dragging) b.y += ny * push;
        }

        // Exchange a bit of velocity so they bounce / shove each other.
        const rvx = a.vx - b.vx;
        const rvy = a.vy - b.vy;
        const sepX = nx || (dx === 0 ? 0 : Math.sign(dx));
        const sepY = ny || (dy === 0 ? 0 : Math.sign(dy));
        const impact = rvx * sepX + rvy * sepY;
        if (impact < 0) {
          const bounce = 1.35;
          const impulse = (-impact * bounce) / 2;
          if (!a.dragging) {
            a.vx += impulse * sepX;
            a.vy += impulse * sepY;
            a.vr += (Math.random() - 0.5) * 40;
          }
          if (!b.dragging) {
            b.vx -= impulse * sepX;
            b.vy -= impulse * sepY;
            b.vr += (Math.random() - 0.5) * 40;
          }
        }
      }
    }
  }

  function driftZeroGItem(f, dt, maxSpeed) {
    if (f.dragging) return;
    f.x += f.vx * dt;
    f.y += f.vy * dt;
    f.rot += f.vr * dt;
    if (f.x < -80) f.x = viewW + 40;
    if (f.x > viewW + 80) f.x = -40;
    if (f.y < -80) f.y = viewH + 40;
    if (f.y > viewH + 80) f.y = -40;
    f.vx += (Math.random() - 0.5) * 30 * dt;
    f.vy += (Math.random() - 0.5) * 30 * dt;
    f.vx *= Math.pow(0.995, dt * 60);
    f.vy *= Math.pow(0.995, dt * 60);
    f.vr *= Math.pow(0.99, dt * 60);
    f.vx = clamp(f.vx, -maxSpeed, maxSpeed);
    f.vy = clamp(f.vy, -maxSpeed, maxSpeed);
  }

  function updateFloatCards(dt) {
    if (!cardsZeroG) return;
    for (const f of floatCards) driftZeroGItem(f, dt, 420);
    for (const f of floatBits) driftZeroGItem(f, dt, 260);

    resolveFloatCollisions();

    for (const f of floatCards) {
      f.el.style.left = `${f.x}px`;
      f.el.style.top = `${f.y}px`;
      f.el.style.transform = `rotate(${f.rot}deg)`;
    }
    for (const f of floatBits) {
      f.el.style.left = `${f.x}px`;
      f.el.style.top = `${f.y}px`;
      f.el.style.transform = `rotate(${f.rot}deg)`;
    }
  }

  function restoreCardsFromZeroG() {
    if (!cardsZeroG) return;
    cardsZeroG = false;
    document.body.classList.remove('zero-g');
    for (const f of floatCards) {
      f.dragging = false;
      f.el.classList.remove('is-floating', 'is-dragging');
      f.el.style.left = '';
      f.el.style.top = '';
      f.el.style.width = '';
      f.el.style.height = '';
      f.el.style.transform = '';
      f.el.style.zIndex = '';
    }
    floatCards.length = 0;
    for (const f of floatBits) f.el.remove();
    floatBits.length = 0;
  }

  function showRevertButton() {
    bossButtonMode = 'revert';
    bossSummon.hidden = false;
    bossSummon.textContent = 'revert';
    bossSummon.setAttribute('aria-label', 'Revert the page back to normal');
    // Show it immediately if the zone is in view; otherwise wait for scroll.
    const rect = bossZone.getBoundingClientRect();
    const onScreen = rect.top < viewH * 0.9 && rect.bottom > 0;
    bossSummon.classList.toggle('is-visible', onScreen);
  }

  function revertAfterBoss() {
    if (bossButtonMode !== 'revert') return;
    restoreCardsFromZeroG();
    titleBees.length = 0;
    victoryFlowers.length = 0;
    bossBurst.length = 0;
    bossButtonMode = 'done';
    bossSummon.classList.remove('is-visible');
    bossSummon.hidden = true;
    bossSummon.textContent = 'click me';
  }

  function spawnBoss() {
    if (boss.used || boss.active) return;
    boss.used = true;
    boss.active = true;
    boss.hp = boss.maxHp;
    boss.x = viewW * 0.72;
    boss.y = Math.min(viewH * 0.35, 300);
    boss.vx = -120;
    boss.vy = 40;
    boss.flash = 0;
    boss.shake = 0;
    boss.attackCd = 0.6;
    boss.diving = false;
    bouquetReforming = false;

    // Fight the bouquet, not the ring.
    if (bee.ring || morph > 0.05) {
      bee.ring = false;
      morphFrom = morph;
      morphTarget = 0;
      morphing = true;
      morphStart = (performance.now() - startTime) / 1000;
      setTitleForState(false);
    }

    bossSummon.hidden = true;
    bossSummon.classList.remove('is-visible');
    bossHud.hidden = false;
    bossHit.hidden = false;
    setBossHud();
    window.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' });
  }

  function defeatBoss() {
    const ox = boss.x;
    const oy = boss.y;
    boss.active = false;
    boss.hp = 0;
    boss.diving = false;
    bossHit.hidden = true;
    bossHud.hidden = true;
    setBossHud();

    // Boss body breaks into bees.
    const beeCount = reduceMotion ? 14 : smallScreen ? 24 : 34;
    for (let i = 0; i < beeCount; i++) {
      const a = ((i + Math.random()) / beeCount) * TAU;
      const speed = 160 + Math.random() * 520;
      bossBurst.push({
        x: ox,
        y: oy,
        vx: Math.cos(a) * speed,
        vy: Math.sin(a) * speed - 60,
        facing: Math.cos(a) >= 0 ? 1 : -1,
        wing: Math.random() * TAU,
        wingV: 18 + Math.random() * 22,
        scale: 0.28 + Math.random() * 0.5,
        age: 0,
        life: 1.2 + Math.random() * 1.2,
      });
    }

    spawnVictoryFlowers(ox, oy);
    reformBouquet();
    spawnTitleBees();
    releaseCardsToZeroG();
    showRevertButton();
  }

  function hitBoss() {
    if (!boss.active || boss.hp <= 0) return;
    boss.hp -= 1;
    boss.flash = 0.18;
    boss.shake = 12;
    boss.vx += (Math.random() - 0.5) * 380;
    boss.vy -= 70 + Math.random() * 100;
    // A tap also shakes a few petals free.
    knockBouquetNumbers(0.45);
    setBossHud();
    if (boss.hp <= 0) defeatBoss();
  }

  function updateBoss(dt) {
    if (bossSummon && !bossSummon.hidden && (bossButtonMode === 'summon' || bossButtonMode === 'revert')) {
      if (bossButtonMode === 'summon' && boss.used) {
        // hidden while fighting / before defeat handler flips to revert
      } else {
        const rect = bossZone.getBoundingClientRect();
        const onScreen = rect.top < viewH * 0.85 && rect.bottom > viewH * 0.15;
        bossSummon.classList.toggle('is-visible', onScreen);
      }
    }

    if (boss.active) {
      boss.wing += dt * 26;
      boss.flash = Math.max(0, boss.flash - dt);
      boss.shake = Math.max(0, boss.shake - dt * 28);
      boss.attackCd -= dt;

      if (!boss.diving && boss.attackCd <= 0) {
        boss.diving = true;
      }

      if (boss.diving) {
        const tx = viewCx;
        const ty = viewCy;
        const dx = tx - boss.x;
        const dy = ty - boss.y;
        const dist = Math.hypot(dx, dy) || 1;
        boss.vx += (dx / dist) * 900 * dt;
        boss.vy += (dy / dist) * 900 * dt;
        if (dist < 90) {
          knockBouquetNumbers(1);
          boss.diving = false;
          boss.attackCd = reduceMotion ? 1.6 : 1.15;
          boss.vx = -boss.vx * 0.7 + (Math.random() - 0.5) * 200;
          boss.vy = -Math.abs(boss.vy) * 0.5 - 120;
        }
      } else {
        boss.vy += Math.sin(performance.now() / 380) * 18 * dt;
      }

      boss.vx *= Math.pow(0.985, dt * 60);
      boss.vy *= Math.pow(0.985, dt * 60);
      boss.x += boss.vx * dt;
      boss.y += boss.vy * dt;

      const pad = 70;
      if (boss.x < pad) {
        boss.x = pad;
        boss.vx = Math.abs(boss.vx);
      } else if (boss.x > viewW - pad) {
        boss.x = viewW - pad;
        boss.vx = -Math.abs(boss.vx);
      }
      if (boss.y < pad) {
        boss.y = pad;
        boss.vy = Math.abs(boss.vy) * 0.4;
      } else if (boss.y > viewH - pad) {
        boss.y = viewH - pad;
        boss.vy = -Math.abs(boss.vy) * 0.4;
      }
      if (Math.abs(boss.vx) > 12) boss.facing = boss.vx >= 0 ? 1 : -1;

      const jx = (Math.random() - 0.5) * boss.shake;
      const jy = (Math.random() - 0.5) * boss.shake;
      bossHit.style.transform = `translate(${boss.x + jx}px, ${boss.y + jy}px)`;
    }

    for (let i = bossBurst.length - 1; i >= 0; i--) {
      const b = bossBurst[i];
      b.age += dt;
      b.vy += 220 * dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.wing += dt * b.wingV;
      if (Math.abs(b.vx) > 16) b.facing = b.vx >= 0 ? 1 : -1;
      if (b.age >= b.life) bossBurst.splice(i, 1);
    }

    for (let i = victoryFlowers.length - 1; i >= 0; i--) {
      const f = victoryFlowers[i];
      f.age += dt;
      f.vy += 280 * dt;
      f.vx *= Math.pow(0.99, dt * 60);
      f.x += f.vx * dt;
      f.y += f.vy * dt;
      f.wing += dt * 4;
      if (f.age >= f.life) victoryFlowers.splice(i, 1);
    }

    // Keep title bees orbiting the current title position.
    if (titleBees.length) {
      const rect = titleEl.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      for (const b of titleBees) {
        b.homeX = cx + Math.cos(b.slot) * Math.min(120, rect.width * 0.42);
        b.homeY = cy + Math.sin(b.slot * 2) * 18;
        b.leash = 36 + (b.slot % 1) * 40;
        stepNaturalBee(b, dt);
      }
    }

    updateFloatCards(dt);
  }

  function drawBoss() {
    if (boss.active) {
      const jx = (Math.random() - 0.5) * boss.shake;
      const jy = (Math.random() - 0.5) * boss.shake;
      const alpha = boss.flash > 0 ? 0.55 + Math.random() * 0.45 : 1;
      drawBeeBody(boss.x + jx, boss.y + jy, boss.facing, boss.wing, boss.scale, alpha);
    }
    for (const b of bossBurst) {
      let fade = 1;
      if (b.age < 0.08) fade = b.age / 0.08;
      else if (b.age > b.life - 0.45) fade = (b.life - b.age) / 0.45;
      drawBeeBody(b.x, b.y, b.facing, b.wing, b.scale, fade);
    }
    // Flower pops: little clouds of coloured number-petals.
    for (const f of victoryFlowers) {
      let fade = 1;
      if (f.age < 0.1) fade = f.age / 0.1;
      else if (f.age > f.life - 0.5) fade = (f.life - f.age) / 0.5;
      const cell = ATLAS_CELL;
      for (const d of f.digits) {
        const size = 10 * f.scale * dpr;
        const ang = d.rot + f.wing;
        const c = Math.cos(ang) * size;
        const s = Math.sin(ang) * size;
        ctx.globalAlpha = fade * 0.95;
        ctx.setTransform(c, s, -s, c, (f.x + d.dx) * dpr, (f.y + d.dy) * dpr);
        ctx.drawImage(atlas, d.digit * cell, d.row * cell, cell, cell, -0.5, -0.5, 1, 1);
      }
    }
    ctx.globalAlpha = 1;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    for (const b of titleBees) {
      drawBeeBody(b.x, b.y, b.facing, b.wing, b.scale, 0.95);
    }
  }

  /* ------------------------------------------------------------------ *
   * Invisible top-right hotspot: everything becomes bees for ~15 seconds
   * ------------------------------------------------------------------ */

  const beeStormHotspot = document.getElementById('bee-storm-hotspot');
  const beeStorm = [];
  let beeStormActive = false;
  let beeStormTimer = 0;
  const BEE_STORM_SECONDS = 15;

  function startBeeStorm() {
    if (beeStormActive) return;
    beeStormActive = true;
    beeStormTimer = 0;
    document.body.classList.add('bee-storm');
    beeStormHotspot.disabled = true;

    // A few "flower patches" so bees forage instead of teleporting around.
    const patches = [];
    const patchCount = smallScreen ? 5 : 8;
    for (let i = 0; i < patchCount; i++) {
      patches.push({
        x: viewW * (0.12 + 0.76 * ((i + 0.5) / patchCount)) + (Math.random() - 0.5) * viewW * 0.08,
        y: viewH * (0.22 + 0.55 * Math.random()),
      });
    }

    const count = reduceMotion ? 50 : smallScreen ? 85 : 130;
    beeStorm.length = 0;
    for (let i = 0; i < count; i++) {
      const patch = patches[i % patches.length];
      const bee = makeNaturalBee(
        patch.x + (Math.random() - 0.5) * 70,
        patch.y + (Math.random() - 0.5) * 50,
        patch.x,
        patch.y,
        0.35 + Math.random() * 0.85
      );
      bee.cruise = 22 + Math.random() * 38;
      bee.leash = 55 + Math.random() * 85;
      bee.patch = patch;
      bee.rehomeIn = 2.5 + Math.random() * 5;
      beeStorm.push(bee);
    }
  }

  function endBeeStorm() {
    beeStormActive = false;
    beeStorm.length = 0;
    document.body.classList.remove('bee-storm');
    beeStormHotspot.disabled = false;
  }

  function updateBeeStorm(dt) {
    if (!beeStormActive) return;
    beeStormTimer += dt;
    for (const b of beeStorm) {
      b.rehomeIn -= dt;
      // Now and then drift to a neighbouring bloom, like a real forager.
      if (b.rehomeIn <= 0) {
        const other = beeStorm[(Math.random() * beeStorm.length) | 0];
        if (other && other.patch) {
          b.homeX = other.patch.x + (Math.random() - 0.5) * 40;
          b.homeY = other.patch.y + (Math.random() - 0.5) * 30;
          b.patch = other.patch;
        }
        b.rehomeIn = 2.8 + Math.random() * 5.5;
      }
      stepNaturalBee(b, dt);
      // Keep them gently on-screen without hard wraps that feel random.
      b.x = clamp(b.x, 20, viewW - 20);
      b.y = clamp(b.y, 20, viewH - 20);
    }
    if (beeStormTimer >= BEE_STORM_SECONDS) endBeeStorm();
  }

  function drawBeeStorm() {
    if (!beeStormActive) return;
    // Soft fade in/out at the edges of the 15 seconds.
    let alpha = 1;
    if (beeStormTimer < 0.6) alpha = beeStormTimer / 0.6;
    else if (beeStormTimer > BEE_STORM_SECONDS - 1.2) {
      alpha = (BEE_STORM_SECONDS - beeStormTimer) / 1.2;
    }
    for (const b of beeStorm) {
      drawBeeBody(b.x, b.y, b.facing, b.wing, b.scale, alpha);
    }
  }

  function bindBeeStorm() {
    beeStormHotspot.addEventListener('click', (ev) => {
      ev.preventDefault();
      startBeeStorm();
    });
  }

  function bindBoss() {
    bossSummon.hidden = false;
    bossSummon.classList.remove('is-visible');

    bossSummon.addEventListener('click', (ev) => {
      ev.preventDefault();
      if (bossButtonMode === 'revert') revertAfterBoss();
      else if (bossButtonMode === 'summon') spawnBoss();
    });

    bossHit.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      hitBoss();
    });
  }

  function bindMissPrompt() {
    titleEl.addEventListener('click', (ev) => {
      const name = ev.target.closest('.name-btn');
      if (!name) return;
      ev.preventDefault();
      openMissDialog();
    });

    missYes.addEventListener('click', (ev) => {
      ev.preventDefault();
      answerMissYes();
    });

    // Clicking "no" quietly turns it into another "yes".
    missNo.addEventListener('click', (ev) => {
      ev.preventDefault();
      if (missNo.classList.contains('is-yes')) {
        answerMissYes();
        return;
      }
      missNo.textContent = 'yes';
      missNo.classList.add('is-yes');
      missNo.setAttribute('aria-label', 'yes');
    });

    missDialog.addEventListener('cancel', (ev) => {
      // Esc still dismisses, and resets the trick for next time.
      resetMissDialog();
    });

    missDialog.addEventListener('click', (ev) => {
      if (ev.target === missDialog) closeMissDialog();
    });
  }

  function bindBee() {
    const sampleVelocity = () => {
      const samples = bee.dragSamples;
      if (samples.length < 2) return { vx: 0, vy: 0 };
      const latest = samples[samples.length - 1];
      let earlier = samples[0];
      for (let i = samples.length - 2; i >= 0; i--) {
        if (latest.t - samples[i].t >= 40) {
          earlier = samples[i];
          break;
        }
      }
      const dt = Math.max(16, latest.t - earlier.t) / 1000;
      return {
        vx: (latest.x - earlier.x) / dt,
        vy: (latest.y - earlier.y) / dt,
      };
    };

    beeBtn.addEventListener('pointerdown', (ev) => {
      if (bee.mode === 'float' || bee.mode === 'return' || bee.mode === 'throw') {
        ev.preventDefault();
        ev.stopPropagation();
        bee.mode = 'drag';
        bee.pointerId = ev.pointerId;
        bee.dragMoved = 0;
        bee.dragSamples = [{ x: ev.clientX, y: ev.clientY, t: performance.now() }];
        bee.x = ev.clientX;
        bee.y = ev.clientY;
        bee.vx = 0;
        bee.vy = 0;
        bee.trail = [];
        bee.trailAcc = 0;
        beeBtn.style.cursor = 'grabbing';
        if (beeBtn.setPointerCapture) beeBtn.setPointerCapture(ev.pointerId);
      }
    });

    beeBtn.addEventListener('pointermove', (ev) => {
      if (bee.mode !== 'drag' || ev.pointerId !== bee.pointerId) return;
      const dx = ev.clientX - bee.x;
      const dy = ev.clientY - bee.y;
      bee.dragMoved += Math.hypot(dx, dy);
      bee.x = ev.clientX;
      bee.y = ev.clientY;
      if (Math.abs(dx) > 0.5) bee.facing = dx >= 0 ? 1 : -1;
      bee.dragSamples.push({ x: ev.clientX, y: ev.clientY, t: performance.now() });
      if (bee.dragSamples.length > 8) bee.dragSamples.shift();
    });

    const endDrag = (ev) => {
      if (bee.mode !== 'drag' || (ev && ev.pointerId !== bee.pointerId)) return;
      const nowT = (performance.now() - startTime) / 1000;
      const { vx, vy } = sampleVelocity();
      const speed = Math.hypot(vx, vy);
      bee.pointerId = null;
      beeBtn.style.cursor = '';

      // A short tap toggles the morph; a fling throws the bee.
      if (bee.dragMoved < 12 && speed < 280) {
        bee.mode = 'float';
        toggleMorph(nowT);
        return;
      }

      bee.mode = 'throw';
      bee.vx = clamp(vx, -2200, 2200);
      bee.vy = clamp(vy, -2200, 2200);
      if (Math.abs(bee.vx) > 20) bee.facing = bee.vx >= 0 ? 1 : -1;
    };

    beeBtn.addEventListener('pointerup', endDrag);
    beeBtn.addEventListener('pointercancel', endDrag);

    // Avoid a leftover click after a drag on some browsers.
    beeBtn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
    });
  }

  /* ------------------------------------------------------------------ *
   * Flip cards: each big digit is a trail of small spinning digits
   * laid along the strokes of the numeral.
   * ------------------------------------------------------------------ */

  // Stroke centre-lines for 0-9 on a 100 x 140 card.
  const DIGIT_PATHS = [
    'M50 16 C71 16 81 40 81 70 C81 100 71 124 50 124 C29 124 19 100 19 70 C19 40 29 16 50 16',
    'M31 39 L56 16 L56 124 M36 124 L76 124',
    'M21 45 C21 26 34 16 50 16 C67 16 79 27 79 44 C79 60 66 73 51 88 L21 124 L81 124',
    'M23 31 C30 20 40 16 51 16 C67 16 77 26 77 41 C77 57 65 67 47 68 C67 69 81 79 81 96 C81 113 67 124 50 124 C36 124 26 118 19 107',
    'M66 124 L66 16 L17 94 L85 94',
    'M76 16 L29 16 L23 67 C31 59 40 55 52 55 C70 55 81 69 81 90 C81 111 68 124 50 124 C36 124 26 118 19 107',
    'M74 22 C66 17 59 16 52 16 C31 16 19 41 19 82 C19 109 31 124 50 124 C68 124 81 111 81 92 C81 73 68 61 50 61 C34 61 23 71 19 86',
    'M19 16 L81 16 L45 124',
    'M50 67 C35 67 25 55 25 41 C25 26 36 16 50 16 C64 16 75 26 75 41 C75 55 65 67 50 67 C68 67 81 79 81 96 C81 113 68 124 50 124 C32 124 19 113 19 96 C19 79 32 67 50 67',
    'M26 118 C34 123 41 124 48 124 C69 124 81 99 81 58 C81 31 69 16 50 16 C32 16 19 29 19 48 C19 67 32 79 50 79 C66 79 77 69 81 54',
  ];
  const CARD_SPACING = 10.5;
  const CARD_ROWS = [-4.6, 4.6]; // two rows of numbers, either side of the centre-line
  const CARD_GLYPH = 0.28; // sprite size as a fraction of the card width

  let digitPoints = [];

  function buildDigitPoints() {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('width', '0');
    svg.setAttribute('height', '0');
    svg.style.position = 'absolute';
    svg.style.visibility = 'hidden';
    const path = document.createElementNS(ns, 'path');
    svg.appendChild(path);
    document.body.appendChild(svg);

    const rnd = mulberry32(2026);
    digitPoints = DIGIT_PATHS.map((d, digit) => {
      path.setAttribute('d', d);
      const length = path.getTotalLength();
      const closed = digit === 0;
      const count = Math.max(2, Math.round(length / CARD_SPACING) + (closed ? 0 : 1));
      const points = [];
      CARD_ROWS.forEach((offset, rowIndex) => {
        for (let i = 0; i < count; i++) {
          const stagger = rowIndex % 2 ? 0.5 : 0;
          const at = closed
            ? (length * (i + stagger)) / count
            : Math.min(length, (length * (i + stagger)) / (count - 1));
          const pt = path.getPointAtLength(at);
          const a = path.getPointAtLength(Math.max(0, at - 1));
          const b = path.getPointAtLength(Math.min(length, at + 1));
          const tl = Math.hypot(b.x - a.x, b.y - a.y) || 1;
          const x = pt.x - ((b.y - a.y) / tl) * offset;
          const y = pt.y + ((b.x - a.x) / tl) * offset;
          points.push({
            x: x / 100,
            y: y / 140,
            size: CARD_GLYPH * (0.92 + rnd() * 0.16),
            // Lit from above: cream at the top of the numeral, rose at its foot.
            row: rowFor('blush', 1 - (y / 140) * 0.62 + (rnd() - 0.5) * 0.12),
            rot: (rnd() - 0.5) * 0.7,
            rotV: 0.5 + rnd() * 0.9,
            flip: rnd() * TAU,
            flipV: (1.1 + rnd() * 1.8) * (rnd() < 0.5 ? -1 : 1),
          });
        }
      });
      return points;
    });

    svg.remove();
  }

  const cards = [];
  let cardW = 0;
  let cardH = 0;
  let cardDpr = 1;

  function makeCard() {
    const el = document.createElement('div');
    el.className = 'card';
    const layers = {};
    for (const [key, cls] of [
      ['top', 'half half--top'],
      ['bottom', 'half half--bottom'],
      ['flapTop', 'half flap flap--top'],
      ['flapBottom', 'half flap flap--bottom'],
    ]) {
      const half = document.createElement('div');
      half.className = cls;
      const cv = document.createElement('canvas');
      half.appendChild(cv);
      el.appendChild(half);
      layers[key] = cv.getContext('2d');
    }

    const card = {
      el,
      layers,
      seed: cards.length * 1.7,
      current: -1,
      previous: -1,
      flipping: false,
      timer: 0,
      finish() {
        clearTimeout(card.timer);
        card.flipping = false;
        card.previous = card.current;
        el.classList.remove('is-flipping');
      },
      set(value, animate) {
        if (value === card.current) return;
        if (card.flipping) card.finish();
        if (!animate || card.current < 0 || reduceMotion) {
          card.current = value;
          card.previous = value;
          return;
        }
        // Classic split-flap: the top of the new digit waits behind a flap
        // showing the old top; that flap falls, then a second flap carrying
        // the new bottom lands over the old bottom.
        card.previous = card.current;
        card.current = value;
        card.flipping = true;
        void el.offsetWidth;
        el.classList.add('is-flipping');
        card.timer = setTimeout(card.finish, FLIP_MS);
      },
      draw(t) {
        drawCardDigit(layers.top, card.current, t, card.seed);
        drawCardDigit(layers.bottom, card.previous, t, card.seed);
        if (card.flipping) {
          drawCardDigit(layers.flapTop, card.previous, t, card.seed);
          drawCardDigit(layers.flapBottom, card.current, t, card.seed);
        }
      },
    };
    cards.push(card);
    return card;
  }

  function drawCardDigit(g, digit, t, seed) {
    const w = cardW * cardDpr;
    const h = cardH * cardDpr;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, w, h);
    if (digit < 0 || !atlas) return;

    const cell = ATLAS_CELL;
    const points = digitPoints[digit];
    const spinT = t * SPIN_SCALE;
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      const size = p.size * w;
      const ang = p.rot + 0.25 * Math.sin(p.rotV * spinT + p.flip + seed);
      const flip = spinScaleX(p.flip + seed + p.flipV * spinT);
      const c = Math.cos(ang) * size;
      const s = Math.sin(ang) * size;
      g.setTransform(c * flip, s * flip, -s, c, p.x * w, p.y * h);
      // Each big numeral is drawn with small copies of itself.
      g.drawImage(atlas, digit * cell, p.row * cell, cell, cell, -0.5, -0.5, 1, 1);
    }
  }

  function resizeCards() {
    if (!cards.length) return;
    const rect = cards[0].el.getBoundingClientRect();
    cardW = rect.width;
    cardH = rect.height;
    cardDpr = Math.min(window.devicePixelRatio || 1, 3);
    for (const card of cards) {
      for (const key in card.layers) {
        const cv = card.layers[key].canvas;
        cv.width = Math.round(cardW * cardDpr);
        cv.height = Math.round(cardH * cardDpr);
      }
    }
  }

  /* ------------------------------------------------------------------ *
   * Countdown
   * ------------------------------------------------------------------ */

  const countdownEl = document.getElementById('countdown');
  const kickerEl = document.getElementById('kicker');
  const srTimeEl = document.getElementById('sr-time');
  const units = [];
  let lastSecond = -1;

  function remaining(nowMs) {
    const total = Math.max(0, Math.floor((TARGET.getTime() - nowMs) / 1000));
    return {
      total,
      days: Math.floor(total / 86400),
      hours: Math.floor(total / 3600) % 24,
      minutes: Math.floor(total / 60) % 60,
      seconds: total % 60,
    };
  }

  function buildCountdown() {
    const first = remaining(Date.now());
    const layout = [
      ['days', 'Days', Math.max(2, String(first.days).length)],
      ['hours', 'Hours', 2],
      ['minutes', 'Minutes', 2],
      ['seconds', 'Seconds', 2],
    ];
    for (const [key, label, digits] of layout) {
      const unit = document.createElement('div');
      unit.className = 'unit';
      const row = document.createElement('div');
      row.className = 'unit__cards';
      const unitCards = [];
      for (let i = 0; i < digits; i++) {
        const card = makeCard();
        row.appendChild(card.el);
        unitCards.push(card);
      }
      const caption = document.createElement('span');
      caption.className = 'unit__label';
      caption.textContent = label;
      unit.appendChild(row);
      unit.appendChild(caption);
      countdownEl.appendChild(unit);
      units.push({ key, cards: unitCards });
    }
  }

  function updateCountdown(animate) {
    const nowMs = Date.now();
    const left = remaining(nowMs);
    if (left.total === lastSecond) return;
    lastSecond = left.total;

    for (const unit of units) {
      const text = String(left[unit.key]).padStart(unit.cards.length, '0').slice(-unit.cards.length);
      unit.cards.forEach((card, i) => card.set(text.charCodeAt(i) - 48, animate));
    }

    if (left.total === 0) {
      kickerEl.textContent = 'No more counting. 13 December is here';
      srTimeEl.textContent = '13 December 2026 is here.';
      return;
    }

    srTimeEl.textContent =
      `${left.days} days, ${left.hours} hours, ${left.minutes} minutes and ` +
      `${left.seconds} seconds until 13 December 2026.`;
  }

  /* ------------------------------------------------------------------ *
   * Boot + main loop
   * ------------------------------------------------------------------ */

  let startTime = 0;
  let lastFrame = 0;

  function frame(now) {
    const t = (now - startTime) / 1000;
    const elapsed = now - lastFrame;
    const dt = Math.min(0.05, elapsed / 1000);
    lastFrame = now;

    updateCountdown(true);
    drawBouquet(t, dt);
    updateBee(t, dt);
    for (const card of cards) card.draw(t);

    // Give the device a few seconds, then thin the bouquet if it falls below ~25 fps.
    // (The bar sits under 30 fps so battery-saver frame caps do not trigger it.)
    if (t > 4 && elapsed < 250) {
      frameTimeSum += elapsed;
      if (++frameCount >= 60) {
        const average = frameTimeSum / frameCount;
        if (average > 40 && lodLimit > 0.45) lodLimit -= 0.1;
        frameCount = 0;
        frameTimeSum = 0;
      }
    }

    requestAnimationFrame(frame);
  }

  function start() {
    atlas = buildAtlas('"Cormorant Lining Digits", "Times New Roman", Times, serif');

    buildBouquet();
    assignRingTargets();
    measureBouquet();
    const n = particles.length;
    order = Array.from({ length: n }, (_, i) => i);
    depth = new Float32Array(n);
    screenX = new Float32Array(n);
    screenY = new Float32Array(n);
    screenS = new Float32Array(n);
    screenA = new Float32Array(n);

    buildDigitPoints();
    buildCountdown();
    updateCountdown(false);

    resizeCanvas();
    resizeCards();
    window.addEventListener('resize', () => {
      resizeCanvas();
      resizeCards();
    });
    bindDrag();
    bindBee();
    bindMissPrompt();
    bindBoss();
    bindBeeStorm();

    startTime = performance.now();
    lastFrame = startTime;
    requestAnimationFrame(frame);
  }

  // The glyph sprites are drawn with the page's serif, so wait for it (briefly).
  const fontReady =
    document.fonts && document.fonts.load
      ? Promise.race([
          document.fonts.load('700 40px "Cormorant Lining Digits"', '0123456789'),
          new Promise((resolve) => setTimeout(resolve, 1500)),
        ]).catch(() => {})
      : Promise.resolve();

  fontReady.then(start);
})();
