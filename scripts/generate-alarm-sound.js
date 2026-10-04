#!/usr/bin/env node
/**
 * Generates the app's notification & alarm sounds into assets/.
 *
 *   notify_{beep,bell,chime}.wav  6 s  — reminder notifications + settings previews
 *   alarm.wav                      30 s — alarm beep (Android channels play a
 *   alarm_{bell,chime}.wav         30 s   sound exactly once, so alarms need length)
 *
 * Every pattern tiles evenly at BOTH durations (0.4 s / 2.0 s / 1.5 s cycles
 * divide 6 s and 30 s), so looping playback in the AlarmScreen is seamless.
 *
 * Run: node scripts/generate-alarm-sound.js
 */
const fs = require('fs')
const path = require('path')

const SAMPLE_RATE = 22050
const NOTIFY_SECONDS = 6
const ALARM_SECONDS = 30

// Shared attack/release ramp (8 ms) so no click at any loop seam.
const RAMP = Math.floor(SAMPLE_RATE * 0.008)

function rampEnv(pos, len) {
  if (pos < RAMP) return 0.5 - 0.5 * Math.cos((Math.PI * pos) / RAMP)
  if (pos > len - RAMP) return 0.5 + 0.5 * Math.cos((Math.PI * (pos - (len - RAMP))) / RAMP)
  return 1
}

/** Traditional dual-tone alarm-clock beep: 160 ms 880 Hz / 40 ms gap /
 *  160 ms 660 Hz / 40 ms gap, buzzy (fundamental + harmonics). */
function genBeep(seconds) {
  const total = Math.round(SAMPLE_RATE * seconds)
  const samples = new Float64Array(total)
  const cycle = Math.round(SAMPLE_RATE * 0.4)
  const on = Math.round(SAMPLE_RATE * 0.16)
  const gap = Math.round(SAMPLE_RATE * 0.04)

  for (let i = 0; i < total; i++) {
    const pos = i % cycle
    let freq = 0
    let env = 0
    if (pos < on) {
      freq = 880
      env = rampEnv(pos, on)
    } else if (pos >= cycle - gap - on && pos < cycle - gap) {
      freq = 660
      env = rampEnv(pos - (cycle - gap - on), on)
    }
    if (env > 0) {
      const w = 2 * Math.PI * freq * (i / SAMPLE_RATE)
      samples[i] = env * 0.85 * (0.7 * Math.sin(w) + 0.2 * Math.sin(2 * w) + 0.1 * Math.sin(3 * w))
    }
  }
  return samples
}

/** Struck bell: inharmonic partials with exponential decay, one strike / 2 s. */
function genBell(seconds) {
  const total = Math.round(SAMPLE_RATE * seconds)
  const samples = new Float64Array(total)
  const cycle = Math.round(SAMPLE_RATE * 2.0) // tiles 6 s (×3) and 30 s (×15)
  const body = Math.round(SAMPLE_RATE * 1.9)
  const attack = Math.round(SAMPLE_RATE * 0.004)
  const f0 = 523.25 // C5
  const partials = [1, 2.76, 5.4, 8.93]
  const amps = [1, 0.55, 0.3, 0.15]

  for (let i = 0; i < total; i++) {
    const pos = i % cycle
    if (pos >= body) continue
    const t = pos / SAMPLE_RATE
    let env = Math.exp(-t / 0.55)
    if (pos < attack) env *= 0.5 - 0.5 * Math.cos((Math.PI * pos) / attack)
    let s = 0
    for (let p = 0; p < partials.length; p++) {
      s += amps[p] * Math.sin(2 * Math.PI * f0 * partials[p] * t)
    }
    samples[i] = (0.65 * env * s) / 2 // amps sum to 2 — keep peak ≤ 0.65
  }
  return samples
}

/** Gentle rising three-note chime (E5→G5→B5), 0.5 s notes → 1.5 s phrase. */
function genChime(seconds) {
  const total = Math.round(SAMPLE_RATE * seconds)
  const samples = new Float64Array(total)
  const cycle = Math.round(SAMPLE_RATE * 1.5) // 3 notes × 0.5 s
  const note = Math.round(SAMPLE_RATE * 0.5)
  const attack = Math.round(SAMPLE_RATE * 0.003)
  const notes = [659.26, 783.99, 987.77]

  for (let i = 0; i < total; i++) {
    const pos = i % cycle
    const freq = notes[Math.floor(pos / note)]
    const t = (pos % note) / SAMPLE_RATE
    let env = Math.exp(-t / 0.22)
    if (pos % note < attack) env *= 0.5 - 0.5 * Math.cos((Math.PI * (pos % note)) / attack)
    const w = 2 * Math.PI * freq * t
    samples[i] = env * 0.55 * (Math.sin(w) + 0.25 * Math.sin(2 * w))
  }
  return samples
}

// --- WAV (PCM 16-bit mono) -------------------------------------------------
function writeWav(file, samples) {
  const dataSize = samples.length * 2
  const buf = Buffer.alloc(44 + dataSize)
  buf.write('RIFF', 0)
  buf.writeUInt32LE(36 + dataSize, 4)
  buf.write('WAVE', 8)
  buf.write('fmt ', 12)
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20) // PCM
  buf.writeUInt16LE(1, 22) // mono
  buf.writeUInt32LE(SAMPLE_RATE, 24)
  buf.writeUInt32LE(SAMPLE_RATE * 2, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36)
  buf.writeUInt32LE(dataSize, 40)
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]))
    buf.writeInt16LE(Math.round(s * 32767), 44 + i * 2)
  }
  fs.writeFileSync(file, buf)
  console.log(`Wrote ${path.basename(file)} (${(buf.length / 1024 / 1024).toFixed(2)} MB, ${samples.length / SAMPLE_RATE}s)`)
}

const outDir = path.join(__dirname, '..', 'assets')
const files = [
  ['notify_beep.wav', genBeep(NOTIFY_SECONDS)],
  ['notify_bell.wav', genBell(NOTIFY_SECONDS)],
  ['notify_chime.wav', genChime(NOTIFY_SECONDS)],
  ['alarm.wav', genBeep(ALARM_SECONDS)],
  ['alarm_bell.wav', genBell(ALARM_SECONDS)],
  ['alarm_chime.wav', genChime(ALARM_SECONDS)],
]
for (const [name, samples] of files) writeWav(path.join(outDir, name), samples)
