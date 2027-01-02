/* 使用 Web Audio API 合成落子与胜负音效，无需外部音频文件 */
(function (global) {
  function GomokuAudio() {
    let ctx = null;
    let enabled = true;

    function ensure() {
      if (!enabled) return null;
      const AC = global.AudioContext || global.webkitAudioContext;
      if (!AC) return null;
      if (!ctx) ctx = new AC();
      if (ctx.state === 'suspended') ctx.resume();
      return ctx;
    }

    function tone(ac, freq, duration, type, peak, delay, endFreq) {
      const t = ac.currentTime + (delay || 0);
      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = type || 'sine';
      osc.frequency.setValueAtTime(freq, t);
      if (endFreq) osc.frequency.exponentialRampToValueAtTime(endFreq, t + duration);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(peak, t + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);
      osc.connect(gain).connect(ac.destination);
      osc.start(t);
      osc.stop(t + duration + 0.02);
    }

    return {
      setEnabled: function (value) { enabled = !!value; },
      isEnabled: function () { return enabled; },
      unlock: function () { ensure(); },

      playMove: function () {
        const ac = ensure();
        if (!ac) return;
        const dur = 0.05;
        const t = ac.currentTime;
        const buffer = ac.createBuffer(1, Math.floor(ac.sampleRate * dur), ac.sampleRate);
        const data = buffer.getChannelData(0);
        for (let i = 0; i < data.length; i++) {
          data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (data.length * 0.16));
        }
        const src = ac.createBufferSource();
        src.buffer = buffer;
        const filter = ac.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.value = 1250;
        filter.Q.value = 1.4;
        const gain = ac.createGain();
        gain.gain.setValueAtTime(0.38, t);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        src.connect(filter).connect(gain).connect(ac.destination);
        src.start(t);
        tone(ac, 240, 0.06, 'triangle', 0.1, 0, 150);
      },

      playEnd: function (isWin) {
        const ac = ensure();
        if (!ac) return;
        const notes = isWin ? [523, 659, 784, 1047] : [440, 392, 330];
        notes.forEach(function (freq, i) {
          tone(ac, freq, 0.24, 'triangle', 0.09, i * 0.13);
        });
      },
    };
  }

  global.GomokuAudio = GomokuAudio;
})(window);
