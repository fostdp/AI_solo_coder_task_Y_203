const FC = document.getElementById('flowCanvas');
const fctx = FC.getContext('2d');
const PC = document.getElementById('powerCanvas');
const pctx = PC.getContext('2d');
const SC = document.getElementById('spectrumCanvas');
const sctx = SC.getContext('2d');

const el = id => document.getElementById(id);
const sliders = { velocity: el('velocity'), turbulence: el('turbulence'), pitch: el('pitch') };
const displays = { vVal: el('vVal'), tiVal: el('tiVal'), pVal: el('pVal') };
const dataEls = {
  power: el('dPower'), thrust: el('dThrust'), rpm: el('dRPM'),
  tsr: el('dTSR'), sigma: el('dSigma'), cavRisk: el('dCavRisk'),
  freq: el('dFreq')
};

let running = false;
let animId = null;
let bladeAngle = 0;
let lastResult = null;

const CX = 260, CY = 210, TR = 105, HR = 22;
const powerHistory = [];
const MAX_HIST = 120;

const flowParticles = [];
const wakeVortices = [];
const cavBubbles = [];
const turbulenceStreaks = [];

function initFlowParticles() {
  flowParticles.length = 0;
  for (let i = 0; i < 150; i++) {
    flowParticles.push({
      x: Math.random() * FC.width,
      y: Math.random() * FC.height,
      speed: 0.8 + Math.random() * 1.5,
      size: 1.5 + Math.random() * 2.5,
      phase: Math.random() * Math.PI * 2,
      alpha: 0.3 + Math.random() * 0.4
    });
  }
}

function initTurbulenceStreaks() {
  turbulenceStreaks.length = 0;
  for (let i = 0; i < 30; i++) {
    turbulenceStreaks.push({
      x: Math.random() * FC.width,
      y: Math.random() * FC.height,
      len: 8 + Math.random() * 20,
      angle: (Math.random() - 0.5) * 0.8,
      speed: 0.5 + Math.random() * 1.5,
      alpha: 0.15 + Math.random() * 0.25,
      life: Math.random()
    });
  }
}

function initWakeVortices() {
  wakeVortices.length = 0;
  for (let i = 0; i < 25; i++) {
    wakeVortices.push({
      x: CX + TR + Math.random() * 400,
      y: CY + (Math.random() - 0.5) * TR * 2,
      r: 3 + Math.random() * 8,
      rot: Math.random() * Math.PI * 2,
      rotSpeed: (Math.random() - 0.5) * 0.15,
      vx: 0.3 + Math.random() * 0.8,
      vy: (Math.random() - 0.5) * 0.3,
      alpha: 0.5,
      life: 0.5 + Math.random() * 0.5
    });
  }
}

function initCavBubbles() {
  cavBubbles.length = 0;
}

function spawnCavBubbles(risk) {
  const count = risk * 12;
  while (cavBubbles.length < count) {
    const a = Math.random() * Math.PI * 2;
    const r = HR + Math.random() * (TR - HR);
    cavBubbles.push({
      x: CX + Math.cos(a) * r,
      y: CY + Math.sin(a) * r,
      size: 2 + Math.random() * 4,
      life: 0.4 + Math.random() * 0.6,
      vx: 0.5 + Math.random() * 2,
      vy: (Math.random() - 0.5) * 0.4
    });
  }
}

function velocityColor(v, vMean) {
  const ratio = v / Math.max(vMean, 0.5);
  if (ratio > 1.3) return 'rgba(230, 80, 80, 0.6)';
  if (ratio > 1.1) return 'rgba(240, 160, 60, 0.5)';
  if (ratio > 0.9) return 'rgba(66, 153, 225, 0.5)';
  if (ratio > 0.7) return 'rgba(72, 187, 120, 0.4)';
  return 'rgba(128, 90, 213, 0.4)';
}

function drawFlowBackground(vel, ti) {
  const g = fctx.createLinearGradient(0, 0, 0, FC.height);
  g.addColorStop(0, '#dce8f5');
  g.addColorStop(0.5, '#b0cde0');
  g.addColorStop(1, '#8aadcc');
  fctx.fillStyle = g;
  fctx.fillRect(0, 0, FC.width, FC.height);

  const gridCols = 24;
  const gridRows = 14;
  const cellW = FC.width / gridCols;
  const cellH = FC.height / gridRows;

  for (let j = 0; j < gridRows; j++) {
    for (let i = 0; i < gridCols; i++) {
      const cx = (i + 0.5) * cellW;
      const cy = (j + 0.5) * cellH;
      const distX = cx - CX;
      const distY = cy - CY;
      const dist = Math.sqrt(distX * distX + distY * distY);

      let localV = vel;
      if (distX > 0 && dist < TR * 4) {
        const wakeDeficit = 0.4 / Math.pow(1 + 0.04 * distX / 10, 2);
        const yFactor = Math.exp(-0.5 * (distY / (TR * (1 + 0.02 * distX / 10))) ** 2);
        localV = vel * (1 - wakeDeficit * yFactor);
      }

      const turbFluct = ti * vel * Math.sin(Date.now() * 0.001 + i * 0.5 + j * 0.3) * 0.3;
      localV += turbFluct;

      fctx.fillStyle = velocityColor(localV, vel);
      fctx.globalAlpha = 0.15;
      fctx.fillRect(i * cellW, j * cellH, cellW, cellH);
    }
  }
  fctx.globalAlpha = 1;
}

function drawFlowArrows(vel, ti) {
  const cols = 12, rows = 7;
  const cellW = FC.width / cols;
  const cellH = FC.height / rows;

  fctx.lineWidth = 1.5;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const cx = (i + 0.5) * cellW;
      const cy = (j + 0.5) * cellH;
      const distX = cx - CX;
      const distY = cy - CY;

      if (Math.sqrt(distX * distX + distY * distY) < TR + 10) continue;

      let vx = vel, vy = 0;
      if (distX > 0) {
        const deficit = 0.4 / Math.pow(1 + 0.04 * distX / 10, 2);
        const yNorm = distY / (TR * (1 + 0.02 * distX / 10));
        vx = vel * (1 - deficit * Math.exp(-0.5 * yNorm * yNorm));
        vy = -deficit * yNorm * vel * 0.3;
      }

      const turbVx = ti * vel * 0.2 * Math.sin(Date.now() * 0.002 + i + j * 0.7);
      const turbVy = ti * vel * 0.15 * Math.cos(Date.now() * 0.002 + i * 0.8 + j);

      vx += turbVx;
      vy += turbVy;

      const mag = Math.sqrt(vx * vx + vy * vy);
      const angle = Math.atan2(vy, vx);
      const arrowLen = Math.min(cellW * 0.4, mag * 8);

      fctx.save();
      fctx.translate(cx, cy);
      fctx.rotate(angle);
      fctx.strokeStyle = `rgba(44, 82, 130, ${0.3 + Math.min(mag / vel, 1) * 0.3})`;
      fctx.beginPath();
      fctx.moveTo(-arrowLen * 0.5, 0);
      fctx.lineTo(arrowLen * 0.5, 0);
      fctx.stroke();
      fctx.beginPath();
      fctx.moveTo(arrowLen * 0.5, 0);
      fctx.lineTo(arrowLen * 0.3, -3);
      fctx.lineTo(arrowLen * 0.3, 3);
      fctx.closePath();
      fctx.fillStyle = fctx.strokeStyle;
      fctx.fill();
      fctx.restore();
    }
  }
}

function drawFlowParticles(vel, ti) {
  const sf = vel / 2;
  flowParticles.forEach(p => {
    p.phase += 0.04;
    const distX = p.x - CX;
    const distY = p.y - CY;
    let vx = p.speed * sf;
    let vy = Math.sin(p.phase) * ti * 3;

    if (distX > 0 && Math.abs(distY) < TR * 1.5) {
      const deficit = 0.4 / Math.pow(1 + 0.04 * distX / 10, 2);
      vx *= (1 - deficit);
    }

    p.x += vx;
    p.y += vy;

    if (p.x > FC.width) { p.x = -5; p.y = Math.random() * FC.height; }
    if (p.y < 0) p.y = FC.height;
    if (p.y > FC.height) p.y = 0;

    const d = Math.sqrt(distX * distX + distY * distY);
    if (d < TR + 15 && p.x < CX + 30) p.x = CX + TR + 15;

    fctx.fillStyle = `rgba(66, 153, 225, ${p.alpha})`;
    fctx.beginPath();
    fctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
    fctx.fill();
  });
}

function drawTurbulenceStreaks(vel, ti) {
  if (ti < 0.05) return;
  const intensity = Math.min(1, ti * 3);
  turbulenceStreaks.forEach(s => {
    s.x += s.speed * (vel / 2);
    s.life -= 0.003;
    if (s.life <= 0 || s.x > FC.width) {
      s.x = Math.random() * CX * 0.5;
      s.y = Math.random() * FC.height;
      s.life = 0.5 + Math.random() * 0.5;
      s.angle = (Math.random() - 0.5) * 0.8;
    }

    fctx.save();
    fctx.translate(s.x, s.y);
    fctx.rotate(s.angle);
    fctx.strokeStyle = `rgba(128, 90, 213, ${s.alpha * intensity * s.life})`;
    fctx.lineWidth = 1;
    fctx.setLineDash([3, 4]);
    fctx.beginPath();
    fctx.moveTo(-s.len / 2, 0);
    fctx.lineTo(s.len / 2, 0);
    fctx.stroke();
    fctx.setLineDash([]);
    fctx.restore();
  });
}

function drawWakeAnimation(vel, power) {
  const wakeLen = 400 + vel * 25;
  const wakeIntensity = Math.min(1, power / 400000);
  const Ct = 0.8;
  const k = 0.04;

  const g = fctx.createLinearGradient(CX, CY - TR, CX + wakeLen, CY - TR);
  g.addColorStop(0, `rgba(237, 137, 54, ${0.25 * wakeIntensity})`);
  g.addColorStop(0.3, `rgba(237, 137, 54, ${0.15 * wakeIntensity})`);
  g.addColorStop(1, 'rgba(237, 137, 54, 0)');
  fctx.fillStyle = g;
  fctx.beginPath();
  fctx.moveTo(CX, CY - TR * 0.8);
  fctx.lineTo(CX + wakeLen, CY - TR * 1.6);
  fctx.lineTo(CX + wakeLen, CY + TR * 1.6);
  fctx.lineTo(CX, CY + TR * 0.8);
  fctx.closePath();
  fctx.fill();

  wakeVortices.forEach(v => {
    const distX = v.x - CX;
    const deficit = Ct / (2 * Math.pow(1 + k * distX / 10, 2));
    v.vx = vel * 0.3 * (1 - deficit * 0.5);
    v.x += v.vx;
    v.y += v.vy + Math.sin(v.x * 0.03 + Date.now() * 0.001) * 0.2;
    v.rot += v.rotSpeed;
    v.life -= 0.004;
    v.alpha = v.life * 0.6;

    if (v.life <= 0 || v.x > CX + wakeLen) {
      v.x = CX + TR + Math.random() * 30;
      v.y = CY + (Math.random() - 0.5) * TR * 1.2;
      v.life = 0.5 + Math.random() * 0.5;
      v.alpha = v.life * 0.6;
    }

    fctx.save();
    fctx.translate(v.x, v.y);
    fctx.rotate(v.rot);
    fctx.strokeStyle = `rgba(246, 173, 85, ${v.alpha})`;
    fctx.lineWidth = 1;
    const sz = v.r * v.life;
    fctx.beginPath();
    fctx.arc(0, 0, Math.max(1, sz), 0, Math.PI * 1.5);
    fctx.stroke();
    fctx.restore();
  });
}

function drawCavitationBubbles() {
  const risk = lastResult?.cavitationRisk || 0;
  if (risk === 0) { cavBubbles.length = 0; return; }
  spawnCavBubbles(risk);

  cavBubbles.forEach((b, idx) => {
    b.x += b.vx;
    b.y += b.vy;
    b.life -= 0.015;
    if (b.life <= 0 || b.x > CX + 80) {
      const a = Math.random() * Math.PI * 2;
      const r = HR + Math.random() * (TR - HR);
      b.x = CX + Math.cos(a) * r;
      b.y = CY + Math.sin(a) * r;
      b.life = 0.4 + Math.random() * 0.6;
    }
    const g = fctx.createRadialGradient(b.x, b.y, 0, b.x, b.y, b.size * b.life);
    g.addColorStop(0, `rgba(255, 255, 255, ${0.8 * b.life})`);
    g.addColorStop(0.5, `rgba(129, 230, 217, ${0.5 * b.life})`);
    g.addColorStop(1, 'rgba(56, 178, 172, 0)');
    fctx.fillStyle = g;
    fctx.beginPath();
    fctx.arc(b.x, b.y, b.size * b.life, 0, Math.PI * 2);
    fctx.fill();
  });
}

function drawTurbine(angle, pitchDeg) {
  fctx.save();
  fctx.translate(CX, CY);

  const hubG = fctx.createRadialGradient(-4, -4, 0, 0, 0, HR);
  hubG.addColorStop(0, '#718096');
  hubG.addColorStop(1, '#2d3748');
  fctx.fillStyle = hubG;
  fctx.beginPath();
  fctx.arc(0, 0, HR, 0, Math.PI * 2);
  fctx.fill();
  fctx.strokeStyle = '#1a202c';
  fctx.lineWidth = 2;
  fctx.stroke();

  const bLen = TR - HR - 4;
  for (let i = 0; i < 3; i++) {
    const ba = angle + (i * Math.PI * 2) / 3;
    fctx.save();
    fctx.rotate(ba);

    fctx.beginPath();
    fctx.moveTo(HR, -7);
    fctx.quadraticCurveTo(HR + bLen * 0.3, -5, HR + bLen * 0.7, -3);
    fctx.lineTo(HR + bLen, 0);
    fctx.lineTo(HR + bLen * 0.7, 3);
    fctx.quadraticCurveTo(HR + bLen * 0.3, 5, HR, 7);
    fctx.closePath();

    const bg = fctx.createLinearGradient(HR, 0, HR + bLen, 0);
    bg.addColorStop(0, '#2d3748');
    bg.addColorStop(0.5, '#4a5568');
    bg.addColorStop(1, '#718096');
    fctx.fillStyle = bg;
    fctx.fill();
    fctx.strokeStyle = '#1a202c';
    fctx.lineWidth = 1.2;
    fctx.stroke();

    fctx.restore();
  }

  fctx.fillStyle = '#fff';
  fctx.beginPath();
  fctx.arc(0, 0, 6, 0, Math.PI * 2);
  fctx.fill();
  fctx.restore();

  fctx.strokeStyle = 'rgba(45, 55, 72, 0.2)';
  fctx.lineWidth = 1.5;
  fctx.setLineDash([5, 5]);
  fctx.beginPath();
  fctx.arc(CX, CY, TR, 0, Math.PI * 2);
  fctx.stroke();
  fctx.setLineDash([]);
}

function drawFlowInfo(vel, ti) {
  const arrowLen = 60 + vel * 15;
  fctx.strokeStyle = '#2c5282';
  fctx.fillStyle = '#2c5282';
  fctx.lineWidth = 2.5;
  fctx.beginPath();
  fctx.moveTo(40, 40);
  fctx.lineTo(40 + arrowLen, 40);
  fctx.stroke();
  fctx.beginPath();
  fctx.moveTo(40 + arrowLen, 40);
  fctx.lineTo(40 + arrowLen - 8, 35);
  fctx.lineTo(40 + arrowLen - 8, 45);
  fctx.closePath();
  fctx.fill();

  fctx.font = '13px sans-serif';
  fctx.fillStyle = '#2d3748';
  fctx.textAlign = 'left';
  fctx.fillText(`V=${vel} m/s  TI=${(ti * 100).toFixed(0)}%`, 40, 62);
}

function drawPowerCurve() {
  const w = PC.width, h = PC.height;
  const pad = { t: 20, r: 15, b: 30, l: 55 };
  const pw = w - pad.l - pad.r;
  const ph = h - pad.t - pad.b;

  pctx.fillStyle = '#f7fafc';
  pctx.fillRect(0, 0, w, h);

  pctx.strokeStyle = '#e2e8f0';
  pctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const y = pad.t + ph * i / 4;
    pctx.beginPath();
    pctx.moveTo(pad.l, y);
    pctx.lineTo(w - pad.r, y);
    pctx.stroke();
  }

  if (powerHistory.length < 2) {
    pctx.fillStyle = '#a0aec0';
    pctx.font = '12px sans-serif';
    pctx.textAlign = 'center';
    pctx.fillText('等待数据...', w / 2, h / 2);
    return;
  }

  const maxP = Math.max(...powerHistory) * 1.2 || 1;
  const n = powerHistory.length;

  pctx.strokeStyle = '#4299e1';
  pctx.lineWidth = 2;
  pctx.beginPath();
  for (let i = 0; i < n; i++) {
    const x = pad.l + (pw * i) / (MAX_HIST - 1);
    const y = pad.t + ph - (powerHistory[i] / maxP) * ph;
    if (i === 0) pctx.moveTo(x, y); else pctx.lineTo(x, y);
  }
  pctx.stroke();

  pctx.fillStyle = 'rgba(66, 153, 225, 0.1)';
  pctx.beginPath();
  pctx.moveTo(pad.l, pad.t + ph);
  for (let i = 0; i < n; i++) {
    const x = pad.l + (pw * i) / (MAX_HIST - 1);
    const y = pad.t + ph - (powerHistory[i] / maxP) * ph;
    pctx.lineTo(x, y);
  }
  pctx.lineTo(pad.l + (pw * (n - 1)) / (MAX_HIST - 1), pad.t + ph);
  pctx.closePath();
  pctx.fill();

  if (lastResult) {
    const meanLine = pad.t + ph - (lastResult.power / maxP) * ph;
    pctx.strokeStyle = 'rgba(237, 137, 54, 0.5)';
    pctx.setLineDash([4, 4]);
    pctx.beginPath();
    pctx.moveTo(pad.l, meanLine);
    pctx.lineTo(w - pad.r, meanLine);
    pctx.stroke();
    pctx.setLineDash([]);
  }

  pctx.fillStyle = '#718096';
  pctx.font = '10px sans-serif';
  pctx.textAlign = 'right';
  pctx.fillText(`${(maxP / 1000).toFixed(1)}kW`, pad.l - 5, pad.t + 10);
  pctx.fillText('0', pad.l - 5, pad.t + ph);
  pctx.textAlign = 'center';
  pctx.fillText('时间 →', w / 2, h - 5);
}

function drawSpectrum(freqs, spec) {
  const w = SC.width, h = SC.height;
  const pad = { t: 20, r: 15, b: 30, l: 55 };
  const pw = w - pad.l - pad.r;
  const ph = h - pad.t - pad.b;

  sctx.fillStyle = '#f7fafc';
  sctx.fillRect(0, 0, w, h);

  sctx.strokeStyle = '#e2e8f0';
  sctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const y = pad.t + ph * i / 4;
    sctx.beginPath();
    sctx.moveTo(pad.l, y);
    sctx.lineTo(w - pad.r, y);
    sctx.stroke();
  }

  if (!freqs || !spec || freqs.length < 2) {
    sctx.fillStyle = '#a0aec0';
    sctx.font = '12px sans-serif';
    sctx.textAlign = 'center';
    sctx.fillText('等待数据...', w / 2, h / 2);
    return;
  }

  const maxS = Math.max(...spec) || 1;
  const n = Math.min(freqs.length, 48);

  const barW = Math.max(2, pw / n - 1);
  for (let i = 0; i < n; i++) {
    const x = pad.l + (pw * i) / n;
    const barH = (spec[i] / maxS) * ph;
    const y = pad.t + ph - barH;

    sctx.fillStyle = i < n * 0.7 ? 'rgba(66, 153, 225, 0.7)' : 'rgba(128, 90, 213, 0.5)';
    sctx.fillRect(x, y, barW, barH);
  }

  if (lastResult && lastResult.bladePassingFrequency) {
    const bpf = lastResult.bladePassingFrequency;
    const maxFreq = freqs[freqs.length - 1] || 5;
    const bpfX = pad.l + (bpf / maxFreq) * pw;
    if (bpfX < w - pad.r) {
      sctx.strokeStyle = 'rgba(237, 100, 54, 0.8)';
      sctx.setLineDash([3, 3]);
      sctx.beginPath();
      sctx.moveTo(bpfX, pad.t);
      sctx.lineTo(bpfX, pad.t + ph);
      sctx.stroke();
      sctx.setLineDash([]);
      sctx.fillStyle = '#ed8936';
      sctx.font = '9px sans-serif';
      sctx.textAlign = 'center';
      sctx.fillText('BPF', bpfX, pad.t - 5);
    }
  }

  sctx.fillStyle = '#718096';
  sctx.font = '10px sans-serif';
  sctx.textAlign = 'center';
  sctx.fillText('频率 (Hz)', w / 2, h - 5);
  sctx.textAlign = 'right';
  sctx.fillText('1.0', pad.l - 5, pad.t + 10);
  sctx.fillText('0', pad.l - 5, pad.t + ph);
}

function animate() {
  if (!running) return;

  const vel = parseFloat(sliders.velocity.value);
  const ti = parseFloat(sliders.turbulence.value) / 100;
  const pitch = parseFloat(sliders.pitch.value);

  fctx.clearRect(0, 0, FC.width, FC.height);
  drawFlowBackground(vel, ti);
  drawFlowArrows(vel, ti);
  drawTurbulenceStreaks(vel, ti);
  drawFlowParticles(vel, ti);
  drawWakeAnimation(vel, lastResult?.power || 0);
  drawTurbine(bladeAngle, pitch);
  drawCavitationBubbles();
  drawFlowInfo(vel, ti);

  drawPowerCurve();
  if (lastResult) {
    drawSpectrum(lastResult.powerFrequencies, lastResult.powerSpectrum);
  }

  bladeAngle += (lastResult?.omega || 0) * 0.016 * 0.3;
  if (bladeAngle > Math.PI * 2) bladeAngle -= Math.PI * 2;

  animId = requestAnimationFrame(animate);
}

async function calculate() {
  const vel = parseFloat(sliders.velocity.value);
  const pitch = parseFloat(sliders.pitch.value);
  const ti = parseFloat(sliders.turbulence.value) / 100;

  try {
    const res = await fetch('/api/calculate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ velocity: vel, pitchAngle: pitch, turbulenceIntensity: ti })
    });
    const data = await res.json();
    lastResult = data;

    dataEls.power.textContent = (data.power / 1000).toFixed(2);
    dataEls.thrust.textContent = (data.thrust / 1000).toFixed(2);
    dataEls.rpm.textContent = data.rotationalSpeed.toFixed(1);
    dataEls.tsr.textContent = data.tipSpeedRatio.toFixed(2);
    dataEls.sigma.textContent = data.cavitationNumber.toFixed(2);
    dataEls.freq.textContent = data.dominantFrequency.toFixed(3);

    const riskNames = ['无空化', '轻微风险', '中空化', '严重空化'];
    const riskColors = ['#38a169', '#d69e2e', '#dd6b20', '#e53e3e'];
    const ri = Math.min(data.cavitationRisk, 3);
    dataEls.cavRisk.textContent = riskNames[ri];
    dataEls.cavRisk.style.color = riskColors[ri];

    el('cavBadge').textContent = `空化: ${riskNames[ri]}`;
    el('cavBadge').style.background = riskColors[ri];
    el('cavBadge').style.color = ri === 0 ? '#fff' : '#fff';

    powerHistory.push(data.power);
    if (powerHistory.length > MAX_HIST) powerHistory.shift();

    updateTurbulencePanel(data.turbulenceReport);
    updateFatiguePanel(data.fatigueLifePrediction);
  } catch (e) {
    console.error('计算错误:', e);
  }
}

async function updateTurbulencePanel(report) {
  if (!report) return;
  const s = report.statistics;
  if (!s) return;

  const container = el('turbStats');
  const dist = s.distribution || {};
  const ext = s.extremes || {};
  const corr = s.correlation || {};
  container.innerHTML = `
    <div class="stat-row"><span>湍流等级</span><span class="stat-val">${report.qualityClass || '-'} (${report.qualityDescription || '-'})</span></div>
    <div class="stat-row"><span>阵风因子</span><span class="stat-val">${ext.gustFactor != null ? ext.gustFactor.toFixed(3) : '-'}</span></div>
    <div class="stat-row"><span>偏度 / 峰度</span><span class="stat-val">${dist.skewness != null ? dist.skewness.toFixed(3) : '-'} / ${dist.kurtosis != null ? dist.kurtosis.toFixed(3) : '-'}</span></div>
    <div class="stat-row"><span>积分尺度</span><span class="stat-val">${corr.integralLengthScale != null ? corr.integralLengthScale.toFixed(2) : '-'} m</span></div>
  `;
}

async function updateFatiguePanel(prediction) {
  if (!prediction) return;

  const container = el('fatigueStats');
  const ly = prediction.lifeYears;
  const lyStr = (ly === Infinity || ly === null || ly === undefined) ? '∞' :
                !isFinite(ly) ? '∞' : ly > 1000 ? '>1000年' : ly.toFixed(1) + '年';
  const rl = prediction.riskLevel || {};
  const riskDesc = rl.description || '-';
  const riskColor = rl.level === 'critical' ? '#e53e3e' :
                    rl.level === 'high' ? '#dd6b20' :
                    rl.level === 'moderate' ? '#d69e2e' : '#38a169';

  container.innerHTML = `
    <div class="stat-row"><span>预测寿命</span><span class="stat-val">${lyStr}</span></div>
    <div class="stat-row"><span>使用因子</span><span class="stat-val">${prediction.usageFactor != null ? prediction.usageFactor.toFixed(4) : '-'}</span></div>
    <div class="stat-row"><span>风险等级</span><span class="stat-val" style="color:${riskColor}">${riskDesc}</span></div>
    <div class="stat-row"><span>寿命分类</span><span class="stat-val">${(prediction.lifeCategory || {}).description || '-'}</span></div>
  `;
}

async function loadHistory() {
  try {
    const res = await fetch('/api/snapshots?limit=8');
    const data = await res.json();
    if (data.length === 0) {
      el('historyList').innerHTML = '<p class="empty">暂无数据</p>';
      return;
    }
    el('historyList').innerHTML = data.map(item => {
      const riskColors = ['#38a169', '#d69e2e', '#dd6b20', '#e53e3e'];
      const ri = Math.min(item.cavitation_risk || 0, 3);
      return `<div class="hist-item">
        <div class="hist-time">${new Date(item.timestamp).toLocaleTimeString('zh-CN')}</div>
        <div class="hist-data">
          <span>V=${item.velocity}m/s</span>
          <span>P=${(item.power / 1000).toFixed(1)}kW</span>
          <span style="color:${riskColors[ri]}">σ=${item.cavitation_number?.toFixed(1) || '-'}</span>
        </div>
      </div>`;
    }).join('');
  } catch (e) {
    console.error('加载历史失败:', e);
  }
}

sliders.velocity.addEventListener('input', () => {
  displays.vVal.textContent = parseFloat(sliders.velocity.value).toFixed(1);
  if (running) calculate();
});
sliders.turbulence.addEventListener('input', () => {
  displays.tiVal.textContent = sliders.turbulence.value + '%';
  if (running) calculate();
});
sliders.pitch.addEventListener('input', () => {
  displays.pVal.textContent = sliders.pitch.value;
  if (running) calculate();
});

el('startBtn').addEventListener('click', () => {
  if (!running) {
    running = true;
    initFlowParticles();
    initTurbulenceStreaks();
    initWakeVortices();
    initCavBubbles();
    calculate();
    animate();
    loadHistory();
  }
});

el('pauseBtn').addEventListener('click', () => {
  running = false;
  if (animId) cancelAnimationFrame(animId);
});

el('snapBtn').addEventListener('click', () => {
  calculate();
  loadHistory();
});

el('clearBtn').addEventListener('click', async () => {
  if (confirm('确定要清空所有历史数据吗？')) {
    await fetch('/api/snapshots', { method: 'DELETE' });
    loadHistory();
  }
});

initFlowParticles();
initTurbulenceStreaks();
initWakeVortices();

(function drawStatic() {
  const vel = parseFloat(sliders.velocity.value);
  const ti = parseFloat(sliders.turbulence.value) / 100;
  fctx.clearRect(0, 0, FC.width, FC.height);
  drawFlowBackground(vel, ti);
  drawFlowArrows(vel, ti);
  drawFlowInfo(vel, ti);
  drawTurbine(0, parseFloat(sliders.pitch.value));
  drawPowerCurve();
  drawSpectrum([], []);
})();

loadHistory();

setInterval(() => {
  if (running) {
    calculate();
    loadHistory();
  }
}, 2000);
