/**
 * js/sound.js
 * Procedural Web Audio API sound effects (real mahjong tile clacks, slams, chimes)
 * + Cantonese (zh-HK) speech synthesis for authentic table callouts.
 */
(function (global) {
  'use strict';

  const HKMJ = (global.HKMJ = global.HKMJ || {});

  class SoundEngine {
    constructor() {
      this.ctx = null;
      this.soundEnabled = true;
      this.voiceEnabled = true;
      this.hkVoice = null;
      this._initVoices();
    }

    _ensureCtx() {
      if (!this.soundEnabled) return null;
      if (!this.ctx) {
        const AudioCtx = global.AudioContext || global.webkitAudioContext;
        if (!AudioCtx) return null;
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    }

    _initVoices() {
      if (!global.speechSynthesis) return;
      const pick = () => {
        const voices = global.speechSynthesis.getVoices() || [];
        this.hkVoice =
          voices.find(v => /zh-HK|yue/i.test(v.lang)) ||
          voices.find(v => /Cantonese|Hong Kong|廣東/i.test(v.name)) ||
          voices.find(v => /zh-TW/i.test(v.lang)) ||
          voices.find(v => /^zh/i.test(v.lang)) ||
          null;
      };
      pick();
      if (global.speechSynthesis.onvoiceschanged !== undefined) {
        global.speechSynthesis.onvoiceschanged = pick;
      }
    }

    setConfig(soundEnabled, voiceEnabled) {
      this.soundEnabled = !!soundEnabled;
      this.voiceEnabled = !!voiceEnabled;
    }

    // Tactile ivory/acrylic mahjong tile click ("啪!")
    playDiscard() {
      const ctx = this._ensureCtx();
      if (!ctx) return;
      const now = ctx.currentTime;

      // Short woody/acrylic transient burst
      const bufferSize = Math.floor(ctx.sampleRate * 0.055);
      const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        const env = Math.exp(-i / (ctx.sampleRate * 0.008));
        data[i] = (Math.random() * 2 - 1) * env;
      }

      const noise = ctx.createBufferSource();
      noise.buffer = buffer;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(1650 + Math.random() * 260, now);
      filter.Q.setValueAtTime(2.6, now);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.65, now);
      gain.gain.exponentialRampToValueAtTime(0.01, now + 0.055);

      noise.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      noise.start(now);

      // Subtle low table thump
      const osc = ctx.createOscillator();
      const oscGain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(220, now);
      osc.frequency.exponentialRampToValueAtTime(85, now + 0.045);
      oscGain.gain.setValueAtTime(0.28, now);
      oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
      osc.connect(oscGain);
      oscGain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.055);
    }

    // Soft tile draw click
    playDraw() {
      const ctx = this._ensureCtx();
      if (!ctx) return;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(920, now);
      osc.frequency.exponentialRampToValueAtTime(480, now + 0.032);
      gain.gain.setValueAtTime(0.12, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.035);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.04);
    }

    // Tile select tick
    playSelect() {
      const ctx = this._ensureCtx();
      if (!ctx) return;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(1250, now);
      osc.frequency.exponentialRampToValueAtTime(750, now + 0.025);
      gain.gain.setValueAtTime(0.11, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.028);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.03);
    }

    // Heavy double clack for 碰 / 上 / 槓
    playCall() {
      const ctx = this._ensureCtx();
      if (!ctx) return;
      this.playDiscard();
      setTimeout(() => this.playDiscard(), 75);
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(320, now);
      osc.frequency.exponentialRampToValueAtTime(140, now + 0.14);
      gain.gain.setValueAtTime(0.14, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.17);
    }

    // Bright chime for 補花
    playFlower() {
      const ctx = this._ensureCtx();
      if (!ctx) return;
      const now = ctx.currentTime;
      [660, 880, 1175].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.045);
        gain.gain.setValueAtTime(0.14, now + idx * 0.045);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.045 + 0.18);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.045);
        osc.stop(now + idx * 0.045 + 0.2);
      });
    }

    // Crisp bell ring for 叮!
    playDing() {
      const ctx = this._ensureCtx();
      if (!ctx) return;
      const now = ctx.currentTime;
      [1318.5, 1975.5].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now);
        gain.gain.setValueAtTime(idx === 0 ? 0.26 : 0.14, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + 0.58);
      });
    }

    // Celebratory Cantonese parlor fanfare for 食糊 / 自摸
    playWin() {
      const ctx = this._ensureCtx();
      if (!ctx) return;
      const now = ctx.currentTime;
      const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5];
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        const t = now + idx * 0.085;
        osc.frequency.setValueAtTime(freq, t);
        gain.gain.setValueAtTime(0.22, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.45);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.48);
      });
    }

    // Shuffling rattle at start of round
    playShuffle() {
      const ctx = this._ensureCtx();
      if (!ctx) return;
      for (let i = 0; i < 6; i++) {
        setTimeout(() => this.playSelect(), i * 55);
      }
    }

    // Cantonese speech synthesis callout
    speak(text, pitch) {
      if (!this.voiceEnabled || !global.speechSynthesis) return;
      try {
        global.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(text);
        utter.lang = this.hkVoice ? this.hkVoice.lang : 'zh-HK';
        if (this.hkVoice) utter.voice = this.hkVoice;
        utter.rate = 1.15;
        utter.pitch = pitch || 1.0;
        utter.volume = 0.85;
        global.speechSynthesis.speak(utter);
      } catch (_) {
        // Speech synthesis unavailable
      }
    }
  }

  HKMJ.Sound = new SoundEngine();
})(window);
