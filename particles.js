(() => {
  const canvas = document.querySelector(".network-canvas");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  let nodes = [];
  let w = 0;
  let h = 0;
  const COUNT = 78;
  const SPEED = 0.19;
  const LINK_DISTANCE = 158;

  function rand(min, max) { return Math.random() * (max - min) + min; }
  function createNodes() {
    nodes = Array.from({ length: COUNT }, () => ({
      x: rand(0, w), y: rand(0, h), vx: rand(-SPEED, SPEED), vy: rand(-SPEED, SPEED),
      r: rand(.75, 1.9), phase: rand(0, Math.PI * 2), pulse: rand(.009, .016)
    }));
  }
  function resize() {
    const dpr = window.devicePixelRatio || 1;
    w = innerWidth; h = innerHeight;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    canvas.style.width = `${w}px`; canvas.style.height = `${h}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    createNodes();
  }
  function frame() {
    ctx.clearRect(0, 0, w, h);
    for (const node of nodes) {
      node.phase += node.pulse;
      node.x += node.vx + Math.cos(node.phase) * .015;
      node.y += node.vy + Math.sin(node.phase) * .015;
      if (node.x < -10) node.x = w + 10;
      if (node.x > w + 10) node.x = -10;
      if (node.y < -10) node.y = h + 10;
      if (node.y > h + 10) node.y = -10;
    }
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j];
        const distance = Math.hypot(a.x - b.x, a.y - b.y);
        if (distance > LINK_DISTANCE) continue;
        const alpha = (1 - distance / LINK_DISTANCE) * .17;
        ctx.strokeStyle = `rgba(188,170,219,${alpha})`;
        ctx.lineWidth = .8;
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      }
    }
    for (const node of nodes) {
      const alpha = .43 + Math.sin(node.phase) * .15;
      ctx.fillStyle = `rgba(246,242,250,${alpha})`;
      ctx.beginPath(); ctx.arc(node.x, node.y, node.r, 0, Math.PI * 2); ctx.fill();
    }
    requestAnimationFrame(frame);
  }
  addEventListener("resize", resize);
  resize();
  requestAnimationFrame(frame);
})();
