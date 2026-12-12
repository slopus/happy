function score(ctx, start) {
  // One Small Light — D major, quarter = 60. All times are picture seconds.
  let seed = 73913;
  const rand = () => ((seed = Math.imul(seed, 1664525) + 1013904223 | 0) >>> 0) / 4294967296;
  const noise = () => rand() * 2 - 1;
  const ratio = n => 2 ** (n / 12);
  const tau = 2 * Math.PI;
  const rate = 24000;
  const sample = seconds => ctx.createBuffer(1, Math.round(seconds * rate), rate);
  const gain = value => {
    const g = ctx.createGain();
    g.gain.value = value;
    return g;
  };
  const bus = gain(1), room = gain(1), cut = gain(1), out = gain(1);
  const ceiling = ctx.createWaveShaper();
  const curve = new Float32Array(4097);
  for (let i = 0; i < curve.length; i++) curve[i] = .91 * Math.tanh(1.75 * (i / 2048 - 1));
  ceiling.curve = curve;
  bus.connect(ceiling).connect(cut).connect(out).connect(ctx.destination);
  cut.gain.setValueAtTime(1, start + 63.955);
  cut.gain.linearRampToValueAtTime(.024, start + 64.035);
  cut.gain.setValueAtTime(.024, start + 65.6);
  cut.gain.linearRampToValueAtTime(1, start + 68.7);
  out.gain.setValueAtTime(1, start + 85.2);
  out.gain.linearRampToValueAtTime(0, start + 87.96);

  // Shared stage positions. Only moving effects need their own spatializer.
  const seats = new Map();
  function seat(pan, send) {
    const pos = Math.round(pan * 8), key = pos + ':' + send;
    if (!seats.has(key)) {
      const p = ctx.createStereoPanner();
      p.pan.value = pos / 8;
      p.connect(bus);
      p.connect(gain(send)).connect(room);
      seats.set(key, p);
    }
    return seats.get(key);
  }
  function voice(buffer, t, speed, volume, pan, send, length, attack, peak, offset = 0, filter) {
    const s = ctx.createBufferSource(), a = gain(volume), time = start + t;
    s.buffer = buffer;
    if (length || buffer === light || buffer === skin) s.playbackRate.setValueAtTime(speed, time);
    else s.playbackRate.value = speed;
    if (filter) s.connect(filter).connect(a);
    else s.connect(a);
    if (Array.isArray(pan)) {
      const p = ctx.createStereoPanner();
      p.pan.setValueAtTime(pan[0], time);
      p.pan.linearRampToValueAtTime(pan[1], time + length);
      a.connect(p).connect(bus);
      p.connect(gain(send)).connect(room);
    } else a.connect(seat(pan, send));
    if (length) {
      s.loop = true;
      a.gain.setValueAtTime(0, time);
      a.gain.linearRampToValueAtTime(volume, time + attack);
      a.gain.linearRampToValueAtTime(volume * .79, time + peak);
      a.gain.linearRampToValueAtTime(0, time + length);
    }
    s.start(time, offset);
    if (length) s.stop(time + length);
    return s.playbackRate;
  }

  // Strike once, reuse the resonances. Each mode has its own decay constant.
  function strike(seconds, root, modes, hammer, rise) {
    const b = sample(seconds), x = b.getChannelData(0);
    for (const [multiple, v, life] of modes) {
      const w = tau * root * multiple / rate, d = Math.exp(-1 / (life * rate));
      const c = 2 * Math.cos(w) * d, square = d * d;
      let u = 0, prev = -v * Math.sin(w);
      const stop = Math.min(x.length, Math.ceil(life * rate * 11));
      for (let i = 0; i < stop; i++) {
        const y = u * c - prev * square;
        x[i] += y;
        prev = u;
        u = y;
      }
    }
    let felt = 0;
    for (let i = 0; i < x.length; i++) {
      if (i < 3200) {
        felt = .73 * felt + noise() * hammer;
        hammer *= .996;
      } else felt = 0;
      x[i] = (x[i] + felt) * Math.min(1, i / rise, (x.length - 1 - i) / 2200);
    }
    return b;
  }
  const light = strike(2.6, 440, [[1,.74,.49],[2.002,.18,.21],[3.99,.042,.09],[1.002,.14,.75]],.009,240);
  const skin = strike(1.15, 55, [[1,.86,.206],[1.514,.24,.117],[2.23,.14,.056],[4.1,.08,.023]],.078,52);
  function glow(t, n, v, p = 0) {
    const pitch = ratio(n - 69);
    const r = voice(light, t, pitch * .984, v, p, .72);
    r.exponentialRampToValueAtTime(pitch, start + t + .043);
  }
  function answer(t, v) {
    glow(t, 74, v, -.13);
    glow(t + .203, 78, v * .78, .13);
  }
  glow(0, 69, .133);
  answer(1.35, .119);

  // A single stereo hall: a few wall returns, then increasingly dark diffusion.
  const hall = ctx.createConvolver(), sr = ctx.sampleRate;
  const impulse = ctx.createBuffer(2, Math.round(sr * 2.65), sr);
  for (let ch = 0; ch < 2; ch++) {
    const x = impulse.getChannelData(ch);
    let low = 0, env = .008 * Math.sqrt(48000 / sr);
    const decay = Math.exp(-2.45 / sr);
    for (let i = Math.floor(sr * .036); i < x.length; i++) {
      low += (noise() - low) * .32 / (1 + i / sr);
      x[i] = low * env * Math.min(1, (i / sr - .036) * 15);
      env *= decay;
    }
    for (let j = 1; j <= 7; j++) x[Math.floor((.009 + .013 * j + .005 * rand()) * sr)] += .155 / j;
  }
  hall.normalize = false;
  hall.buffer = impulse;
  const wash = ctx.createBiquadFilter();
  wash.type = 'highpass';
  wash.frequency.value = 155;
  room.connect(wash).connect(hall).connect(bus);

  const keys = strike(3.9, 293.665, [
    [1,.52,.89],[1.0018,.27,1.19],[2.0009,.26,.54],[2.005,.17,.32],
    [3.004,.18,.31],[4.009,.078,.24],[5.022,.06,.136],[6.04,.05,.086],
    [7.073,.034,.066],[9.14,.02,.035],[.5,.05,.093]
  ], .085, 96);
  const wood = strike(.84, 440, [[1,.78,.143],[2.009,.27,.085],[3.96,.09,.044],[6.18,.08,.022]],.126,35);
  const tine = strike(1.7, 880, [[1,.77,.31],[2.74,.118,.12],[4.12,.059,.047],[1.003,.14,.5]],.022,53);
  const latch = strike(.18, 720, [[1,.36,.026],[1.76,.31,.018],[3.8,.17,.009]],.36,12);
  const key = (t, n, v) => voice(keys, t, ratio(n - 62) * (1 + noise() * .0008), v, (n - 63) / 53, .8);
  const pluck = (t, n, v, p) => voice(wood, t, ratio(n - 69), v, p, .51);
  const glint = (t, n, v, p) => voice(tine, t, ratio(n - 81), v, p, 1.1);
  const melody = notes => notes.forEach(note => key(...note));

  // Five desks share a wavetable but drift independently in intonation and bow pressure.
  const bowed = sample(3), strings = bowed.getChannelData(0);
  const table = new Float32Array(4096);
  [.92,.42,.34,.17,.16,.074,.088,.041,.022,.019,.012].forEach((a, k) => {
    for (let i = 0; i < table.length; i++) table[i] += a * Math.sin(tau * (k + 1) * i / 4096 + 1.7 * k);
  });
  for (let j = 0; j < 5; j++) {
    let phase = 4096 * rand(), drift = 0;
    const step = 4096 * (220 + (j - 2) * .68) / rate;
    for (let i = 0; i < strings.length; i++) {
      if (!(i % 64)) drift = .003 * Math.sin(tau * (4.57 + .15 * j) * i / rate + 4 * j) + noise() * .0006;
      phase += step * (1 + drift);
      strings[i] += table[phase & 4095] * .25;
    }
  }
  // Crossfade the loop through a continuation of its head.
  for (let i = 0; i < 3600; i++) {
    const j = strings.length - 3600 + i;
    strings[j] += (strings[i] - strings[j]) * i / 3600;
  }
  const section = sample(2.85);
  section.getChannelData(0).set(strings.subarray(3600));
  const bass = sample(1), bottom = bass.getChannelData(0);
  for (let i = 0; i < bottom.length; i++) {
    const a = tau * 55 * i / rate;
    bottom[i] = .81 * Math.sin(a) + .31 * Math.sin(2*a) + .136 * Math.sin(3*a) + .053 * Math.sin(4*a);
  }
  function sustain(t, n, d, v, a = .14) {
    voice(bass, t, ratio(n - 33), v, 0, .16, d, a, d * .72);
  }
  function bow(t, n, d, v, p, a) {
    const r = ratio(n - 57);
    const speed = voice(section, t, r * .995, v, p, 1, d, a, d * .76, rand() * 2.7);
    speed.linearRampToValueAtTime(r, start + t + a * .56);
    speed.linearRampToValueAtTime(r * 1.002, start + t + d);
  }
  function chord(t, d, root, notes, v, swell = .42) {
    sustain(t, root, d + .19, v * 1.4, Math.min(.66, swell * .43));
    notes.forEach((n, i) => bow(t + .064 * i, n, d + .62, v * (1 - .082 * i), [-.32,.45,-.59,.23,.68][i], swell + rand() * .16));
  }

  // Moving air, paper edges and the low skin of the landing drum.
  const wind = sample(2.57), air = wind.getChannelData(0);
  for (let i = 0; i < air.length; i++) air[i] = noise();
  function sweep(t, d, from, to, v, pan, crest = .56, q = .9) {
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.setValueAtTime(from, start + t);
    f.frequency.exponentialRampToValueAtTime(to, start + t + d);
    f.Q.value = q;
    voice(wind, t, 1, v, pan, .51, d, d * crest, d * (crest + .06), rand() * 2, f);
  }
  function drum(t, v, n = 33) {
    const low = ratio(n - 33);
    const r = voice(skin, t, low * 2.38, v, 0, .34);
    r.exponentialRampToValueAtTime(low, start + t + .064);
    r.exponentialRampToValueAtTime(low * .945, start + t + .42);
  }
  function fleck(t, p, v) {
    voice(latch, t, .54 + rand() * .59, v, p, .34);
  }
  function split(t, dir, notes) {
    sweep(t - .4, 1.65, 390, 5100, .075, [-dir * .24,dir * .94], .27);
    sweep(t - .16, 1.92, 2600, 530, .049, [0,-dir * .91], .19);
    notes.forEach((n, i) => glint(t + .114 * i + .024 * i * i, n, .078 / (1 + i * .33), dir * (i % 2 ? -.65 : .65)));
  }

  // Fog. The tiny figure repeats the three pitches an octave lower.
  sweep(3.51, 5.8, 2100, 180, .056, [.48,-.56], .21);
  sweep(4, 8.3, 140, 810, .046, [-.56,.55], .36);
  sustain(4.34, 38, 7.6, .048, 1.6);
  bow(4.46, 57, 7.3, .046, -.46, 2);
  bow(5.31, 64, 6.9, .034, .56, 2.4);
  melody([[6,57,.132],[7.35,62,.14],[7.87,66,.112],[9.49,64,.106],[10.6,59,.092],[11.5,61,.098]]);
  glow(8.79, 81, .035, .37);
  sweep(10.15, 3, 188, 2160, .093, [-.25,.47], .62);

  // Lift, then two ribbons divide. The pulse starts in the piano's left hand.
  chord(12, 4, 31, [50,59,66,69], .073, 1.19);
  chord(16, 4, 35, [54,61,62,69], .079, .82);
  chord(20, 4, 33, [52,59,62,69], .089, .75);
  bow(22,61,2.1,.064,-.4,.36);
  melody([[12,55,.126],[12.048,62,.137],[12.117,69,.127],[13.48,71,.118],[14,74,.141],
    [15.52,69,.116],[16,59,.135],[16.04,66,.16],[17,69,.115],[17.5,71,.128],
    [18.47,66,.12],[19.22,62,.092],[20,57,.14],[20.058,64,.162],[21.46,69,.16],
    [22,73,.142],[22.77,71,.128],[23.48,69,.101]]);
  split(16, 1, [78,81,85,86]);
  split(20, -1, [76,81,83,88,93]);
  for (let i = 0; i < 8; i++) {
    pluck(16.5 + i, [54,59,54,62,52,57,52,61][i], .053 + .006*i, -.25);
    if (i > 3) pluck(16.75 + i, 69, .048, .34);
  }

  // Landing. Three + three + two against the slow melody. Relay clicks give
  // way to struck silver at the cut to the second city.
  sweep(22.72, 2.1, 1900, 81, .153, [.8,-.12], .58);
  drum(24, .254, 38);
  sweep(24, 1.93, 1200, 165, .095, 0, .016);
  sweep(24.27, 7.63, 310, 730, .044, -.49, .22);
  const city = [
    [38,[50,57,64,66],[50,57,62,66,69]], [37,[52,57,61,69],[52,57,61,64,69]],
    [35,[47,54,62,69],[47,54,59,62,66]], [31,[50,59,62,69],[50,55,59,62,69]],
    [30,[50,57,64,69],[50,57,62,64,69]], [31,[50,55,59,66],[50,55,59,62,66]],
    [33,[52,59,61,69],[52,57,61,64,71]]
  ];
  city.forEach(([root, harmony, line], bar) => {
    const t = 24 + bar * 2;
    chord(t, 2, root, harmony, bar < 4 ? .082 : .069);
    if (bar) drum(t, .138, root);
    drum(t + .756, .071, root);
    drum(t + 1.5, .096, root);
    [0,1,2,3,1,2,4,3].forEach((k, i) => {
      if (bar < 2 && (i === 2 || i === 5)) return;
      const at = t + i * .25 + rand() * .012;
      const accent = i % 3 === 0;
      pluck(at, line[k], accent ? .128 : .073, i % 2 ? .32 : -.35);
      if (bar >= 4 && i % 3 === 1) glint(at, line[k] + 12, .041, .52 * noise());
      if (bar < 4 && i % 2) fleck(at, .59 * noise(), .046);
    });
  });
  melody([[24,69,.167],[24.78,74,.164],[25.52,78,.138],[26.49,76,.127],[27.5,73,.112],
    [28,71,.158],[29.24,69,.143],[30,66,.159],[30.73,67,.118],[31.52,69,.144],
    [32,74,.165],[33.49,69,.136],[34.06,71,.145],[35,74,.156],[36,73,.159],[37,69,.139]]);
  for (let i = 0; i < 14; i++) {
    const x = i / 14;
    fleck(28 + 4 * (1.58*x - .58*x*x), 1.4*x - .7, .047 + x * .04);
  }
  sweep(31.45, 1.38, 360, 6500, .074, [-.73,.68], .39);
  [74,81,86].forEach((n, i) => glint(32 + i * .034, n, .061, .38 * i - .38));
  for (let i = 0; i < 6; i++) {
    const p = i % 2 ? .51 : -.44;
    fleck(32.47 + i, p, .077);
    fleck(32.511 + i, p, .044);
    sweep(32.44 + i, .22, 5200, 1900, .037, p, .19);
  }

  // Through the floor. Muffle the transients and let the current take over.
  sweep(37.69, 2.36, 5800, 66, .17, [.72,-.54], .24);
  sweep(38, 2.55, 810, 54, .25, [-.63,.37], .34);
  const dive = voice(bass, 37.98, 3, .141, 0, .34, 2.17, .07, .83);
  dive.exponentialRampToValueAtTime(.71, start + 39.94);
  bow(38.12, 57, 2.66, .063, .43, .39);
  const river = [
    [35,[54,62,69],[59,66,69,74,78,69]], [33,[52,62,66],[57,64,66,69,74,66]],
    [31,[50,59,66],[55,62,66,69,71,66]], [28,[47,55,62],[52,59,62,66,71,67]],
    [33,[52,59,62],[57,64,69,71,76,69]]
  ];
  river.forEach(([root, harmony, notes], i) => {
    const t = 40 + i * 2;
    chord(t, 2, root, harmony, .072, .81);
    notes.forEach((n, j) => {
      const time = t + j / 3, p = .61 * Math.sin(time * 2.1);
      pluck(time, n, .108 - j * .006, p);
      glint(time + .5, n + 12, .024, -p);
    });
    sweep(t - .14, 2.32, 280 + i * 100, 1560, .047, [-.69,.68], .61, 2.2);
  });
  melody([[40.09,66,.126],[41.36,69,.129],[42,74,.108],[43.34,69,.095],
    [44,71,.124],[45.32,66,.12],[46,67,.116],[47.66,66,.093],[48,64,.138],[49.37,69,.126]]);

  // Back through the surface. Each storey adds a voice or subdivision.
  sweep(48.63, 2.75, 108, 4600, .131, [-.72,.69], .49);
  chord(50, 2, 38, [50,57,64,66], .091, .31);
  drum(50, .16, 38);
  split(50, 1, [74,78,81]);
  melody([[50,62,.176],[50.05,69,.149],[51.04,74,.14],[51.5,76,.124]]);
  const towers = [
    [31,[50,55,59,66],[55,62,66,69]], [33,[52,57,61,69],[57,64,69,73]],
    [35,[47,54,62,69],[59,66,69,74]], [30,[50,57,64,69],[54,62,69,76]],
    [31,[50,59,66,69,74],[55,62,71,74]], [33,[52,57,62,69,76],[57,64,69,76]]
  ];
  towers.forEach(([root, harmony, stack], i) => {
    const t = 52 + 2*i;
    chord(t, 2, root, harmony, .079 + .011*i, .57);
    drum(t, .156 + .012*i, root);
    drum(t + 1.49, .106 + .011*i, root);
    if (i >= 2) drum(t + .75, .13, root);
    for (let j = 0; j < 8; j++) {
      const at = t + j * .25 + rand() * .009;
      const p = .58 * Math.sin(3.6*j + i);
      if (i || !(j % 2)) pluck(at, stack[j % 4], .109 + i*.009, p);
      if (!(j % 2) || i > 3) {
        fleck(at, p, .071 + .009*i);
        fleck(at + .031, p, .036);
      }
      if (i >= 2 && j % 2) glint(at + .12, stack[(j+2)%4] + 12, .045 + i*.005, -p);
    }
    for (let k = 0; k < 2; k++) {
      const side = k ? -.45 : .45;
      sweep(t + k - .14, .33, 1650, 5600, .055, side, .39);
      sweep(t + k + .01, .29, 1500, 270, .106, side, .07);
    }
  });
  melody([[52,71,.193],[53.28,74,.156],[54,73,.191],[54.76,76,.15],[55.49,69,.154],
    [56,74,.181],[56.77,78,.165],[57.49,81,.16],[58,76,.179],[59,74,.151],
    [60,71,.206],[60.53,74,.147],[61,78,.163],[61.49,81,.131],[62,76,.178],[62.74,81,.16]]);
  bow(55.88, 78, 2.45, .064, -.38, .74);
  bow(58, 76, 2.12, .079, -.4, .61);
  bow(59.87, 78, 2.74, .082, -.38, .98);
  bow(62.05, 81, 2.21, .098, -.47, 1.21);
  sweep(59.54, 4.78, 225, 5050, .128, [-.8,.8], .91);
  sweep(62.59, 1.64, 3600, 122, .219, [.6,-.24], .81);
  // The cadence arrives a beat early, then the camera leaves the sound behind.
  drum(63, .228, 38);
  sustain(63, 38, 1.55, .175, .072);
  [50,57,62,66,74,81].forEach((n, i) => key(63 + .019*i, n, .143));
  glint(63.12, 86, .085, .27);

  // A single high partial survives the distance. Reassemble the opening at
  // breathing pace, then bring both sides of the conversation back to centre.
  bow(65.94, 69, 6.19, .018, .49, 2.73);
  sweep(66.5, 8.72, 335, 920, .022, [-.48,.41], .42);
  sustain(69.04, 38, 8.1, .032, 2.91);
  glow(70, 69, .08, -.37);
  key(70.07, 57, .079);
  key(71.35, 62, .112);
  key(72.17, 66, .097);
  bow(71.2, 57, 6.37, .037, -.41, 1.88);
  key(73.67, 64, .082);
  key(75.05, 59, .08);
  key(76.44, 62, .077);
  bow(76.2, 66, 4.6, .029, .23, 1.38);
  sweep(76.56, 5.52, 1510, 155, .052, [.53,0], .34);
  [57,62,66,69,74,78].forEach((n, i) => {
    const t = 77 + 1.29*i - .086*i*i;
    glint(t, n, .038 + .004*i, (i % 2 ? -1 : 1) * (.65 - .13*i));
  });
  glow(81.65, 69, .104);
  answer(83, .131);
  key(83.019, 62, .091);
  key(83.22, 69, .057);
}
