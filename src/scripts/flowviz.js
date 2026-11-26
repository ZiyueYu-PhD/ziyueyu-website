// flowviz.js — 项目封面 / 详情页的流动动画（纯 Canvas 2D，无依赖）
// 用法：<canvas data-flow="场景名" data-mode="cover|interactive"></canvas>
// 交互模式下，若 canvas 位于 figure.flow-demo 里，会在其中的 .flow-controls 生成滑块 / 按钮。
// 这些都是示意性的运动学“玩具模型”，帮助直观理解，不是实验数据。

const C = {
  paper: "#fbfaf7",
  ink: "28,36,32",
  grey: "92,102,96",
  green: "#2e6e51",
  greenRGB: "46,110,81",
  gold: "224,165,38",
  orange: "224,104,43",
  red: "214,72,66",
  blue: "70,108,214",
};

const PI = Math.PI;
const rand = (a = 0, b = 1) => a + Math.random() * (b - a);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const gauss = () => {
  let u = 0, v = 0;
  while (u === 0) u = Math.random();
  while (v === 0) v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * PI * v);
};

// 胞状流（单位：胞尺寸 = 1）。ex 为整体横向振荡的位移，用来制造非定常 / 混沌对流
function cell(x, y, ex = 0) {
  const X = PI * (x - ex), Y = PI * y;
  return [Math.sin(X) * Math.cos(Y), -Math.cos(X) * Math.sin(Y)];
}
// 胞状流的速度梯度：返回 [ux, uy, vx, vy]
function cellGrad(x, y, ex = 0) {
  const X = PI * (x - ex), Y = PI * y;
  const ux = PI * Math.cos(X) * Math.cos(Y);
  const uy = -PI * Math.sin(X) * Math.sin(Y);
  const vx = PI * Math.sin(X) * Math.sin(Y);
  return [ux, uy, vx, -ux];
}


// 浅蓝色、类似 FTLE 场的背景：越靠近胞边界（吸引型 LCS）越深
function ftleBackdrop(s) {
  const c = document.createElement("canvas");
  const W = Math.ceil(s.w / 2), H = Math.ceil(s.h / 2);
  c.width = W; c.height = H;
  const g = c.getContext("2d"), img = g.createImageData(W, H);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const x = (i * 2) / s.L, y = (j * 2) / s.L;
    const dx = Math.abs(x - Math.round(x)), dy = Math.abs(y - Math.round(y));
    const d = Math.min(dx, dy);
    const swirl = 0.5 + 0.5 * Math.sin(9 * Math.hypot(x % 1 - 0.5, y % 1 - 0.5) + 3 * Math.atan2(y % 1 - 0.5, x % 1 - 0.5));
    const f = clamp(Math.exp(-d * d / 0.02) * 0.75 + 0.12 * swirl, 0, 1);
    const k = (j * W + i) * 4;
    img.data[k] = 251 - 110 * f; img.data[k + 1] = 250 - 95 * f; img.data[k + 2] = 247 - 10 * f; img.data[k + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  return c;
}

// 拖尾层：粒子轨迹画在离屏画布上逐帧淡出，前景元素每帧重画以保持清晰
function trailLayer(s) {
  if (!s.trail || s.trail.width !== Math.round(s.w * s.dpr) || s.trail.height !== Math.round(s.h * s.dpr)) {
    s.trail = document.createElement("canvas");
    s.trail.width = Math.round(s.w * s.dpr); s.trail.height = Math.round(s.h * s.dpr);
    s.tctx = s.trail.getContext("2d"); s.tctx.setTransform(s.dpr, 0, 0, s.dpr, 0, 0);
    s.tctx.fillStyle = C.paper; s.tctx.fillRect(0, 0, s.w, s.h);
  }
  return s.tctx;
}

const fade = (ctx, w, h, a) => {
  ctx.fillStyle = `rgba(251,250,247,${a})`;
  ctx.fillRect(0, 0, w, h);
};

/* ------------------------------------------------------------------ */
/* 1. tensor —— 张量几何激活的谱能量传递                                 */
/*    平滑的胞状流示踪粒子轨迹；加入小尺度方向性扰动后，                    */
/*    出现红/蓝的跨尺度能量通量斑块，粒子轨迹变得“湍流化”。               */
/* ------------------------------------------------------------------ */
const tensor = {
  controls: [
    { type: "toggle", key: "pert", en: ["Rod array: off", "Rod array: on"], zh: ["杆阵扰动：关", "杆阵扰动：开"], value: 1 },
  ],
  init(s) {
    s.cells = s.h > 300 ? 3 : 2;
    s.L = s.h / s.cells;
    s.nx = s.w / s.L;
    const n = Math.round((s.w * s.h) / (s.mode === "cover" ? 70 : 52));
    s.p = Array.from({ length: n }, () => ({ x: rand(0, s.nx), y: rand(0, s.cells), age: rand(0, 200) }));
    s.v = [];
    s.t = 0;
    s.rx = -0.3;
    s.shed = 0;
    s.nr = s.cells * 2;
  },
  step(s, dt) {
    s.t += dt;
    // 封面：杆阵每 11 秒从左到右扫过一次；交互：按钮控制是否持续扫掠
    // 4×4 杆阵周期性来回振荡（论文 Fig. 1）。封面：开 7 秒 / 关 5 秒循环；交互：按钮控制
    const on = s.mode === "cover" ? (s.t % 12) < 7 : !!s.ctl.pert;
    s.ramp = (s.ramp || 0) + ((on ? 1 : 0) - (s.ramp || 0)) * Math.min(1, dt * 2.5);
    const A = 0.28 * s.ramp, om = 2.2;
    const speed = A * om;
    const active = s.ramp > 0.05;
    s.rods = [];
    if (active) {
      const cols = 4, rows = 4;
      for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
        s.rods.push({ x: ((i + 0.5) * s.nx) / cols + A * Math.sin(om * s.t), y: ((j + 0.5) * s.cells) / rows, a: s.ramp });
      }
    }
    // 杆后脱落小涡（红/蓝），在流体里慢慢衰减
    s.shed += dt;
    if (active && s.shed > 0.15) {
      s.shed = 0;
      const dir = Math.cos(om * s.t) > 0 ? -1 : 1; // 涡脱落在杆运动方向的后方
      for (const r of s.rods) s.v.push({ x: r.x + dir * 0.05, y: r.y + rand(-0.06, 0.06), G: (Math.random() < 0.5 ? -1 : 1) * rand(0.06, 0.11) * r.a, c: 0.06, age: 0 });
    }
    for (const o of s.v) {
      const [u, v] = cell(o.x, o.y);
      o.x += u * dt * 0.42; o.y += v * dt * 0.42;
      o.age += dt; o.G *= 1 - 0.28 * dt; o.c += 0.015 * dt;
    }
    s.v = s.v.filter((o) => Math.abs(o.G) > 0.004);
    for (const q of s.p) {
      let [u, v] = cell(q.x, q.y);
      u *= 0.42; v *= 0.42;
      // 杆阵注入的小尺度方向性扰动（随杆阵开关渐入渐出）
      const m = s.ramp || 0;
      if (m > 0.01) {
        u += m * 0.24 * Math.sin(7 * PI * q.y + 2.1 * s.t) * (0.6 + 0.4 * Math.sin(PI * q.x + 0.7 * s.t));
        v += m * 0.1 * Math.sin(3.5 * PI * q.x - 1.7 * s.t) * Math.cos(PI * q.y);
      }
      for (const o of s.v) {
        const dx = q.x - o.x, dy = q.y - o.y, r2 = dx * dx + dy * dy + o.c * o.c;
        if (r2 > 0.12) continue;
        u += (-o.G * dy) / r2; v += (o.G * dx) / r2;
      }
      for (const r of s.rods) {
        const dx = q.x - r.x, dy = q.y - r.y, r2 = dx * dx + dy * dy;
        if (r2 < 0.0016) { q.age = 1e9; continue; }
        if (r2 < 0.04) { u += speed * 0.5 * 0.0016 * (dx * dx - dy * dy) / (r2 * r2); v += speed * 0.5 * 0.0016 * (2 * dx * dy) / (r2 * r2); }
      }
      q.x += u * dt; q.y += v * dt;
      q.age += 1;
      if (q.x < 0 || q.x > s.nx || q.y < 0 || q.y > s.cells || q.age > 260 + Math.random() * 200) {
        q.x = rand(0, s.nx); q.y = rand(0, s.cells); q.age = 0; q.fresh = true;
      }
    }
  },
  draw(s, ctx) {
    // 分层：粒子轨迹画在拖尾层（逐帧淡出），杆和通量斑块每帧重画，保持清晰
    const t = trailLayer(s), L = s.L;
    fade(t, s.w, s.h, 0.08);
    t.fillStyle = `rgba(${C.grey},0.55)`;
    for (const q of s.p) {
      if (q.fresh) { q.fresh = false; continue; }
      t.fillRect(q.x * L - 0.7, q.y * L - 0.7, 1.5, 1.5);
    }
    ctx.drawImage(s.trail, 0, 0, s.w, s.h);
    // 跨尺度能量通量斑块（红 = 正向传递，蓝 = 反向）
    const m = s.ramp || 0;
    if (m > 0.02) {
      const gs = L / 6;
      for (let gx = 0; gx < s.w; gx += gs) for (let gy = 0; gy < s.h; gy += gs) {
        const x = (gx + gs / 2) / L, y = (gy + gs / 2) / L;
        const f = Math.sin(7 * PI * y + 2.1 * s.t) * Math.sin(2 * PI * x + 0.6 * s.t) + 0.45 * Math.sin(3.3 * x - s.t) * Math.cos(5 * y) + 0.25;
        ctx.fillStyle = `rgba(${f > 0 ? C.red : C.blue},${0.16 * m * Math.min(1, Math.abs(f))})`;
        ctx.fillRect(gx, gy, gs + 0.5, gs + 0.5);
      }
    }
    for (const o of s.v) {
      const al = clamp(Math.abs(o.G) / 0.1, 0, 1) * 0.07;
      const R = (o.c + 0.05) * L;
      const g = ctx.createRadialGradient(o.x * L, o.y * L, 0, o.x * L, o.y * L, R);
      const col = o.G > 0 ? C.red : C.blue;
      g.addColorStop(0, `rgba(${col},${al})`); g.addColorStop(1, `rgba(${col},0)`);
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(o.x * L, o.y * L, R, 0, 2 * PI); ctx.fill();
    }
    for (const r of s.rods || []) {
      ctx.fillStyle = `rgba(45,58,51,${r.a})`;
      ctx.beginPath(); ctx.arc(r.x * L, r.y * L, Math.max(3, L * 0.04), 0, 2 * PI); ctx.fill();
    }
  },
};

/* ------------------------------------------------------------------ */
/* 2. tensor-dial —— Π = −2|S||τ|cos2θ 的几何意义（交互）                */
/* ------------------------------------------------------------------ */
const tensorDial = {
  controls: [{ type: "range", key: "theta", en: "Angle θ between τ and S", zh: "τ 与 S 的夹角 θ", min: 0, max: 90, step: 1, value: 10, unit: "°" }],
  init(s) { s.t = 0; s.auto = true; s.th = 10; },
  step(s, dt) {
    s.t += dt;
    if (s.touched) s.auto = false;
    if (s.auto) {
      s.th = 45 - 40 * Math.cos(s.t * 0.5);
      s.setCtl && s.setCtl("theta", Math.round(s.th));
    } else s.th = s.ctl.theta;
  },
  draw(s, ctx) {
    const { w, h } = s;
    ctx.fillStyle = C.paper; ctx.fillRect(0, 0, w, h);
    const th = (s.th * PI) / 180;
    const cx = w * 0.27, cy = h * 0.52, R = Math.min(w * 0.2, h * 0.38);
    // S：主拉伸方向（绿，固定）
    const ell = (ang, a, b, stroke, fill) => {
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(-ang);
      ctx.beginPath(); ctx.ellipse(0, 0, a, b, 0, 0, 2 * PI);
      ctx.fillStyle = fill; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = stroke; ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-a * 1.12, 0); ctx.lineTo(a * 1.12, 0); ctx.stroke();
      ctx.restore();
    };
    ell(0, R, R * 0.42, C.green, `rgba(${C.greenRGB},0.10)`);
    ell(th, R * 0.86, R * 0.3, `rgb(${C.orange})`, `rgba(${C.orange},0.12)`);
    // 角度弧
    ctx.beginPath(); ctx.strokeStyle = `rgba(${C.ink},0.6)`; ctx.lineWidth = 1.2;
    ctx.arc(cx, cy, R * 0.55, -th, 0); ctx.stroke();
    ctx.fillStyle = `rgba(${C.ink},0.85)`;
    ctx.font = `600 ${Math.round(R * 0.16)}px system-ui, sans-serif`;
    ctx.fillText("θ", cx + R * 0.6 * Math.cos(th / 2) + 4, cy - R * 0.6 * Math.sin(th / 2) + 4);
    ctx.fillStyle = C.green; ctx.fillText("S", cx + R * 1.16, cy + 5);
    ctx.fillStyle = `rgb(${C.orange})`; ctx.fillText("τ", cx + R * 1.0 * Math.cos(th), cy - R * 1.0 * Math.sin(th) - 6);

    // 右侧：Π / Πmax = −cos2θ 曲线（这里画 cos2θ，标注“对齐 → 传递最强”）
    const x0 = w * 0.55, x1 = w * 0.95, y0 = h * 0.15, y1 = h * 0.85, ym = (y0 + y1) / 2;
    ctx.strokeStyle = `rgba(${C.ink},0.25)`; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x0, ym); ctx.lineTo(x1, ym); ctx.moveTo(x0, y0); ctx.lineTo(x0, y1); ctx.stroke();
    ctx.beginPath(); ctx.lineWidth = 2.2; ctx.strokeStyle = `rgba(${C.ink},0.75)`;
    for (let i = 0; i <= 90; i++) {
      const X = x0 + ((x1 - x0) * i) / 90, Y = ym - (Math.cos((2 * i * PI) / 180) * (y1 - y0)) / 2;
      i ? ctx.lineTo(X, Y) : ctx.moveTo(X, Y);
    }
    ctx.stroke();
    const val = Math.cos(2 * th);
    const px = x0 + ((x1 - x0) * s.th) / 90, py = ym - (val * (y1 - y0)) / 2;
    ctx.fillStyle = `rgba(${val >= 0 ? C.red : C.blue},0.18)`;
    ctx.fillRect(px - 1, Math.min(ym, py), 2, Math.abs(py - ym));
    ctx.beginPath(); ctx.arc(px, py, 6, 0, 2 * PI);
    ctx.fillStyle = `rgb(${val >= 0 ? C.red : C.blue})`; ctx.fill();
    ctx.font = `${Math.round(h * 0.045)}px system-ui, sans-serif`;
    ctx.fillStyle = `rgba(${C.ink},0.6)`;
    ctx.fillText("0°", x0 - 4, y1 + h * 0.07);
    ctx.fillText("45°", (x0 + x1) / 2 - 10, y1 + h * 0.07);
    ctx.fillText("90°", x1 - 14, y1 + h * 0.07);
    ctx.fillText("Π / (−2|S||τ|) = cos 2θ", x0 + 6, y0 - h * 0.03);
    s.readout && s.readout(val);
  },
};

/* ------------------------------------------------------------------ */
/* 3. swimmers —— 活性悬浮液的双向耦合                                  */
/*    示踪粒子 + 丰年虾（橙色细长游动者）+ 吸引型 LCS（金色骨架）。         */
/*    交互：N（游动者数量）与 E（驱动强度）。                              */
/* ------------------------------------------------------------------ */
const swimmers = {
  controls: [
    { type: "range", key: "N", en: "Swimmer number N", zh: "游动者数量 N", min: 10, max: 220, step: 5, value: 40 },
    { type: "range", key: "E", en: "Forcing strength E", zh: "驱动强度 E", min: 0.2, max: 1.6, step: 0.05, value: 0.9 },
  ],
  init(s) {
    s.cells = s.h > 300 ? 3 : 2;
    s.L = s.h / s.cells;
    s.nx = s.w / s.L;
    s.t = 0;
    const nt = Math.round((s.w * s.h) / 140);
    s.tr = Array.from({ length: nt }, () => ({ x: rand(0, s.nx), y: rand(0, s.cells), age: rand(0, 300) }));
    s.sw = [];
    s.eps = 0.05;
  },
  params(s) {
    if (s.mode === "cover") {
      // 封面：在稀疏 / 稠密之间缓慢呼吸
      const ph = 0.5 - 0.5 * Math.cos(s.t * 0.18);
      return { N: Math.round(20 + 120 * ph), E: 0.9 };
    }
    return { N: s.ctl.N, E: s.ctl.E };
  },
  step(s, dt) {
    s.t += dt;
    const { N, E } = swimmers.params(s);
    const n = s.mode === "cover" ? N : N;
    while (s.sw.length < n) s.sw.push({ x: rand(0, s.nx), y: rand(0, s.cells), th: rand(0, 2 * PI) });
    if (s.sw.length > n) s.sw.length = n;
    const nn = clamp(N / 220, 0, 1);
    // 骨架扰动幅度：弱驱动时游动者主要“打乱”骨架；强驱动时适量游动者反而使其稳定（非单调）
    const lowE = clamp((1.0 - E) / 0.8, 0, 1), highE = clamp((E - 0.8) / 0.8, 0, 1);
    const intrinsic = 0.1 * highE; // 强驱动下流动本身更不稳定
    const disrupt = 0.38 * nn * (0.5 + 0.8 * lowE);
    const stab = 0.14 * highE * Math.exp(-((nn - 0.35) ** 2) / 0.05);
    const epsT = clamp(0.03 + intrinsic + disrupt - stab, 0.01, 0.6);
    s.eps += (epsT - s.eps) * Math.min(1, dt * 0.8);
    s.stability = 1 / (1 + 8 * s.eps);
    const ex = s.eps * Math.sin(s.t * 1.3) + 0.5 * s.eps * Math.sin(s.t * 0.47 + 1);
    s.ex = ex;
    const U = 0.32 * E;
    for (const q of s.tr) {
      const [u, v] = cell(q.x, q.y, ex);
      q.x += u * U * dt; q.y += v * U * dt;
      q.x += gauss() * s.eps * 0.012; q.y += gauss() * s.eps * 0.012;
      if (++q.age > 400 || q.x < 0 || q.x > s.nx || q.y < 0 || q.y > s.cells) { q.x = rand(0, s.nx); q.y = rand(0, s.cells); q.age = 0; q.fresh = true; }
    }
    // 游动者：自推进 + Jeffery 转动（细长体 B≈0.85），旋转噪声随密度增大（集体效应削弱迁移率选择性）
    const Vs = 0.15, B = 0.95, Dr = 0.02 + 1.6 * nn * nn;
    let on = 0;
    for (const q of s.sw) {
      const [u, v] = cell(q.x, q.y, ex);
      const [ux, uy, vx, vy] = cellGrad(q.x, q.y, ex);
      const om = vx - uy, S11 = ux, S12 = 0.5 * (uy + vx);
      q.th += (U * (0.5 * om + B * (S12 * Math.cos(2 * q.th) - S11 * Math.sin(2 * q.th)))) * dt + Math.sqrt(2 * Dr * dt) * gauss();
      q.x += (U * u + Vs * Math.cos(q.th)) * dt;
      q.y += (U * v + Vs * Math.sin(q.th)) * dt;
      if (q.x < 0) { q.x = -q.x; q.th = PI - q.th; }
      if (q.x > s.nx) { q.x = 2 * s.nx - q.x; q.th = PI - q.th; }
      if (q.y < 0) { q.y = -q.y; q.th = -q.th; }
      if (q.y > s.cells) { q.y = 2 * s.cells - q.y; q.th = -q.th; }
      const dx = Math.abs(q.x - ex - Math.round(q.x - ex)), dy = Math.abs(q.y - Math.round(q.y));
      if (Math.min(dx, dy) < 0.12) on++;
    }
    const frac = s.sw.length ? on / s.sw.length : 0;
    s.acc = s.acc == null ? frac : s.acc + (frac - s.acc) * Math.min(1, dt * 0.6);
  },
  draw(s, ctx) {
    if (!s.bg) s.bg = ftleBackdrop(s);
    ctx.globalAlpha = 0.14; ctx.drawImage(s.bg, 0, 0, s.w, s.h); ctx.globalAlpha = 1;
    const L = s.L;
    // 金色骨架：胞边界（分界线），随 eps 摆动
    ctx.strokeStyle = `rgba(${C.gold},${0.22 + 0.35 * s.stability})`;
    ctx.lineWidth = Math.max(2, L * 0.05);
    ctx.lineCap = "round";
    ctx.beginPath();
    for (let i = 1; i < s.nx; i++) {
      for (let y = 0; y <= s.cells + 0.001; y += 0.05) {
        const X = (i + s.ex + s.eps * 0.6 * Math.sin(3 * y + s.t * 2.1 + i)) * L;
        y ? ctx.lineTo(X, y * L) : ctx.moveTo(X, 0);
      }
    }
    for (let j = 1; j < s.cells; j++) {
      for (let x = 0; x <= s.nx + 0.001; x += 0.05) {
        const Y = (j + s.eps * 0.6 * Math.sin(3 * x - s.t * 1.7 + j)) * L;
        x ? ctx.lineTo(x * L, Y) : ctx.moveTo(0, Y);
      }
    }
    ctx.stroke();
    ctx.fillStyle = `rgba(${C.blue},0.35)`;
    for (const q of s.tr) { if (q.fresh) { q.fresh = false; continue; } ctx.fillRect(q.x * L - 0.6, q.y * L - 0.6, 1.3, 1.3); }
    const len = Math.max(5, L * 0.085);
    ctx.lineWidth = Math.max(2, L * 0.03);
    ctx.strokeStyle = `rgb(${C.orange})`;
    ctx.beginPath();
    for (const q of s.sw) {
      const cx = Math.cos(q.th) * len * 0.5, cy = Math.sin(q.th) * len * 0.5;
      ctx.moveTo(q.x * L - cx, q.y * L - cy); ctx.lineTo(q.x * L + cx, q.y * L + cy);
    }
    ctx.stroke();
    s.readout && s.readout({ acc: s.acc || 0, stab: s.stability || 0, N: s.sw.length });
  },
};

/* ------------------------------------------------------------------ */
/* 3b. topo —— 拓扑临界点（对应论文 Fig. 4）                              */
/*    红点：13 个固定参考点（胞心 + 鞍点）；黑点：实时提取的临界点。          */
/*    骨架越不稳定，黑点越偏离红点，并出现散乱的伪临界点。                    */
/* ------------------------------------------------------------------ */
const topo = {
  controls: swimmers.controls,
  init(s) {
    s.t = 0;
    const m = Math.min(s.w, s.h) * 0.8, ox = (s.w - m) / 2, oy = (s.h - m) / 2;
    s.box = [ox, oy, m];
    s.ref = [];
    for (let i = 0; i <= 2; i++) for (let j = 0; j <= 2; j++) s.ref.push([i / 2, j / 2]);
    for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) s.ref.push([(i + 0.5) / 2, (j + 0.5) / 2]);
    s.pts = s.ref.map(([x, y]) => ({ x, y, vx: 0, vy: 0 }));
    s.extra = [];
    s.eps = 0.05;
  },
  step(s, dt) {
    s.t += dt;
    const { N, E } = s.mode === "cover" ? { N: 20 + 120 * (0.5 - 0.5 * Math.cos(s.t * 0.25)), E: 0.6 } : { N: s.ctl.N, E: s.ctl.E };
    const nn = clamp(N / 220, 0, 1);
    const lowE = clamp((1.0 - E) / 0.8, 0, 1), highE = clamp((E - 0.8) / 0.8, 0, 1);
    const epsT = clamp(0.03 + 0.1 * highE + 0.38 * nn * (0.5 + 0.8 * lowE) - 0.14 * highE * Math.exp(-((nn - 0.35) ** 2) / 0.05), 0.01, 0.6);
    s.eps += (epsT - s.eps) * Math.min(1, dt * 0.8);
    s.stability = 1 / (1 + 8 * s.eps);
    const amp = s.eps * 0.16;
    s.pts.forEach((p, i) => {
      const [rx, ry] = s.ref[i];
      p.vx += (-(p.x - rx) * 6 + gauss() * amp * 40) * dt; p.vy += (-(p.y - ry) * 6 + gauss() * amp * 40) * dt;
      p.vx *= 1 - 3 * dt; p.vy *= 1 - 3 * dt;
      p.x += p.vx * dt; p.y += p.vy * dt;
    });
    const want = Math.round(clamp((s.eps - 0.08) * 40, 0, 14));
    if (s.extra.length < want && Math.random() < dt * 4) s.extra.push({ x: rand(0, 1), y: rand(0, 1), life: rand(0.6, 2) });
    s.extra.forEach((e) => { e.life -= dt; e.x += gauss() * 0.01; e.y += gauss() * 0.01; });
    s.extra = s.extra.filter((e) => e.life > 0);
  },
  draw(s, ctx) {
    ctx.fillStyle = C.paper; ctx.fillRect(0, 0, s.w, s.h);
    const [ox, oy, m] = s.box;
    const X = (x) => ox + x * m, Y = (y) => oy + y * m;
    ctx.strokeStyle = `rgba(${C.red},0.55)`; ctx.lineWidth = 1.2;
    ctx.strokeRect(X(0), Y(0), m, m);
    ctx.beginPath(); ctx.moveTo(X(0.5), Y(0)); ctx.lineTo(X(0.5), Y(1)); ctx.moveTo(X(0), Y(0.5)); ctx.lineTo(X(1), Y(0.5)); ctx.stroke();
    const r = Math.max(3, m * 0.022);
    for (const [x, y] of s.ref) { ctx.fillStyle = `rgb(${C.red})`; ctx.beginPath(); ctx.arc(X(x), Y(y), r * 1.25, 0, 2 * PI); ctx.fill(); }
    ctx.fillStyle = "#1c2420";
    for (const p of s.pts) { ctx.beginPath(); ctx.arc(X(p.x), Y(p.y), r * 0.8, 0, 2 * PI); ctx.fill(); }
    for (const e of s.extra) { ctx.globalAlpha = clamp(e.life, 0, 1) * 0.8; ctx.beginPath(); ctx.arc(X(e.x), Y(e.y), r * 0.7, 0, 2 * PI); ctx.fill(); }
    ctx.globalAlpha = 1;
    s.readout && s.readout({ stab: s.stability });
  },
};

/* ------------------------------------------------------------------ */
/* 4. enstrophy —— 拟涡能通量的滤波空间分解                              */
/*    同心环 = 波数壳层；原地自转的“风车” = Leonard 项（只转不传）；        */
/*    穿越壳层向外流动的粒子 = 交叉项承载的正向拟涡能级串。                  */
/* ------------------------------------------------------------------ */
const enstrophy = {
  init(s) {
    s.t = 0;
    s.cx = s.w / 2; s.cy = s.h / 2; s.R = Math.min(s.w, s.h) * 0.46;
    s.shells = 5;
    s.pw = [];
    for (let i = 1; i <= s.shells; i++) {
      const r = (s.R * i) / (s.shells + 0.6), m = 3 + i * 2;
      for (let j = 0; j < m; j++) s.pw.push({ r, a: (2 * PI * j) / m + i, spin: (i % 2 ? 1 : -1) * rand(1.2, 2) });
    }
    s.f = Array.from({ length: s.mode === "cover" ? 70 : 140 }, () => ({ r: rand(0, s.R), a: rand(0, 2 * PI), v: rand(0.5, 1) }));
  },
  step(s, dt) {
    s.t += dt;
    for (const q of s.f) {
      q.r += q.v * dt * s.R * 0.09 * (0.4 + q.r / s.R);
      q.a += dt * 0.25;
      if (q.r > s.R) { q.r = rand(0, s.R * 0.15); q.a = rand(0, 2 * PI); }
    }
  },
  draw(s, ctx) {
    const { cx, cy, R } = s;
    ctx.fillStyle = C.paper; ctx.fillRect(0, 0, s.w, s.h);
    // 滤波截断 k_c（虚线圆，缓慢呼吸）
    const kc = R * (0.55 + 0.12 * Math.sin(s.t * 0.6));
    ctx.fillStyle = `rgba(${C.greenRGB},0.06)`;
    ctx.beginPath(); ctx.arc(cx, cy, kc, 0, 2 * PI); ctx.fill();
    ctx.strokeStyle = `rgba(${C.ink},0.12)`; ctx.lineWidth = 1;
    for (let i = 1; i <= s.shells; i++) { ctx.beginPath(); ctx.arc(cx, cy, (R * i) / (s.shells + 0.6), 0, 2 * PI); ctx.stroke(); }
    ctx.setLineDash([5, 5]); ctx.strokeStyle = C.green; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.arc(cx, cy, kc, 0, 2 * PI); ctx.stroke(); ctx.setLineDash([]);
    // 风车（Leonard）
    for (const p of s.pw) {
      const x = cx + p.r * Math.cos(p.a), y = cy + p.r * Math.sin(p.a), r = Math.max(4, R * 0.045);
      ctx.save(); ctx.translate(x, y); ctx.rotate(s.t * p.spin);
      for (let b = 0; b < 3; b++) {
        ctx.rotate((2 * PI) / 3);
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.quadraticCurveTo(r, -r * 0.2, r * 0.9, r * 0.6); ctx.closePath();
        ctx.fillStyle = `rgba(${C.gold},0.75)`; ctx.fill();
      }
      ctx.restore();
    }
    // 交叉项：向外穿越壳层的拟涡能
    for (const q of s.f) {
      const x = cx + q.r * Math.cos(q.a), y = cy + q.r * Math.sin(q.a);
      const x2 = cx + (q.r - R * 0.05) * Math.cos(q.a - 0.03), y2 = cy + (q.r - R * 0.05) * Math.sin(q.a - 0.03);
      const al = 0.25 + 0.6 * (q.r / R);
      ctx.strokeStyle = `rgba(${C.red},${al})`; ctx.lineWidth = 2; ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(x2, y2); ctx.lineTo(x, y); ctx.stroke();
    }
  },
};

/* ------------------------------------------------------------------ */
/* 5. active3d —— 三维活性悬浮液：取向选择的逆向能量传递                  */
/*    旋转的三维盒子中，游动者（带小射流）逐渐被组织进一个大尺度涡。          */
/* ------------------------------------------------------------------ */
const active3d = {
  init(s) {
    s.t = 0;
    s.p = Array.from({ length: s.mode === "cover" ? 160 : 260 }, () => ({ x: rand(-1, 1), y: rand(-1, 1), z: rand(-1, 1), th: rand(0, 2 * PI), ph: rand(-1, 1) }));
  },
  step(s, dt) {
    s.t += dt;
    const org = 0.5 - 0.5 * Math.cos(s.t * 0.22); // 组织度：随机 → 大尺度涡
    s.org = org;
    for (const q of s.p) {
      const r = Math.hypot(q.x, q.z) + 1e-3;
      const swirl = org * 0.55 * Math.min(1, r * 1.6);
      const tx = -q.z / r, tz = q.x / r;
      const ang = Math.atan2(tz, tx);
      // 取向逐渐对齐到涡的切向
      let d = ang - q.th; d = Math.atan2(Math.sin(d), Math.cos(d));
      q.th += d * org * dt * 2 + gauss() * (1 - org) * dt * 2.5;
      const sp = 0.22;
      q.x += (Math.cos(q.th) * sp + tx * swirl) * dt;
      q.z += (Math.sin(q.th) * sp + tz * swirl) * dt;
      q.y += (q.ph * 0.08 + gauss() * 0.05) * dt;
      for (const k of ["x", "y", "z"]) { if (q[k] > 1) q[k] -= 2; if (q[k] < -1) q[k] += 2; }
    }
  },
  draw(s, ctx) {
    ctx.fillStyle = C.paper; ctx.fillRect(0, 0, s.w, s.h);
    const rot = s.t * 0.25, tilt = 0.42, sc = Math.min(s.w, s.h) * 0.33, cx = s.w / 2, cy = s.h / 2;
    const P = (x, y, z) => {
      const X = x * Math.cos(rot) - z * Math.sin(rot), Z = x * Math.sin(rot) + z * Math.cos(rot);
      const Y = y * Math.cos(tilt) - Z * Math.sin(tilt), Z2 = y * Math.sin(tilt) + Z * Math.cos(tilt);
      const f = 3 / (3 + Z2);
      return [cx + X * sc * f, cy + Y * sc * f, Z2, f];
    };
    // 盒子边
    ctx.strokeStyle = `rgba(${C.ink},0.18)`; ctx.lineWidth = 1;
    const V = [-1, 1];
    ctx.beginPath();
    for (const a of V) for (const b of V) {
      let p1 = P(-1, a, b), p2 = P(1, a, b); ctx.moveTo(p1[0], p1[1]); ctx.lineTo(p2[0], p2[1]);
      p1 = P(a, -1, b); p2 = P(a, 1, b); ctx.moveTo(p1[0], p1[1]); ctx.lineTo(p2[0], p2[1]);
      p1 = P(a, b, -1); p2 = P(a, b, 1); ctx.moveTo(p1[0], p1[1]); ctx.lineTo(p2[0], p2[1]);
    }
    ctx.stroke();
    const pts = s.p.map((q) => ({ q, a: P(q.x, q.y, q.z), b: P(q.x - Math.cos(q.th) * 0.09, q.y, q.z - Math.sin(q.th) * 0.09) }));
    pts.sort((m, n) => n.a[2] - m.a[2]);
    for (const { a, b } of pts) {
      const depth = clamp(0.35 + 0.65 * a[3] - 0.25, 0.25, 1);
      ctx.strokeStyle = `rgba(${C.blue},${0.35 * depth})`; ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0] + (b[0] - a[0]) * 1.5, b[1] + (b[1] - a[1]) * 1.5); ctx.stroke();
      ctx.fillStyle = `rgba(${C.orange},${depth})`;
      ctx.beginPath(); ctx.arc(a[0], a[1], 2.2 * a[3], 0, 2 * PI); ctx.fill();
    }
    // 大尺度涡的示意环
    if (s.org > 0.05) {
      ctx.strokeStyle = `rgba(${C.greenRGB},${0.35 * s.org})`; ctx.lineWidth = 2;
      ctx.beginPath();
      for (let i = 0; i <= 60; i++) { const a = (2 * PI * i) / 60, p = P(0.7 * Math.cos(a), 0, 0.7 * Math.sin(a)); i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]); }
      ctx.stroke();
    }
  },
};

/* ------------------------------------------------------------------ */
/* 6. rods —— 背景流对搅拌杆小尺度应力的放大                              */
/*    剪切背景流中，一排振荡的杆脱落涡旋，涡旋被背景应变拉伸放大。             */
/* ------------------------------------------------------------------ */
const rods = {
  init(s) {
    s.t = 0;
    s.nr = 4;
    s.rods = Array.from({ length: s.nr }, (_, i) => ({ x: s.w * 0.14, y: (s.h * (i + 0.5)) / s.nr, ph: i * 1.3 }));
    s.vort = [];
    s.tr = Array.from({ length: Math.round((s.w * s.h) / 110) }, () => ({ x: rand(0, s.w), y: rand(0, s.h) }));
    s.clock = 0;
  },
  vel(s, x, y) {
    const sh = 0.9 * (y / s.h - 0.5); // 剪切：u = γ (y - h/2)
    let u = s.w * (0.11 + 0.12 * sh), v = 0;
    for (const o of s.vort) {
      const dx = x - o.x, dy = y - o.y, r2 = dx * dx + dy * dy + o.c * o.c;
      u += (-o.G * dy) / r2; v += (o.G * dx) / r2;
    }
    return [u, v];
  },
  step(s, dt) {
    s.t += dt; s.clock += dt;
    for (const r of s.rods) r.yy = r.y + Math.sin(s.t * 2.4 + r.ph) * s.h * 0.035;
    if (s.clock > 0.35) {
      s.clock = 0;
      for (const r of s.rods) s.vort.push({ x: r.x + 8, y: r.yy + rand(-3, 3), G: (Math.sin(s.t * 2.4 + r.ph) > 0 ? 1 : -1) * s.h * 9, c: s.h * 0.035, age: 0 });
    }
    for (const o of s.vort) {
      const sh = 0.9 * (o.y / s.h - 0.5);
      o.x += s.w * (0.11 + 0.12 * sh) * dt; o.age += dt; o.G *= 1 - 0.18 * dt; o.c *= 1 + 0.1 * dt;
    }
    s.vort = s.vort.filter((o) => o.x < s.w * 1.1 && o.age < 12);
    for (const q of s.tr) {
      const [u, v] = rods.vel(s, q.x, q.y);
      q.x += u * dt; q.y += v * dt;
      if (q.x > s.w || q.y < 0 || q.y > s.h || q.x < 0) { q.x = rand(0, s.w * 0.15); q.y = rand(0, s.h); q.fresh = true; }
    }
  },
  draw(s, ctx) {
    const t = trailLayer(s);
    fade(t, s.w, s.h, 0.1);
    t.fillStyle = `rgba(${C.grey},0.55)`;
    for (const q of s.tr) { if (q.fresh) { q.fresh = false; continue; } t.fillRect(q.x - 0.7, q.y - 0.7, 1.4, 1.4); }
    ctx.drawImage(s.trail, 0, 0, s.w, s.h);
    for (const o of s.vort) {
      const al = clamp(Math.abs(o.G) / (s.h * 9), 0, 1) * 0.2;
      const col = o.G > 0 ? C.red : C.blue;
      ctx.save(); ctx.translate(o.x, o.y); ctx.rotate(0.25); ctx.scale(1 + o.age * 0.45, 1);
      const R = o.c * 2.2;
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, R);
      g.addColorStop(0, `rgba(${col},${al})`); g.addColorStop(1, `rgba(${col},0)`);
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, R, 0, 2 * PI); ctx.fill();
      ctx.restore();
    }
    for (const r of s.rods) {
      ctx.fillStyle = C.green; ctx.beginPath(); ctx.arc(r.x, r.yy, Math.max(4, s.h * 0.028), 0, 2 * PI); ctx.fill();
    }
  },
};

/* ------------------------------------------------------------------ */
/* 7. typhoon —— 台风中的跨尺度能量 / 拟涡能级串                          */
/* ------------------------------------------------------------------ */
const typhoon = {
  init(s) {
    s.t = 0; s.cx = s.w / 2; s.cy = s.h / 2; s.R = Math.hypot(s.w, s.h) * 0.5;
    s.p = Array.from({ length: s.mode === "cover" ? 1100 : 1800 }, () => typhoon.spawn(s, true));
  },
  spawn(s, any) {
    return { r: any ? s.R * Math.sqrt(rand(0.004, 1)) : s.R * rand(0.9, 1.05), arm: Math.floor(rand(0, 3)), j: gauss() * 0.22, sp: rand(0.7, 1.3) };
  },
  step(s, dt) {
    s.t += dt;
    const rc = s.R * 0.08;
    for (let i = 0; i < s.p.length; i++) {
      const q = s.p[i];
      // 沿螺旋雨带向内卷入；眼墙附近停留后重生
      q.r -= dt * s.R * 0.045 * q.sp * clamp((q.r - rc) / (s.R * 0.2), 0.08, 1);
      if (q.r < rc * 1.05 && Math.random() < dt * 0.8) s.p[i] = typhoon.spawn(s, false);
    }
  },
  draw(s, ctx) {
    fade(ctx, s.w, s.h, 0.2);
    const rc = s.R * 0.08, rot = -s.t * 0.35;
    for (const q of s.p) {
      const a = q.arm * (2 * PI / 3) + 2.4 * Math.log(q.r / s.R) + rot + q.j;
      const x = s.cx + q.r * Math.cos(a), y = s.cy + q.r * Math.sin(a);
      const sp = (2 * rc * q.r) / (q.r * q.r + rc * rc);
      const col = sp > 0.55 ? C.red : sp > 0.25 ? C.gold : C.blue;
      ctx.fillStyle = `rgba(${col},0.6)`;
      ctx.fillRect(x - 0.9, y - 0.9, 1.8, 1.8);
    }
    // 台风眼
    ctx.fillStyle = C.paper; ctx.beginPath(); ctx.arc(s.cx, s.cy, rc * 0.7, 0, 2 * PI); ctx.fill();
    // 粗粒化滤波尺度：向外扩散的环
    for (let k = 0; k < 3; k++) {
      const ph = ((s.t * 0.12 + k / 3) % 1);
      ctx.strokeStyle = `rgba(${C.greenRGB},${0.3 * (1 - ph)})`; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.arc(s.cx, s.cy, rc + ph * s.R * 0.6, 0, 2 * PI); ctx.stroke();
    }
  },
};

const SCENES = { tensor, "tensor-dial": tensorDial, swimmers, topo, enstrophy, active3d, rods, typhoon };

/* ------------------------------------------------------------------ */
/* 挂载：尺寸 / DPR、可见性暂停、减少动态、交互控件                         */
/* ------------------------------------------------------------------ */
const reduced = typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;

function buildControls(canvas, scene, s) {
  const fig = canvas.closest(".flow-demo");
  const box = fig && fig.querySelector(".flow-controls");
  s.ctl = {};
  if (!scene.controls) return;
  for (const c of scene.controls) s.ctl[c.key] = c.value;
  if (!box || s.mode !== "interactive") return;
  const inputs = {};
  for (const c of scene.controls) {
    if (c.type === "range") {
      const lab = document.createElement("label");
      lab.className = "flow-ctl";
      lab.innerHTML = `<span class="flow-ctl-name"><span data-lang="en">${c.en}</span><span data-lang="zh">${c.zh}</span></span>
        <input type="range" min="${c.min}" max="${c.max}" step="${c.step}" value="${c.value}" autocomplete="off" />
        <output>${c.value}${c.unit || ""}</output>`;
      const inp = lab.querySelector("input"), out = lab.querySelector("output");
      inp.value = c.value;
      inp.addEventListener("input", () => { s.ctl[c.key] = +inp.value; out.textContent = inp.value + (c.unit || ""); s.touched = true; });
      inputs[c.key] = { inp, out, c };
      box.appendChild(lab);
    } else if (c.type === "toggle") {
      const b = document.createElement("button");
      b.type = "button"; b.className = "flow-toggle";
      const paint = () => {
        const v = s.ctl[c.key] ? 1 : 0;
        b.innerHTML = `<span data-lang="en">${c.en[v]}</span><span data-lang="zh">${c.zh[v]}</span>`;
        b.setAttribute("aria-pressed", v ? "true" : "false");
      };
      b.addEventListener("click", () => { s.ctl[c.key] = s.ctl[c.key] ? 0 : 1; paint(); });
      paint();
      box.appendChild(b);
    }
  }
  s.setCtl = (k, v) => { const i = inputs[k]; if (i) { i.inp.value = v; i.out.textContent = v + (i.c.unit || ""); } };
  const ro = fig.querySelector(".flow-readout");
  if (ro) s.readout = makeReadout(canvas.dataset.flow, ro);
}

function makeReadout(name, el) {
  let last = 0;
  return (v) => {
    const now = performance.now();
    if (now - last < 250) return;
    last = now;
    if (name === "swimmers") {
      const pct = Math.round(v.acc * 100);
      const st = Math.round(v.stab * 100);
      el.innerHTML = `<span data-lang="en">Swimmers on the skeleton: <b>${pct}%</b> · Skeleton stability: <b>${st}%</b></span><span data-lang="zh">位于骨架上的游动者：<b>${pct}%</b> · 骨架稳定度：<b>${st}%</b></span>`;
    } else if (name === "topo") {
      const st = Math.round(v.stab * 100);
      el.innerHTML = `<span data-lang="en">Skeleton stability: <b>${st}%</b> — black points stay on the red reference lattice when the skeleton is stable</span><span data-lang="zh">骨架稳定度：<b>${st}%</b> ——骨架稳定时，黑点会停留在红色参考点上</span>`;
    } else if (name === "tensor-dial") {
      el.innerHTML = `<span data-lang="en">Relative transfer efficiency cos 2θ = <b>${v.toFixed(2)}</b></span><span data-lang="zh">相对传递效率 cos 2θ = <b>${v.toFixed(2)}</b></span>`;
    }
  };
}

function mount(canvas) {
  const scene = SCENES[canvas.dataset.flow];
  if (!scene || canvas.__flow) return;
  canvas.__flow = true;
  const ctx = canvas.getContext("2d");
  const s = { mode: canvas.dataset.mode || "cover" };
  buildControls(canvas, scene, s);
  let running = false, visible = false, raf = 0, prev = 0;

  const size = () => {
    const r = canvas.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(r.width * dpr); canvas.height = Math.round(r.height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    s.w = r.width; s.h = r.height; s.dpr = dpr;
    ctx.fillStyle = C.paper; ctx.fillRect(0, 0, s.w, s.h);
    scene.init(s);
    return true;
  };

  const still = () => {
    // 减少动态：预跑一段后只画一帧
    for (let i = 0; i < 240; i++) { scene.step(s, 1 / 30); if (i > 180) scene.draw(s, ctx); }
  };

  const frame = (t) => {
    if (!running) return;
    const dt = Math.min(0.05, (t - prev) / 1000 || 0.016);
    prev = t;
    scene.step(s, dt);
    scene.draw(s, ctx);
    raf = requestAnimationFrame(frame);
  };
  const start = () => { if (running || reduced) return; running = true; prev = performance.now(); raf = requestAnimationFrame(frame); };
  const stop = () => { running = false; cancelAnimationFrame(raf); };

  if (!size()) return;
  if (reduced) still();

  new IntersectionObserver((es) => {
    visible = es[0].isIntersecting;
    visible && !document.hidden ? start() : stop();
  }, { rootMargin: "80px" }).observe(canvas);
  document.addEventListener("visibilitychange", () => (document.hidden ? stop() : visible && start()));
  let rt;
  new ResizeObserver(() => {
    clearTimeout(rt);
    rt = setTimeout(() => {
      const r = canvas.getBoundingClientRect();
      if (Math.abs(r.width - s.w) > 2 || Math.abs(r.height - s.h) > 2) { size(); if (reduced) still(); }
    }, 150);
  }).observe(canvas);
}

// 视频：进入视口才加载并播放，离开即暂停
function mountVideos() {
  const vids = document.querySelectorAll("video[data-autoplay-visible]");
  if (!vids.length) return;
  const io = new IntersectionObserver((es) => {
    for (const e of es) {
      const v = e.target;
      if (e.isIntersecting) {
        if (v.preload === "none") v.preload = "auto";
        if (!reduced) v.play().catch(() => {});
      } else v.pause();
    }
  }, { threshold: 0.25 });
  vids.forEach((v) => io.observe(v));
}

function boot() {
  document.querySelectorAll("canvas[data-flow]").forEach(mount);
  mountVideos();
}
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
else boot();
