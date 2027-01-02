    /* ── THE BOOK ──
       A hard-backed school reader drawn with WebGL. The cover swings on its hinge,
       then the leaves turn. Each leaf is a strip that keeps its own length, so it
       curls like paper (the lighting follows the approach in js/paper.js).
       It can be dragged or tapped, and leans with the pointer or the phone. */
    (function () {
      'use strict';
      const canvas = document.getElementById('book');
      const stage = document.getElementById('book-stage');
      const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
      const gl = canvas.getContext('webgl', { antialias: true, alpha: true, premultipliedAlpha: true });

      // The sign-in code waits for this so the opening can be seen.
      window.bookShown = new Promise(done => setTimeout(done, !gl || still ? 900 : 3000));
      if (!gl) { document.body.classList.add('no-book'); return; }

      const HH = 0.69;            // half the page height (page width is 1)
      const T = 0.1;              // thickness of the pages
      const TB = 0.026;           // thickness of a cover board
      const OV = 0.036;           // how far the boards overhang the pages
      const DIST = 6.5;           // camera distance

      /* ── printed artwork ── */
      const small = Math.min(screen.width, screen.height) < 700;
      const TW = small ? 512 : 1024, TH = TW === 512 ? 1024 : 1024;
      const PW = 1000, PH = 1380; // drawing units for one page
      const INK = '#22283a', NAVY = '#172c58', RED = '#98232f', GOLD = '#d9b66a';
      const SERIF = "'DM Serif Display', Georgia, serif", SANS = "'DM Sans', system-ui, sans-serif";
      const crest = new Image();

      let seed = 7;
      const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      function sheet(base, fibres) {
        const c = document.createElement('canvas'); c.width = TW; c.height = TH;
        const g = c.getContext('2d');
        g.scale(TW / PW, TH / PH);
        g.fillStyle = base; g.fillRect(0, 0, PW, PH);
        for (let i = 0; i < fibres; i++) {
          g.fillStyle = rnd() > .5 ? 'rgba(255,255,255,.10)' : 'rgba(70,52,24,.055)';
          g.fillRect(rnd() * PW, rnd() * PH, 1 + rnd() * 5, 1 + rnd() * 1.6);
        }
        g.textAlign = 'center'; g.textBaseline = 'alphabetic';
        return { c, g };
      }
      function write(g, text, x, y, size, font, colour, weight) {
        g.font = `${weight || 400} ${size}px ${font || SERIF}`; g.fillStyle = colour || INK; g.fillText(text, x, y);
      }
      function rule(g, x1, y, x2, colour, w) { g.fillStyle = colour; g.fillRect(x1, y, x2 - x1, w || 2); }
      // the crest file has wide empty margins, so only its middle is drawn
      function drawCrest(g, cx, cy, h) {
        if (crest.naturalWidth) g.drawImage(crest, 90, 20, 320, 430, cx - h * .372, cy - h / 2, h * .744, h);
      }
      function heading(g, title, number) {
        write(g, title, 500, 190, 74);
        rule(g, 440, 232, 560, RED, 4);
        write(g, String(number), 500, 1300, 30, SANS, '#6d6a62');
      }

      /* A primary school reader: contents, then lessons with their exercises.
         Every page shares one grid and one set of type sizes. Left pages are the
         odd ones; the wider margin is always at the binding. */
      const LINE = 'rgba(34,40,58,.35)', MUTED = '#5f5b53';
      const OUTER = 88, INNER = 130, WIDE = PW - OUTER - INNER;
      const edge = n => (n % 2 ? OUTER : INNER);

      function type(g, text, x, y, size, o) {
        o = o || {};
        g.font = `${o.style || ''} ${o.weight || 400} ${size}px ${o.font || SERIF}`;
        g.fillStyle = o.colour || INK; g.textAlign = o.align || 'left';
        g.fillText(text, x, y);
      }
      const sans = (g, text, x, y, size, o) => type(g, text, x, y, size, Object.assign({ font: SANS }, o));
      const lines = (g, list, x, y, size, step, o) => list.forEach((t, i) => sans(g, t, x, y + i * step, size, o));
      // running head, lesson title and page number
      function lesson(g, n, subject, title) {
        const x = edge(n);
        sans(g, subject, x, 104, 30, { weight: 600, colour: NAVY });
        rule(g, x, 126, x + WIDE, NAVY, 3);
        type(g, title, x, 222, 66);
        sans(g, String(n), n % 2 ? x : x + WIDE, 1310, 32, { align: n % 2 ? 'left' : 'right' });
        return x;
      }
      const task = (g, text, x, y) => sans(g, text, x, y, 36, { weight: 700 });
      const blank = (g, x1, y, x2) => rule(g, x1, y, x2, LINE, 2);
      // numbered questions, each with a line to write on
      function questions(g, list, x, y, step) {
        list.forEach((q, i) => {
          const top = y + i * step;
          sans(g, `${i + 1}.`, x, top, 36);
          sans(g, q, x + 52, top, 36);
          blank(g, x + 52, top + 68, x + WIDE);
        });
      }
      function grid2(g, x, y, widths, height, rows) {
        const total = widths.reduce((a, b) => a + b, 0);
        g.strokeStyle = LINE; g.lineWidth = 2;
        rows.forEach((row, r) => {
          let left = x;
          if (!r) { g.fillStyle = 'rgba(23,44,88,.09)'; g.fillRect(x, y, total, height); }
          row.forEach((cell, c) => {
            g.strokeRect(left, y + r * height, widths[c], height);
            sans(g, cell, left + widths[c] / 2, y + r * height + height / 2 + 12, 34, { align: 'center', weight: r ? 400 : 700 });
            left += widths[c];
          });
        });
      }
      // a sum set out in columns, as it is written in an exercise book
      function sum(g, right, y, top, sign, bottom, answer) {
        sans(g, top, right, y, 48, { align: 'right' });
        sans(g, sign, right - 112, y + 58, 48);
        sans(g, bottom, right, y + 58, 48, { align: 'right' });
        rule(g, right - 120, y + 78, right + 6, INK, 3);
        if (answer) sans(g, answer, right, y + 132, 48, { align: 'right', weight: 700 });
        rule(g, right - 120, y + 150, right + 6, INK, 3);
      }

      const PAGES = [
        g => { const x = INNER;                                        // contents
          type(g, 'Contents', x, 222, 80);
          rule(g, x, 262, x + WIDE, NAVY, 3);
          let y = 352;
          [['English', [['Reading: Market day', '1'], ['Grammar: Nouns', '3']]],
           ['Mathematics', [['Addition and subtraction', '4'], ['Multiplication tables', '5'], ['Plane shapes', '6']]],
           ['Basic Science', [['Parts of a plant', '7'], ['Revision', '8']]]].forEach(([subject, rows]) => {
            sans(g, subject, x, y, 38, { weight: 700, colour: NAVY }); y += 70;
            rows.forEach(([name, page]) => {
              sans(g, name, x, y, 36); sans(g, page, x + WIDE, y, 36, { align: 'right' });
              blank(g, x, y + 24, x + WIDE); y += 74;
            });
            y += 50;
          }); },
        g => { const x = lesson(g, 1, 'English · Reading', 'Market day');
          task(g, 'Read the passage.', x, 300);
          lines(g, ['On Saturday morning, Tunde went', 'to the market with his grandmother.', 'She carried a big basket. Tunde',
            'carried a small one.'], x, 384, 40, 60);
          lines(g, ['First, they bought three tubers of', 'yam. Next, they bought pepper,', 'tomatoes and onions. The tomato',
            'seller gave Tunde one extra', 'tomato and smiled at him.'], x, 650, 40, 60);
          lines(g, ['On the way home it began to rain.', 'Grandmother opened her umbrella,', 'and they walked under it together.'], x, 976, 40, 60); },
        g => { const x = lesson(g, 2, 'English · Comprehension', 'Questions');
          task(g, 'Answer in complete sentences.', x, 300);
          questions(g, ['Which day did they go to market?', 'Who did Tunde go with?', 'How many tubers of yam did they buy?',
            'What did the tomato seller give him?', 'What happened on the way home?'], x, 388, 170); },
        g => { const x = lesson(g, 3, 'English · Grammar', 'Nouns');
          lines(g, ['A noun is the name of a person,', 'animal, place or thing.'], x, 304, 40, 58);
          grid2(g, x, 420, [WIDE / 2, WIDE / 2], 74, [['Kind of name', 'Examples'], ['Person', 'teacher, Ada'],
            ['Animal', 'goat, hen'], ['Place', 'school, Lagos'], ['Thing', 'chair, book']]);
          task(g, 'Underline the nouns.', x, 872);
          ['The boy kicked a ball.', 'My mother cooks rice.', 'A bird sat on the roof.', 'Bola reads in the library.']
            .forEach((t, i) => sans(g, `${i + 1}.  ${t}`, x, 954 + i * 76, 40)); },
        g => { const x = lesson(g, 4, 'Mathematics', 'Add and subtract');
          task(g, 'Study these examples.', x, 300);
          sum(g, x + 250, 376, '47', '+', '28', '75');
          sum(g, x + 620, 376, '63', '−', '25', '38');
          task(g, 'Now work these.', x, 620);
          [['36', '+', '45'], ['58', '+', '27'], ['72', '−', '38'], ['90', '−', '46']].forEach((s, i) =>
            sum(g, x + (i % 2 ? 620 : 250), 696 + Math.floor(i / 2) * 210, s[0], s[1], s[2]));
          lines(g, ['Ada had ₦50. She bought a pencil', 'for ₦35. How much was left?'], x, 1136, 36, 50);
          blank(g, x, 1244, x + WIDE); },
        g => { const x = lesson(g, 5, 'Mathematics', 'Times tables');
          task(g, 'Say them aloud, then learn them.', x, 300);
          const rows = [['×', '2', '3', '4', '5']];
          for (let i = 1; i <= 12; i++) rows.push([String(i), ...[2, 3, 4, 5].map(n => String(n * i))]);
          grid2(g, x, 340, Array(5).fill(WIDE / 5), 60, rows);
          sans(g, '4 × 7 = ____        5 × 9 = ____', x, 1200, 38); },
        g => { const x = lesson(g, 6, 'Mathematics', 'Plane shapes');
          g.strokeStyle = INK; g.lineWidth = 5; g.textAlign = 'center';
          const poly = (cx, cy, pts) => { g.beginPath(); pts.forEach(([a, b], i) => g[i ? 'lineTo' : 'moveTo'](cx + a, cy + b)); g.closePath(); g.stroke(); };
          const a = x + 195, b = x + 587;
          poly(a, 390, [[0, -80], [95, 75], [-95, 75]]);
          poly(b, 390, [[-78, -78], [78, -78], [78, 78], [-78, 78]]);
          poly(a, 640, [[-120, -68], [120, -68], [120, 68], [-120, 68]]);
          poly(b, 640, [0, 1, 2, 3, 4].map(i => [88 * Math.sin(i * 1.2566), -88 * Math.cos(i * 1.2566)]));
          [['Triangle', a, 516], ['Square', b, 516], ['Rectangle', a, 766], ['Pentagon', b, 766]]
            .forEach(([t, cx, cy]) => sans(g, t, cx, cy, 34, { align: 'center' }));
          task(g, 'Complete the table.', x, 850);
          grid2(g, x, 884, [WIDE * .46, WIDE * .27, WIDE * .27], 66, [['Shape', 'Sides', 'Corners'], ['Triangle', '3', '3'],
            ['Square', '', ''], ['Rectangle', '', ''], ['Pentagon', '', '']]); },
        g => { const x = lesson(g, 7, 'Basic Science', 'Parts of a plant');
          const cx = x + 330;
          g.strokeStyle = INK; g.lineWidth = 6; g.lineCap = 'round';
          const path = f => { g.beginPath(); f(); g.stroke(); };
          path(() => { g.moveTo(cx, 420); g.lineTo(cx, 760); });                                   // stem
          [-1, 1].forEach(d => path(() => { const y = d < 0 ? 610 : 550;                            // leaves
            g.moveTo(cx, y); g.quadraticCurveTo(cx + d * 70, y - 90, cx + d * 180, y - 45);
            g.quadraticCurveTo(cx + d * 90, y + 30, cx, y); g.lineTo(cx + d * 130, y - 34); }));
          for (let i = 0; i < 6; i++) path(() => g.ellipse(cx + 48 * Math.cos(i * Math.PI / 3), 372 + 48 * Math.sin(i * Math.PI / 3), 34, 22, i * Math.PI / 3, 0, 7));
          path(() => g.arc(cx, 372, 20, 0, 7));
          g.lineWidth = 4;
          [[-90, 150], [-35, 185], [30, 180], [95, 140]].forEach(([dx, dy]) => path(() => { g.moveTo(cx, 760); g.quadraticCurveTo(cx + dx * .3, 830, cx + dx, 760 + dy); }));
          rule(g, x + 90, 758, x + 580, INK, 3);
          [['flower', 80, 372], ['leaf', 180, 505], ['stem', 8, 690], ['root', 70, 870]].forEach(([t, dx, y]) => {
            rule(g, cx + dx, y, x + 590, LINE, 2); sans(g, t, x + 606, y + 12, 36); });
          lines(g, ['The roots hold the plant in the soil', 'and take in water. The stem carries', 'water to the leaves. The leaves make',
            'food using sunlight. The flower', 'makes seeds.'], x, 1018, 38, 54); },
        g => { const x = lesson(g, 8, 'Basic Science', 'Revision');
          task(g, 'Fill in the blank spaces.', x, 300);
          g.strokeStyle = LINE; g.lineWidth = 2; g.strokeRect(x, 340, WIDE, 86);
          sans(g, 'leaves      roots      stem      flower', x + WIDE / 2, 396, 36, { align: 'center' });
          [['The', 'take in water.'], ['The', 'make food.'], ['The', 'makes seeds.'], ['The', 'holds up the leaves.']].forEach(([a, b], i) => {
            const y = 526 + i * 108;
            sans(g, `${i + 1}.  ${a}`, x, y, 38); blank(g, x + 140, y + 8, x + 360); sans(g, b, x + 376, y, 38);
          });
          task(g, 'Draw a plant and label its parts.', x, 996);
          g.strokeStyle = LINE; g.strokeRect(x, 1028, WIDE, 236); }
      ];
      const LEAVES = (PAGES.length - 1) / 2;   // the book has a last page; it does not go round again

      function coverArt() {
        const { c, g } = sheet('#152750', 0);
        for (let y = 0; y < PH; y += 4) { g.fillStyle = y % 8 ? 'rgba(255,255,255,.030)' : 'rgba(0,0,0,.09)'; g.fillRect(0, y, PW, 2); }
        for (let x = 0; x < PW; x += 4) { g.fillStyle = x % 8 ? 'rgba(255,255,255,.022)' : 'rgba(0,0,0,.07)'; g.fillRect(x, 0, 2, PH); }
        for (let i = 0; i < 9000; i++) { g.fillStyle = rnd() > .5 ? 'rgba(255,255,255,.05)' : 'rgba(0,0,0,.1)'; g.fillRect(rnd() * PW, rnd() * PH, 3, 3); }
        g.fillStyle = 'rgba(0,0,0,.28)'; g.fillRect(52, 0, 10, PH);          // pressed hinge groove
        g.fillStyle = 'rgba(255,255,255,.10)'; g.fillRect(62, 0, 4, PH);
        const cx = 530, mid = { align: 'center', colour: GOLD };
        type(g, 'Primary School', cx, 240, 92, mid);
        type(g, 'Reader', cx, 400, 180, mid);
        rule(g, 190, 470, 870, GOLD, 3);
        sans(g, 'English · Mathematics · Basic Science', cx, 540, 36, mid);
        g.beginPath(); g.arc(cx, 830, 165, 0, 7); g.fillStyle = '#f4efe2'; g.fill();
        drawCrest(g, cx, 830, 260);
        type(g, 'Fahmid Nursery and', cx, 1150, 52, mid);
        type(g, 'Primary School', cx, 1218, 52, mid);
        return c;
      }
      // inside the front cover: plain paper with the owner's label
      function endpaper() {
        const { c, g } = sheet('#e4dbc4', 2500);
        g.fillStyle = '#f7f2e6'; g.fillRect(150, 380, 700, 520);
        g.strokeStyle = NAVY; g.lineWidth = 3; g.strokeRect(170, 400, 660, 480);
        sans(g, 'This book belongs to', 500, 490, 42, { weight: 700, align: 'center', colour: NAVY });
        [['Name', 610], ['Class', 710], ['School', 810]].forEach(([t, y]) => { sans(g, t, 215, y, 36); blank(g, 345, y + 6, 785); });
        return c;
      }

      /* ── GL ── */
      const compile = (type, src) => { const sh = gl.createShader(type); gl.shaderSource(sh, src); gl.compileShader(sh); return sh; };
      const prog = gl.createProgram();
      gl.attachShader(prog, compile(gl.VERTEX_SHADER, `
        attribute vec3 p, q; attribute vec2 uv;
        uniform vec2 view, centre, rot; uniform float focal, panX;
        varying vec2 v; varying vec3 n, at;
        void main() {
          vec3 a = vec3(p.x - panX, p.y, p.z * .72);   // lifting leaves stay clear of the heading
          float cy = cos(rot.y), sy = sin(rot.y), cp = cos(rot.x), sp = sin(rot.x);
          a = vec3(a.x * cy + a.z * sy, a.y, a.z * cy - a.x * sy);
          a = vec3(a.x, a.y * cp + a.z * sp, a.z * cp - a.y * sp);
          float w = ${DIST.toFixed(1)} - a.z;
          v = uv; at = p;
          n = vec3(q.x * cy + q.z * sy, q.y, q.z * cy - q.x * sy);
          gl_Position = vec4((a.x * focal + (centre.x - view.x * .5) * w) * 2.0 / view.x,
                             (a.y * focal + (view.y * .5 - centre.y) * w) * 2.0 / view.y,
                             -a.z / 9.0 * w, w);
        }`));
      gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, `
        precision mediump float;
        uniform sampler2D front, back; uniform int mode;
        uniform vec3 colour; uniform vec2 shade; uniform vec4 box; 
        varying vec2 v; varying vec3 n, at;
        void main() {
          if (mode == 4) {                       /* soft shadow on the desk */
            vec2 d = abs(at.xy - box.xy) - box.zw;
            float far = length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
            float a = .30 * (1.0 - smoothstep(-.05, .17, far)) + .22 * (1.0 - smoothstep(-.02, .025, far));
            gl_FragColor = vec4(vec3(.11, .08, .05) * a, a); return;
          }
          vec3 N = normalize(n);
          bool face = gl_FrontFacing;
          if (!face) N = -N;
          vec3 L = normalize(vec3(-.42, .5, .76));
          float light = clamp(1.0 + (dot(N, L) - L.z) * .55, .55, 1.12);
          vec3 c = colour;
          if (mode == 0 || mode == 1) {
            c = face ? texture2D(front, v).rgb : texture2D(back, vec2(1.0 - v.x, v.y)).rgb;
          }
          if (mode == 0) {                       /* paper: gutter and the shadow of a turning leaf */
            float u = face ? v.x : 1.0 - v.x;
            if (shade.x > -5.0) u = abs(at.x);
            c *= mix(.70, 1.0, smoothstep(0.0, .17, u));
            if (shade.x > -5.0) c *= 1.0 - shade.y * (1.0 - smoothstep(shade.x - .06, shade.x + .2, u));
          }
          if (mode == 2) {                       /* the edges of many sheets */
            float line = fract(sin(floor(at.z * 620.0) * 91.7) * 437.5);
            c *= .84 + .2 * line;
          }
          c *= light;
          if (mode == 1) {                       /* gold foil catches the light */
            float foil = smoothstep(.12, .3, c.r - c.b) * step(.4, c.r) * (1.0 - step(.88, c.g));
            vec3 H = normalize(L + vec3(0.0, 0.0, 1.0));
            c += foil * vec3(1.0, .86, .55) * pow(max(dot(N, H), 0.0), 18.0) * .45;
            c += pow(max(dot(N, H), 0.0), 40.0) * .05;
          }
          gl_FragColor = vec4(c, 1.0);
        }`));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { console.warn(gl.getProgramInfoLog(prog)); document.body.classList.add('no-book'); return; }
      gl.useProgram(prog);
      const loc = {};
      ['p', 'q', 'uv'].forEach(a => { loc[a] = gl.getAttribLocation(prog, a); gl.enableVertexAttribArray(loc[a]); });
      ['view', 'centre', 'rot', 'focal', 'panX', 'front', 'back', 'mode', 'colour', 'shade', 'box'].forEach(u => loc[u] = gl.getUniformLocation(prog, u));
      gl.uniform1i(loc.front, 0); gl.uniform1i(loc.back, 1);
      const vbo = gl.createBuffer(), ibo = gl.createBuffer();
      gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      const aniso = gl.getExtension('EXT_texture_filter_anisotropic');

      function texture(art, tex) {
        tex = tex || gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, art);
        gl.generateMipmap(gl.TEXTURE_2D);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        if (aniso) gl.texParameterf(gl.TEXTURE_2D, aniso.TEXTURE_MAX_ANISOTROPY_EXT, 8);
        return tex;
      }
      let pageTex = [], coverTex, endTex;
      // The bookmark lies beside the spine of page 2 (the right-hand side of pages 1 and 2).
      function ribbon(g) {
        g.fillStyle = 'rgba(60,20,20,.16)'; g.fillRect(14, 0, 30, 1352);
        g.fillStyle = '#a02532';
        g.beginPath(); g.moveTo(10, 0); g.lineTo(38, 0); g.lineTo(38, 1372); g.lineTo(24, 1346); g.lineTo(10, 1372); g.closePath(); g.fill();
        g.fillStyle = 'rgba(255,255,255,.14)'; g.fillRect(16, 0, 5, 1346);
      }
      function print() {
        seed = 7;
        pageTex = PAGES.map((paint, i) => { const s = sheet('#f7f2e6', 2600); paint(s.g); if (i === 2) ribbon(s.g); return texture(s.c, pageTex[i]); });
        coverTex = texture(coverArt(), coverTex);
        endTex = texture(endpaper(), endTex);
      }

      /* ── drawing primitives ── */
      // A grid of cols × rows points; point(u, v) returns [x, y, z]. v runs down the page.
      function grid(cols, rows, point) {
        const P = [], data = new Float32Array((cols + 1) * (rows + 1) * 8), idx = [];
        for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) P.push(point(i / cols, j / rows));
        const W = cols + 1;
        for (let j = 0; j <= rows; j++) for (let i = 0; i <= cols; i++) {
          const k = j * W + i;
          const l = P[i ? k - 1 : k], r = P[i < cols ? k + 1 : k], t = P[j ? k - W : k], b = P[j < rows ? k + W : k];
          const ax = b[0] - t[0], ay = b[1] - t[1], az = b[2] - t[2], bx = r[0] - l[0], by = r[1] - l[1], bz = r[2] - l[2];
          let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
          const d = Math.hypot(nx, ny, nz) || 1;
          data.set([P[k][0], P[k][1], P[k][2], nx / d, ny / d, nz / d, i / cols, j / rows], k * 8);
          if (i < cols && j < rows) idx.push(k, k + W, k + 1, k + 1, k + W, k + W + 1);
        }
        gl.bindBuffer(gl.ARRAY_BUFFER, vbo); gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(idx), gl.DYNAMIC_DRAW);
        gl.vertexAttribPointer(loc.p, 3, gl.FLOAT, false, 32, 0);
        gl.vertexAttribPointer(loc.q, 3, gl.FLOAT, false, 32, 12);
        gl.vertexAttribPointer(loc.uv, 2, gl.FLOAT, false, 32, 24);
        gl.drawElements(gl.TRIANGLES, idx.length, gl.UNSIGNED_SHORT, 0);
      }
      const quad = (a, b, c, d) => grid(1, 1, (u, v) => (v ? (u ? d : c) : (u ? b : a)));
      const rgb = (r, g, b) => gl.uniform3f(loc.colour, r / 255, g / 255, b / 255);
      function bind(front, back) {
        gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, back);
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, front);
      }
      const ease = x => x < 0 ? 0 : x > 1 ? 1 : x * x * (3 - 2 * x);
      const dip = u => .3 + .7 * Math.sin(Math.min(1, u / .22) * Math.PI / 2);   // pages sink into the spine

      /* ── state ── */
      const book = { open: still ? 1 : 0, L: still ? 1 : 0, R: still ? 1 : 0, leaves: [] };
      let start = 0, nextTurn = 0, held = null, lean = { x: 0, y: 0, tx: 0, ty: 0 };
      let view = { w: 0, h: 0, cx: 0, cy: 0, unit: 1, pan: .5, pitch: .46 };
      const pageAt = i => pageTex[Math.max(0, Math.min(pageTex.length - 1, i))];
      const leftHeight = () => Math.min(.034, .006 + book.L * .006);
      const rightHeight = () => T;

      /* ── one board of the cover: hinge on x = 0, swung by angle a ── */
      function board(a, zHinge, outer, inner) {
        const c = Math.cos(a), s = Math.sin(a), w = 1 + OV, h = HH + OV;
        const at = (r, y, th) => [r * c - th * s, y, zHinge + r * s + th * c];
        gl.uniform2f(loc.shade, -9, 0);
        gl.uniform1i(loc.mode, 1); bind(outer, outer);
        // outer face points away from the pages; drawn first as seen from that side
        grid(1, 1, (u, v) => at(u * w, h - v * 2 * h, TB));
        gl.uniform1i(loc.mode, 3); rgb(17, 31, 64);
        quad(at(w, h, TB), at(w, h, 0), at(w, -h, TB), at(w, -h, 0));
        quad(at(0, -h, TB), at(w, -h, TB), at(0, -h, 0), at(w, -h, 0));
        quad(at(0, h, 0), at(w, h, 0), at(0, h, TB), at(w, h, TB));
        quad(at(0, h, 0), at(w, h, 0), at(0, -h, 0), at(w, -h, 0));       // cloth turned over the edge
        if (inner) {
          gl.uniform1i(loc.mode, 0); bind(inner, inner);
          const m = OV * .75;
          grid(1, 1, (u, v) => at(u * (w - m), (h - m) - v * 2 * (h - m), -.0015));
        }
      }

      /* ── a resting stack of pages on one side (dir = 1 right, -1 left) ── */
      function stack(dir, height, tex, shade, shadeStrength) {
        const x = u => dir * u, top = u => TB + height * dip(u);
        gl.uniform1i(loc.mode, 0); bind(tex, tex);
        gl.uniform2f(loc.shade, shade, shadeStrength);
        if (dir > 0) grid(28, 2, (u, v) => [u, HH - v * 2 * HH, top(u)]);
        else grid(28, 2, (u, v) => [u - 1, HH - v * 2 * HH, top(1 - u)]);
        gl.uniform1i(loc.mode, 2); rgb(236, 228, 207);
        grid(28, 1, (u, v) => [x(u), -HH, v ? TB : top(u)]);
        grid(28, 1, (u, v) => [x(u), HH, v ? top(u) : TB]);
        quad([x(1), HH, top(1)], [x(1), HH, TB], [x(1), -HH, top(1)], [x(1), -HH, TB]);
      }

      /* ── a leaf in the air ── */
      function leafPoints(leaf, lift) {
        const COLS = 34, ROWS = 8, theta = leaf.p * Math.PI, rows = [];
        for (let j = 0; j <= ROWS; j++) {
          const v = j / ROWS, row = [];
          // the lower corner leads, as when a finger catches it
          const lag = leaf.lag * (1 - .5 * (v - .5));
          let x = 0, z = 0;
          for (let i = 0; i <= COLS; i++) {
            const u = i / COLS;
            const base = TB + (rightHeight() * (1 - leaf.p) + leftHeight() * leaf.p) * dip(u) + lift;
            row.push([x, HH - v * 2 * HH, base + z]);
            const um = (i + .5) / COLS;
            const a = Math.max(0, Math.min(Math.PI, theta - lag * um * um * 1.5 + lag * .28));
            const eased = theta + (a - theta) * ease(Math.min(leaf.p, 1 - leaf.p) * 9);
            x += Math.cos(eased) / COLS; z += Math.sin(eased) / COLS;
          }
          rows.push(row);
        }
        return { COLS, ROWS, rows };
      }

      function draw() {
        gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        const o = ease(book.open), a = o * Math.PI;
        gl.uniform2f(loc.view, view.w, view.h); gl.uniform2f(loc.centre, view.cx, view.cy);
        gl.uniform2f(loc.rot, view.pitch + lean.y, lean.x);
        gl.uniform1f(loc.focal, view.unit * DIST); gl.uniform1f(loc.panX, view.pan);

        // shadow on the desk grows to the left as the cover lands
        const reach = (1 + OV) * ease(o * 1.4 - .4);
        gl.depthMask(false); gl.uniform1i(loc.mode, 4);
        gl.uniform4f(loc.box, (1 + OV - reach) / 2 + .025, -.035, (1 + OV + reach) / 2, HH + OV);
        quad([-1.5, 1.2, 0], [1.5, 1.2, 0], [-1.5, -1.2, 0], [1.5, -1.2, 0]);
        gl.depthMask(true);

        board(0, 0, coverTex, null);                                        // back board (hidden under the pages)
        gl.uniform1i(loc.mode, 3); rgb(19, 35, 72);                          // back board's top face round the pages
        quad([0, HH + OV, TB - .001], [1 + OV, HH + OV, TB - .001], [0, -HH - OV, TB - .001], [1 + OV, -HH - OV, TB - .001]);

        const zh = TB + T * (1 + Math.cos(a)) / 2;
        rgb(17, 31, 64);                                                    // spine cloth
        grid(8, 1, (u, v) => [-.045 * Math.sin(u * Math.PI) * (1 - o * .7), (HH + OV) * (v ? -1 : 1), u * zh]);

        // shadows thrown by leaves onto the two stacks
        let sr = -9, sl = -9, kr = 0, kl = 0;
        const flying = book.leaves.map((leaf, i) => {
          const m = leafPoints(leaf, .002 + (leaf.p < .5 ? book.leaves.length - i : i) * .0012);
          const tip = m.rows[m.ROWS >> 1][m.COLS][0], s = .34 * Math.sin(leaf.p * Math.PI);
          if (tip > -.25 && s > kr) { kr = s; sr = Math.max(0, tip); }
          if (tip < .25 && s > kl) { kl = s; sl = Math.max(0, -tip); }
          return { leaf, m };
        });
        if (o < .999) { kr = .42 * Math.sin(a); sr = Math.max(0, Math.cos(a)); }

        stack(1, rightHeight(), pageAt(book.R * 2), sr, kr);
        if (book.L > 0) stack(-1, leftHeight(), pageAt(book.L * 2 - 1), sl, kl);

        flying.forEach(({ leaf, m }) => {
          gl.uniform1i(loc.mode, 0); gl.uniform2f(loc.shade, -9, 0);
          bind(pageAt(leaf.i * 2), pageAt(leaf.i * 2 + 1));
          grid(m.COLS, m.ROWS, (u, v) => m.rows[Math.round(v * m.ROWS)][Math.round(u * m.COLS)]);
        });

        board(a, zh, coverTex, endTex);                                      // the front cover
      }

      /* ── motion ──
         Leaves in the air are kept in page order. Only the newest one may be on
         its way back, so two leaves can never have to pass through each other. */
      const newest = () => book.leaves[book.leaves.length - 1];
      function addLeaf() {
        if (book.R >= LEAVES || book.leaves.length >= 3) return null;
        const leaf = { i: book.R, p: 0, v: 0, lag: 0, to: 1, k: 13, d: 6.6 };
        book.R++; book.leaves.push(leaf); return leaf;
      }
      function takeBack() {
        if (book.L < 1 || book.leaves.length) return null;
        book.L--;
        const leaf = { i: book.L, p: 1, v: 0, lag: 0, to: 0, k: 22, d: 9 };
        book.leaves.push(leaf); return leaf;
      }
      // The leaf a touch or key acts on: forward (+1) or back (-1).
      function leafFor(dir) {
        const last = newest();
        if (dir > 0) {
          if (last && last.to === 0) { last.to = 1; return last; }   // it was falling back: send it on
          return addLeaf();
        }
        if (last) { last.to = 0; return last; }                      // still in the air: turn it round
        return takeBack();
      }
      function land() {
        while (book.leaves.length && book.leaves[0].to === 1 && book.leaves[0].p > .992 && (!held || held.leaf !== book.leaves[0])) { book.leaves.shift(); book.L++; }
        let last = newest();
        while (last && last.to === 0 && last.p < .008 && (!held || held.leaf !== last)) { book.leaves.pop(); book.R--; last = newest(); }
      }

      // Shuts the book: the left-hand page rides over with the cover.
      let closing = null;
      function shut(dt) {
        closing.t = Math.min(1, closing.t + dt / .95);
        book.open = 1 - closing.t;
        const limit = Math.max(0, ease(book.open) - .035);
        book.leaves.forEach(leaf => {
          leaf.p = Math.min(leaf.p, limit);
          leaf.lag = Math.sin(leaf.p * Math.PI) * -.35;
        });
        if (closing.t === 1) { book.leaves = []; closing.done(); closing.done = () => {}; }
      }
      window.closeBook = () => new Promise(done => {
        if (still || lost) return done();
        held = null; lean.tx = lean.ty = 0;
        if (book.L > 0) { book.leaves.unshift({ i: book.L - 1, p: 1, v: 0, lag: 0, to: 0, k: 0, d: 0 }); book.L = 0; }
        closing = { t: 0, done };
        setTimeout(done, 1600);                       // a hidden tab draws no frames
      });

      function step(dt, now) {
        if (closing) { shut(dt); lean.x *= .9; lean.y *= .9; frame(); return; }
        const t = (now - start) / 1000;
        if (!still && book.open < 1) book.open = Math.max(book.open, Math.min(1, (t - .45) / 1.35));
        const last = newest();
        if (!still && !held && book.open >= 1 && now > nextTurn && book.leaves.length < 2 && (!last || last.to === 1)) {
          if (addLeaf()) nextTurn = now + 1150;
        }
        for (let n = 0; n < book.leaves.length; n++) {
          const leaf = book.leaves[n], before = leaf.p;
          if (!held || held.leaf !== leaf) {
            leaf.v += ((leaf.to - leaf.p) * leaf.k - leaf.v * leaf.d) * dt;
            leaf.p += leaf.v * dt;
          } else {
            leaf.p += (held.p - leaf.p) * Math.min(1, dt * 22);
            leaf.v = (leaf.p - before) / dt;
          }
          if (n) leaf.p = Math.min(leaf.p, book.leaves[n - 1].p);              // leaves cannot pass each other
          leaf.p = Math.max(0, Math.min(1, leaf.p));
          const want = Math.sin(leaf.p * Math.PI) * Math.max(-1.25, Math.min(1.25, .5 + leaf.v * .5));
          leaf.lag += (want - leaf.lag) * Math.min(1, dt * 9);
        }
        land();
        lean.x += (lean.tx - lean.x) * Math.min(1, dt * 4);
        lean.y += (lean.ty - lean.y) * Math.min(1, dt * 4);
        frame();
      }

      /* ── fitting ──
         Work out how far the book can reach on screen (cover swinging, leaves
         standing up, tilted either way) and scale it so all of that stays inside
         its own area. Units are page widths. */
      function extents(pitch, pan, points) {
        const out = { x0: 1e9, x1: -1e9, y0: 1e9, y1: -1e9 };
        [-.1, 0, .1].forEach(yaw => [-.08, 0, .08].forEach(tilt => {
          const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch + tilt), sp = Math.sin(pitch + tilt);
          points.forEach(([px, py, pz]) => {
            let x = px - pan, y = py, z = pz * .72;
            [x, z] = [x * cy + z * sy, z * cy - x * sy];
            [y, z] = [y * cp + z * sp, z * cp - y * sp];
            const k = DIST / (DIST - z);
            out.x0 = Math.min(out.x0, x * k); out.x1 = Math.max(out.x1, x * k);
            out.y0 = Math.min(out.y0, y * k); out.y1 = Math.max(out.y1, y * k);
          });
        }));
        return out;
      }
      const W1 = 1 + OV, H1 = HH + OV, TOP = TB + T + .006;
      const box3 = (x0, x1, z) => [[x0, H1, z], [x1, H1, z], [x0, -H1, z], [x1, -H1, z]];
      const swing = [];                                   // cover and leaves at every angle
      for (let i = 0; i <= 12; i++) {
        const a = i / 12 * Math.PI, c = Math.cos(a), s = Math.sin(a), zh = TB + T * (1 + c) / 2;
        swing.push(...box3(W1 * c, W1 * c, zh + W1 * s), ...box3(c, c, TOP + s));
      }
      const CLOSED = [...box3(0, W1, 0), ...box3(0, W1, TB + T + TB), [0, -H1 - .2, 0], [0, H1 + .17, 0]];
      const OPEN = [...box3(-W1, W1, 0), ...box3(-W1, W1, TOP), [0, -H1 - .2, 0], [0, H1 + .17, 0]];
      let fitted = null;
      function measure() {
        const pitch = view.w < 600 ? .36 : .48;
        const gap = view.w < 600 ? 4 : 32;
        const closed = extents(pitch, .52, CLOSED), open = extents(pitch, 0, OPEN);
        const all = [closed, open, extents(pitch, .52, [...CLOSED, ...swing]), extents(pitch, 0, [...OPEN, ...swing])];
        const y0 = Math.min(...all.map(e => e.y0)), y1 = Math.max(...all.map(e => e.y1));
        const half = e => Math.max(-e.x0, e.x1);
        const byHeight = Math.max(1, view.h - 16) / (y1 - y0);
        const byWidth = e => Math.max(1, view.w / 2 - gap) / half(e);
        fitted = { pitch, y: (y0 + y1) / 2, closed: Math.min(460, byHeight, byWidth(closed)), open: Math.min(460, byHeight, byWidth(open)) };
      }
      function frame() {
        const o = ease(book.open);
        view.unit = fitted.closed + (fitted.open - fitted.closed) * o;
        view.pitch = fitted.pitch;
        view.pan = .52 * (1 - o);
        view.cx = view.w / 2;
        view.cy = view.h / 2 + view.unit * fitted.y;
      }

      function resize() {
        view.w = Math.max(1, stage.clientWidth); view.h = Math.max(1, stage.clientHeight);
        const dpr = Math.min(devicePixelRatio || 1, 2);
        canvas.width = Math.round(view.w * dpr); canvas.height = Math.round(view.h * dpr);
        gl.viewport(0, 0, canvas.width, canvas.height);
        measure(); frame(); draw();
      }

      /* ── touch, mouse, keys and tilt ── */
      const worldX = e => (e.clientX - canvas.getBoundingClientRect().left - view.cx) / view.unit + view.pan;
      // With reduced motion the page changes at once, with no swinging leaf.
      function flip(dir) {
        const next = Math.max(0, Math.min(LEAVES, book.L + dir));
        book.L = book.R = next; draw();
      }
      function turn(dir) {
        if (closing || book.open < 1 || held) return;
        if (still) { flip(dir); return; }
        const leaf = leafFor(dir);
        if (leaf) { leaf.k = 16; leaf.d = 7; nextTurn = performance.now() + 2500; }
      }
      canvas.addEventListener('pointerdown', e => {
        if (closing || book.open < 1 || held || e.button > 0 || e.isPrimary === false) return;
        const x = worldX(e), dir = x >= 0 ? 1 : -1;
        if (still) { flip(dir); return; }
        const leaf = leafFor(dir);
        if (!leaf) return;
        try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* pointer already gone */ }
        held = { id: e.pointerId, leaf, was: dir > 0 ? 0 : 1, to: leaf.to, grip: Math.max(.35, Math.min(1, Math.abs(x))), p: leaf.p, x: e.clientX, moved: false };
      });
      canvas.addEventListener('pointermove', e => {
        if (!held || held.id !== e.pointerId) return;
        if (e.pointerType === 'mouse' && e.buttons === 0) { release(e); return; }   // button let go outside the window
        if (Math.abs(e.clientX - held.x) > 8) held.moved = true;
        if (held.moved) held.p = Math.acos(Math.max(-1, Math.min(1, worldX(e) / held.grip))) / Math.PI;
      });
      // cancelled: the browser took the gesture away, so the leaf goes back where it was
      function letGo(cancelled) {
        const l = held.leaf;
        let to = cancelled ? held.was : !held.moved ? held.to : l.v > .5 ? 1 : l.v < -.5 ? 0 : l.p > .5 ? 1 : 0;
        if (l !== newest()) to = 1;
        l.to = to; l.k = 16; l.d = 7;
        held = null; nextTurn = performance.now() + 2000;
      }
      function release(e) { if (held && held.id === e.pointerId) letGo(e.type === 'pointercancel' || e.type === 'lostpointercapture'); }
      canvas.addEventListener('pointerup', release);
      canvas.addEventListener('pointercancel', release);
      canvas.addEventListener('lostpointercapture', release);
      canvas.addEventListener('contextmenu', e => e.preventDefault());
      addEventListener('blur', () => { if (held) letGo(true); });
      document.addEventListener('visibilitychange', () => { if (document.hidden && held) letGo(true); });
      addEventListener('keydown', e => {
        if (e.repeat || e.altKey || e.ctrlKey || e.metaKey) return;
        if (e.key === 'ArrowRight') turn(1); else if (e.key === 'ArrowLeft') turn(-1);
      });
      addEventListener('pointermove', e => {
        if (!still && e.pointerType === 'mouse') { lean.tx = (e.clientX / innerWidth - .5) * .12; lean.ty = (e.clientY / innerHeight - .5) * .09; }
      });
      addEventListener('deviceorientation', e => {
        if (still || e.gamma === null || e.beta === null) return;
        lean.tx = Math.max(-.1, Math.min(.1, e.gamma / 300));
        lean.ty = Math.max(-.08, Math.min(.08, (e.beta - 45) / 500));
      });
      let lost = false;
      canvas.addEventListener('webglcontextlost', () => { lost = true; held = null; document.body.classList.add('no-book'); });

      let last = 0;
      function tick(now) {
        if (lost) return;
        if (!start) { start = last = now; nextTurn = now + 2000; }
        const dt = Math.min(.034, Math.max(.001, (now - last) / 1000)); last = now;
        step(dt, now); draw();
        requestAnimationFrame(tick);
      }
      // follows window resizes, rotation and the text below changing height
      if (window.ResizeObserver) new ResizeObserver(() => { if (!lost && (stage.clientWidth !== view.w || stage.clientHeight !== view.h)) resize(); }).observe(stage);
      else addEventListener('resize', resize);

      print(); resize();
      if (!still) requestAnimationFrame(tick);
      // print again once the school fonts and crest have arrived
      const again = () => { print(); if (still) draw(); };
      crest.onload = again; crest.src = 'IMG_4629.webp';
      const fonts = () => document.fonts && Promise.all([document.fonts.load("40px 'DM Serif Display'"), document.fonts.load("italic 40px 'DM Serif Display'"), document.fonts.load("40px 'DM Sans'"), document.fonts.load("600 40px 'DM Sans'"), document.fonts.load("700 40px 'DM Sans'")])
        .then(f => { if (f.some(x => x.length)) again(); });
      if (document.readyState === 'complete') fonts(); else addEventListener('load', () => setTimeout(fonts, 250));
    })();
