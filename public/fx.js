// אפקטים חזותיים: ניצוצות זהב עולים ברקע + קונפטי
const FX = (() => {
  const canvas = document.getElementById('fx');
  const ctx = canvas.getContext('2d');
  const reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  let w = 0, h = 0, dpr = 1;
  const embers = [];
  const confetti = [];
  let intensity = 1; // כמות הניצוצות (משתנה לפי שלב המשחק)

  function resize() {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    w = canvas.clientWidth; h = canvas.clientHeight;
    canvas.width = w * dpr; canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  addEventListener('resize', resize);
  resize();

  function newEmber(randomY) {
    return {
      x: Math.random() * w,
      y: randomY ? Math.random() * h : h + 10,
      r: 0.8 + Math.random() * 2.4,
      vy: 0.3 + Math.random() * 1.1,
      vx: (Math.random() - 0.5) * 0.3,
      phase: Math.random() * Math.PI * 2,
      hue: 30 + Math.random() * 25, // זהב-כתום
      life: 0.4 + Math.random() * 0.6,
    };
  }
  for (let i = 0; i < 90; i++) embers.push(newEmber(true));

  const COLORS = ['#ffd23f', '#fff3b0', '#ff3b55', '#ff8a1f', '#ffffff', '#c98a00'];
  function burst(count = 160, fromTop = true) {
    if (reduce) return;
    for (let i = 0; i < count; i++) {
      confetti.push({
        x: fromTop ? Math.random() * w : w / 2 + (Math.random() - 0.5) * 200,
        y: fromTop ? -20 - Math.random() * h * 0.5 : h * 0.6,
        vx: fromTop ? (Math.random() - 0.5) * 2 : (Math.random() - 0.5) * 16,
        vy: fromTop ? 2 + Math.random() * 3 : -8 - Math.random() * 10,
        size: 6 + Math.random() * 8,
        rot: Math.random() * Math.PI,
        vr: (Math.random() - 0.5) * 0.3,
        color: COLORS[(Math.random() * COLORS.length) | 0],
        sway: Math.random() * Math.PI * 2,
      });
    }
  }

  let last = performance.now();
  function frame(now) {
    const dt = Math.min(3, (now - last) / 16.7);
    last = now;
    ctx.clearRect(0, 0, w, h);

    // ניצוצות
    const target = reduce ? 0 : Math.round(90 * intensity);
    while (embers.length < target) embers.push(newEmber(false));
    ctx.globalCompositeOperation = 'lighter';
    for (let i = embers.length - 1; i >= 0; i--) {
      const e = embers[i];
      e.y -= e.vy * dt * (0.6 + intensity * 0.6);
      e.phase += 0.03 * dt;
      e.x += (e.vx + Math.sin(e.phase) * 0.35) * dt;
      if (e.y < -20) { if (embers.length > target) embers.splice(i, 1); else Object.assign(e, newEmber(false)); continue; }
      const flicker = 0.55 + 0.45 * Math.sin(e.phase * 3);
      const a = e.life * flicker * Math.min(1, e.y / (h * 0.25));
      const g = ctx.createRadialGradient(e.x, e.y, 0, e.x, e.y, e.r * 4);
      g.addColorStop(0, `hsla(${e.hue},100%,75%,${a})`);
      g.addColorStop(1, `hsla(${e.hue},100%,50%,0)`);
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(e.x, e.y, e.r * 4, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';

    // קונפטי
    for (let i = confetti.length - 1; i >= 0; i--) {
      const c = confetti[i];
      c.vy += 0.12 * dt; c.vy = Math.min(c.vy, 4.5);
      c.vx *= 0.99; c.sway += 0.05 * dt;
      c.x += (c.vx + Math.sin(c.sway) * 0.8) * dt; c.y += c.vy * dt; c.rot += c.vr * dt;
      if (c.y > h + 30) { confetti.splice(i, 1); continue; }
      ctx.save();
      ctx.translate(c.x, c.y); ctx.rotate(c.rot);
      ctx.scale(1, Math.abs(Math.cos(c.sway * 1.7)) + 0.15);
      ctx.fillStyle = c.color;
      ctx.fillRect(-c.size / 2, -c.size / 4, c.size, c.size / 2);
      ctx.restore();
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  return {
    burst,
    setIntensity(v) { intensity = v; },
  };
})();
