// Lantern Reader audio helpers for the Add-a-voice wizard.
// Everything runs in the browser, so the server never needs ffmpeg:
// decode any file Chrome can play, make it mono, check it, trim it and
// write a 16-bit PCM WAV.
(function (root) {
    const TARGET_RATE = 24000;      // Pocket TTS works at 24 kHz
    const FRAME_S = 0.05;           // 50 ms analysis frames

    // Any audio file or Blob -> { samples: Float32Array (mono), sampleRate }
    async function decode(blob) {
        const data = await blob.arrayBuffer();
        const ctx = new (root.AudioContext || root.webkitAudioContext)();
        try {
            const buffer = await ctx.decodeAudioData(data);
            return { samples: toMono(buffer), sampleRate: buffer.sampleRate };
        } finally {
            ctx.close().catch(() => {});
        }
    }

    function toMono(buffer) {
        const n = buffer.length, ch = buffer.numberOfChannels;
        if (ch === 1) return new Float32Array(buffer.getChannelData(0));
        const out = new Float32Array(n);
        for (let c = 0; c < ch; c++) {
            const d = buffer.getChannelData(c);
            for (let i = 0; i < n; i++) out[i] += d[i] / ch;
        }
        return out;
    }

    async function resample(samples, fromRate, toRate = TARGET_RATE) {
        if (fromRate === toRate || !samples.length) return samples;
        const length = Math.max(1, Math.round(samples.length * toRate / fromRate));
        const ctx = new OfflineAudioContext(1, length, toRate);
        const buffer = ctx.createBuffer(1, samples.length, fromRate);
        buffer.copyToChannel(samples, 0);
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(ctx.destination);
        source.start();
        const rendered = await ctx.startRendering();
        return new Float32Array(rendered.getChannelData(0));
    }

    // Float32 mono -> 16-bit PCM WAV Blob
    function encodeWav(samples, sampleRate) {
        const bytes = new ArrayBuffer(44 + samples.length * 2);
        const v = new DataView(bytes);
        const text = (offset, s) => { for (let i = 0; i < s.length; i++) v.setUint8(offset + i, s.charCodeAt(i)); };
        text(0, 'RIFF'); v.setUint32(4, 36 + samples.length * 2, true); text(8, 'WAVE');
        text(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
        v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
        text(36, 'data'); v.setUint32(40, samples.length * 2, true);
        let o = 44;
        for (let i = 0; i < samples.length; i++, o += 2) {
            const s = Math.max(-1, Math.min(1, samples[i]));
            v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
        }
        return new Blob([bytes], { type: 'audio/wav' });
    }

    // Per-frame loudness (RMS) of the clip.
    function frames(samples, sampleRate) {
        const size = Math.max(1, Math.round(sampleRate * FRAME_S));
        const count = Math.floor(samples.length / size);
        const rms = new Float32Array(count);
        for (let f = 0; f < count; f++) {
            let sum = 0;
            for (let i = f * size, end = i + size; i < end; i++) sum += samples[i] * samples[i];
            rms[f] = Math.sqrt(sum / size);
        }
        return { rms, size };
    }

    function percentile(values, p) {
        if (!values.length) return 0;
        const sorted = Array.from(values).sort((a, b) => a - b);
        return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
    }

    // Which frames have someone talking. Adapts to the clip's own noise floor.
    function speechMask(rms) {
        const floor = percentile(rms, 0.1);
        const loud = percentile(rms, 0.95);
        const threshold = Math.max(0.006, floor * 2.5, loud * 0.08);
        const mask = new Uint8Array(rms.length);
        for (let i = 0; i < rms.length; i++) mask[i] = rms[i] > threshold ? 1 : 0;
        // close tiny gaps between words (< 250 ms)
        let lastOn = -100;
        for (let i = 0; i < mask.length; i++) {
            if (mask[i]) { if (i - lastOn > 1 && i - lastOn <= 5) for (let j = lastOn + 1; j < i; j++) mask[j] = 1; lastOn = i; }
        }
        return { mask, threshold, floor };
    }

    // Plain-language facts about a clip, for the sound check.
    function analyze(samples, sampleRate) {
        const { rms } = frames(samples, sampleRate);
        const { mask, floor } = speechMask(rms);
        let speechFrames = 0, speechEnergy = 0, peak = 0, clipped = 0;
        for (let i = 0; i < rms.length; i++) if (mask[i]) { speechFrames++; speechEnergy += rms[i] * rms[i]; }
        for (let i = 0; i < samples.length; i++) {
            const a = Math.abs(samples[i]);
            if (a > peak) peak = a;
            if (a >= 0.99) clipped++;
        }
        // Silences longer than 1 s
        let longGaps = 0, run = 0;
        for (let i = 0; i <= mask.length; i++) {
            if (i < mask.length && !mask[i]) run++;
            else { if (run * FRAME_S > 1) longGaps++; run = 0; }
        }
        const speechRms = speechFrames ? Math.sqrt(speechEnergy / speechFrames) : 0;
        return {
            duration: samples.length / sampleRate,
            speechSeconds: speechFrames * FRAME_S,
            peak,
            speechRms,
            clipFraction: samples.length ? clipped / samples.length : 0,
            noiseFloor: floor,
            longGaps,
            tooQuiet: speechFrames > 0 ? (speechRms < 0.025 || peak < 0.12) : true,
            clipping: samples.length ? clipped / samples.length > 0.001 : false,
            noisy: floor > 0.03 && speechRms > 0 && speechRms / floor < 4
        };
    }

    // Shorten every quiet bit longer than 0.8 s down to 0.35 s.
    function cutSilences(samples, sampleRate) {
        const { rms, size } = frames(samples, sampleRate);
        const { mask } = speechMask(rms);
        const keepFrames = Math.round(0.35 / FRAME_S), longFrames = Math.round(0.8 / FRAME_S);
        const parts = [];
        let i = 0, cut = 0;
        while (i < mask.length) {
            let j = i;
            while (j < mask.length && mask[j] === mask[i]) j++;
            const len = j - i;
            if (!mask[i] && len > longFrames) {
                const half = Math.floor(keepFrames / 2);
                parts.push([i * size, (i + half) * size]);
                parts.push([(j - (keepFrames - half)) * size, j * size]);
                cut += len - keepFrames;
            } else {
                parts.push([i * size, j * size]);
            }
            i = j;
        }
        const tail = mask.length * size;
        if (tail < samples.length) parts.push([tail, samples.length]);
        if (!cut) return { samples, cutSeconds: 0 };
        const total = parts.reduce((n, [a, b]) => n + (b - a), 0);
        const out = new Float32Array(total);
        let o = 0;
        for (const [a, b] of parts) { out.set(samples.subarray(a, b), o); o += b - a; }
        return { samples: out, cutSeconds: cut * FRAME_S };
    }

    // The window (in seconds) with the most talking in it.
    function bestWindow(samples, sampleRate, seconds = 30) {
        const duration = samples.length / sampleRate;
        if (duration <= seconds) return { start: 0, end: duration };
        const { rms } = frames(samples, sampleRate);
        const { mask } = speechMask(rms);
        const win = Math.round(seconds / FRAME_S);
        let sum = 0;
        for (let i = 0; i < win; i++) sum += mask[i];
        let best = sum, bestAt = 0;
        for (let i = win; i < mask.length; i++) {
            sum += mask[i] - mask[i - win];
            if (sum > best) { best = sum; bestAt = i - win + 1; }
        }
        const start = bestAt * FRAME_S;
        return { start, end: Math.min(duration, start + seconds) };
    }

    // Make it louder (peak to 0.9) without clipping.
    function louder(samples) {
        let peak = 0;
        for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]));
        if (!peak) return samples;
        const gain = Math.min(20, 0.9 / peak);
        const out = new Float32Array(samples.length);
        for (let i = 0; i < samples.length; i++) out[i] = samples[i] * gain;
        return out;
    }

    // Bar heights 0..1 for drawing a waveform.
    function bars(samples, count = 96) {
        const out = new Float32Array(count);
        const step = Math.max(1, Math.floor(samples.length / count));
        let max = 0;
        for (let b = 0; b < count; b++) {
            let sum = 0;
            const start = b * step;
            for (let i = start; i < start + step && i < samples.length; i++) sum += samples[i] * samples[i];
            out[b] = Math.sqrt(sum / step);
            max = Math.max(max, out[b]);
        }
        for (let b = 0; b < count; b++) out[b] = max ? Math.max(0.06, out[b] / max) : 0.06;
        return out;
    }

    function slice(samples, sampleRate, start, end) {
        return samples.subarray(Math.max(0, Math.round(start * sampleRate)), Math.min(samples.length, Math.round(end * sampleRate)));
    }

    function concat(chunks) {
        const total = chunks.reduce((n, c) => n + c.length, 0);
        const out = new Float32Array(total);
        let o = 0;
        for (const c of chunks) { out.set(c, o); o += c.length; }
        return out;
    }

    root.LanternWav = { TARGET_RATE, decode, resample, encodeWav, analyze, cutSilences, bestWindow, louder, bars, slice, concat };
})(typeof self !== 'undefined' ? self : window);
