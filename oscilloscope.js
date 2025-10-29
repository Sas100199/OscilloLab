document.addEventListener('DOMContentLoaded', () => {
  const canvas = document.getElementById('oscilloscope');
  const ctx = canvas.getContext('2d');
  const cursorH = document.getElementById('cursor-h');
  const cursorV = document.getElementById('cursor-v');
  const cursorInfo = document.getElementById('cursor-info');

  let waveformType = 'sine';
  let filterState = { v: 0, vprev: 0, i: 0 };
  let mouseX = 0, mouseY = 0;

  /* ---------- Canvas & Grid ---------- */
  function resizeCanvas() {
    const rect = canvas.parentElement.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = rect.width * dpr;
    canvas.height = (rect.height - 48) * dpr;
    canvas.style.width = rect.width + 'px';
    canvas.style.height = (rect.height - 48) + 'px';
    ctx.scale(dpr, dpr);
    drawGrid(rect.width, rect.height - 48);
  }
  window.addEventListener('resize', resizeCanvas);
  resizeCanvas();

  function drawGrid(w, h) {
    ctx.clearRect(0, 0, w, h);
    const divW = w / 10, divH = h / 8;
    ctx.lineWidth = 1; ctx.strokeStyle = '#1a3a1a';

    for (let i = 0; i <= 10; i++) {
      const x = i * divW;
      ctx.lineWidth = i === 5 ? 2 : 1.5;
      ctx.strokeStyle = i === 5 ? '#2a5a2a' : '#1a4a1a';
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
    }
    for (let i = 0; i <= 8; i++) {
      const y = i * divH;
      ctx.lineWidth = i === 4 ? 2 : 1.5;
      ctx.strokeStyle = i === 4 ? '#2a5a2a' : '#1a4a1a';
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
    }
    ctx.strokeStyle = '#1a3a1a';
    ctx.lineWidth = 1;
    for (let i = 1; i < 50; i++) if (i % 5 !== 0) { const x = i * (w / 50); ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
    for (let i = 1; i < 40; i++) if (i % 5 !== 0) { const y = i * (h / 40); ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }
  }

  /* ---------- Waveform ---------- */
  function generateWaveform(t, type, amp, freq, duty, offset) {
    const period = 1 / freq;
    const phase = (t % period) / period;
    let y = 0;
    switch (type) {
      case 'sine':    y = amp * Math.sin(2 * Math.PI * freq * t); break;
      case 'square':  y = amp * (phase < duty/100 ? 1 : -1); break;
      case 'triangle':y = amp * (phase < duty/100 ? (2*phase/(duty/100))-1 : (2*(1-phase)/(1-duty/100))-1); break;
      case 'sawtooth':y = amp * (2 * phase - 1); break;
      case 'pulse':   y = amp * (phase < 0.05 ? 1 : 0); break;
      case 'noise':   y = amp * (Math.random()*2-1); break;
      case 'dc':      y = amp; break;
      case 'step':    y = amp * (t > 0.0005 ? 1 : 0); break;
      case 'exp':     y = amp * (1 - Math.exp(-t * freq * 10)); break;
    }
    return y + offset;
  }

  /* ---------- Filter – real exponential ---------- */
  function applyFilter(dt, vin, topology, R, C, L, state) {
    let vout = vin;
    const r = R * 1e3, c = C, l = L;

    if (topology === 'rc-lowpass') {
      const tau = r * c;
      vout = vin + (state.v - vin) * Math.exp(-dt / tau);
      state.v = vout;
    }
    else if (topology === 'rc-highpass') {
      const tau = r * c;
      const dv = (vin - state.v) * (1 - Math.exp(-dt / tau));
      vout = state.v + dv;
      state.v = vin;
    }
    else if (topology === 'rl-lowpass') {
      const tau = l / r;
      vout = state.v + (vin - state.v) * (1 - Math.exp(-dt / tau));
      state.v = vout;
    }
    else if (topology === 'rl-highpass') {
      const tau = l / r;
      const di = (vin / r - state.i) * (1 - Math.exp(-dt / tau));
      vout = r * (state.i + di);
      state.i += di;
    }
    else if (topology === 'rcl-bandpass') {
      const omega0 = 1 / Math.sqrt(l * c);
      const alpha = r / (2 * l);
      const k1 = dt * dt / (2 * l * c);
      const k2 = dt / (2 * c);
      const vnew = 2 * state.v - state.vprev + k1 * (vin - state.v) - k2 * state.i;
      state.i += k2 * (vin - state.v);
      state.vprev = state.v;
      state.v = vnew;
      vout = state.v;
    }
    return vout;
  }

  /* ---------- Render loop ---------- */
  let animationId;
  function render() {
    const w = canvas.width / window.devicePixelRatio;
    const h = canvas.height / window.devicePixelRatio;
    ctx.clearRect(0, 0, w, h);

    const ampA   = parseFloat(document.getElementById('amplitude-a').value);
    const freq   = parseFloat(document.getElementById('frequency-a').value) * 1000;
    const duty   = parseFloat(document.getElementById('duty-a').value);
    const offsetA= parseFloat(document.getElementById('offset-a').value);
    const topology = document.getElementById('topology').value;

    const timePerDiv = Math.pow(10, parseFloat(document.getElementById('timebase').value));
    const totalTime  = timePerDiv * 10;

    const vDivA = Math.pow(10, parseFloat(document.getElementById('vdiv-a').value));
    const vDivB = Math.pow(10, parseFloat(document.getElementById('vdiv-b').value));

    // ----- Custom R / L / C from text inputs -----
    let R = 1, C = 1e-6, L = 1e-3;
    if (topology.includes('rc') && topology !== 'rcl-bandpass') {
      R = parseFloat(document.getElementById('resistor-val').value) || 1;
      C = parseFloat(document.getElementById('capacitor-val').value) * 1e-6 || 1e-6;
    } else if (topology.includes('rl') && topology !== 'rcl-bandpass') {
      R = parseFloat(document.getElementById('resistor-rl-val').value) || 1;
      L = parseFloat(document.getElementById('inductor-val').value) * 1e-3 || 1e-3;
    } else if (topology === 'rcl-bandpass') {
      R = parseFloat(document.getElementById('resistor-rcl-val').value) || 1;
      L = parseFloat(document.getElementById('inductor-rcl-val').value) * 1e-3 || 1e-3;
      C = parseFloat(document.getElementById('capacitor-rcl-val').value) * 1e-6 || 1e-6;
    }

    const samples = Math.max(w * 3, 3000);
    const dt = totalTime / samples;
    const pointsA = [], pointsB = [];
    filterState = { v: offsetA, vprev: offsetA, i: 0 };

    let minA = Infinity, maxA = -Infinity, minB = Infinity, maxB = -Infinity;
    let sumA = 0, sumSqA = 0, sumB = 0, sumSqB = 0;

    for (let i = 0; i <= samples; i++) {
      const t = i * dt;
      const vin = generateWaveform(t, waveformType, ampA, freq, duty, offsetA);
      const vout = (topology === 'passthrough') ? vin : applyFilter(dt, vin, topology, R, C, L, filterState);

      minA = Math.min(minA, vin); maxA = Math.max(maxA, vin);
      minB = Math.min(minB, vout); maxB = Math.max(maxB, vout);
      sumA += vin; sumSqA += vin * vin;
      sumB += vout; sumSqB += vout * vout;

      const px = (i / samples) * w;
      const pyA = h/2 - (vin / (vDivA * 8)) * h;
      const pyB = h/2 - (vout / (vDivB * 8)) * h;

      pointsA.push({x:px, y:pyA});
      pointsB.push({x:px, y:pyB});
    }

    // ----- Measurements -----
    const vppA = maxA - minA, vppB = maxB - minB;
    const vavgA = sumA / samples, vavgB = sumB / samples;
    const rmsA = Math.sqrt(sumSqA / samples), rmsB = Math.sqrt(sumSqB / samples);

    document.getElementById('freq-a').textContent = (freq/1000).toFixed(3);
    document.getElementById('freq-b').textContent = (freq/1000).toFixed(3);
    document.getElementById('vpp-a').textContent = vppA.toFixed(3);
    document.getElementById('vpp-b').textContent = vppB.toFixed(3);
    document.getElementById('vrms-a').textContent = rmsA.toFixed(3);
    document.getElementById('vrms-b').textContent = rmsB.toFixed(3);
    document.getElementById('vavg-a').textContent = vavgA.toFixed(3);
    document.getElementById('vavg-b').textContent = vavgB.toFixed(3);

    if (waveformType === 'sine' && topology !== 'passthrough') {
      const tau = topology.includes('rc') ? R*1e3*C : L/(R*1e3);
      const phase = -Math.atan(2*Math.PI*freq*tau) * 180 / Math.PI;
      document.getElementById('phase-diff').textContent = phase.toFixed(1);
    } else {
      document.getElementById('phase-diff').textContent = '--';
    }

    // ----- Draw traces -----
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#ffff00'; ctx.beginPath(); pointsA.forEach((p,i)=>i===0?ctx.moveTo(p.x,p.y):ctx.lineTo(p.x,p.y)); ctx.stroke();
    ctx.strokeStyle = '#00ffff'; ctx.beginPath(); pointsB.forEach((p,i)=>i===0?ctx.moveTo(p.x,p.y):ctx.lineTo(p.x,p.y)); ctx.stroke();

    animationId = requestAnimationFrame(render);
  }

  /* ---------- Cursor measurement ---------- */
  canvas.addEventListener('mousemove', e => {
    const rect = canvas.getBoundingClientRect();
    mouseX = e.clientX - rect.left;
    mouseY = e.clientY - rect.top;

    cursorH.style.top = mouseY + 'px';
    cursorV.style.left = mouseX + 'px';
    cursorH.classList.remove('hidden');
    cursorV.classList.remove('hidden');

    const timePerDiv = Math.pow(10, parseFloat(document.getElementById('timebase').value));
    const vDivA = Math.pow(10, parseFloat(document.getElementById('vdiv-a').value));
    const vDivB = Math.pow(10, parseFloat(document.getElementById('vdiv-b').value));

    const t = (mouseX / canvas.clientWidth) * timePerDiv * 10;
    const vA = ((canvas.clientHeight/2 - mouseY) / canvas.clientHeight) * vDivA * 8;
    const vB = ((canvas.clientHeight/2 - mouseY) / canvas.clientHeight) * vDivB * 8;

    cursorInfo.style.left = (mouseX + 10) + 'px';
    cursorInfo.style.top  = (mouseY - 30) + 'px';
    cursorInfo.innerHTML = `t: ${t.toExponential(2)} s<br>VA: ${vA.toFixed(3)} V<br>VB: ${vB.toFixed(3)} V`;
    cursorInfo.classList.remove('hidden');
  });
  canvas.addEventListener('mouseout', () => {
    cursorH.classList.add('hidden');
    cursorV.classList.add('hidden');
    cursorInfo.classList.add('hidden');
  });

  /* ---------- Sync text input ↔ slider ---------- */
  function syncInput(sliderId, inputId, factor = 1) {
    const slider = document.getElementById(sliderId);
    const input = document.getElementById(inputId);
    slider.addEventListener('input', () => {
      const val = (parseFloat(slider.value) * factor).toString();
      input.value = val.replace(/(\.[0-9]*[1-9])0+$|\.0*$/, '$1');
    });
    input.addEventListener('change', () => {
      const num = parseFloat(input.value);
      if (!isNaN(num)) slider.value = num / factor;
    });
  }

  syncInput('resistor', 'resistor-val', 1);           // kΩ → kΩ
  syncInput('capacitor', 'capacitor-val', 1e6);       // F → µF
  syncInput('resistor-rl', 'resistor-rl-val', 1);
  syncInput('inductor', 'inductor-val', 1e3);         // H → mH
  syncInput('resistor-rcl', 'resistor-rcl-val', 1);
  syncInput('inductor-rcl', 'inductor-rcl-val', 1e3);
  syncInput('capacitor-rcl', 'capacitor-rcl-val', 1e6);

  /* ---------- UI wiring ---------- */
  document.querySelectorAll('.signal-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.signal-btn').forEach(b=>b.classList.remove('active'));
      btn.classList.add('active');
      waveformType = btn.dataset.type;
    });
  });

  document.getElementById('topology').addEventListener('change', function () {
    const v = this.value;
    document.getElementById('rc-params').classList.toggle('hidden', !v.includes('rc') || v === 'rcl-bandpass');
    document.getElementById('rl-params').classList.toggle('hidden', !v.includes('rl') || v === 'rcl-bandpass');
    document.getElementById('rcl-params').classList.toggle('hidden', v !== 'rcl-bandpass');
  });

  function updateLabels() {
    const timebase = Math.pow(10, parseFloat(document.getElementById('timebase').value));
    const unit = timebase >= 1 ? 's' : timebase >= 0.001 ? 'ms' : timebase >= 1e-6 ? 'µs' : 'ns';
    const val  = timebase >= 1 ? timebase : timebase >= 0.001 ? timebase*1000 : timebase >= 1e-6 ? timebase*1e6 : timebase*1e9;
    document.getElementById('timebase-val').textContent = val.toFixed(2);

    document.getElementById('vdiv-a-val').textContent = Math.pow(10, parseFloat(document.getElementById('vdiv-a').value)).toFixed(3);
    document.getElementById('vdiv-b-val').textContent = Math.pow(10, parseFloat(document.getElementById('vdiv-b').value)).toFixed(3);
  }

  ['amplitude-a','frequency-a','duty-a','offset-a','timebase','vdiv-a','vdiv-b'].forEach(id => {
    document.getElementById(id).addEventListener('input', updateLabels);
  });

  updateLabels();
  document.getElementById('topology').dispatchEvent(new Event('change'));
  requestAnimationFrame(render);
});