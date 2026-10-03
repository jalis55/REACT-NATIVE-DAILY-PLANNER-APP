#!/usr/bin/env node
/**
 * Generates assets/alarm.wav — a traditional dual-tone alarm-clock beep.
 *
 * 30 seconds (the iOS notification-sound limit), 22050 Hz 16-bit mono.
 * The 0.4 s pattern divides 30 s exactly, so the file loops seamlessly
 * (used by the in-app AlarmScreen loop AND the Android notification channel).
 *
 * Run: node scripts/generate-alarm-sound.js
 */
const fs = require('fs')
const path = require('path')

const SAMPLE_RATE = 22050
const DURATION_S = 30
const TOTAL_SAMPLES = SAMPLE_RATE * DURATION_S

// One cycle: beep A (880 Hz) → gap → beep B (660 Hz) → gap = 0.4 s exactly.
const CYCLE = SAMPLE_RATE * 0.4
const ON = SAMPLE_RATE * 0.16
const GAP = SAMPLE_RATE * 0.04

const RAMP = Math.floor(SAMPLE_RATE * 0.008) // 8 ms attack/release, no clicks

function tone(freq, t) {
  // Buzzy alarm timbre: fundamental + 2nd/3rd harmonics.
  const w = 2 * Math.PI * freq * t
  return 0.7 * Math.sin(w) + 0.2 * Math.sin(2 * w) + 0.1 * Math.sin(3 * w)
}

const samples = new Float64Array(TOTAL_SAMPLES)

for (let i = 0; i < TOTAL_SAMPLES; i++) {
  const pos = i % CYCLE
  let value = 0
  let env = 1

  if (pos < ON) {
    value = tone(880, i / SAMPLE_RATE)
    env = envelope(pos, ON)
  } else if (pos >= CYCLE - ON && pos < CYCLE - ON + ON) {
    // second beep in the cycle
  }
  if (pos >= CYCLE - GAP - ON && pos < CYCLE - GAP) {
    const local = pos - (CYCLE - GAP - ON)
    value = tone(660, i / SAMPLE_RATE)
    env = envelope(local, ON)
  } else if (pos < ON) {
    // already handled
  } else {
    env = 0
    value = 0
  }

  if (pos >= ON && pos < CYCLE - GAP - ON) {
    env = 0
    value = 0
  }

  samples[i] = value * env * 0.85
}

function envelope(pos, len) {
  if (pos < RAMP) return 0.5 - 0.5 * Math.cos((Math.PI * pos) / RAMP)
  if (pos > len - RAMP) return 0.5 + 0.5 * Math.cos((Math.PI * (pos - (len - RAMP))) / RAMP)
  return 1
}

// --- WAV (PCM 16-bit mono) -------------------------------------------------
const dataSize = TOTAL_SAMPLES * 2
const buf = Buffer.alloc(44 + dataSize)
buf.write('RIFF', 0)
buf.writeUInt32LE(36 + dataSize, 4)
buf.write('WAVE', 8)
buf.write('fmt ', 12)
buf.writeUInt32LE(16, 16) // fmt chunk size
buf.writeUInt16LE(1, 20) // PCM
buf.writeUInt16LE(1, 22) // mono
buf.writeUInt32LE(SAMPLE_RATE, 24)
buf.writeUInt32LE(SAMPLE_RATE * 2, 28) // byte rate
buf.writeUInt16LE(2, 32) // block align
buf.writeUInt16LE(16, 34) // bits per sample
buf.write('data', 36)
buf.writeUInt32LE(dataSize, 40)

for (let i = 0; i < TOTAL_SAMPLES; i++) {
  const s = Math.max(-1, Math.min(1, samples[i]))
  buf.writeInt16LE(Math.round(s * 32767), 44 + i * 2)
}

const out = path.join(__dirname, '..', 'assets', 'alarm.wav')
fs.writeFileSync(out, buf)
console.log(`Wrote ${out} (${(buf.length / 1024 / 1024).toFixed(2)} MB, ${DURATION_S}s @ ${SAMPLE_RATE} Hz)`)
