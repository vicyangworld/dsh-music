    /* ================================================================
     * 7a. Loudness equalisation — pure math (no DOM, no Web Audio)
     *     Every track is nudged towards one target loudness so that a queue
     *     mixing quiet and heavily compressed masters stops needing fader rides.
     *     Loudness = power mean over 0.4 s blocks, gated twice (absolute, then
     *     relative) like EBU R128's integrated loudness, minus the K-weighting.
     * ================================================================ */
    const LOUDNESS_STORE = 'dsh-music.loudness';
    const LOUDNESS_LIMIT = 1200;         // 记录最多留这么多首歌（按最近更新淘汰；§3.8 起后台也量，放宽到 1200）
    const LOUD_TARGET_DB = -14;          // 目标响度（常见流媒体的水位）
    const LOUD_MAX_CUT_DB = -8;          // 最多压 8 dB，再狠动态就没了
    const LOUD_MAX_BOOST_DB = 6;         // 最多抬 6 dB
    const LOUD_PEAK_CEILING_DB = -1.5;   // 抬升后峰值不越过这条线
    const LOUD_GATE_DB = -70;            // 绝对门：比这还静的块不算（数字静音 / 底噪）
    const LOUD_K_OFFSET_DB = -0.691;     // ITU-R BS.1770-4 K 加权在 997 Hz 的归一化补偿
    const LOUD_BLOCK_SEC = 0.4;          // 一块 0.4 秒：比这短的瞬时不左右整体响度
    const dbToGain = (db) => Math.pow(10, db / 20);
    const AMBIENCE_MODES = Object.freeze(['off', 'auto', 'rain', 'snow', 'night']);
    /* 方向 A 零素材声学空间舱：原音监听 / 黑胶客厅 / 音乐厅 / 雨夜车厢
     * 关键工程校准：① 主干路径施加真实空间频响（黑胶高频柔化+胆机温润 / 音乐厅空气高频 / 车厢 110Hz 低频包裹与 8.5kHz 暖柔滚降，湿声 2.6kHz 阻尼反射）；
     * ② ConvolverNode 显式 normalize=false + 手动目标能量标定（避免 Web Audio 默认静音尾归一化把湿声压掉 20dB 听不见）；
     * ③ 黑胶客厅与雨夜车厢附带纯内存生成的唱针暖沙 / 车顶雨声纹理（随播停与静音平滑淡入淡出）；
     * ④ 纹理缓冲区构建时归一到 RMS −20 dBFS，落到喇叭上的电平由 STAGE_TEXTURE_LEVEL_DB 按 dBFS 标定——
     *    2026-12-31 修：此前雨声用 ×0.036 的裸增益，实测只有 −49 dBFS、比 −14 dBFS 的母带低 35 dB，用户听来就是「没有雨声」。 */
    const STAGE_MODES = Object.freeze(['direct', 'vinyl', 'hall', 'car']);
    const STAGE_TEXTURE_RMS = 0.1;      // 纹理缓冲区归一后的 RMS（−20 dBFS）
    /* 音量 1.0 且在播时纹理落在喇叭上的 RMS（dBFS）。车厢雨声 −25：比 −14 dBFS 的常见母带低 11 dB、比经车厢主图抬了
     * 约 3.7 dB 的音乐低约 15 dB——隔着音乐稳稳在场、又不抢歌（真实 Chrome 离线渲染实测：旧版 −49 = 比音乐低 38 dB，等于没有）；
     * 黑胶唱针底纹维持原来的 −47 微弱水位（只改为同一套标定，听感不变）。 */
    const STAGE_TEXTURE_LEVEL_DB = Object.freeze({ car: -25, vinyl: -47 });
    function stageTextureGain(mode, volume) {
      const db = STAGE_TEXTURE_LEVEL_DB[mode];
      if (typeof db !== 'number') return 0;
      const v = typeof volume === 'number' && volume > 0 ? Math.min(1, volume) : 0;
      return dbToGain(db + 20) * Math.pow(v, 0.75);
    }
    const STAGE_SPECS = Object.freeze({
      vinyl: { sec: 0.68, decay: 3.1, dry: 0.80, wet: 0.34, irGain: 0.72, dampHz: 3600, mainLpHz: 4600, mainLpQ: 0.6, lowHz: 200, lowGain: 4.5, midType: 'peaking', midHz: 3400, midQ: 0.85, midGain: -4.0, drive: 1.5, taps: [0.0087, 0.0163, 0.0274, 0.0419], texture: 'vinyl' },
      hall:  { sec: 2.50, decay: 2.0, dry: 0.74, wet: 0.58, irGain: 0.72, dampHz: 6200, mainLpHz: 0, mainLpQ: 0.7, lowHz: 140, lowGain: 3.0, midType: 'highshelf', midHz: 5500, midQ: 0.7, midGain: 3.5, drive: 0, taps: [0.0217, 0.0361, 0.0533, 0.0719, 0.0941], texture: null },
      car:   { sec: 0.24, decay: 4.2, dry: 0.72, wet: 0.28, irGain: 0.62, dampHz: 2600, mainLpHz: 8500, mainLpQ: 0.55, lowHz: 110, lowGain: 3.5, midType: 'peaking', midHz: 340, midQ: 0.85, midGain: -1.5, drive: 0, taps: [0.0043, 0.0097, 0.0161, 0.0238], texture: 'car' },
    });
    function buildStageIr(ctx, mode) {
      const spec = STAGE_SPECS[mode];
      if (!spec || !ctx || typeof ctx.createBuffer !== 'function') return null;
      const sr = ctx.sampleRate || 44100;
      const len = Math.max(1024, Math.floor(sr * spec.sec));
      const buf = ctx.createBuffer(2, len, sr);
      let seed = mode === 'hall' ? 0x243f6a88 : mode === 'car' ? 0x85a308d3 : 0x13198a2e;
      const nextRand = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return (seed / 2147483648) - 1; };
      const alpha = Math.min(0.95, Math.max(0.06, (2 * Math.PI * spec.dampHz) / (sr + 2 * Math.PI * spec.dampHz)));
      const pre = Math.min(len - 1, Math.floor(sr * (spec.taps[0] || 0.008)));
      for (let ch = 0; ch < 2; ch += 1) {
        const out = buf.getChannelData(ch);
        let lp = 0;
        let energy = 0;
        for (let i = pre; i < len; i += 1) {
          const t = (i - pre) / (len - pre);
          const env = Math.pow(1 - t, spec.decay) * (t < 0.04 ? (0.35 + 0.65 * (t / 0.04)) : 1);
          lp += alpha * (nextRand() - lp);
          const v = lp * env;
          out[i] = v;
          energy += v * v;
        }
        /* 左右声道错位且正负交替的非整毫秒早反射，构建自然宽广空间并避免 1kHz 梳状滤波尖峰 */
        spec.taps.forEach((secTap, idx) => {
          const pos = Math.min(len - 1, Math.floor(sr * (secTap + (ch ? 0.0047 : 0))));
          const sign = (idx + ch) % 2 === 0 ? 1 : -1;
          const amp = sign * (0.28 / (idx + 1)) * (idx % 2 === ch ? 1 : 0.72);
          out[pos] += amp;
          energy += amp * amp;
        });
        /* 显式能量标定：搭配 conv.normalize = false 保证不同长度 IR 湿声电平精准可听 */
        const scale = energy > 1e-8 ? (spec.irGain / Math.sqrt(energy)) : 1;
        for (let i = 0; i < len; i += 1) out[i] = Math.max(-1, Math.min(1, out[i] * scale));
      }
      return buf;
    }
    function buildDriveCurve(drive) {
      const n = 256;
      const curve = new Float32Array(n);
      const norm = drive || 1;
      for (let i = 0; i < n; i += 1) {
        const x = (i * 2) / (n - 1) - 1;
        curve[i] = Math.tanh(x * drive) / norm;
      }
      return curve;
    }
    function buildStageTexture(ctx, kind) {
      if (!ctx || typeof ctx.createBuffer !== 'function') return null;
      const sr = ctx.sampleRate || 44100;
      const len = Math.floor(sr * (kind === 'car' ? 6 : 4));
      const buf = ctx.createBuffer(2, len, sr);
      let seed = kind === 'car' ? 0x9e3779b9 : 0x6a09e667;
      const rand = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return (seed / 2147483648) - 1; };
      const rand01 = () => (rand() + 1) * 0.5;
      const seam = Math.min(2048, Math.floor(len / 8));
      const chs = [buf.getChannelData(0), buf.getChannelData(1)];
      /* 两声道一起归一到同一 RMS（保留左右平衡），电平标定见 STAGE_TEXTURE_LEVEL_DB */
      const normalize = () => {
        let sq = 0;
        for (const d of chs) for (let i = 0; i < d.length; i += 1) sq += d[i] * d[i];
        const g = sq > 1e-12 ? STAGE_TEXTURE_RMS / Math.sqrt(sq / (2 * len)) : 1;
        for (const d of chs) for (let i = 0; i < d.length; i += 1) d[i] *= g;
      };
      /* 真正的环尾交叉：多生成 seam 个样本，把环点之后那一段淡进开头，环点两侧连续不靠运气 */
      const loopSeam = (d, gen) => {
        d.set(gen.subarray(seam, len), seam);
        for (let i = 0; i < seam; i += 1) {
          const k = i / seam;
          d[i] = gen[len + i] * (1 - k) + gen[i] * k;
        }
      };
      /* 一颗阻尼雨滴：余弦起音、指数衰减、略下滑的频率；pan 0–1 分到左右 */
      const addDrop = (start, pan, f0, tau, attSec, amp) => {
        const dur = Math.ceil(tau * 6 * sr);
        const att = Math.max(1, Math.floor(attSec * sr));
        const gL = Math.cos(pan * Math.PI * 0.5);
        const gR = Math.sin(pan * Math.PI * 0.5);
        let phase = 0;
        for (let k = 0; k < dur; k += 1) {
          const t = k / sr;
          const f = f0 * (1 - 0.15 * Math.min(1, t / 0.03));
          phase += (2 * Math.PI * f) / sr;
          const env = (k < att ? 0.5 * (1 - Math.cos((Math.PI * k) / att)) : 1) * Math.exp(-t / tau);
          const v = Math.sin(phase) * env * amp;
          const idx = (start + k) % len;
          chs[0][idx] += v * gL;
          chs[1][idx] += v * gR;
        }
      };
      if (kind === 'car') {
        /* 雨幕：粉红噪声给车身低频体，叠一份白噪给玻璃与车顶的细密雨丝（2–6 kHz 是耳朵认出「雨」的那段）；
         * 120 Hz 高通去低闷底噪、6 kHz 二阶滚降柔化刺耳高频，不抢音乐；gust 慢起伏让雨势有呼吸。
         * 2026-12-31 之前：只过滤到 1.9 kHz 的粉红噪声，像远处闷响不像雨，而且电平只有 −49 dBFS。 */
        const aHp = Math.min(0.5, (2 * Math.PI * 120) / (sr + 2 * Math.PI * 120));
        const aLp = Math.min(0.95, (2 * Math.PI * 6000) / (sr + 2 * Math.PI * 6000));
        const total = len + seam;
        for (let ch = 0; ch < 2; ch += 1) {
          const gen = new Float32Array(total);
          let b0 = 0, b1 = 0, b2 = 0, hpPrev = 0, hpOut = 0, lp1 = 0, lp2 = 0;
          for (let i = 0; i < total; i += 1) {
            const w = rand();
            b0 = 0.99765 * b0 + w * 0.099046;
            b1 = 0.96300 * b1 + w * 0.2965164;
            b2 = 0.57000 * b2 + w * 1.0526913;
            const mix = (b0 + b1 + b2 + w * 0.1848) * 0.16 + w * 0.12;
            hpOut = (1 - aHp) * (hpOut + mix - hpPrev);
            hpPrev = mix;
            lp1 += aLp * (hpOut - lp1);
            lp2 += aLp * (lp1 - lp2);
            const gust = 0.86 + 0.14 * Math.sin(2 * Math.PI * ((2 * i) / len + ch * 0.27));
            gen[i] = lp2 * gust;
          }
          loopSeam(chs[ch], gen);
        }
        normalize();
        /* 雨滴按归一后的绝对幅度给（缓冲区 RMS 0.1）：玻璃短滴每秒约 70 颗是雨里的细碎沙沙，车顶闷敲每秒约 3 颗是偶尔的大点子 */
        const glassCount = Math.round((len / sr) * 70);
        for (let n = 0; n < glassCount; n += 1) {
          addDrop(Math.floor(rand01() * len), 0.15 + rand01() * 0.7, 900 + rand01() * 2300, 0.002 + rand01() * 0.004, 0.0006, 0.06 + rand01() * 0.08);
        }
        const roofCount = Math.round((len / sr) * 3);
        for (let n = 0; n < roofCount; n += 1) {
          addDrop(Math.floor(rand01() * len), 0.3 + rand01() * 0.4, 140 + rand01() * 120, 0.015 + rand01() * 0.010, 0.0025, 0.08 + rand01() * 0.08);
        }
      } else {
        for (let ch = 0; ch < 2; ch += 1) {
          const gen = new Float32Array(len + seam);
          let lp = 0;
          for (let i = 0; i < len + seam; i += 1) {
            /* 黑胶唱针温润底纹：细腻暖沙底噪 + 稀疏柔和唱针噼啪 */
            const w = rand();
            lp = lp * 0.90 + w * 0.10;
            const crack = Math.abs(w) > 0.9986 ? w * 2.1 : 0;
            gen[i] = lp * 0.95 + crack * 0.85;
          }
          loopSeam(chs[ch], gen);
        }
        normalize();
      }
      for (const d of chs) for (let i = 0; i < d.length; i += 1) d[i] = Math.max(-0.95, Math.min(0.95, d[i]));
      return buf;
    }
    function resolveAmbienceKind(mode, weatherScene) {
      if (mode === 'rain' || mode === 'snow' || mode === 'night') return mode;
      if (mode !== 'auto') return 'off';
      if (weatherScene === 'rain' || weatherScene === 'storm') return 'rain';
      if (weatherScene === 'snow') return 'snow';
      if (weatherScene === 'moon' || weatherScene === 'mist' || weatherScene === 'overcast') return 'night';
      return 'off';
    }

    /* ── §3.10 均衡器（十段，31 Hz – 16 kHz）——只借 dsh-music-panel 的形状（频点、±12 dB、预设品类），代码自己写 ──
     * 频点照倍频程排：第一段低搁架、最后一段高搁架、中间 peaking（RBJ cookbook 的系数，Web Audio 的 BiquadFilterNode 就是它；
     * 搁架斜率 S = 1，与那个节点的默认值一致，所以这里的频响公式算出来 = 节点实际做的）。
     * 余量：抬了多少就先让出多少（看整条频响的最高点）——只有衰减、没有限幅，不变味、不削波，代价是整体略轻一点。 */
    const EQ_FREQS = Object.freeze([31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]);
    const EQ_MAX_DB = 12;
    const EQ_Q = 1.4;        /* peaking 段的 Q（约一个倍频程宽） */
    const EQ_PRESETS = Object.freeze({
      flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      pop: [-2, 0, 2, 4, 3, 1, -1, -1, 0, -1],
      classical: [3, 2, 1, 0, 0, 0, -1, 0, 2, 3],
      rock: [5, 4, 2, -1, -2, -1, 1, 3, 4, 5],
      vocal: [-3, -2, -1, 1, 3, 4, 3, 2, 0, -1],
      bass: [6, 5, 4, 2, 0, 0, 0, 0, 0, 0],
    });
    const EQ_PRESET_LABEL_KEY = (id) => 'setEqPreset' + id.charAt(0).toUpperCase() + id.slice(1);
    const eqRound = (db) => Math.round(db * 10) / 10;
    /* 偏好里读出来的曲线先消毒：夹到 ±12、取整到 0.1 dB、不是数当 0、不够十段补 0、多了截掉 */
    function eqNormalizeBands(list) {
      const src = Array.isArray(list) ? list : [];
      const out = [];
      for (let i = 0; i < EQ_FREQS.length; i += 1) {
        const v = src[i];
        out.push(typeof v === 'number' && isFinite(v) ? eqRound(Math.max(-EQ_MAX_DB, Math.min(EQ_MAX_DB, v))) : 0);
      }
      return out;
    }
    const eqIsFlat = (bands) => bands.every((db) => Math.abs(db) < 0.05);
    /* 这套曲线是哪一套：等于某一套预设就是它，动过一段就是「自定义」 */
    function eqPresetFor(bands) {
      const hit = Object.keys(EQ_PRESETS).find((id) => EQ_PRESETS[id].every((db, i) => db === bands[i]));
      return hit || 'custom';
    }
    function eqStateFrom(saved) {
      const p = saved && typeof saved === 'object' ? saved : {};
      const bands = eqNormalizeBands(p.bands);
      return { on: p.on === true, bands, preset: eqPresetFor(bands) };
    }
    const eqKindOf = (i) => (i === 0 ? 'lowshelf' : i === EQ_FREQS.length - 1 ? 'highshelf' : 'peaking');
    /* 一段的系数（a0 归一）：[b0, b1, b2, a1, a2] */
    function eqCoefficients(kind, freq, db, sampleRate) {
      const A = Math.pow(10, db / 40);
      const w0 = 2 * Math.PI * Math.min(freq, sampleRate * 0.499) / sampleRate;
      const cos = Math.cos(w0);
      const sq = 2 * Math.sqrt(A) * (Math.sin(w0) / 2);
      let b0; let b1; let b2; let a0; let a1; let a2;
      if (kind === 'peaking') {
        const alpha = Math.sin(w0) / (2 * EQ_Q);
        b0 = 1 + alpha * A; b1 = -2 * cos; b2 = 1 - alpha * A;
        a0 = 1 + alpha / A; a1 = -2 * cos; a2 = 1 - alpha / A;
      } else if (kind === 'lowshelf') {
        b0 = A * ((A + 1) - (A - 1) * cos + sq); b1 = 2 * A * ((A - 1) - (A + 1) * cos); b2 = A * ((A + 1) - (A - 1) * cos - sq);
        a0 = (A + 1) + (A - 1) * cos + sq; a1 = -2 * ((A - 1) + (A + 1) * cos); a2 = (A + 1) + (A - 1) * cos - sq;
      } else {
        b0 = A * ((A + 1) + (A - 1) * cos + sq); b1 = -2 * A * ((A - 1) + (A + 1) * cos); b2 = A * ((A + 1) + (A - 1) * cos - sq);
        a0 = (A + 1) - (A - 1) * cos + sq; a1 = 2 * ((A - 1) - (A + 1) * cos); a2 = (A + 1) - (A - 1) * cos - sq;
      }
      return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
    }
    /* 一段在某个频点的幅度（dB）：H(e^jw) = (b0 + b1·z⁻¹ + b2·z⁻²) / (1 + a1·z⁻¹ + a2·z⁻²) */
    function eqSectionDb(kind, freq, db, sampleRate, at) {
      const [b0, b1, b2, a1, a2] = eqCoefficients(kind, freq, db, sampleRate);
      const w = 2 * Math.PI * at / sampleRate;
      const c1 = Math.cos(w); const s1 = Math.sin(w); const c2 = Math.cos(2 * w); const s2 = Math.sin(2 * w);
      const nr = b0 + b1 * c1 + b2 * c2; const ni = -(b1 * s1 + b2 * s2);
      const dr = 1 + a1 * c1 + a2 * c2; const di = -(a1 * s1 + a2 * s2);
      const ratio = Math.sqrt((nr * nr + ni * ni) / (dr * dr + di * di));
      return 20 * Math.log10(ratio || 1e-12);
    }
    /* 整条曲线在某个频点的幅度：各段串在一起，幅度相乘 = 分贝相加 */
    function eqResponseDb(bands, freq, sampleRate) {
      const rate = sampleRate > 0 ? sampleRate : 48000;
      let db = 0;
      for (let i = 0; i < EQ_FREQS.length; i += 1) { if (bands[i]) db += eqSectionDb(eqKindOf(i), EQ_FREQS[i], bands[i], rate, freq); }
      return db;
    }
    /* 曲线图与余量共用的细网格：20 Hz – 20 kHz，每个倍频程 24 个点 */
    const EQ_CURVE_HZ = Object.freeze(Array.from({ length: 241 }, (_, i) => 20 * Math.pow(1000, i / 240)));
    /* 余量（dB，≤ 0）：整条频响的最高点让到 0；平曲线、只有衰减的曲线不用让 */
    function eqHeadroomDb(bands, sampleRate) {
      if (eqIsFlat(bands)) return 0;
      const rate = sampleRate > 0 ? sampleRate : 48000;
      let top = 0;
      for (let i = 0; i < EQ_CURVE_HZ.length; i += 1) top = Math.max(top, eqResponseDb(bands, EQ_CURVE_HZ[i], rate));
      return top > 0 ? -top : 0;
    }

    /** 响度表：add(samples, vol) 喂时间域样本（样本是元素音量 vol 之后的，内部除回去），
     *  read() 出 null（量得还不够）或 { db, sec, gatedSec, peakDb }。
     *  db：过门块的平均功率 → dBFS；sec：累计喂入的秒数；gatedSec：过绝对门的秒数；
     *  peakDb：见过的最大样本（按音量 1 折算）→ dBFS，没见过非零样本就是 null。 */
    /* 路线图第三期：真 ITU-R BS.1770-4 K 加权（Stage-1 声学头部高架 ~1682 Hz +4 dB → Stage-2 RLB 高通 ~38 Hz → -0.691 dB）。
     * 仅在纯数学分析路径滤波（零额外 Web Audio 节点），peakSq 仍保持未加权原始样本峰值（遵循 EBU R128 规范）。 */
    function kWeightCoefficients(sampleRate) {
      const fs = sampleRate > 0 ? sampleRate : 48000;
      const f1 = 1681.974450955533, g1 = 3.999843853973347, q1 = 0.7071752369554196;
      const K1 = Math.tan(Math.PI * f1 / fs), Vh = Math.pow(10, g1 / 20), Vb = Math.pow(Vh, 0.4996667741545416);
      const d1 = 1 + K1 / q1 + K1 * K1;
      const s1 = [(Vh + Vb * K1 / q1 + K1 * K1) / d1, (2 * (K1 * K1 - Vh)) / d1, (Vh - Vb * K1 / q1 + K1 * K1) / d1, (2 * (K1 * K1 - 1)) / d1, (1 - K1 / q1 + K1 * K1) / d1];
      const f2 = 38.13547087602444, q2 = 0.5003270373238773, K2 = Math.tan(Math.PI * f2 / fs);
      const d2 = 1 + K2 / q2 + K2 * K2;
      const s2 = [1, -2, 1, (2 * (K2 * K2 - 1)) / d2, (1 - K2 / q2 + K2 * K2) / d2];
      return { s1, s2 };
    }
    function createKWeightFilter(sampleRate) {
      const { s1, s2 } = kWeightCoefficients(sampleRate);
      const [b10, b11, b12, a11, a12] = s1;
      const [b20, b21, b22, a21, a22] = s2;
      let z11 = 0, z12 = 0, z21 = 0, z22 = 0;
      return (x) => {
        const y1 = b10 * x + z11;
        z11 = b11 * x - a11 * y1 + z12;
        z12 = b12 * x - a12 * y1;
        const y2 = b20 * y1 + z21;
        z21 = b21 * y1 - a21 * y2 + z22;
        z22 = b22 * y1 - a22 * y2;
        return y2;
      };
    }

    function createLoudnessMeter(sampleRate) {
      const rate = sampleRate > 0 ? sampleRate : 48000;
      const block = Math.max(1, Math.round(rate * LOUD_BLOCK_SEC));
      const kw = createKWeightFilter(rate);
      const powers = [];               // 每块的平均功率（音量 1 下）
      let sum = 0;                     // 还没攒满的一块：平方和
      let n = 0;
      let peakRun = 0;                 // 还没攒满的一块里的最大平方
      let sec = 0;
      let peakSq = 0;
      return {
        add(samples, vol) {
          const inv = vol > 0 ? 1 / vol : 0;
          for (let i = 0; i < samples.length; i += 1) {
            const x = samples[i] * inv;
            const rawSq = x * x;
            if (rawSq > peakRun) peakRun = rawSq;
            const y = kw(x);
            sum += y * y;
            n += 1;
            if (n === block) { powers.push(sum / n); if (peakRun > peakSq) peakSq = peakRun; sum = 0; n = 0; peakRun = 0; }
          }
          sec += samples.length / rate;
        },
        read() { return readBlocks(powers, peakSq, sec); },
      };
    }

    /* 过门读数：现场量（边放边量）和离线整首量（§3.8）共用这一段——块不够两块 → null */
    function readBlocks(powers, peakSq, sec) {
      if (powers.length < 2) return null;
      const gate = Math.pow(10, (LOUD_GATE_DB - LOUD_K_OFFSET_DB) / 10);
      let absSum = 0;
      let absN = 0;
      for (const p of powers) { if (p > gate) { absSum += p; absN += 1; } }
      if (absN === 0) return null;
      const rel = (absSum / absN) * 0.1; // 相对门：比「过绝对门的平均」再低 10 dB 的块不算
      let sum2 = 0;
      let n2 = 0;
      for (const p of powers) { if (p > gate && p > rel) { sum2 += p; n2 += 1; } }
      const mean = n2 > 0 ? sum2 / n2 : absSum / absN;
      return {
        db: LOUD_K_OFFSET_DB + 10 * Math.log10(Math.max(mean, 1e-12)),
        sec,
        gatedSec: absN * LOUD_BLOCK_SEC,
        peakDb: peakSq > 0 ? 10 * Math.log10(peakSq) : null,
      };
    }

    /* §3.8 离线整首量（思路来自 dsh-music-panel 的「空闲时后台分析」，代码自写）：和现场量同一套 BS.1770 K 加权量法，
     * 各声道独立滤波并对其功率取平均（peakRun 仍取未加权峰值）。分块喂 add(channels, from, to)、不堵界面，喂完 read()。 */
    function createOfflineLoudness(sampleRate) {
      const rate = sampleRate > 0 ? sampleRate : 48000;
      const block = Math.max(1, Math.round(rate * LOUD_BLOCK_SEC));
      const filters = [];
      const powers = [];               // 每块的平均功率
      let sum = 0;                     // 还没攒满的一块：功率和
      let n = 0;
      let peakRun = 0;                 // 还没攒满的一块里的最大功率（= 最大样本的平方）
      let peakSq = 0;
      let total = 0;                   // 喂进来的帧数
      return {
        add(channels, from, to) {
          const chans = channels.length || 1;
          while (filters.length < channels.length) filters.push(createKWeightFilter(rate));
          for (let i = from; i < to; i += 1) {
            let acc = 0;
            for (let c = 0; c < channels.length; c += 1) {
              const x = channels[c][i];
              const rawSq = x * x;
              if (rawSq > peakRun) peakRun = rawSq;
              const y = filters[c](x);
              acc += y * y;
            }
            sum += acc / chans;
            n += 1;
            if (n === block) { powers.push(sum / n); if (peakRun > peakSq) peakSq = peakRun; sum = 0; n = 0; peakRun = 0; }
          }
          total += to - from;
        },
        read() { return readBlocks(powers, peakSq, total / rate); },
      };
    }

    /** 该补多少 dB：往目标靠，压不过 LOUD_MAX_CUT_DB、抬不过 LOUD_MAX_BOOST_DB；
     *  抬升还要留出峰值余量（峰值已知时不许越过 LOUD_PEAK_CEILING_DB）。
     *  allowBoost=false（这首歌第一次播，手上只有现场量到的一小段）：只压不抬——
     *  抬错了会把本来够响的歌推到削波。 */
    function loudnessGainDb({ measuredDb, peakDb, allowBoost }) {
      if (typeof measuredDb !== 'number' || !isFinite(measuredDb)) return 0;
      let want = Math.min(LOUD_MAX_BOOST_DB, Math.max(LOUD_MAX_CUT_DB, LOUD_TARGET_DB - measuredDb));
      if (want > 0) {
        if (!allowBoost) return 0;
        if (typeof peakDb === 'number' && isFinite(peakDb)) {
          want = Math.min(want, LOUD_PEAK_CEILING_DB - peakDb);
          if (want <= 0) return 0;
        }
      }
      return want;
    }

    /** 合并同一首歌的两次测量：旧的量够了 30 秒、新的又没多出一半 → 旧的更可信，留旧的；
     *  否则用新的。峰值两次取大，时间用新的。 */
    function mergeLoudnessRecord(old, rec) {
      const peaks = [old && old.p, rec && rec.p].filter((v) => typeof v === 'number' && isFinite(v));
      const p = peaks.length ? Math.max(...peaks) : null;
      if (rec.w === 1) return { ...rec, p }; // §3.8：整首量过的直接作数
      const whole = old && old.w === 1;      // 这首歌整首量过：之后的现场读数只换数字，「整首量过」这个身份留着
      if (old && typeof old.l === 'number' && old.t >= 30 && rec.t < old.t * 1.5) return { ...old, p, at: rec.at };
      return whole ? { ...rec, p, w: 1 } : { ...rec, p };
    }

    /* ── §3.8 ReplayGain（思路来自 dsh-music-panel：先信文件里的标签，没标签的空闲时后台量）。
     * 标签里的增益是相对 89 dB 参考水位的 dB 数：+2 = 这首比参考轻 2 dB。换算成记录用的「dBFS」：
     * l = RG_REF_DB − 增益（参考水位 ≈ −18 dBFS），峰值用标签里的 peak（dBFS）。 ── */
    const RG_REF_DB = -18;
    function tagToSource(tag) {
      if (!tag || typeof tag.gainDb !== 'number' || !isFinite(tag.gainDb)) return null;
      return { kind: 'tag', l: RG_REF_DB - tag.gainDb, p: typeof tag.peakDb === 'number' && isFinite(tag.peakDb) ? tag.peakDb : null };
    }
    /* 这首歌按哪个数补：自己整首量过的记录 > 文件里的标签 > 现场量的零碎记录；都没有 → null */
    function loudSourceFor(rec, tag) {
      const usable = rec && typeof rec.l === 'number' && isFinite(rec.l);
      if (usable && (rec.w === 1 || !tag || typeof tag.gainDb !== 'number')) return { kind: 'record', l: rec.l, p: rec.p };
      return tagToSource(tag) || (usable ? { kind: 'record', l: rec.l, p: rec.p } : null);
    }
    /* 后台预量的限度：超过这个大小的文件不拉不译（解码开来的内存是它的好几倍）；一次喂几秒；过门时长不够就不存 */
    const PREMEASURE_MAX_BYTES = 50 * 1024 * 1024;
    const PREMEASURE_CHUNK_SEC = 2;
    const PREMEASURE_MIN_SEC = 10;
    const JOB_ABORT = { abort: true };

    /* 记录落在 localStorage：{ v: 1, recs: { key: { l: 响度 dB, p: 峰值 dB, t: 量过的秒数, at: 毫秒时间戳 } } } */
    function readLoudness() {
      try {
        const data = JSON.parse(localStorage.getItem(LOUDNESS_STORE) || 'null');
        return data && data.v === 1 && data.recs && typeof data.recs === 'object' && !Array.isArray(data.recs)
          ? { v: 1, recs: data.recs } : { v: 1, recs: {} };
      } catch { return { v: 1, recs: {} }; }
    }
    function saveLoudness(data) {
      const keys = Object.keys(data.recs);
      if (keys.length > LOUDNESS_LIMIT) {
        keys.sort((a, b) => (data.recs[a].at || 0) - (data.recs[b].at || 0));
        for (const key of keys.slice(0, keys.length - LOUDNESS_LIMIT)) delete data.recs[key];
      }
      try { localStorage.setItem(LOUDNESS_STORE, JSON.stringify({ v: 1, recs: data.recs })); } catch { /* 存不下就算了：均衡是锦上添花 */ }
    }

    /* ================================================================
     * 7. Player engine — singleton audio, survives panel navigation
     * ================================================================ */
    /* §3.3 睡眠定时器的档位（分钟）。播放栏上的按钮按这个顺序轮换，迷你条 ··· 菜单里平铺成三项。 */
    const SLEEP_CHOICES = Object.freeze([15, 30, 60]);

    /* §3.9 无缝接播的纯规则（player.rules 暴露给测试）。
     * FADE_CHOICES：曲间衔接的档位（秒）——0 = 播完直接接着放；1 / 2 / 3 = 曲末交叉淡入几秒。FADE_STEP_MS：淡入每一步的时长。
     * canPreload：哪些歌值得提前装进备用元素——只认本地文件（/dsh-music/audio/…）：同源、地址不过期；
     *   在线流的地址带签名会过期，试听片段和提示音又短，都不装。 */
    const FADE_CHOICES = Object.freeze([0, 1, 2, 3]);
    const FADE_STEP_MS = 30;
    function canPreload(tr) {
      return !!(tr && !tr.preview && typeof tr.audioUrl === 'string' && tr.audioUrl.indexOf('/dsh-music/audio/') === 0);
    }
    /* 放完当前这首会接哪一首（队列里的下标；−1 = 说不准 / 没有下一首）。和 advance(true) 一步一样一步：
     *   「播完这首停」→ 不接；挂着「下一首播放」→ 排在当前歌后面、离得最近的那一行（随机 / 单曲循环也照它）；
     *   随机（现抽）、单曲循环（原地重播）→ 说不准；当前是库里的歌 → 主机那套顺序（队列里排在它后面的那一个，到队尾回头），
     *   没有主机可用（api.playbackNext 不在）才按本地的顺序（到队尾只有列表循环才回头）；其余（在线 / 试听当前）按本地的顺序。
     * hostIds = 报给主机的那份队列（hostQueueIds）；下标按这首歌在 queue 里第一个出现处算（playById 也是这么找的）。 */
    function predictNextIndex(view, hostIds, opts) {
      const { queue, queueIndex, upNext, shuffle, repeat, sleepAfter, track } = view;
      if (!queue || queue.length < 2 || queueIndex < 0 || queueIndex >= queue.length || sleepAfter) return -1;
      if (upNext && upNext.length) {
        for (let i = queueIndex + 1; i < queue.length; i += 1) if (upNext.includes(queue[i])) return i;
      }
      if (shuffle || repeat === 'one') return -1;
      const cur = track && track.id;
      if (cur && /^[0-9a-f]{8,}$/.test(cur) && opts && opts.hostDecides) {
        const ids = Array.isArray(hostIds) ? hostIds : [];
        if (!ids.length) return -1;
        const nid = ids[(ids.indexOf(cur) + 1) % ids.length];
        if (!nid || nid === cur) return -1; /* 又轮到这一首：原地重播，不预装 */
        const idx = queue.findIndex((tr) => tr && tr.id === nid);
        return idx < 0 || idx === queueIndex ? -1 : idx;
      }
      const next = queueIndex + 1;
      if (next >= queue.length) return repeat === 'all' ? 0 : -1;
      return next;
    }

    function createPlayer(t, api, onHistoryEvent, diag, hooks) {
      const prefs = readPrefs();
      const loudRecs = readLoudness();
      /* §3.8：曲库里每首歌的事实（ReplayGain 标签 / 文件大小 / 地址），曲库列表一到就登记；后台预量的簿子 */
      const loudFacts = new Map();
      const jobTried = new Set();      // 这一轮里量过 / 量砸了的（砸了的这轮不再试，免得空转）
      let jobBusy = false;            // 正在量一首
      let jobTimer = null;
      let jobGen = 0;                 // 作废号：一放歌 / 关均衡 / 停用就 +1，跑着的那一遍自己退出
      let disposed = false;
      const store = createStore({
        track: null,
        playing: false,
        loading: false,
        position: 0,
        seekVersion: 0,
        duration: 0,
        volume: typeof prefs.volume === 'number' ? Math.min(1, Math.max(0, prefs.volume)) : 0.9,
        muted: !!prefs.muted,
        queue: [],
        queueIndex: -1,
        source: null, /* 三十三期：这份队列从哪来（{kind:'likes'|'playlist'|…}）；界面据此说清「正在播放的是什么」 */
        upNext: [], /* §3.4「下一首播放」挂起的条目（队列里的对象引用；只认排在当前歌后面的那些） */
        shuffle: !!prefs.shuffle,
        repeat: prefs.repeat === 'all' || prefs.repeat === 'one' ? prefs.repeat : 'off',
        error: null,
        errorCase: null, /* §3.1 这次失败的分类（missing / platform / network / unsupported / blocked / gone）：界面据此决定给不给「重新扫描」 */
        rescanning: false, /* 「重新扫描」正在跑 */
        soundSeq: 0, /* 出过几次声（每收到一次 playing 事件 +1）：§3.5 模型点歌靠它认「这一次真的出声了」，不被上一首残留的 playing 骗过去 */
        duck: { active: false, level: 1, fadeMs: 0, reasons: [], mul: 1 }, /* §3.6 说话 / 朗读时压低音量：请求压到多少（level）、现在真的乘着的倍率（mul） */
        /* §3.2 重开之后摆回来的那一首（队列、歌名、位置都在，还没出声）：按播放 = 从原位置接着放；一装歌就清掉 */
        resumable: false,
        autoSkip: prefs.autoSkip !== false, /* §3.1 放不出来时自动跳下一首（设置里可关） */
        /* §3.9 曲间衔接（秒）：0 = 播完直接接着放（下一首是本地歌时提前装好，不等加载）；1 / 2 / 3 = 曲末交叉淡入几秒。存偏好。 */
        crossfade: FADE_CHOICES.includes(Number(prefs.crossfade)) ? Number(prefs.crossfade) : 0,
        /* §3.10 均衡器：开关和十段曲线存偏好（eq: { on, bands }），preset 由曲线推出来不存；
         * eqBypassed = 这首歌 / 这个环境用不了（跨源探不通、上下文卡死、内核没有 Web Audio），原样输出、照常放 */
        eq: eqStateFrom(prefs.eq),
        eqBypassed: false,
        /* §3.3 睡眠定时器：sleepAt 截止时间戳（墙钟；过期的不再恢复）、sleepMinutes 选的档（非档位的自定值记 0）、
         * sleepAfter「播完这首停」、sleepLeftMs 倒计时（每秒更新，给界面显示）。前两样存偏好，重开之后对得上。 */
        sleepAt: typeof prefs.sleepAt === 'number' && prefs.sleepAt > Date.now() ? prefs.sleepAt : null,
        sleepMinutes: typeof prefs.sleepMinutes === 'number' ? prefs.sleepMinutes : 0,
        sleepAfter: !!prefs.sleepAfter,
        sleepLeftMs: 0,
        /* 响度均衡：开关存在偏好里（loudness），状态给设置页显示（idle 没接管 / waiting 等页面被点一下 / active 正在补 / unavailable 这个环境用不了） */
        loudnessEnabled: prefs.loudness !== false,
        loudness: { state: 'idle', measuredDb: null, gainDb: 0, peakDb: null, saved: Object.keys(loudRecs.recs).length, from: null }, /* from：这个数从哪来（record 自己量的 / tag 文件标签 / null 现场量的） */
        /* v0.9.0：专注心流态与程序化天气声场（随歌呼吸退让） */
        focusMode: prefs.focusMode === true,
        ambience: AMBIENCE_MODES.includes(prefs.ambience) ? prefs.ambience : 'off',
        stage: STAGE_MODES.includes(prefs.stage) ? prefs.stage : 'direct',
        weatherScene: null,
      });

      const hasAudio = typeof Audio !== 'undefined';
      const cleanups = [];
      let audio = hasAudio ? new Audio() : null;   /* let：响度均衡「逃生」/ §3.9 换手时会换成别的元素接着放 */
      /* §3.9 无缝接播（思路来自 dsh-music-panel 的预加载下一首，代码自写）：
       *   deck  = 备用元素里提前装好的「下一首」，播完直接换成它接着放，不等加载；
       *   spare = 挂着备用监听、还没装歌的元素；pool = 退役了还能再用的元素（最多 POOL_MAX 个）。
       * 一个元素只能被 Web Audio 接管一次：接管过的记在 graphs 里（源节点 + 分析器这两样不可重建），换手时图跟着元素走，
       * 补偿增益 / 均衡器那一串每次接回时重建。退役的被接管元素照旧能回收——图重新接上就行。 */
      const POOL_MAX = 2;
      let deck = null;               // { el, id, track, url, cross, ready, gen }
      let spare = null;
      const pool = [];
      const graphs = new Map();      // 被接管过的元素 → { source, analyser }
      let deckGen = 0;               // 备用元素作废号：换装 / 丢弃时 +1，慢半拍的回调据此作罢
      const deckFailed = new Set();  // 预装时出过错的曲目 id（不再反复装；轮到它当主角时再按正常流程来）
      let fade = null;               // 正在淡出的那一份旧元素：{ el, steps, i, timer }
      let armTimer = null;           // 「看看该不该预装」的防抖
      let advancing = null;          // 进行中的自动接播 { key: 当前曲目 id, run }（曲末淡入已经接上了，旧的那份随后播完就不再接一次）

      /* 多窗口主从（思路来自 dsh-music-panel 的 leader 仲裁，写法更省事）：
       * 同一个 profile 开了几扇窗口时只有「主」出声——主 = 持有 navigator.locks 那把锁的窗口。
       * 别的窗口要点播放：先广播一句「让一让」，主听见就停手放锁，锁按先来后到交给排队的那扇；
       * 窗口关了锁自动放，下一扇排队的不用等。哪扇窗口点了播放，最后就是哪扇出声。
       * 两样 API 缺一个（老内核、非安全上下文、测试环境）就不仲裁，跟以前一样各播各的。
       * 出声的唯一闸口是 audio.play()：这里把它包一层，所有播放路径（点播 / 续播 / 上下首 / 系统媒体键）都先过主从这一关。 */
      const LOCK = 'dsh-music.player';
      const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(LOCK) : null;
      const canElect = !!channel && hasAudio && typeof navigator !== 'undefined' && !!navigator.locks;
      let leader = false;     // 出声权在不在自己手里（只有能仲裁时才用得上）
      let release = null;     // 主窗口放锁用（dispose、听见「让一让」时调）
      let waiting = null;     // 正在排队等锁的那一次（连点几下播放也只排一次）
      let intent = 0;         // 播放意图流水号：等锁期间被 pause / stop 打断的，拿到锁也不再播
      const abort = () => Object.assign(new Error('interrupted'), { name: 'AbortError' }); // 与浏览器同款的「被打断」
      function takeLeadership() {
        if (leader) return Promise.resolve();
        if (!waiting) {
          waiting = new Promise((resolve) => {
            const ask = setInterval(() => channel.postMessage(0), 1000); // 主窗口没听见（正忙着换主）就每秒再喊一声
            channel.postMessage(0);                                       // 让一让：主窗口听见就停手放锁
            const stepDown = () => { leader = false; release = null; waiting = null; dropDeck('leadership'); pause(); }; // 锁交出去了：停手（§3.9：备用元素也丢掉，出声的不在这扇窗口）
            navigator.locks.request(LOCK, () => new Promise((done) => { clearInterval(ask); leader = true; release = done; resolve(); }))
              .then(stepDown, () => { clearInterval(ask); resolve(); }); // 锁交出去了 / 锁本身出错（当没仲裁，照常播）
          });
        }
        return waiting;
      }
      if (channel) {
        channel.onmessage = () => { if (release) release(); };
        cleanups.push(() => { channel.close(); if (release) release(); });
      }

      let wantPlay = false;    // 现在是不是「想播」（play() 调过且没被打断）：跨源加载失败退回重载时据此接着播
      /* 给元素装 play / pause 的包装：最里层记「想播」，外面套多窗口主从（每个新元素都要装一次） */
      const wrapped = new WeakSet(); // 装过包装的元素（§3.9：池里回收的元素不套第二层）
      function wrapElement(el) {
        if (wrapped.has(el)) return;
        wrapped.add(el);
        const rawPlay = el.play.bind(el);
        el.play = () => {
          const seq = loadSeq;
          wantPlay = true;
          const p = rawPlay();
          if (p && p.catch) p.catch(() => { if (seq === loadSeq) wantPlay = false; });
          return p;
        };
        if (!canElect) return;
        const native = { play: el.play, pause: el.pause.bind(el) };
        el.play = () => { const n = ++intent; return takeLeadership().then(() => (n === intent ? native.play() : Promise.reject(abort()))); };
        /* 只有当前主元素的 pause 才打断等锁的播放（§3.9：换手时退役的旧元素不能把新主元素的 play 顶掉） */
        el.pause = () => { if (el === audio) intent += 1; native.pause(); };
      }

      const set = (patch) => store.set(patch);
      const snap = () => store.getSnapshot();
      /* §3.8：放完了 / 暂停了 / 停了 → 歇一会儿看看有没有能后台量的歌 */
      let wasPlaying = false;
      store.subscribe(() => { const p = snap().playing; if (wasPlaying && !p) kickLoudnessJob(800); wasPlaying = p; });
      /* §3.9：队列 / 当前下标 / 挂起的「下一首播放」/ 模式 / 「播完这首停」/ 衔接设置 / 当前这首歌变了 → 看看备用元素里该装哪一首。
       * 按引用比；位置心跳只改 position，不触发。 */
      let armKey = null;
      store.subscribe(() => {
        const s = snap();
        const key = [s.queue, s.queueIndex, s.upNext, s.repeat, s.shuffle, s.sleepAfter, s.crossfade, s.track];
        const changed = !armKey || key.some((v, i) => v !== armKey[i]);
        armKey = key;
        if (changed) scheduleArm();
      });
      const setLoud = (patch) => set({ loudness: { ...snap().loudness, ...patch } });

      /* S3 listening history: fire-and-forget report on natural track end
       * (skipped=false) and manual switches (skipped=true). Values are read
       * synchronously before any state change; failures never affect playback. */
      /* Preview tracks carry a synthetic "preview:" id — never report them to
       * history or push them into the Host playback queue (S1-003 validates
       * real library ids only). */
      /* §3.2 重启续播：队列整份怎么存——库里的记 id；没入库的在线 / 试听条目只留播放要用的那几个字段
       * （主机端另有一份白名单，两边的 audioUrl 都只认 /dsh-music/ 开头的本站地址）。存不了（既不是库里的、地址又不是本站的）给 null。 */
      function resumeEntry(tr) {
        if (!tr || typeof tr !== 'object') return null;
        if (isLibraryId(tr.id)) return tr.id;
        if (typeof tr.id !== 'string' || !tr.id || tr.id.length > 512) return null;
        if (typeof tr.audioUrl !== 'string' || tr.audioUrl.indexOf('/dsh-music/') !== 0) return null;
        return {
          id: tr.id, title: tr.title, artist: tr.artist, album: tr.album, audioUrl: tr.audioUrl, coverUrl: tr.coverUrl,
          duration: tr.duration, preview: !!tr.preview, clipStartMs: tr.clipStartMs,
        };
      }
      /* 队列超过 RESUME_MAX 条（整库「播放全部」）只带当前这首往后的那一段：队列里排在前头的照旧在，重开之后接着往下放；
       * 主机那头超过上限是整份上报都不收，所以这里先截。下标按「存下来的这几条」重新数。 */
      const RESUME_MAX = 500;
      function resumeView(queue, index) {
        const list = Array.isArray(queue) ? queue : [];
        const from = list.length > RESUME_MAX ? Math.max(0, Math.min(Math.max(index, 0), list.length - RESUME_MAX)) : 0;
        const out = [];
        let at = -1;
        for (let i = from; i < Math.min(list.length, from + RESUME_MAX); i += 1) {
          const e = resumeEntry(list[i]);
          if (!e) continue;
          if (i === index) at = out.length;
          out.push(e);
        }
        return { queueFull: out, queueIndex: at };
      }
      /* 存档里的行内条目 → 队列里能播的对象（和点「我喜欢」时现装的那条同一个形状，id 不变：列表里照样认得出是当前这首） */
      function resumeTrack(e) {
        if (!e || typeof e !== 'object' || typeof e.id !== 'string' || !e.id) return null;
        if (typeof e.audioUrl !== 'string' || e.audioUrl.indexOf('/dsh-music/') !== 0) return null;
        return {
          id: e.id, title: e.title || e.id, artist: e.artist || '', album: e.album || '', coverUrl: e.coverUrl || null, audioUrl: e.audioUrl,
          duration: Number(e.duration) > 0 ? Number(e.duration) : 0, preview: !!e.preview,
          clipStartMs: Number(e.clipStartMs) >= 0 ? Number(e.clipStartMs) : null,
        };
      }

      function isLibraryId(id) {
        return typeof id === 'string' && /^[0-9a-f]{8,}$/.test(id);
      }

      /* ── 收听历史（历史时间线）：按「真正开始出声」的时刻记。
       * 一次播放 = 一个 playId：切歌 / 播完 / 停止 / 关页 用同一个 playId 上报，主机读时合并成一条。
       * startPlaySession 在 audio 的 playing 事件里记下 startedAt，所以时间线里的时间是开始时刻而不是上报时刻。
       * 在线曲（不在曲库）带一份 snapshot 落库；30 秒试听片段照旧不算。 */
      let playSession = null;
      let playSessionSeq = 0;
      const newPlayId = () => 'p' + Date.now().toString(36) + '-' + (++playSessionSeq).toString(36);
      function startPlaySession(track) {
        if (!track || !track.id || track.preview) return null;
        if (playSession && playSession.trackId === track.id && !playSession.ended) return playSession;
        playSession = { playId: newPlayId(), trackId: track.id, startedAt: Date.now(), ended: false };
        return playSession;
      }
      function report(track, skipped, opts) {
        if (!track || !track.id) return;
        if (track.preview) return;
        const s = snap();
        const completion = s.duration > 0
          ? Math.min(1, Math.max(0, s.position / s.duration))
          : 0;
        const now = Date.now();
        let session = playSession && playSession.trackId === track.id ? playSession : null;
        /* 关页 / 停止才关心「这一首有没有出过声」：没出声的不凭空记一条 */
        if (opts && opts.startedOnly && (!session || session.ended)) return;
        if (!session) {
          if (s.resumable) return;
          /* 旧路径 / 恢复出来的状态：按「现在 − 已听时长」回推一个开始时刻 */
          session = { playId: newPlayId(), trackId: track.id, startedAt: Math.max(0, now - Math.round((Number(s.duration) || 0) * completion * 1000)), ended: false };
          playSession = session;
        }
        session.ended = true;
        const body = { trackId: track.id, completion, skipped, playId: session.playId, startedAt: session.startedAt, endedAt: now };
        if (opts && opts.reason) body.reason = opts.reason;
        if (!isLibraryId(track.id)) {
          body.origin = 'online';
          body.snapshot = {
            title: track.title || '', artist: track.artist || '', album: track.album || '',
            coverUrl: track.coverUrl || null, duration: Number(track.duration) > 0 ? Number(track.duration) : 0,
          };
        }
        try {
          void fetch(resolveUrl('/dsh-music/api/history'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            ...(opts && opts.keepalive ? { keepalive: true } : {}),
          }).then((res) => {
            /* 事件已落库 → 通知历史服务即时刷新统计/排行（best-effort）。 */
            if (res && res.ok && typeof onHistoryEvent === 'function') {
              try { onHistoryEvent(); } catch { /* 刷新失败不影响播放 */ }
            }
          }).catch(() => { /* best-effort */ });
        } catch { /* best-effort */ }
      }

      /* 监听按元素记（§3.9：主元素、备用元素各有各的一组）：摘掉某一个元素的整组，不碰别的元素 */
      const elCleanups = new Map(); // 元素 → 摘监听的回调
      function listen(target, name, fn) {
        target.addEventListener(name, fn);
        let list = elCleanups.get(target);
        if (!list) { list = []; elCleanups.set(target, list); }
        list.push(() => target.removeEventListener(name, fn));
      }
      function unbind(el) {
        const list = elCleanups.get(el);
        if (!list) return;
        elCleanups.delete(el);
        for (const fn of list) { try { fn(); } catch { /* ignore */ } }
      }

      /* navigator.mediaSession（系统媒体卡片：Windows SMTC / macOS 播放中心）；老内核 / 测试环境里是 null */
      const mediaSession = () => {
        try { return typeof MediaMetadata === 'undefined' ? null : navigator.mediaSession || null; } catch { return null; }
      };

      /* 系统卡片的三条经验（Folia 与 dsh-music-panel 踩坑记录 §151）：
       * ① 时长有效后才发，且先 setPositionState 再换 metadata——时长还是 0 就换，Chromium 会把整张卡片摘掉；
       * ② 封面交给系统前抓成最长边 512 的 JPEG data URL——桌面壳的代理图系统加载器取不到，原图又动辄几 MB；
       * ③ 卡片只在 stop()（队列真空了）时清，换源期间保留上一张。 */
      const covers = new Map(); // 封面地址 → 系统卡片用的 artwork（Promise，最多留 60 张）
      let card = null;          // 卡片上已经是哪首歌 + 哪张封面：任一变了才重写
      let artwork = [];         // 当前这首歌已抓到的封面（没封面 / 还没回来就是空）

      function publishCard() {
        try {
          const { track, duration: known } = snap();
          const duration = known || (isFinite(audio?.duration) && audio.duration > 0 ? audio.duration : 0);
          const key = track && duration > 0 ? [track.id, artwork[0] && artwork[0].src].join('\n') : null;
          const ms = mediaSession();
          if (!ms || !audio || !key || key === card) return; // key 为 null：时间轴还没好，loadedmetadata / playing 后会再发
          card = key;
          ms.setPositionState({ duration, position: Math.min(audio.currentTime, duration), playbackRate: audio.playbackRate || 1 });
          ms.metadata = new MediaMetadata({ title: track.title || '', artist: track.artist || '', album: track.album || '', artwork });
        } catch { /* MediaSession unsupported — playback still works */ }
      }

      /* 抓成缩到最长边 512 的 JPEG data URL；取不到就原样给地址（公网 https 图系统加载器自己能取） */
      function coverArt(url) {
        if (!covers.has(url)) {
          covers.set(url, fetch(resolveUrl(url)).then((r) => r.blob()).then((blob) => createImageBitmap(blob)).then((img) => {
            const k = Math.min(1, 512 / Math.max(img.width, img.height));
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(img.width * k));
            canvas.height = Math.max(1, Math.round(img.height * k));
            canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
            return [{ src: canvas.toDataURL('image/jpeg', 0.85), type: 'image/jpeg' }];
          }).catch(() => [{ src: resolveUrl(url) }]));
          if (covers.size > 60) covers.delete(covers.keys().next().value);
        }
        return covers.get(url);
      }

      /* ── 响度均衡（Web Audio）：量着放、边放边补 ─────────────────────────────
       * 接管 = createMediaElementSource(audio) → 分析节点（只读样本，不改动声音）→ 增益节点（补多少）→ 出口。
       * Chromium 里元素的音量 / 静音在进图之前就已生效：所以量到的样本按当时音量除回去，静音时不量。
       *
       * 跨源（桌面版：页面在 dsh-app://app，音频在 127.0.0.1 回环源）必须先带 crossorigin="anonymous" 才能接管——
       * 不带的话浏览器照样放，但接进 Web Audio 后输出的是整段数字静音。所以加载前先探一次（probeMediaCors）：
       * 探得过才带，并给地址加 cors=1（与「不带 crossorigin」的缓存条目分开，免得开关一切换就读到没有跨源头的旧响应）；
       * 探不过 / 超时就不带，这首歌照常放，只是不均衡。
       * 元素一旦被接管就回不去了：同一个元素再去掉 crossorigin 放跨源地址同样是哑的。所以凡是「已接管 + 跨源 +
       * 不带 crossorigin」的加载（均衡关掉了 / 这条路探不通 / 退回过）都先换一个干净的元素（swapElement）。
       *
       * 三道兜底，都是换成一个新的 <audio> 元素原地接着放（保留进度），本页面的响度均衡到此为止或对这条路停用：
       *   ① 上下文 3 秒不是 running（被系统挂起 / 丢了）——被接管的元素此时是哑的；
       *   ② 接管后一直是数字静音（跨源带 crossorigin、这条路却从没出过一个非零样本）；
       *   ③ 带 crossorigin 加载失败——同一个地址去掉 crossorigin 重载（元素已被接管就换元素），不算播放出错。 */
      const AudioCtor = typeof AudioContext !== 'undefined' ? AudioContext : typeof webkitAudioContext !== 'undefined' ? webkitAudioContext : null;
      let actx = null;         // AudioContext（第一次要用时才建，整个页面共用）
      let source = null;       // createMediaElementSource 的节点：非空 = 当前元素已被接管
      let analyser = null;
      let trim = null;         // 增益节点
      let eqChain = null;      // §3.10 均衡器那一串（余量增益 + 10 个滤波器）；非空 = 接在分析器与补偿增益之间
      let eqBandsLive = null;  // §3.10 那一串现在用的曲线（拧的时候只动变了的那几段）
      let eqBypassed = false;  // §3.10 均衡器现在使不上劲（与状态里的 eqBypassed 同步）
      let wave = null;         // 分析节点的时间域样本
      let since = 0;           // 上次取样本时上下文走到第几秒
      let stuck = 0;           // 上下文不是 running 的累计秒数
      let silentFor = 0;       // 这一首连续「全零」又确实在往前走的秒数
      let lastPos = -1;        // 上次取样本时元素播到第几秒（判断「确实在往前走」）
      let timer = null;        // 取样本的定时器
      let loudDead = false;    // 这个页面的 Web Audio 救不回来 → 不再试
      let live = null;         // 当前这首歌的测量与已用的补偿
      let loadSeq = 0;         // 加载流水号：过期的那次加载不再动元素
      let revertGen = 0;       // 「退回不带 crossorigin 重载」的次数：play() 的拒绝若属于重载前那次加载，就不算出错
      const corsMemo = new Map();     // 路由前缀 → 能否按 CORS 读（探测 / 加载失败的经验）
      const noCorsFor = new Set();    // 逃生时确认「只能不带 crossorigin 播」的路由前缀
      const heardOn = new Set();      // 带着 crossorigin 出过声的路由前缀 → 之后的静音是内容本身
      const probes = new Map();       // 进行中的探测（同一路由只探一次）
      const note = (event, detail) => { try { if (diag) diag({ event, detail }); } catch { /* 诊断不能反过来弄坏播放 */ } };
      /* §3.1 播放失败策略：一首放不出来 → 停住并把原因说成人话，队列里还有下一首就稍等 3 秒自动跳过去；
       *  连着放坏就停住（最多连跳 2 次：第 1、2 首坏各等 3 秒跳过，第 3 首再坏就停——多半不是某一首的问题）。
       *  开关在设置里（autoSkip）。规则集中在这几个纯函数里（player.rules 暴露给测试），界面与诊断只消费结论。 */
      const SKIP_DELAY_MS = 3000;
      const MAX_CONSECUTIVE_SKIPS = 2;
      function hasNextTrack() {
        const { queue, queueIndex, shuffle, repeat } = snap();
        if (!queue || queue.length < 2 || queueIndex < 0) return false;
        return !!(shuffle || repeat === 'all' || queueIndex + 1 < queue.length);
      }

      /* §3.4 队列三件套：三个纯运算，不碰音频元素。当前歌的下标按位置推（不按对象找：
       * 同一首在队列里可能有两份，按引用认会认到前面那份）。 */
      function queueInsertAfter(queue, index, item) {
        const at = Math.min(Math.max(index + 1, 0), queue.length);
        return [...queue.slice(0, at), item, ...queue.slice(at)];
      }
      /* 把 from 那一行挪到最终顺序里的第 to 位（越界夹住） */
      function queueMove(queue, from, to) {
        if (from < 0 || from >= queue.length) return queue.slice();
        const rest = queue.filter((_x, i) => i !== from);
        rest.splice(Math.min(Math.max(to, 0), rest.length), 0, queue[from]);
        return rest;
      }
      function queueRemove(queue, index) {
        return queue.filter((_x, i) => i !== index);
      }
      function afterFailure({ autoSkip, streak, hasNext }) {
        if (!autoSkip || !hasNext || streak > MAX_CONSECUTIVE_SKIPS) return 'hold';
        return 'skip';
      }
      /* 失败分类：元素的错误码 + 放不出来之后对同一个地址的一次探测（status 0 = 没探到）。
       *  错误码 2 = 网络断了、3 = 解到一半坏了，不用探；4（源不支持）最含糊——文件 404、格式放不了、
       *  平台没给流在浏览器里长得一模一样，所以要看主机这条路到底回了什么。 */
      function classifyFailure({ mediaCode, status, isStream }) {
        if (mediaCode === 2 || status === 0) return 'network';
        if (mediaCode === 3 || status === 415 || status === 422) return 'unsupported';
        if (status === 404 || status === 410) return isStream ? 'platform' : 'missing';
        if (status >= 400) return 'network'; /* 401 / 403 / 408 / 5xx：平台或网络那边出了问题 */
        if (status >= 200 && status < 300) return 'unsupported'; /* 文件在、也给得出来，却解不出来 */
        return isStream ? 'platform' : 'missing'; /* 没探到结论：按这条路是谁的来定 */
      }
      const isStreamTrack = (track) => !!track && String(track.audioUrl || '').includes('/dsh-music/stream');
      const providerOf = (track) => {
        try { return new URL(String((track && track.audioUrl) || ''), baseUrl).searchParams.get('provider') || ''; } catch { return ''; }
      };
      let skipTimer = null;
      let failStreak = 0;
      let failedSeq = -1; // 这次加载（loadSeq）已经报过失败：元素的 error 事件和 play() 的拒绝说的是同一件事
      let rescanBusy = false;
      const clearSkipTimer = () => { if (skipTimer) { clearTimeout(skipTimer); skipTimer = null; } };
      /* 任何手动动作（播 / 停 / 上下首 / 选歌 / 换队列）都作废这次自动跳，streak 也归零；
       * loadTrack 与失败链里的 skipFailed 只作废挂起的跳、不清 streak——不能把连续失败的计数抹掉。
       * 放出来了（playing 事件）计数也归零：中间隔着一首好歌就不算「连着坏」。 */
      function clearSkip() { clearSkipTimer(); failStreak = 0; }
      /* 分类 → 人话文案（诊断里带机器用的 case，界面只说用户要听的那句） */
      function failText(kase, track, info) {
        if (kase === 'platform') {
          const provider = providerOf(track);
          /* §3.16 第 4 步：主机在 404 里说明了原因（地区没有 / 要 VIP / 要登录）就说那句；没说明（no-audio）用通用的一句 */
          const why = streamWhyText(t, { case: info && info.upstreamCase, platform: provider });
          if (why) return why;
          return fmt(t('audioFailPlatform'), { platform: platformName(t, provider) });
        }
        return t(kase === 'network' ? 'audioFailNetwork'
          : kase === 'unsupported' ? 'audioFailUnsupported'
            : kase === 'blocked' ? 'audioFailBlocked'
              : kase === 'gone' ? 'audioFailGone' : 'audioFailMissing');
      }
      /* 放不出来之后对同一个地址再问一句「这条路到底回没回」：带 Range 的请求只要 1 个字节（与响度探测同一个形状）。
       *  回包给状态码和错误体里的 code / case；600 毫秒没回、网络异常 → status 0。 */
      function probeFailure(url) {
        return new Promise((resolve) => {
          let done = false;
          const finish = (value) => { if (done) return; done = true; clearTimeout(timer); resolve(value); };
          const timer = setTimeout(() => finish({ status: 0 }), 600);
          try {
            fetch(url, { mode: 'cors', credentials: 'omit', cache: 'no-store', headers: { Range: 'bytes=0-1' } })
              .then(async (res) => {
                const status = res.status;
                if (!(status >= 400)) return finish({ status });
                let body = null;
                try { body = await res.json(); } catch { body = null; }
                finish({ status, code: (body && body.code) || null, upstreamCase: (body && body.case) || null });
              }, () => finish({ status: 0 }));
          } catch { finish({ status: 0 }); }
        });
      }
      /* 元素报错：错误码 2 / 3 当场有结论；其余等探测回来再说（期间换了歌就不算了）。 */
      function onElementError(el) {
        if (failedSeq === loadSeq) return;
        failedSeq = loadSeq;
        const mediaCode = el && el.error && typeof el.error.code === 'number' ? el.error.code : null;
        if (mediaCode === 2 || mediaCode === 3) { failPlayback({ mediaCode }); return; }
        const seq = loadSeq;
        const url = (el && (el.currentSrc || el.src)) || '';
        probeFailure(url).then((probe) => { if (seq === loadSeq) failPlayback({ mediaCode, ...probe }); });
      }
      /* play() 的拒绝：被打断不算；自动播放被浏览器拦住 → 停住等用户点（不算放坏、不跳）；其余当元素出错 */
      function onPlayRejected(err) {
        if (err && err.name === 'AbortError') return; // superseded by a newer load
        if (err && err.name === 'NotAllowedError') {
          clearSkipTimer();
          note('playback.blocked', { name: err.name, track: snap().track ? snap().track.id : null });
          set({ playing: false, loading: false, error: t('audioFailBlocked'), errorCase: 'blocked' });
          return;
        }
        onElementError(audio);
      }
      /* 所有「放不出来」的收口：记一条诊断（分类 + 错误码 + HTTP 状态）→ 这一首还下得了的先自动下载
       * （见 canRecoverStream / recoverAfterStreamFailure）→ 否则摆上文案，再按 afterFailure 决定跳不跳。 */
      function failPlayback(info) {
        const track = snap().track;
        const kase = classifyFailure({ mediaCode: info.mediaCode, status: info.status, isStream: isStreamTrack(track) });
        note('playback.failed', {
          case: kase, mediaCode: info.mediaCode || null, httpStatus: typeof info.status === 'number' ? info.status : null,
          code: info.code || null, upstreamCase: info.upstreamCase || null, track: track ? track.id : null,
        });
        failStreak += 1;
        if (canRecoverStream(track)) { recoverAfterStreamFailure(track, kase, info); return; }
        showFailure(kase, info);
      }
      /* 整首优先：取流开播后放不出来 → 这一首还下得了（预热服务认得这条取流、条目带核实记录）→ 先自动下载。
       * 30s 试听不算：它已经是最后的退路（整首下载刚试过没成），再绕回去只会来回打转。 */
      function canRecoverStream(track) {
        return !!track && isStreamTrack(track) && !track.preview
          && !!hooks && typeof hooks.canRecoverStream === 'function' && hooks.canRecoverStream(track) === true;
      }
      async function recoverAfterStreamFailure(track, kase, info) {
        const seq = loadSeq;
        set({ playing: false, error: null, errorCase: null, loading: true }); // 等下载：播放条是「加载中」，不摆报错
        let tr = null;
        try {
          tr = hooks && typeof hooks.recoverStream === 'function' ? await hooks.recoverStream(track) : null;
        } catch {
          tr = null;
        }
        if (seq !== loadSeq) return; // 等的时候已经换了歌：下好了也不抢回来
        if (tr && tr.audioUrl && swapCurrent(tr)) return;
        showFailure(kase, info);
      }
      /* 自动下载好了：队列原样，只把当前这一行换成同一首的下载文件，接着放。 */
      function swapCurrent(tr) {
        const { queue, queueIndex } = snap();
        if (queueIndex < 0 || !queue[queueIndex]) return false;
        const next = queue.slice();
        next[queueIndex] = tr;
        set({ queue: next });
        loadTrack(tr, true);
        syncHost({ trackId: tr.id, queue: queueIds(next) });
        return true;
      }
      function showFailure(kase, info) {
        const action = afterFailure({ autoSkip: snap().autoSkip, streak: failStreak, hasNext: hasNextTrack() });
        set({ playing: false, loading: false, error: failText(kase, snap().track, info), errorCase: kase });
        if (action === 'skip') {
          skipTimer = setTimeout(() => { skipTimer = null; skipFailed(); }, SKIP_DELAY_MS);
        }
      }
      /* 失败后的「跳下一首」：什么模式都换一首（单曲循环也照跳，不然会卡死在同一首上）；
       *  随机模式随机换一首，顺序模式播到队尾只有循环播放才回头。 */
      function skipFailed() {
        const { queue, queueIndex, shuffle, repeat } = snap();
        if (!queue || queueIndex < 0 || queueIndex >= queue.length) return;
        const up = takeUpNext(); /* §3.4：挂着「下一首播放」就先放它 */
        if (up >= 0) {
          set({ queueIndex: up });
          loadTrack(queue[up], true);
          syncHost({ trackId: queue[up].id });
          return;
        }
        let next = queueIndex + 1;
        if (shuffle && queue.length > 1) {
          do { next = Math.floor(Math.random() * queue.length); } while (next === queueIndex);
        } else if (next >= queue.length) {
          if (repeat !== 'all') return;
          next = 0;
        }
        set({ queueIndex: next });
        loadTrack(queue[next], true);
        syncHost({ trackId: queue[next].id });
      }
      /* 「文件不在了」旁边的一键重新扫描：扫完刷新曲库列表；这首歌还在曲库里 → 原地重试，不在了 → 把话说死。 */
      async function rescanAndRetry() {
        const track = snap().track;
        if (!track || rescanBusy || !api || typeof api.rescan !== 'function') return;
        clearSkip();
        rescanBusy = true;
        set({ rescanning: true });
        let data = null;
        try { data = await api.rescan(); } catch { data = null; }
        rescanBusy = false;
        if (hooks && typeof hooks.onRescanned === 'function') { try { hooks.onRescanned(data); } catch { /* 列表刷新失败不影响重试 */ } }
        if (!snap().track || snap().track.id !== track.id) { set({ rescanning: false }); return; } // 扫的时候已经换了歌
        const list = data && Array.isArray(data.tracks) ? data.tracks : null;
        if (!list || list.some((x) => x && x.id === track.id)) { set({ rescanning: false }); loadTrack(track, true); }
        else set({ rescanning: false, error: t('audioFailGone'), errorCase: 'gone' });
      }
      const loudOn = () => snap().loudnessEnabled;
      const eqActive = () => { const e = snap().eq; return !!(e && e.on && !eqIsFlat(e.bands)); };   // §3.10：开着且不平才接滤波器
      const stageActive = () => { const st = snap().stage; return !!st && st !== 'direct'; };
      const graphWanted = () => loudOn() || eqActive() || stageActive();
      const withCorsParam = (url) => url + (url.includes('?') ? '&' : '?') + 'cors=1';
      const isCorsSrc = (url) => /[?&]cors=1(&|$)/.test(url);

      /* 探一次「这条路能不能按 CORS 读」：带 Range 的跨源 fetch 能读到响应 = 预检与 Allow-Origin 都通。
       *  状态码不限（404 也说明头到了）；600 毫秒没回、网络异常都算不通。结果按路由前缀记。 */
      function probeMediaCors(url) {
        const prefix = mediaRoutePrefix(url);
        const known = prefix ? corsMemo.get(prefix) : undefined;
        if (known !== undefined) return Promise.resolve(known);
        if (prefix && probes.has(prefix)) return probes.get(prefix);
        const started = Date.now();
        const p = new Promise((resolve) => {
          let done = false;
          const finish = (ok) => { if (done) return; done = true; clearTimeout(timer); resolve(ok); };
          const timer = setTimeout(() => finish(false), 600);
          try {
            fetch(url, { mode: 'cors', credentials: 'omit', cache: 'no-store', headers: { Range: 'bytes=0-1' } })
              .then(() => finish(true), () => finish(false));
          } catch { finish(false); }
        });
        if (prefix) probes.set(prefix, p);
        const settle = (ok) => {
          if (prefix) { probes.delete(prefix); corsMemo.set(prefix, ok); }
          note('loudness.probe', { ok, ms: Date.now() - started, route: prefix });
        };
        p.then(settle, settle);
        return p;
      }

      /* 加载某地址时该不该带 crossorigin：''（不带）、'anonymous'、或者一个.resolve 成这两者之一的 Promise（要现探）。
       *  响度均衡关着 / 这个页面救不回来 / 本来就同源 / 这条路已知不能带 → 一律 ''，与从前逐字节相同。 */
      function loudCrossOriginFor(url) {
        if (!graphWanted() || loudDead || !AudioCtor || !isCrossOriginUrl(url)) return '';
        const prefix = mediaRoutePrefix(url);
        if (prefix && noCorsFor.has(prefix)) return '';
        const known = prefix ? corsMemo.get(prefix) : undefined;
        if (known === true) return 'anonymous';
        if (known === false) return '';
        return probeMediaCors(url).then((ok) => (ok ? 'anonymous' : ''));
      }

      function loudKeyOf(track, url) {
        try {
          const u = new URL(url);
          if (/\/dsh-music\/stream\/?$/.test(u.pathname)) {
            const provider = u.searchParams.get('provider');
            const id = u.searchParams.get('id');
            if (provider && id) return 'stream:' + provider + ':' + id; // 在线流：同一首歌不管从哪条队列点的
          }
        } catch { /* 地址解析不了：按曲目 id 算 */ }
        return String(track.id);
      }

      /* 增益节点滑到新的补偿值（tau 秒）：先取消排定中的滑动，从当前值出发，不留跳变 */
      function applyTrim(db, tau) {
        if (!actx || !trim) return;
        const now = actx.currentTime;
        const gain = trim.gain;
        try {
          if (typeof gain.cancelAndHoldAtTime === 'function') gain.cancelAndHoldAtTime(now);
          else { gain.cancelScheduledValues(now); gain.setValueAtTime(gain.value, now); }
          gain.setTargetAtTime(dbToGain(db), now, tau);
        } catch { try { gain.value = dbToGain(db); } catch { /* 图已经没了 */ } }
      }

      /* 换到一首歌（或重新接管当前这首）：有记录的按记录先把补偿摆好，再从零开始量这一遍 */
      function beginTrack() {
        live = null;
        silentFor = 0;
        const tr = snap().track;
        if (!tr || !trim || !actx || !audio || !loudOn()) return; // 均衡关着：图还在，但不再按记录补（关掉 = 原样输出）
        const key = loudKeyOf(tr, audio.src || '');
        const known = loudSourceFor(loudRecs.recs[key], tagOf(tr)); // §3.8：整首量过的记录 > 文件标签 > 零碎记录
        const base = known ? loudnessGainDb({ measuredDb: known.l, peakDb: known.p, allowBoost: true }) : 0;
        applyTrim(base, 0.05);
        live = { key, meter: createLoudnessMeter(actx.sampleRate), base, applied: base, savedDb: known ? known.l : null, lastWrite: -1e9 };
        setLoud({ state: 'active', measuredDb: known ? known.l : null, peakDb: known && typeof known.p === 'number' ? known.p : null, gainDb: base, from: known ? known.kind : null });
      }

      /* §4.2 清空插件数据：丢掉内存里的响度表（磁盘上的键由数据服务删）。正在放的那首按「没有记录」重来——之后边放边量
       * 会重新攒这一首；后台正在量的那一遍作废（它的结果不存）。 */
      function forgetLoudness() {
        for (const key of Object.keys(loudRecs.recs)) delete loudRecs.recs[key];
        jobGen += 1;
        jobTried.clear();
        beginTrack();
        setLoud({ saved: 0 });
      }
      function saveRecord(key, reading) {
        loudRecs.recs[key] = mergeLoudnessRecord(loudRecs.recs[key], { l: reading.db, p: reading.peakDb, t: Math.round(reading.gatedSec), at: Date.now() });
        saveLoudness(loudRecs);
        setLoud({ saved: Object.keys(loudRecs.recs).length });
      }

      /* 这一遍量到的存档（量够 10 秒才存）；换曲 / 暂停 / 停止 / 释放时调 */
      function flushLoudness() {
        if (!live || !live.meter) return;
        const reading = live.meter.read();
        if (reading && reading.gatedSec >= 10) saveRecord(live.key, reading);
      }

      /* ── §3.8 后台预量：面板开着、没在放歌的时候，把没标签、没记录的本地歌拉下来解码，整首量一遍存起来——
       *    第一次听就是对的补偿（不然头 8 秒只压不抬）。条件一破（放歌 / 关均衡 / 切到后台 / 收起面板）就停手、这一首不存；
       *    一次只量一首，量完歇 300 毫秒再挑下一首。 ── */
      function tagOf(track) {
        const fact = loudFacts.get(String(track.id));
        return (fact && fact.replayGain) || (track && track.replayGain) || null;
      }
      const pageVisible = () => typeof document === 'undefined' || document.visibilityState !== 'hidden';
      const panelActive = () => !hooks || typeof hooks.panelActive !== 'function' || !!hooks.panelActive();
      const jobCanRun = () => !disposed && loudOn() && !snap().playing && pageVisible() && panelActive();
      function nextCandidate() {
        if (!jobCanRun() || typeof OfflineAudioContext === 'undefined' || typeof fetch !== 'function') return null;
        for (const [id, fact] of loudFacts) {
          const rec = loudRecs.recs[id];
          if (jobTried.has(id) || (rec && rec.w === 1) || fact.replayGain) continue; // 量过的（整首）、有标签的不量；只有零碎记录的也量
          if (!(fact.size > 0) || fact.size > PREMEASURE_MAX_BYTES) continue;
          if (typeof fact.audioUrl !== 'string' || !fact.audioUrl.startsWith('/dsh-music/audio/')) continue; // 只量本地文件
          return { id, fact };
        }
        return null;
      }
      function kickLoudnessJob(delay = 0) {
        if (disposed || jobBusy || jobTimer) return;
        jobTimer = setTimeout(() => { jobTimer = null; runLoudnessJob(); }, delay);
      }
      function saveWholeRecord(key, reading) {
        loudRecs.recs[key] = mergeLoudnessRecord(loudRecs.recs[key], { l: reading.db, p: reading.peakDb, t: Math.round(reading.gatedSec), at: Date.now(), w: 1 });
        saveLoudness(loudRecs);
        setLoud({ saved: Object.keys(loudRecs.recs).length });
      }
      async function runLoudnessJob() {
        const pick = nextCandidate();
        if (!pick) return;
        jobBusy = true;
        const gen = ++jobGen;
        const ok = () => gen === jobGen && jobCanRun();
        let outcome = 'abort';
        try {
          jobTried.add(pick.id);
          const res = await fetch(resolveMediaUrl(pick.fact.audioUrl));
          if (!res.ok) throw new Error('HTTP ' + res.status);
          const len = Number(res.headers && typeof res.headers.get === 'function' ? res.headers.get('content-length') : NaN);
          if (isFinite(len) && len > PREMEASURE_MAX_BYTES) throw new Error('too big: ' + len);
          const bytes = await res.arrayBuffer();
          if (!ok()) throw JOB_ABORT;
          /* 解码：Safari 老版本是回调式，Promise 式与回调式都接住 */
          const Off = OfflineAudioContext;
          const buf = await new Promise((resolve, reject) => {
            const ctxOff = new Off(1, 1, 44100);
            const back = ctxOff.decodeAudioData(bytes, resolve, reject);
            if (back && typeof back.then === 'function') back.then(resolve, reject);
          });
          if (!ok()) throw JOB_ABORT;
          const chans = [];
          for (let c = 0; c < buf.numberOfChannels; c += 1) chans.push(buf.getChannelData(c));
          const off = createOfflineLoudness(buf.sampleRate);
          const step = Math.max(1, Math.round(buf.sampleRate * PREMEASURE_CHUNK_SEC));
          for (let from = 0; from < buf.length; from += step) {
            if (!ok()) throw JOB_ABORT;
            off.add(chans, from, Math.min(from + step, buf.length));
            await new Promise((r) => setTimeout(r, 0)); // 让出主线程
          }
          const reading = off.read();
          if (reading && reading.gatedSec >= PREMEASURE_MIN_SEC) { saveWholeRecord(pick.id, reading); outcome = 'saved'; } else outcome = 'short';
          note('loudness.premeasure', { track: pick.id, ok: true, db: reading && reading.db, sec: reading && reading.gatedSec });
        } catch (err) {
          if (err === JOB_ABORT) { jobTried.delete(pick.id); outcome = 'abort'; } // 没量完不算数，下次空闲再量
          else { outcome = 'failed'; note('loudness.premeasure', { track: pick.id, ok: false, reason: String((err && err.message) || err) }); }
        } finally {
          jobBusy = false;
          if (outcome !== 'abort' && !disposed) kickLoudnessJob(300);
        }
      }
      /* 曲库列表到了：登记每首歌的事实，顺手看有没有能量的 */
      function noteTracks(list) {
        if (!Array.isArray(list)) return;
        loudFacts.clear();
        for (const tr of list) {
          if (!tr || tr.id == null) continue;
          loudFacts.set(String(tr.id), { replayGain: tr.replayGain || null, size: tr.size, duration: tr.duration, audioUrl: tr.audioUrl });
        }
        kickLoudnessJob(300);
      }

      function startMeter() {
        if (timer || !trim || !actx) return;
        since = actx.currentTime;
        stuck = 0;
        silentFor = 0;
        lastPos = -1;
        timer = setInterval(tick, 100);
      }
      function stopMeter() {
        if (timer) { clearInterval(timer); timer = null; }
      }
      let stageBus = null;
      const stageIrs = new Map();
      const stageTexBufs = new Map();
      let freqBuf = null;
      function dropStageBus() {
        const b = stageBus;
        stageBus = null;
        if (!b) return;
        if (b.texSrc) { try { b.texSrc.stop(); } catch { /* ignore */ } }
        for (const n of b.nodes || []) { try { if (n) n.disconnect(); } catch { /* ignore */ } }
      }
      function syncStageTexture() {
        const b = stageBus;
        if (!b || !b.texGain || !actx) return;
        const s = snap();
        const active = s.playing && !s.muted && s.volume > 0 && !disposed;
        const target = active ? stageTextureGain(b.mode, s.volume) : 0;
        try { b.texGain.gain.setTargetAtTime(target, actx.currentTime, 0.14); } catch { /* ignore */ }
      }
      function wireStageFrom(g) {
        dropStageBus();
        if (!g || !actx) return;
        const mode = snap().stage;
        if (!mode || mode === 'direct' || typeof actx.createBiquadFilter !== 'function') {
          g.connect(actx.destination);
          return;
        }
        try {
          const spec = STAGE_SPECS[mode];
          const nodes = [];
          /* 主干频响塑形：同时作用于直达声与湿声；模拟饱和置于主低通之前，确保黑胶 8kHz 高频滚降真实生效 */
          const low = actx.createBiquadFilter(); low.type = 'lowshelf'; low.frequency.value = spec.lowHz; low.gain.value = spec.lowGain;
          const mid = actx.createBiquadFilter(); mid.type = spec.midType; mid.frequency.value = spec.midHz; mid.Q.value = spec.midQ; mid.gain.value = spec.midGain;
          nodes.push(low, mid);
          g.connect(low);
          low.connect(mid);
          let mainOut = mid;
          if (spec.drive > 0 && typeof actx.createWaveShaper === 'function') {
            const shaper = actx.createWaveShaper();
            shaper.curve = buildDriveCurve(spec.drive);
            shaper.oversample = '2x';
            mainOut.connect(shaper); mainOut = shaper; nodes.push(shaper);
          }
          if (spec.mainLpHz > 0) {
            const mlp = actx.createBiquadFilter(); mlp.type = 'lowpass'; mlp.frequency.value = spec.mainLpHz; mlp.Q.value = spec.mainLpQ;
            mainOut.connect(mlp); mainOut = mlp; nodes.push(mlp);
          }
          const dry = actx.createGain(); dry.gain.value = spec.dry;
          mainOut.connect(dry); dry.connect(actx.destination);
          nodes.push(dry);
          if (typeof actx.createConvolver === 'function') {
            let ir = stageIrs.get(mode);
            if (!ir) { ir = buildStageIr(actx, mode); if (ir) stageIrs.set(mode, ir); }
            if (ir) {
              const tone = actx.createBiquadFilter(); tone.type = 'lowpass'; tone.frequency.value = spec.dampHz;
              const conv = actx.createConvolver(); conv.normalize = false; conv.buffer = ir;
              const wet = actx.createGain(); wet.gain.value = spec.wet;
              mainOut.connect(tone); tone.connect(conv); conv.connect(wet); wet.connect(actx.destination);
              nodes.push(tone, conv, wet);
            }
          }
          let texSrc = null, texGain = null;
          if (spec.texture && typeof actx.createBufferSource === 'function') {
            let tb = stageTexBufs.get(spec.texture);
            if (!tb) { tb = buildStageTexture(actx, spec.texture); if (tb) stageTexBufs.set(spec.texture, tb); }
            if (tb) {
              texSrc = actx.createBufferSource(); texSrc.buffer = tb; texSrc.loop = true;
              texGain = actx.createGain(); texGain.gain.value = 0;
              texSrc.connect(texGain); texGain.connect(actx.destination);
              texSrc.start();
              nodes.push(texSrc, texGain);
            }
          }
          stageBus = { mode, nodes, texSrc, texGain };
          syncStageTexture();
        } catch {
          dropStageBus();
          try { g.connect(actx.destination); } catch { /* ignore */ }
        }
      }
      function applyStageChange() {
        if (!trim || !actx) return;
        try { trim.disconnect(); } catch { /* ignore */ }
        wireStageFrom(trim);
      }
      function setStage(mode) {
        const next = STAGE_MODES.includes(mode) ? mode : 'direct';
        if (next === snap().stage) return;
        set({ stage: next });
        writePrefs({ stage: next });
        if (actx && actx.state !== 'running' && typeof actx.resume === 'function') {
          const p = actx.resume();
          if (p && p.then) p.then(() => { if (actx && actx.state === 'running') { if (!source) loudOnPlay(); else if (trim) applyStageChange(); } }, () => {});
        }
        if (trim && actx) {
          applyStageChange();
        } else if (next !== 'direct' && audio && snap().track && !loudDead && AudioCtor) {
          const url = audio.currentSrc || audio.src || '';
          const prefix = mediaRoutePrefix(url);
          const corsBlocked = !!(prefix && (noCorsFor.has(prefix) || corsMemo.get(prefix) === false));
          if (isCrossOriginUrl(url) && audio.crossOrigin !== 'anonymous' && !corsBlocked) {
            loadTrack(snap().track, !audio.paused, { resumeAt: audio.currentTime || 0 });
          } else if (!audio.paused && !source) {
            loudOnPlay();
          }
        }
        if (!graphWanted()) stopMeter();
      }
      function cycleStage() {
        const cur = snap().stage || 'direct';
        const idx = STAGE_MODES.indexOf(cur);
        const next = STAGE_MODES[(idx + 1) % STAGE_MODES.length];
        setStage(next);
        return next;
      }
      /* 零分配实时三频段声学能量采样（供正在播放光学呼吸与谐波丝带按需读取；无界面读取时零开销） */
      function sampleEnergy() {
        if (!analyser || !snap().playing || typeof analyser.getByteFrequencyData !== 'function') return { bass: 0, mid: 0, air: 0, rms: 0 };
        const bins = analyser.frequencyBinCount || 0;
        if (!(bins > 0)) return { bass: 0, mid: 0, air: 0, rms: 0 };
        if (!freqBuf || freqBuf.length !== bins) freqBuf = new Uint8Array(bins);
        try { analyser.getByteFrequencyData(freqBuf); } catch { return { bass: 0, mid: 0, air: 0, rms: 0 }; }
        const sr = (actx && actx.sampleRate) || 44100;
        const hzPerBin = sr / (bins * 2);
        const avgRange = (loHz, hiHz) => {
          const a = Math.max(1, Math.floor(loHz / hzPerBin));
          const b = Math.min(bins - 1, Math.max(a + 1, Math.ceil(hiHz / hzPerBin)));
          let sum = 0;
          for (let i = a; i < b; i += 1) sum += freqBuf[i];
          return Math.min(1, sum / ((b - a) * 255));
        };
        const bass = avgRange(38, 150);
        const mid = avgRange(300, 2400);
        const air = avgRange(4000, 12000);
        return { bass, mid, air, rms: Math.min(1, bass * 0.5 + mid * 0.35 + air * 0.15) };
      }

      function detachGraph() {
        stopMeter();
        dropStageBus();
        source = analyser = trim = wave = eqChain = eqBandsLive = null;
      }

      /* ── §3.9 图跟着元素走：三个小步 ──
       * wireOutputs：从分析器到喇叭这一段——补偿增益（均衡器开着且不平就再串一串滤波器；空间舱开着则经并行湿/干混响总线）。都是能重建的，每次接回时重建。 */
      function wireOutputs() {
        let chain = null;
        let chainErr = null;
        try { chain = eqActive() && eqSupported() ? buildEqChain(snap().eq.bands) : null; } catch (err) { chainErr = err; }
        const g = actx.createGain();
        if (chain) chain.tail.connect(g); else analyser.connect(g);
        wireStageFrom(g);
        if (chain) analyser.connect(chain.head);
        trim = g;
        eqChain = chain;
        wave = new Float32Array(analyser.fftSize);
        if (chainErr) {
          note('loudness.capture-failed', { message: 'eq: ' + String((chainErr && chainErr.message) || chainErr) });
          setEqBypass(true, 'capture-failed');
        }
      }
      /* parkGraph：换手前把当前主元素的图断开（源节点留着——元素还在，只是暂时不出声） */
      function parkGraph() {
        stopMeter();
        const rec = audio ? graphs.get(audio) : null;
        if (rec) { try { rec.source.disconnect(); } catch { /* 本来就没接 */ } }
        if (eqChain) {
          try { analyser.disconnect(eqChain.head); } catch { /* 同上 */ }
          eqChain.filters.forEach((f) => { try { f.disconnect(); } catch (e) { /* 同上 */ } });
          try { eqChain.head.disconnect(); } catch (e) { /* 同上 */ }
        }
        dropStageBus();
        try { if (trim) trim.disconnect(); } catch { /* 同上 */ }
        try { if (analyser) analyser.disconnect(); } catch { /* 同上 */ }
        source = analyser = trim = wave = eqChain = eqBandsLive = null;
      }
      /* adoptGraph：换手时把图带给新的主元素。它以前被接管过（池里回收的）→ 源节点还在，重新接上（不接就是哑的）；
       * 现在不需要图也照样接（增益就是 1）。从没接管过的元素返回 false——按「播放」事件里正常的接管流程走。 */
      function adoptGraph(el) {
        const rec = graphs.get(el);
        if (!rec || loudDead || !actx) return false;
        try {
          analyser = rec.analyser;
          wireOutputs();
          rec.source.connect(analyser);
          source = rec.source;
          if (actx.state !== 'running') { const p = actx.resume && actx.resume(); if (p && p.catch) p.catch(() => {}); }
          if (graphWanted()) { beginTrack(); applyEqChange(); startMeter(); }
          return true;
        } catch (err) {
          note('loudness.capture-failed', { message: 'handover: ' + String((err && err.message) || err) });
          parkGraph();
          return false;
        }
      }

      /* ── §3.9 备用元素：当前这首出声以后，把「放完会接的那一首」提前装进另一个 <audio> ── */
      function tryRecycle(el) {
        try { el.pause(); el.removeAttribute('src'); el.load(); el.volume = 1; } catch { /* 元素已经不认这些了：丢掉就是 */ }
      }
      /* 彻底不要了（窗口不再主事 / 这页救不回图了）：备用、闲着的、池里的全丢 */
      function dropRecycled() {
        deckGen += 1;
        const els = [deck && deck.el, spare, ...pool.splice(0)].filter(Boolean);
        deck = null;
        spare = null;
        for (const el of els) { unbind(el); tryRecycle(el); graphs.delete(el); }
      }
      /* 退役一个元素：监听摘掉、停手、清空；被接管过的把源节点断开（池里不出声，捞回来再接上）。池没满就留着复用 */
      function retire(el) {
        if (!el) return;
        if (fade && fade.el === el) stopFade(false);
        unbind(el);
        tryRecycle(el);
        const rec = graphs.get(el);
        if (rec) { try { rec.source.disconnect(); } catch { /* 本来就没接 */ } }
        if (pool.length < POOL_MAX && !pool.includes(el)) pool.push(el);
        else graphs.delete(el);
      }
      /* 备用元素的监听：只管「装好了没有」和「装失败了」 */
      function bindStandby(el) {
        el.preload = 'auto';
        listen(el, 'loadedmetadata', () => { if (deck && deck.el === el) deck.ready = el.readyState >= 3; });
        listen(el, 'canplay', () => { if (deck && deck.el === el) deck.ready = true; });
        listen(el, 'error', () => { if (deck && deck.el === el) dropDeck('error', true); });
      }
      function ensureSpare() {
        if (spare) return spare;
        const el = pool.pop() || new Audio();
        bindStandby(el);
        spare = el;
        return el;
      }
      /* 把备用元素里装着的丢掉（换一首装 / 不用装了 / 装失败了）；元素留着当下一个备用的壳 */
      function dropDeck(why, bad) {
        const d = deck;
        deck = null;
        deckGen += 1;
        if (!d) return;
        if (bad) deckFailed.add(d.id);
        if (why === 'error') note('playback.standby-dropped', { case: 'error', track: d.id });
        tryRecycle(d.el);
        spare = d.el;
      }
      function scheduleArm() {
        if (armTimer) return;
        armTimer = setTimeout(() => { armTimer = null; armNext(); }, 0);
      }
      /* 备用元素里现在该装哪一首：predictNextIndex 算出来的那一首（只装本地文件）。只在放歌的时候装：
       * 没在放（暂停 / 停了 / 这扇窗口不主事）就把装着的丢掉，不留一个闲着装着歌的元素。
       * 当前这首还在缓冲先等等——它出声（playing）会再叫一次。 */
      function armNext() {
        const s = snap();
        if (disposed || !audio || !s.track || !s.playing || (canElect && !leader)) { dropDeck('idle'); return; }
        const hostIds = hostQueueIds(s.queue, resumeView(s.queue, s.queueIndex));
        const idx = predictNextIndex(s, hostIds, { hostDecides: !!(api && typeof api.playbackNext === 'function') });
        const next = idx >= 0 ? s.queue[idx] : null;
        if (!next || !canPreload(next) || deckFailed.has(next.id)) { dropDeck('not-preloadable'); return; }
        const url = resolveMediaUrl(next.audioUrl);
        if (deck && deck.id === next.id && deck.url === url && deck.gen === deckGen) return;
        if (audio.readyState < 3 || s.loading) return;
        dropDeck('replaced');
        const gen = deckGen;
        const el = ensureSpare();
        const fill = (cross) => {
          if (gen !== deckGen) return;
          el.crossOrigin = cross;
          el.src = cross ? withCorsParam(url) : url;
          el.load();
          deck = { el, id: next.id, track: next, url, cross, ready: el.readyState >= 3, gen };
        };
        const cross = loudCrossOriginFor(url);
        if (cross && typeof cross.then === 'function') cross.then(fill, () => fill(''));
        else fill(cross);
      }
      /* 换手：备用元素成为主元素（监听、音量、图都带给它），旧的那份淡出或直接退役。装着的不是这首 / 还没装好 / 装法不同 → 不换，走正常的加载 */
      function takeDeck(track, url, cross, fadeMs) {
        const d = deck;
        if (!d || d.el === audio || d.id !== track.id || d.url !== url || d.cross !== cross || d.gen !== deckGen || !d.ready) return false;
        deck = null;
        spare = null;
        parkGraph();
        const old = audio;
        unbind(old);
        unbind(d.el);
        audio = d.el;
        bindAudio(audio);
        applyVolume(); /* 新主元素按当前音量出声（淡入的话下一步再按正弦压） */
        note('playback.handover', { track: track.id, fadeMs, recycled: graphs.has(audio) });
        /* 淡入只叠在「旧的那份还在响」的那一小段上：旧元素 已经停了（播完了 / 没赶上）就直接满音量出声 */
        const left = !old || old.paused || !isFinite(old.duration) ? 0 : Math.round((old.duration - old.currentTime) * 1000);
        if (fadeMs > 0 && left > 0) startFade(old, Math.min(fadeMs, Math.max(FADE_STEP_MS, left)));
        else retire(old);
        return true;
      }
      function startFade(old, ms) {
        fade = { el: old, steps: Math.max(1, Math.round(ms / FADE_STEP_MS)), i: 0, timer: null };
        fadeStep();
      }
      function fadeStep() {
        const f = fade;
        if (!f) return;
        f.i += 1;
        applyVolume();
        if (f.i >= f.steps) { stopFade(true); return; }
        f.timer = setTimeout(fadeStep, FADE_STEP_MS);
      }
      function stopFade(retireOld) {
        const f = fade;
        if (!f) return;
        fade = null;
        if (f.timer) clearTimeout(f.timer);
        if (f.el === audio) return; /* 自保：它已经是主元素了 */
        f.el.volume = 0;
        if (retireOld) retire(f.el);
        /* 淡到一半就停（暂停 / 换歌 / 关掉衔接）：新主元素得回到自己的音量上，不能停在半路上一直小声 */
        if (audio) applyVolume();
      }

      /* 播放 / 上下文跑起来时调：把当前元素接进 Web Audio（只接一次）。响度均衡、均衡器（开着且不平）谁要用就接。 */
      function loudOnPlay() {
        if (!graphWanted() || loudDead || source || !AudioCtor || !audio || !snap().track) return;
        const el = audio;
        if (isCrossOriginUrl(el.currentSrc || el.src) && el.crossOrigin !== 'anonymous') {
          /* 没按跨源准备：响度均衡管不着；均衡器也只能旁路（照常放） */
          if (loudOn()) setLoud({ state: 'unavailable' });
          if (eqActive()) setEqBypass(true, 'no-cors');
          return;
        }
        try {
          if (!actx) {
            actx = new AudioCtor({ latencyHint: 'playback' });
            actx.onstatechange = () => { if (actx && actx.state === 'running') loudOnPlay(); };
          }
          if (actx.state !== 'running') {
            const p = actx.resume && actx.resume();
            if (p && p.catch) p.catch(() => {});
            if (loudOn() && snap().loudness.state !== 'waiting') setLoud({ state: 'waiting' });
            return;
          }
          /* 先把图里不挨着元素的部分接好，最后才接元素：中途出错也不会把元素变成哑的。
           * 分析器在均衡器之前（响度量表的是原信号），补偿增益在均衡器之后（量到多少补多少）——两张互不干扰。
           * §3.9：这个元素以前被接管过（池里回收的）就复用它的源节点和分析器（一个元素只能接一次），只重建后面一段 */
          const rec = graphs.get(el);
          const an = rec ? rec.analyser : actx.createAnalyser();
          if (!rec) { an.fftSize = 8192; an.smoothingTimeConstant = 0; }
          analyser = an;
          wireOutputs();
          if (rec) rec.source.connect(an);
          else { const src = actx.createMediaElementSource(el); src.connect(an); graphs.set(el, { source: src, analyser: an }); }
          source = graphs.get(el).source;
          beginTrack();
          startMeter();
          setEqBypass(false);
          if (eqActive() && !eqChain) setEqBypass(true, 'unsupported');   /* 内核没有双二阶滤波器：响度照旧，均衡器旁路 */
        } catch (err) {
          note('loudness.capture-failed', { message: String((err && err.message) || err) });
          parkGraph();
          if (loudOn()) setLoud({ state: 'unavailable' });
          if (eqActive()) setEqBypass(true, 'capture-failed');
        }
      }

      /* 每 100 毫秒：取上次之后新到的样本，喂给响度表，按测量调补偿。 */
      function tick() {
        if (!actx || !analyser || !trim || !audio || !graphWanted()) return;
        const el = audio;
        if (!snap().track || el.paused) return;
        const now = actx.currentTime;
        if (actx.state !== 'running') {
          stuck += 0.1;
          if (stuck >= 3) escape('context-lost');
          return;
        }
        stuck = 0;
        const fresh = Math.min(wave.length, Math.max(0, Math.round((now - since) * actx.sampleRate)));
        since = now;
        if (fresh <= 0) return;
        analyser.getFloatTimeDomainData(wave);
        const samples = wave.subarray(wave.length - fresh);
        const vol = el.muted ? 0 : el.volume;
        if (vol <= 0.01) { lastPos = el.currentTime; return; }   // 静音 / 几乎听不见：样本不可信，不量
        const cross = isCrossOriginUrl(el.currentSrc || el.src);
        let zero = true;
        for (let i = 0; i < samples.length; i += 1) { if (samples[i] !== 0) { zero = false; break; } }
        const moving = lastPos >= 0 && el.currentTime > lastPos;
        lastPos = el.currentTime;
        if (!zero) {
          silentFor = 0;
          if (cross) { const prefix = mediaRoutePrefix(el.currentSrc || el.src); if (prefix) heardOn.add(prefix); }
        } else if (moving) {
          silentFor += samples.length / actx.sampleRate;
          /* 只有「跨源 + 这条路从没出过声」才判成被浏览器掐了；同源、或这条路出过声的静音是内容本身 */
          const prefix = cross ? mediaRoutePrefix(el.currentSrc || el.src) : null;
          if (cross && prefix && !heardOn.has(prefix) && silentFor >= 3) { escape('silent'); return; }
        }
        if (!live || !live.meter) return;
        live.meter.add(samples, vol);
        const reading = live.meter.read();
        if (!reading) return;
        const st = snap().loudness;
        if (st.measuredDb === null && reading.gatedSec >= 1) setLoud({ measuredDb: reading.db });
        if (live.savedDb === null) {
          /* 第一次听这首歌：只压不抬，量够 8 秒再温和地降下去 */
          if (reading.gatedSec >= 8) {
            const want = loudnessGainDb({ measuredDb: reading.db, peakDb: reading.peakDb, allowBoost: false });
            if (want < live.applied - 0.5) { live.applied = want; applyTrim(want, 1.5); setLoud({ gainDb: want, measuredDb: reading.db }); }
          }
        } else if (reading.gatedSec >= 20 && Math.abs(reading.db - live.savedDb) > 3) {
          /* 有记录，但现场量出来差太多（换了版本 / 当初只量了一小段）：在原补偿 ±3 dB 内修正 */
          const want = Math.min(live.base + 3, Math.max(live.base - 3, loudnessGainDb({ measuredDb: reading.db, peakDb: reading.peakDb, allowBoost: true })));
          if (Math.abs(want - live.applied) > 0.5) { live.applied = want; applyTrim(want, 3); setLoud({ gainDb: want }); }
        }
        if (reading.gatedSec >= 10 && reading.sec - live.lastWrite >= 5) { live.lastWrite = reading.sec; saveRecord(live.key, reading); }
      }

      /* 换一个新的 <audio>（接管过的元素回不去：只要它还在图里，去掉 crossorigin 放跨源地址就是哑的）：
       * 断图、停掉旧元素并摘掉它的监听；给了地址就装上（去掉响度均衡加的参数）、定位到 resumeAt，要接着放就放。 */
      function swapElement(url, resume, resumeAt) {
        parkGraph();
        const el = audio;
        if (el) {
          unbind(el);
          graphs.delete(el); /* §3.9：这个元素不再回来——它接不了的图留着也没用，别再从池里捞到它 */
          try { el.pause(); } catch { /* ignore */ }
          try { el.removeAttribute('src'); el.load(); } catch { /* ignore */ }
        }
        let next = null;
        try { next = new Audio(); } catch { next = null; }
        audio = next;
        if (!next) return next;
        bindAudio(next);
        next.crossOrigin = '';
        next.preload = 'auto';
        if (!url) return next;
        let src = url;
        try { src = stripCorsParam(src); } catch { /* 就用原地址 */ }
        next.src = src;
        next.load();
        if (resumeAt > 0) {
          const seek = () => { next.removeEventListener('loadedmetadata', seek); try { next.currentTime = resumeAt; } catch { /* 没赶上：从头放 */ } };
          try { next.currentTime = resumeAt; } catch { /* 元数据还没好：等 loadedmetadata */ }
          next.addEventListener('loadedmetadata', seek);
        }
        if (resume) { const p = next.play(); if (p && p.catch) p.catch(() => {}); }
        return next;
      }

      /* 逃生：换一个新的 <audio> 元素从当前进度接着放。 */
      function escape(reason) {
        const el = audio;
        if (!el) return;
        const url = el.currentSrc || el.src;
        const prefix = mediaRoutePrefix(url);
        if (reason === 'context-lost' || !isCrossOriginUrl(url)) loudDead = true;
        else if (prefix) { corsMemo.set(prefix, false); noCorsFor.add(prefix); }
        if (loudDead) dropRecycled(); /* §3.9：救不回来的图会让回收的元素变哑——备用、池里的一律不要了 */
        if (eqActive()) setEqBypass(true, reason, prefix);
        flushLoudness();
        swapElement(url, !el.paused, el.currentTime);
        setLoud({ state: 'unavailable', measuredDb: null, gainDb: 0, peakDb: null, from: null });
        note('loudness.escape', { reason, route: prefix });
      }

      /* 带 crossorigin 加载失败的 error 事件：是响度均衡招的就同一个地址去掉 crossorigin 重载，返回 true（调用方不再当播放出错）。 */
      function revertCors(el) {
        if (el !== audio || el.crossOrigin !== 'anonymous') return false;
        const src = el.currentSrc || el.src;
        if (!isCorsSrc(src)) return false;   // 不是响度均衡加的参数：照常报错
        const prefix = mediaRoutePrefix(src);
        revertGen += 1;
        if (prefix) { corsMemo.set(prefix, false); noCorsFor.add(prefix); }
        note('loudness.reverted', { route: prefix });
        if (eqActive()) setEqBypass(true, 'load-failed', prefix);
        setLoud({ state: 'unavailable', measuredDb: null, gainDb: 0, peakDb: null, from: null });
        set({ loading: true, error: null });
        /* 元素已被接管：去掉 crossorigin 重载照样是哑的，只能换一个干净元素接着放 */
        if (source) { swapElement(src, wantPlay, 0); return true; }
        el.crossOrigin = '';
        let next = src;
        try { next = stripCorsParam(src); } catch { /* 就用原地址 */ }
        el.src = next;
        el.load();
        if (wantPlay) { const p = el.play(); if (p && p.catch) p.catch(() => {}); }
        return true;
      }

      function setLoudness(on) {
        const enabled = !!on;
        if (enabled === snap().loudnessEnabled) return;
        set({ loudnessEnabled: enabled });
        writePrefs({ loudness: enabled });
        if (enabled) kickLoudnessJob(2000);
        if (!enabled) {
          jobGen += 1; /* §3.8：正在后台量的那一遍作废 */
          flushLoudness();
          if (!graphWanted()) stopMeter();
          applyTrim(0, 0.3);   // 图还留着（元素接管后回不去），只是不再补
          setLoud({ state: 'idle', gainDb: 0, from: null });
          applyEqChange();
          return;
        }
        if (!audio || !snap().track) { setLoud({ state: 'idle', from: null }); return; }
        if (source) { beginTrack(); startMeter(); return; }
        const url = audio.currentSrc || audio.src;
        /* 这首正放着，但当初没按跨源准备：原地重载（保留进度），这次带上 crossorigin */
        if (isCrossOriginUrl(url) && audio.crossOrigin !== 'anonymous') loadTrack(snap().track, !audio.paused, { resumeAt: audio.currentTime });
        else if (!audio.paused) loudOnPlay();
        else setLoud({ state: 'idle', from: null });   // 暂停中：按播放时再接管
      }

      /* ── §3.10 均衡器：一串 = 余量增益 + 10 个双二阶滤波器，接在分析器与补偿增益之间。
       *    要接管不了（见 loudOnPlay / escape / revertCors）就旁路：照常放、状态里说一声。 ── */
      const eqSupported = () => !!actx && typeof actx.createBiquadFilter === 'function';
      /* 插进分析器与补偿增益之间：先断开原来那条，两头都接好才算接上；没接上就把直连接回去（宁可不过均衡器，也不能哑） */
      function insertEqChain(chain) {
        try { analyser.disconnect(trim); } catch (err) { return false; }
        try { chain.tail.connect(trim); analyser.connect(chain.head); }
        catch (err) { try { analyser.connect(trim); } catch (e) { /* 接不回去：后面按接管失败处理 */ } return false; }
        return true;
      }
      function buildEqChain(bands) {
        const pre = actx.createGain();   /* 余量：抬了多少先让出多少（接上去之前就定好，不过一瞬间的满增益） */
        pre.gain.value = dbToGain(eqHeadroomDb(bands, actx.sampleRate));
        const filters = EQ_FREQS.map((hz, i) => {
          const f = actx.createBiquadFilter();
          f.type = eqKindOf(i);
          f.frequency.value = hz;
          f.Q.value = EQ_Q;
          f.gain.value = bands[i];
          return f;
        });
        pre.connect(filters[0]);
        for (let i = 0; i < filters.length - 1; i += 1) filters[i].connect(filters[i + 1]);
        eqBandsLive = bands.slice();
        return { filters, head: pre, tail: filters[filters.length - 1] };
      }
      /* 拧曲线：只动变了的那几段（50 ms 滑过去，不出咔哒声），余量跟着重设 */
      function tuneEqChain(chain, bands) {
        if (eqBandsLive && bands.every((db, i) => db === eqBandsLive[i])) return;
        const now = actx.currentTime;
        chain.filters.forEach((f, i) => { if (!eqBandsLive || bands[i] !== eqBandsLive[i]) f.gain.setTargetAtTime(bands[i], now, 0.05); });
        chain.head.gain.setTargetAtTime(dbToGain(eqHeadroomDb(bands, actx.sampleRate)), now, 0.05);
        eqBandsLive = bands.slice();
      }
      /* 把那一串从图里摘掉，分析器重新直连补偿增益（= 从前那张图） */
      function dropEqChain() {
        const chain = eqChain;
        eqChain = null;
        eqBandsLive = null;
        if (!chain || !analyser || !trim) return;
        try { analyser.disconnect(chain.head); } catch { /* 本来就没接 */ }
        try { chain.tail.disconnect(trim); } catch { /* 同上 */ }
        /* 那一串内部的接线也拆掉：不留悬着的节点 */
        chain.filters.forEach((f) => { try { f.disconnect(); } catch (e) { /* 同上 */ } });
        try { chain.head.disconnect(); } catch (e) { /* 同上 */ }
        analyser.connect(trim);
      }
      /* 均衡器的状态变了 / 图刚立起来：按「现在该不该有这一串」接上、调一下或摘掉 */
      function applyEqChange() {
        if (eqBypassed && !eqActive()) setEqBypass(false);
        if (!analyser || !trim || !actx) return;
        const active = eqActive();
        if (!active) { if (eqChain) dropEqChain(); return; }
        if (!eqSupported()) { setEqBypass(true, 'unsupported'); return; }
        if (!eqChain) {
          try {
            const chain = buildEqChain(snap().eq.bands);
            if (insertEqChain(chain)) { eqChain = chain; setEqBypass(false); }
            else { dropEqChain(); setEqBypass(true, 'capture-failed'); }
          } catch (err) {
            note('loudness.capture-failed', { message: 'eq: ' + String((err && err.message) || err) });
            dropEqChain();
            setEqBypass(true, 'capture-failed');
          }
        } else tuneEqChain(eqChain, snap().eq.bands);
        if (eqChain && !timer) startMeter();   /* 上下文卡死 / 跨源被掐的看门狗，均衡器自己也要 */
      }
      const eqRoute = () => (audio ? mediaRoutePrefix(audio.currentSrc || audio.src) : null);
      function setEqBypass(on, reason, route) {
        if (eqBypassed === on) return;
        eqBypassed = on;
        set({ eqBypassed: on });
        if (on) note('eq.bypassed', { reason, route: route !== undefined ? route : eqRoute() });
      }
      /* 现在就该有图：立起来（或已在放就立刻接管），已经接管了就按需插那一串 */
      function ensureGraph() {
        if (!eqActive()) return;
        if (!AudioCtor || loudDead) { setEqBypass(true, loudDead ? 'stalled' : 'no-web-audio'); return; }
        if (!audio || !snap().track) return;   /* 还没放歌：放的时候再说 */
        if (source) { applyEqChange(); return; }
        if (!audio.paused) loudOnPlay();
      }
      function commitEq() {
        if (eqActive()) ensureGraph();
        else applyEqChange();
        if (!graphWanted()) stopMeter();
      }
      function setEqOn(on) {
        const next = !!on;
        if (next === snap().eq.on) return;
        set({ eq: { on: next, bands: snap().eq.bands, preset: snap().eq.preset } });
        writePrefs({ eq: { on: next, bands: snap().eq.bands } });
        commitEq();
      }
      function setEqBands(bands) {
        const next = eqNormalizeBands(bands);
        const on = snap().eq.on;
        set({ eq: { on, bands: next, preset: eqPresetFor(next) } });
        writePrefs({ eq: { on, bands: next } });
        commitEq();
      }
      function setEqPreset(id) {
        if (!EQ_PRESETS[id]) return;
        setEqBands(EQ_PRESETS[id]);
      }

      let awaitingSrc = false; // 正在异步解析整首 / 探测跨源：旧音频已静音清空，拦截残留事件
      let suppressPause = false; // 切歌内部先 pause 旧音频：不把这次内部停顿当成用户暂停（不改 wantPlay / 不报旧进度）
      function silentPause(el) {
        if (!el || el.paused) return;
        suppressPause = true;
        el.pause();
        const atSeq = loadSeq;
        setTimeout(() => { if (loadSeq === atSeq) suppressPause = false; }, 0);
      }
      function haltAudio() {
        flushLoudness();
        clearSkipTimer();
        if (fade) stopFade(true);
        stopProgress();
        if (!audio) return;
        awaitingSrc = true;
        silentPause(audio);
        if (audio.src) {
          audio.removeAttribute('src');
          audio.load();
        }
      }

      function loadTrack(track, autoplay, opts) {
        if (!audio) return;
        /* 三十四期 在线歌整首替换：带平台取流地址、还没确认过整首的歌，先让主机确认 / 换源再装。
         * 查完（或查不到）再走正常加载，最多多等一次本地请求；查的时候已经切歌了（seq 变了）就作废。
         * 已经确认过的（streamFirst 走过的、换回来的那份）fullChecked 为 true，直接装。 */
        if (track && track.onlineSource && !track.fullChecked && hooks && typeof hooks.resolveFullTrack === 'function') {
          const seq = ++loadSeq;
          wantPlay = !!autoplay;
          /* 点了就立刻停掉上一首并清掉旧音频源：问主机整首 / 跨平台找歌可能耗时数秒，
           * 不能让上一首继续播放、也不能让旧歌的 timeupdate / ended 干扰新歌 */
          haltAudio();
          set({ track, playing: false, error: null, errorCase: null, loading: true, position: 0, duration: track.duration || 0, resumable: false });
          hooks.resolveFullTrack(track).then((tr) => {
            if (seq !== loadSeq) return;
            const nextTr = tr && tr.audioUrl ? tr : track;
            if (nextTr !== track) {
              const s = snap();
              if (s.queueIndex >= 0 && s.queue[s.queueIndex] === track) {
                const q = s.queue.slice();
                q[s.queueIndex] = nextTr;
                set({ queue: q });
              }
            }
            loadTrack(nextTr, wantPlay, opts);
          }, () => { if (seq === loadSeq) loadTrack(track, wantPlay, opts); });
          return;
        }
        deckFailed.delete(track.id); /* §3.9：预装时的失败不算数，轮到它当主角时走正常流程 */
        jobGen += 1; /* §3.8：要放歌了，后台量着的那一遍作废（结果不存，那首下次空闲再量） */
        flushLoudness();
        clearSkipTimer(); /* 只作废挂起的自动跳；streak 由 clearSkip 管（advance 链里不能抹掉） */
        if (fade) stopFade(true); /* §3.9：上一份还在淡出、这次不叠了（手点的歌立刻出声）→ 旧元素直接退场 */
        const seq = ++loadSeq;
        set({ track, error: null, errorCase: null, loading: true, position: 0, duration: track.duration || 0, resumable: false });
        artwork = [];
        const url = resolveMediaUrl(track.audioUrl);
        /* §3.9 曲间衔接：只有自动接播带 fadeMs（毫秒）——下一首正好装在备用元素里就叠着旧的那份淡入；手点的歌不叠 */
        const fadeMs = autoplay && opts && Number(opts.fadeMs) > 0 ? Math.round(Number(opts.fadeMs)) : 0;
        const start = (cross) => {
          if (seq !== loadSeq || !audio) return;
          awaitingSrc = false;
          if (takeDeck(track, url, cross, fadeMs)) {
            /* §3.9 换手：下一首早就装好了，直接出声——没有加载，也就没有那一下空当 */
            suppressPause = false;
            publishCard();
            set({ loading: false });
            wantPlay = !!autoplay;
            beginTrack();
            if (autoplay) {
              const p = audio.play();
              if (p && p.catch) p.catch((err) => { if (seq !== loadSeq) return; onPlayRejected(err); });
            }
            return true;
          }
          if (deck) dropDeck(deck.id === track.id ? 'not-ready' : 'replaced');
          /* 元素已被接管时，去掉 crossorigin 放跨源地址会被浏览器掐成哑的（均衡关掉了 / 这条路探不通 / 退回过，都会这样加载）：
           * 先换一个没接管的干净元素——这首歌不均衡，照常出声 */
          if (source && cross !== 'anonymous' && isCrossOriginUrl(url)) {
            swapElement(null);
            setLoud({ state: loudOn() ? 'unavailable' : 'idle', measuredDb: null, gainDb: 0, peakDb: null });
            if (eqActive()) setEqBypass(true, 'no-cors', mediaRoutePrefix(url));
            if (!audio) return;
          }
          const el = audio;
          const gen = revertGen;
          /* 换新地址前先把旧歌停声：在线流首字节返回前不再残留上一首的声音 */
          if (!el.paused) silentPause(el);
          el.crossOrigin = cross;
          el.src = cross ? withCorsParam(url) : url;
          el.load();
          publishCard();
          if (opts && opts.resumeAt > 0) {
            const at = opts.resumeAt;
            const seek = () => { el.removeEventListener('loadedmetadata', seek); try { el.currentTime = at; } catch { /* 没赶上：从头放 */ } };
            try { el.currentTime = at; } catch { /* 元数据还没好：等 loadedmetadata */ }
            el.addEventListener('loadedmetadata', seek);
          }
          if (track.coverUrl && mediaSession()) {
            coverArt(track.coverUrl).then((art) => {
              if (snap().track && snap().track.id === track.id) { artwork = art; publishCard(); }
            });
          }
          wantPlay = !!autoplay;
          beginTrack();
          if (autoplay) {
            const p = el.play();
            if (p && p.catch) p.catch((err) => {
              if (seq !== loadSeq || gen !== revertGen) return; // 已被更新的加载顶掉 / 已因跨源失败退回重载
              onPlayRejected(err);
            });
          }
        };
        const cross = loudCrossOriginFor(url);
        if (cross && typeof cross.then === 'function') {
          /* 要现探：先停掉上一首（别让它多响一拍），探完再装 */
          wantPlay = !!autoplay;
          haltAudio();
          set({ playing: false });
          cross.then((c) => { if (seq === loadSeq) start(c); }, () => { if (seq === loadSeq) start(''); });
        } else {
          start(cross);
        }
      }

      /* §3.16 平台试听片段截止秒：clipStartMs 已知（网易云 freeTrialInfo 带 startMs）→
       * clipStartMs/1000 + 30s；否则整段就是 30s 试听。 */
      const PREVIEW_MS = 30;
      const previewEnd = (tr) => (tr.clipStartMs != null ? tr.clipStartMs / 1000 + PREVIEW_MS : PREVIEW_MS);

      function hostMode() {
        const s = snap();
        return s.shuffle ? 'shuffle' : s.repeat === 'one' ? 'single' : 'sequential';
      }

      /* light = 位置心跳：只报状态和位置，不带队列（队列没变，那一份又大） */
      function syncHost(extra, opts, light) {
        if (!api || !api.playback) return;
        const s = snap();
        const view = light ? null : resumeView(s.queue, s.queueIndex);

        const merged = {
          mode: hostMode(),
          trackId: s.track ? s.track.id : null,
          /* §3.2：模式记全（顺序循环 = repeat 'all'，只靠 mode 三态说不清）、队列整份与当前下标——重开之后据此摆回去 */
          repeat: s.repeat,
          ...(view ? {
            queue: hostQueueIds(s.queue, view),
            queueFull: view.queueFull,
            queueIndex: view.queueIndex,
          } : {}),
          ...extra,
        };
        /* 当前这首不是库里的（在线 / 试听）→ 报 null：主机只认曲库 id，带上去整份上报都会被退回；
         * nowMeta 仅在主机内存保留，让 music_context 感知未入库在线曲与专注/声场态 */
        const nowMeta = s.track
          ? {
              id: s.track.id || null,
              title: s.track.title || '',
              artist: s.track.artist || '',
              album: s.track.album || '',
              duration: Number(s.track.duration) > 0 ? Number(s.track.duration) : null,
              coverUrl: s.track.coverUrl || null,
              onlineSource: s.track.onlineSource || null,
              focusMode: !!s.focusMode,
              ambience: resolveAmbienceKind(s.ambience, s.weatherScene),
            }
          : null;
        const patch = { ...merged, trackId: merged.trackId && isLibraryId(merged.trackId) ? merged.trackId : null, ...(light ? {} : { nowMeta }) };
        api.playback(patch, opts).catch(() => { /* Host not installed yet — local playback still works */ });
      }

      function playTracks(tracks, startIndex, opts) {
        const list = (tracks || []).filter((tr) => tr && tr.audioUrl);
        if (!list.length) return;
        clearSkip(); /* 新队列 = 手动选歌：作废挂起的自动跳、连续失败计数归零 */
        const autoplay = opts?.autoplay !== false;
        if (autoplay && snap().track) report(snap().track, true);
        /* D1：播放全部必须跟随当前模式——随机态先打乱队列再随机起播，
         * 顺序/单曲态从首曲开始（单曲由 repeat=one 循环当前首）。
         * 十三期修复：点某一首（行 / 队列 / 歌手页）必须从**这一首**开始——随机态只打乱
         * 它后面的队列（这首排第一），绝不随机起播；只有 playAll 显式要 shuffleStart 才随机起播。 */
        const wantShuffle = opts && typeof opts.shuffle === 'boolean' ? opts.shuffle : snap().shuffle;
        const randomStart = !!(opts && opts.shuffleStart);
        let queue = list;
        /* 行点击的 startIndex 指向调用方给的列表（可能含无音频项），过滤后要用同一首重新定位 */
        const picked = tracks ? tracks[startIndex | 0] : null;
        let index = picked ? list.indexOf(picked) : -1;
        if (index < 0) index = Math.min(Math.max(0, startIndex | 0), list.length - 1);
        if (wantShuffle && queue.length > 1) {
          const shuffled = (arr) => {
            const out = [...arr];
            for (let i = out.length - 1; i > 0; i -= 1) {
              const j = Math.floor(Math.random() * (i + 1));
              const tmp = out[i];
              out[i] = out[j];
              out[j] = tmp;
            }
            return out;
          };
          if (randomStart) {
            queue = shuffled(list);
            index = Math.floor(Math.random() * queue.length);
          } else {
            queue = [list[index], ...shuffled(list.filter((_, i) => i !== index))];
            index = 0;
          }
        }
        set({ queue, queueIndex: index, shuffle: wantShuffle, source: (opts && opts.source) || null, upNext: [] });
        if (opts && typeof opts.shuffle === 'boolean') writePrefs({ shuffle: wantShuffle });
        if (!autoplay) {
          audio?.pause();
          set({ playing: false });
        }
        loadTrack(queue[index], autoplay);
        syncHost({ trackId: queue[index].id, queue: queueIds(queue, index) });
      }

      /* Append one ready track without interrupting what plays now (十期②：
       * 整栏逐首缓存，就绪一首追加一首，队列自然续播). */
      function appendTrack(tr) {
        if (!tr || !tr.audioUrl) return;
        const snapNow = snap();
        if (!snapNow.track) { playTracks([tr], 0); return; }
        const queue = [...snapNow.queue, tr];
        set({ queue });
        syncHost({ queue: queueIds(queue) });
      }

      /* §3.4「下一首播放」：挂起的条目记在 upNext 里（按对象认）。只认排在当前歌**后面**的那些——
       * 界面上它们就插在当前歌的下一行，播完这一首就轮到离得最近的那一行（后加的先播）；
       * 手动跳到更后面的歌，挂起的都落到前面去了，就地作废。
       * 顺序 / 随机模式都照插：随机的「下一首」也一定是它，不去问主机的下一首。 */
      function takeUpNext() {
        const { queue, queueIndex, upNext } = snap();
        if (!upNext || !upNext.length) return -1;
        /* 已经落到当前歌前面（含当前这首）的作废：放过的、被手动跳过去的，都不再算数 */
        const ahead = upNext.filter((x) => queue.indexOf(x) > queueIndex);
        if (ahead.length !== upNext.length) set({ upNext: ahead });
        if (!ahead.length) return -1;
        for (let i = queueIndex + 1; i < queue.length; i += 1) {
          if (ahead.includes(queue[i])) {
            const rest = ahead.filter((x) => queue.indexOf(x) > i);
            if (rest.length !== ahead.length) set({ upNext: rest });
            return i;
          }
        }
        return -1;
      }
      /* 报给主机的那份队列 id（§3.9）：库里的全带；没入库的（在线 / 试听）只要整份里有它的行内条目也带——
       * 主机那头「下一首」才点得准（本地歌放完先播紧挨着的在线那首，不再跳过它 / 原地重播） */
      function hostQueueIds(queue, view) {
        const ids = (Array.isArray(queue) ? queue : []).map((tr) => (tr && tr.id) || null).filter(Boolean);
        const full = view && Array.isArray(view.queueFull) ? view.queueFull : null;
        return full ? ids.filter((id) => isLibraryId(id) || full.some((e) => e && e.id === id)) : ids.filter(isLibraryId);
      }
      /* 带队列的上报都从这里拿 id（下标按这次上报的那份算，默认当前下标） */
      const queueIds = (queue, index) => hostQueueIds(queue, resumeView(queue, index === undefined ? snap().queueIndex : index));
      function noticeAdded(track, key) {
        if (hooks && typeof hooks.toast === 'function') hooks.toast(fmt(t(key || 'addedNext'), { title: (track && track.title) || t('untitled') }));
      }
      /* 「加入播放列表末尾」（任意页面的歌都可排到队尾）：没在放的歌就等于直接播它 */
      function queueEnd(track) {
        if (!track || !track.audioUrl) return false;
        appendTrack(track);
        noticeAdded(track, 'addedEnd');
        return true;
      }
      /* 队列外的一首：插到当前歌后面。没在放的歌就等于直接播它 */
      function playNext(track) {
        if (!track || !track.audioUrl) return false;
        const { queue, queueIndex, upNext } = snap();
        if (queueIndex < 0 || !queue.length) { playTracks([track], 0); return true; }
        const item = { ...track }; /* 新对象：和队列里已有的同一首区分得开 */
        const next = queueInsertAfter(queue, queueIndex, item);
        set({ queue: next, upNext: [...(upNext || []), item] });
        syncHost({ queue: queueIds(next) });
        noticeAdded(track);
        return true;
      }
      /* 队列里已有的一行挪到当前歌后面（顺序模式下已经紧挨着的不用挪，随机模式下照样点名它先播） */
      function playQueueNext(index) {
        const { queue, queueIndex } = snap();
        if (index < 0 || index >= queue.length || index === queueIndex) return false;
        const item = queue[index];
        if (index !== queueIndex + 1 && !moveInQueue(index, queueIndex + 1)) return false;
        set({ upNext: [...(snap().upNext || []).filter((x) => x !== item), item] });
        noticeAdded(item);
        return true;
      }
      /* 挪动一行：正在放的歌被挪走也只是下标跟着换，元素不动、不断播 */
      function moveInQueue(from, to) {
        const { queue, queueIndex } = snap();
        if (from < 0 || from >= queue.length) return false;
        const next = queueMove(queue, from, to);
        const at = Math.min(Math.max(to, 0), queue.length - 1); /* 挪完落在第几位 */
        let idx = queueIndex;
        if (from === queueIndex) idx = at;
        else {
          if (from < queueIndex) idx -= 1; /* 前面少了一行 */
          if (at <= idx) idx += 1; /* 又插到了自己前面 */
        }
        set({ queue: next, queueIndex: idx });
        syncHost({ queue: queueIds(next) });
        return true;
      }
      /* 从队列移除：移的正是正在放的这首 = 接着放它后面那首（原来在放就接着放）；
       * 移别的行，正在放的不受影响。整条队列都空了才算停。 */
      function removeFromQueue(index) {
        const { queue, queueIndex, upNext, playing } = snap();
        if (index < 0 || index >= queue.length) return false;
        const gone = queue[index];
        const next = queueRemove(queue, index);
        const restUp = (upNext || []).filter((x) => x !== gone);
        if (!next.length) { stop(); return true; }
        if (index === queueIndex) {
          report(snap().track, true);
          clearSkip();
          const at = Math.min(index, next.length - 1);
          set({ queue: next, queueIndex: at, upNext: restUp });
          loadTrack(next[at], playing);
          syncHost({ trackId: next[at].id, queue: queueIds(next) });
          return true;
        }
        set({ queue: next, queueIndex: index < queueIndex ? queueIndex - 1 : queueIndex, upNext: restUp });
        syncHost({ queue: queueIds(next) });
        return true;
      }

      function jumpTo(index) {
        const { queue } = snap();
        if (index < 0 || index >= queue.length) return;
        report(snap().track, true);
        clearSkip();
        set({ queueIndex: index });
        loadTrack(queue[index], true);
        syncHost({ trackId: queue[index].id });
      }

      /* manual=false 只给自然播完后的自动接播用：那是机器接着放，不算手动选歌，不动连续失败的计数。
       * opts.fadeMs：曲间衔接的毫秒数（§3.9，只有自动接播会带） */
      function playById(id, manual, opts) {
        const { queue } = snap();
        const idx = queue.findIndex((tr) => tr && tr.id === id);
        if (idx < 0) return false;
        if (manual !== false) clearSkip();
        set({ queueIndex: idx });
        loadTrack(queue[idx], true, opts);
        syncHost({ trackId: id });
        return true;
      }

      function advanceLocal(auto, fadeMs) {
        const { queue, queueIndex, shuffle, repeat } = snap();
        if (!queue.length) return;
        if (!auto) clearSkip(); // 手动「下一首」
        if (auto && repeat === 'one') {
          if (audio) { audio.currentTime = 0; startPlaySession(snap().track); const p = audio.play(); if (p && p.catch) p.catch(() => {}); }
          return;
        }
        let next;
        if (shuffle && queue.length > 1) {
          do { next = Math.floor(Math.random() * queue.length); } while (next === queueIndex);
        } else {
          next = queueIndex + 1;
          if (next >= queue.length) {
            if (repeat === 'all' || !auto) next = 0;
            else { set({ playing: false }); syncAmbienceAudio(false); return; }
          }
        }
        set({ queueIndex: next });
        loadTrack(queue[next], true, fadeMs ? { fadeMs } : undefined);
        syncHost({ trackId: queue[next].id });
      }

      /* 自动接播同一首只跑一份：曲末淡入已经接上了（或正在接），这一首随后播完就不再接第二次。
       * 只认「同一首」——上一首那次还挂在路上（主机迟迟不回话）不能拦住下一首自己的接播 */
      function advance(auto, fadeMs) {
        if (!auto) return runAdvance(auto, 0);
        const cur = snap().track;
        const key = cur ? cur.id : '';
        if (advancing && advancing.key === key) return advancing.run;
        const run = { key, run: null };
        run.run = runAdvance(auto, fadeMs);
        advancing = run;
        const done = () => { if (advancing === run) advancing = null; };
        run.run.then(done, done);
        return run.run;
      }
      async function runAdvance(auto, fadeMs) {
        const opts = fadeMs ? { fadeMs } : undefined;
        const cur = snap().track;
        if (cur) report(cur, !auto);
        /* §3.3「播完这首停」：这一首放完就停，不往下走（一次性；听歌记录照常报了） */
        if (auto && snap().sleepAfter) { wantPlay = false; clearSleep(); set({ playing: false }); syncAmbienceAudio(false); return; }
        if (auto) {
          /* §3.4 挂着「下一首播放」：先放它（顺序 / 随机都照插，不去问主机的下一首） */
          const up = takeUpNext();
          if (up >= 0) {
            const tr = snap().queue[up];
            set({ queueIndex: up });
            loadTrack(tr, true, opts);
            syncHost({ trackId: tr.id });
            return;
          }
        }
        if (auto && cur && isLibraryId(cur.id) && api && api.playbackNext) {
          try {
            /* §3.9 快路：下一首已经装在备用元素里，而且和按队列顺序算出来的是同一首 → 不等主机回话（免得加载那一下漏出去） */
            const s = snap();
            const guess = predictNextIndex(s, hostQueueIds(s.queue, resumeView(s.queue, s.queueIndex)), { hostDecides: false });
            if (deck && deck.ready && deck.gen === deckGen && guess >= 0 && s.queue[guess] && deck.id === s.queue[guess].id) {
              const id = deck.id;
              set({ queueIndex: guess });
              loadTrack(s.queue[guess], true, opts);
              syncHost({ trackId: id });
              return;
            }
            const data = await api.playbackNext(cur.id);
            if (!data || !data.trackId) { set({ playing: false }); syncAmbienceAudio(false); return; }
            if (data.reason === 'replay' || data.trackId === cur.id) {
              if (audio) { audio.currentTime = 0; startPlaySession(snap().track); const p = audio.play(); if (p && p.catch) p.catch(() => {}); }
              return;
            }
            if (playById(data.trackId, false, opts)) return;
          } catch { /* Host unavailable — local decision below */ }
        }
        advanceLocal(auto, fadeMs);
      }

      function prev() {
        const { queue, queueIndex, shuffle, position } = snap();
        if (!queue.length) return;
        clearSkip();
        if (position > 3 && audio) {
          audio.currentTime = 0; set({ position: 0 });
          if (!playSession || playSession.ended || playSession.trackId !== snap().track.id) startPlaySession(snap().track);
          return;
        }
        report(snap().track, true);
        let index;
        if (shuffle && queue.length > 1) {
          do { index = Math.floor(Math.random() * queue.length); } while (index === queueIndex);
        } else {
          index = queueIndex - 1;
          if (index < 0) index = queue.length - 1;
        }
        set({ queueIndex: index });
        loadTrack(queue[index], true);
      }

      function pause() {
        clearSkip();
        if (fade) stopFade(true);
        if (awaitingSrc) { wantPlay = false; set({ playing: false }); return; }
        suppressPause = false;
        if (audio && !audio.paused) audio.pause();
      }

      function toggle() {
        if (!audio || !snap().track) return;
        clearSkip();
        if (awaitingSrc) { wantPlay = !wantPlay; return; }
        if (snap().playing) { suppressPause = false; audio.pause(); }
        /* §3.2 重开之后摆回来的那一首：元素里还没有东西，按播放 = 从上次的位置接着装 */
        else if (snap().resumable) { const cur = snap(); loadTrack(cur.track, true, { resumeAt: cur.position }); }
        /* 上一次加载已经放坏了：再按播放 = 重新装一遍（不然 play() 立刻再拒绝一次，结论被去重吞掉） */
        else if (failedSeq === loadSeq) loadTrack(snap().track, true);
        else {
          const p = audio.play();
          if (p && p.catch) p.catch(onPlayRejected);
        }
      }

      function seek(seconds) {
        if (!audio || !snap().track) return;
        const dur = snap().duration;
        const target = Math.min(Math.max(0, seconds), dur > 0 ? dur : seconds);
        try { audio.currentTime = target; } catch { /* not seekable yet */ }
        set({ position: target, seekVersion: snap().seekVersion + 1 });
      }

      /* ================================================================
       * §3.6 说话 / 朗读时压低音量（思路来自 dsh-music-panel 的 audio-focus，代码自写）。
       * 两层各管各的：本窗口这一层（window.__dshMusicAudioFocus.begin / end——别的插件在同一个页面里调）
       * 和主机那一层（别的插件走 HTTP → 主机登记簿 → 经点歌队列广播给每一扇窗口）。生效倍率取两层里更低的那个，
       * 乘在元素音量上（audio.volume = 用户音量 × 倍率）：响度均衡是在音频图里另加增益，两者相乘、互不覆盖
       * （量响度时按元素音量归一，压着也照量）。按下按这一份的 fadeMs 渐变（30 毫秒一步）；每一份带有效期，
       * 到点自动回来——调用方忘了 end 也不会一直压着。 */
      const DUCK_STEP_MS = 30;
      const DUCK_LOCAL_TTL_MS = 60000;
      const DUCK_LOCAL_LEVEL = 0.3;
      const DUCK_LOCAL_FADE_MS = 300;
      const localDucks = new Map(); // reason → { level, fadeMs, expiresAt }（本窗口这一层）
      let hostDuck = { active: false, level: 1, fadeMs: 0, reasons: [] }; // 主机那一层
      let duckMul = 1; // 现在真的乘在元素上的倍率
      let duckTimer = null; // 渐变的一步，或本窗口那一层的到期
      const duckReason = (value) => {
        const key = typeof value === 'string' ? value.trim().toLowerCase() : '';
        return /^[a-z0-9:_-]{1,64}$/.test(key) ? key : '';
      };
      const duckNum = (value) => (value === undefined || value === null || value === '' || !Number.isFinite(Number(value)) ? null : Number(value));
      function pruneLocal() {
        const at = Date.now();
        let fade = 0;
        for (const [reason, entry] of localDucks) {
          if (entry.expiresAt <= at) { localDucks.delete(reason); if (entry.fadeMs > fade) fade = entry.fadeMs; }
        }
        return fade;
      }
      /* 现在该压到多少：两层里更低的那个 */
      function duckTarget() {
        let level = 1;
        let fadeMs = 0;
        for (const entry of localDucks.values()) if (entry.expiresAt > Date.now() && entry.level < level) { level = entry.level; fadeMs = entry.fadeMs; }
        if (hostDuck.active && hostDuck.level < level) { level = hostDuck.level; fadeMs = hostDuck.fadeMs; }
        return { level, fadeMs };
      }
      const duckState = () => {
        const target = duckTarget();
        return {
          active: target.level < 1, level: target.level, fadeMs: target.fadeMs,
          reasons: [...localDucks.keys(), ...(hostDuck.active ? hostDuck.reasons : [])],
          mul: Math.round(duckMul * 1000) / 1000, // 现在真的乘着的倍率（渐变途中和 level 不一样）
        };
      };
      /* 元素上的音量 = 音量 × 压低倍率；§3.9 曲间淡入淡出途中，新主元素按正弦淡入、旧的那份按余弦淡出（两条平方和恒为 1） */
      function applyVolume() {
        const base = snap().volume * duckMul;
        const cur = audio;
        const f = fade;
        if (!cur) return;
        if (!f || f.el === cur) { cur.volume = base; return; }
        const k = Math.min(1, Math.max(0, (f.i + 0.5) / f.steps));
        cur.volume = base * Math.sin((k * Math.PI) / 2);
        f.el.volume = base * Math.cos((k * Math.PI) / 2);
      }
      /* 往目标倍率渐变：压下去按目标那一份的 fadeMs，松开按刚走掉的那一份的 fadeMs（releaseMs） */
      function duckApply(releaseMs) {
        if (duckTimer) { clearTimeout(duckTimer); duckTimer = null; }
        const from = duckMul;
        const to = duckTarget();
        set({ duck: duckState() });
        if (from === to.level) { armDuck(); return; }
        const ms = to.level < from ? to.fadeMs || 0 : releaseMs || 0;
        const steps = Math.max(1, Math.round(ms / DUCK_STEP_MS));
        let i = 0;
        const step = () => {
          i += 1;
          duckMul = i >= steps ? to.level : from + (to.level - from) * (i / steps);
          applyVolume();
          set({ duck: duckState() }); // 界面上「现在压着多少」跟着渐变走
          if (i < steps) duckTimer = setTimeout(step, DUCK_STEP_MS);
          else { duckTimer = null; armDuck(); }
        };
        duckTimer = setTimeout(step, steps > 1 ? DUCK_STEP_MS : 0);
      }
      /* 盯着本窗口那一层最早到期的一份：到点清掉、淡回来 */
      function armDuck() {
        if (duckTimer) { clearTimeout(duckTimer); duckTimer = null; }
        let first = 0;
        for (const entry of localDucks.values()) if (Number.isFinite(entry.expiresAt) && (!first || entry.expiresAt < first)) first = entry.expiresAt;
        if (!first) return;
        duckTimer = setTimeout(() => { duckTimer = null; duckApply(pruneLocal()); }, Math.max(0, first - Date.now()));
      }
      /* 本窗口这一层：{ reason, level?, fadeMs?, ttlMs? }；同一个理由重复调 = 续期 + 换参数 */
      function beginDuck(reason, opts) {
        const key = duckReason(reason);
        if (!key) return duckState();
        const o = opts && typeof opts === 'object' ? opts : {};
        pruneLocal();
        const level = duckNum(o.level);
        const fade = duckNum(o.fadeMs);
        const ttl = duckNum(o.ttlMs);
        localDucks.set(key, {
          level: level === null ? DUCK_LOCAL_LEVEL : Math.min(1, Math.max(0, level)),
          fadeMs: fade === null ? DUCK_LOCAL_FADE_MS : Math.min(5000, Math.max(0, Math.round(fade))),
          expiresAt: ttl !== null && ttl <= 0 ? Infinity : Date.now() + (ttl === null ? DUCK_LOCAL_TTL_MS : Math.min(300000, ttl)),
        });
        duckApply(0);
        return duckState();
      }
      function endDuck(reason) {
        const key = duckReason(reason);
        const gone = localDucks.get(key);
        if (!gone) return duckState();
        localDucks.delete(key);
        duckApply(gone.fadeMs);
        return duckState();
      }
      /* 主机那一层（经点歌队列广播来的状态）：压着 / 松开、压到多少变了才动 */
      function setHostDuck(next) {
        const clean = {
          active: !!(next && next.active),
          level: next && Number.isFinite(Number(next.level)) ? Math.min(1, Math.max(0, Number(next.level))) : 1,
          fadeMs: next && Number.isFinite(Number(next.fadeMs)) ? Math.min(5000, Math.max(0, Number(next.fadeMs))) : 0,
          reasons: next && Array.isArray(next.reasons) ? next.reasons.filter((r) => typeof r === 'string').slice(0, 32) : [],
        };
        const was = hostDuck;
        hostDuck = clean;
        if (was.active !== clean.active || (clean.active && was.level !== clean.level)) duckApply(was.fadeMs || 0);
        else set({ duck: duckState() });
        return duckState();
      }

      function setVolume(v) {
        const volume = Math.min(1, Math.max(0, v));
        if (audio && volume > 0 && audio.muted) { audio.muted = false; set({ muted: false }); }
        set({ volume });
        applyVolume();
        writePrefs({ volume });
        syncAmbienceAudio();
      }

      function toggleMute() {
        const muted = !snap().muted;
        if (audio) audio.muted = muted;
        set({ muted });
        writePrefs({ muted });
        syncAmbienceAudio();
      }

      /* ── v0.9.0 程序化天气声场引擎（纯 Web Audio 数学合成，零音频素材体积） ──
       * 播放中音乐响度升高时，环境声自动柔和退让 ~40%；间奏或暂停时温柔浮上来。 */
      let ambCtx = null;
      let ambNodes = null;
      let ambKind = 'off';
      function stopAmbienceAudio() {
        if (!ambNodes) return;
        try { ambNodes.src.stop(); } catch { /* ignore */ }
        try { ambNodes.src.disconnect(); ambNodes.f1.disconnect(); ambNodes.f2.disconnect(); ambNodes.gain.disconnect(); } catch { /* ignore */ }
        ambNodes = null;
        ambKind = 'off';
      }
      function ensureAmbienceNodes(kind) {
        if (!AudioCtor || disposed) return null;
        const ctx = actx || ambCtx || new AudioCtor({ latencyHint: 'playback' });
        if (!actx && !ambCtx) ambCtx = ctx;
        if (ctx.state === 'suspended' && ctx.resume) ctx.resume().catch(() => {});
        if (ambNodes && ambKind === kind && ambNodes.ctx === ctx) return ambNodes;
        stopAmbienceAudio();
        const sr = ctx.sampleRate || 48000;
        const len = sr * 3;
        const buf = ctx.createBuffer(1, len, sr);
        const data = buf.getChannelData(0);
        let b0 = 0, b1 = 0, b2 = 0, last = 0;
        for (let i = 0; i < len; i += 1) {
          const w = Math.random() * 2 - 1;
          b0 = 0.99765 * b0 + w * 0.099046;
          b1 = 0.96300 * b1 + w * 0.2965164;
          b2 = 0.57000 * b2 + w * 1.0526913;
          const pink = (b0 + b1 + b2 + w * 0.1848) * 0.16;
          last = (last + 0.025 * w) / 1.025;
          data[i] = kind === 'night' ? last * 1.8 : kind === 'snow' ? pink * 0.72 + last * 0.55 : pink;
        }
        /* 3 秒环尾淡接，消除循环边界咔哒 */
        const seam = Math.min(2048, Math.floor(len / 8));
        for (let i = 0; i < seam; i += 1) {
          const k = i / seam;
          data[i] = data[i] * k + data[len - seam + i] * (1 - k);
        }
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.loop = true;
        const f1 = ctx.createBiquadFilter();
        const f2 = ctx.createBiquadFilter();
        if (kind === 'rain') {
          f1.type = 'bandpass'; f1.frequency.value = 1150; f1.Q.value = 0.55;
          f2.type = 'lowpass'; f2.frequency.value = 3400;
        } else if (kind === 'snow') {
          f1.type = 'bandpass'; f1.frequency.value = 480; f1.Q.value = 0.7;
          f2.type = 'lowpass'; f2.frequency.value = 1350;
        } else {
          f1.type = 'lowpass'; f1.frequency.value = 360;
          f2.type = 'highpass'; f2.frequency.value = 55;
        }
        const gain = ctx.createGain();
        gain.gain.value = 0;
        src.connect(f1); f1.connect(f2); f2.connect(gain); gain.connect(ctx.destination);
        src.start();
        ambKind = kind;
        ambNodes = { ctx, src, f1, f2, gain };
        return ambNodes;
      }
      function syncAmbienceAudio(allowCreate = false) {
        syncStageTexture();
        const s = snap();
        const kind = resolveAmbienceKind(s.ambience, s.weatherScene);
        if (kind === 'off' || s.muted || disposed) {
          if (ambNodes) {
            try { ambNodes.gain.gain.setTargetAtTime(0, ambNodes.ctx.currentTime, 0.15); } catch { /* ignore */ }
            setTimeout(() => { if (resolveAmbienceKind(snap().ambience, snap().weatherScene) === 'off') stopAmbienceAudio(); }, 450);
          }
          return;
        }
        if (!allowCreate && !ambNodes && !s.playing) return;
        let nodes = null;
        try { nodes = ensureAmbienceNodes(kind); } catch { nodes = null; }
        if (!nodes) return;
        const db = s.loudness && Number.isFinite(s.loudness.measuredDb) ? s.loudness.measuredDb : -14;
        const energyDuck = s.playing ? Math.max(0.45, Math.min(0.72, 0.62 - (db + 14) * 0.02)) : 1;
        const base = kind === 'rain' ? 0.048 : kind === 'snow' ? 0.042 : 0.036;
        const focusBoost = s.focusMode ? 1.15 : 1;
        const target = Math.min(0.08, base * s.volume * energyDuck * focusBoost);
        try { nodes.gain.gain.setTargetAtTime(target, nodes.ctx.currentTime, 0.35); } catch { /* ignore */ }
      }
      function setAmbience(mode) {
        const next = AMBIENCE_MODES.includes(mode) ? mode : 'off';
        if (next === snap().ambience) return;
        set({ ambience: next });
        writePrefs({ ambience: next });
        syncAmbienceAudio(true);
        syncHost({}, { keepalive: false }, true);
      }
      function setWeatherScene(scene) {
        const next = typeof scene === 'string' && scene ? scene : null;
        if (next === snap().weatherScene) return;
        set({ weatherScene: next });
        syncAmbienceAudio(false);
      }
      function setFocusMode(on) {
        const next = !!on;
        if (next === snap().focusMode) return;
        set({ focusMode: next });
        writePrefs({ focusMode: next });
        syncAmbienceAudio(next);
        syncHost({}, { keepalive: false }, true);
      }

      /* ================================================================
       * §3.3 睡眠定时器（思路来自 dsh-music-panel 的 sleep-timer，代码自写）：一个倒计时，到点暂停。
       * - 存的是截止时间戳（墙钟），不是「还剩几分钟」：页面重载、面板折起、切到别的面板都不影响——
       *   它挂在 apply() 根上（createPlayer），不放在会卸载的槽位里；重开之后按时间戳对上还剩多久；
       * - sleepAfter 是「播完这首停」的一次性标记，在 advance(true) 里生效（自然放完 / 平台试听到点都算）；
       * - 定时和「播完这首停」二选一：设一个就清另一个。
       * ================================================================ */
      let sleepTimer = null;
      function stopSleepTick() { if (sleepTimer) { clearTimeout(sleepTimer); sleepTimer = null; } }
      function sleepLeftNow() { const at = snap().sleepAt; return at ? Math.max(0, at - Date.now()) : 0; }
      function sleepTick() {
        sleepTimer = null;
        if (!snap().sleepAt) return;
        const left = sleepLeftNow();
        if (left > 0) {
          set({ sleepLeftMs: left });
          sleepTimer = setTimeout(sleepTick, Math.min(1000, left));
          return;
        }
        /* 到点：暂停（曲目和位置都留着，按一下播放键能接着听），定时清掉 */
        pause();
        set({ sleepAt: null, sleepMinutes: 0, sleepLeftMs: 0 });
        writePrefs({ sleepAt: null, sleepMinutes: 0 });
      }
      function armSleep() {
        stopSleepTick();
        if (!snap().sleepAt) { set({ sleepLeftMs: 0 }); return; }
        set({ sleepLeftMs: sleepLeftNow() });
        sleepTimer = setTimeout(sleepTick, 1000);
      }
      function setSleep(minutes) {
        const mins = Number(minutes);
        if (!Number.isFinite(mins) || !(mins > 0)) return false;
        const sleepAt = Date.now() + mins * 60000;
        const sleepMinutes = SLEEP_CHOICES.includes(mins) ? mins : 0;
        set({ sleepAt, sleepMinutes, sleepLeftMs: mins * 60000, sleepAfter: false });
        writePrefs({ sleepAt, sleepMinutes, sleepAfter: false });
        armSleep();
        return true;
      }
      function setSleepAfter(on) {
        if (!on) { clearSleep(); return; }
        stopSleepTick();
        set({ sleepAfter: true, sleepAt: null, sleepMinutes: 0, sleepLeftMs: 0 });
        writePrefs({ sleepAfter: true, sleepAt: null, sleepMinutes: 0 });
      }
      function clearSleep() {
        stopSleepTick();
        set({ sleepAt: null, sleepMinutes: 0, sleepLeftMs: 0, sleepAfter: false });
        writePrefs({ sleepAt: null, sleepMinutes: 0, sleepAfter: false });
      }
      /* 播放栏上的定时按钮：点一下换一档（关 → 15 → 30 → 60 分钟 → 播完这首停 → 关），和播放模式按钮同一套「轮换」 */
      function cycleSleep() {
        const s = snap();
        if (s.sleepAfter) { clearSleep(); return 'off'; }
        const i = s.sleepAt ? SLEEP_CHOICES.indexOf(s.sleepMinutes) : -1;
        const next = i >= 0 ? SLEEP_CHOICES[i + 1] : SLEEP_CHOICES[0];
        if (next) { setSleep(next); return next; }
        setSleepAfter(true);
        return 'after';
      }
      if (snap().sleepAt) armSleep();

      /* ================================================================
       * §3.2 重启续播（思路来自 dsh-music-panel 的 session/persist，代码自写）
       * 位置每 5 秒 + 暂停 / 停 / 关页前报给主机（主机防抖落 playback.json，原子写 + .bak）；窗口一开读回来：
       * 队列、歌名、位置都摆回去，但不出声（浏览器也不许没有手势就播）——播放键变成「继续播放」，按一下从原位置接着放。
       * 已经不在曲库的条目跳过；正在放的那首不在了就不恢复（位置没有意义）。
       * ================================================================ */
      const PROGRESS_MS = 5000;
      let progressTimer = null;
      function reportProgress(status, opts) {
        const cur = snap();
        if (!cur.track || cur.resumable) return; /* 摆回来的还没出声，位置就是存档里那个，不用再报 */
        const at = audio && isFinite(audio.currentTime) ? audio.currentTime : cur.position;
        syncHost({ status, position: Math.max(0, at), duration: cur.duration > 0 ? cur.duration : null }, opts, true);
      }
      function startProgress() {
        if (progressTimer) return;
        progressTimer = setInterval(() => reportProgress(snap().playing ? 'playing' : 'paused'), PROGRESS_MS);
      }
      function stopProgress() {
        if (!progressTimer) return;
        clearInterval(progressTimer);
        progressTimer = null;
      }
      if (typeof window !== 'undefined' && window && typeof window.addEventListener === 'function') {
        /* 关页 / 刷新前报一次（keepalive 的请求不随页面一起被取消）；这个监听不属于某个 <audio>，换元素时不该被摘掉 */
        const onHide = () => {
          reportProgress(snap().playing ? 'playing' : 'paused', { keepalive: true });
          /* 关页 / 刷新时把正在听的那一首补报掉：以前只存进度，这一首会从历史里整条消失 */
          const cur = snap().track;
          if (cur) report(cur, false, { reason: 'closed', keepalive: true, startedOnly: true });
        };
        window.addEventListener('pagehide', onHide);
        cleanups.push(() => window.removeEventListener('pagehide', onHide));
      }
      let resumeTried = false;
      async function restoreSession() {
        if (resumeTried) return false;
        resumeTried = true;
        if (!api || typeof api.playbackState !== 'function') return false;
        const data = await api.playbackState().catch(() => null);
        if (!data || typeof data !== 'object') return false;
        const entries = Array.isArray(data.queueFull) && data.queueFull.length ? data.queueFull : Array.isArray(data.queue) ? data.queue : [];
        if (!entries.length) return false;
        const idOf = (e) => (typeof e === 'string' ? e : (e && e.id));
        let at = Number.isInteger(data.queueIndex) ? data.queueIndex : -1;
        if (!(at >= 0 && at < entries.length)) at = data.trackId ? entries.findIndex((e) => idOf(e) === data.trackId) : -1;
        if (at < 0) return false;
        /* 库里的 id 要等曲库列表到了才对得上（窗口一开首扫可能还没完） */
        const tracks = hooks && typeof hooks.libraryTracks === 'function' ? await hooks.libraryTracks() : null;
        const list = [];
        let index = -1;
        for (let i = 0; i < entries.length; i += 1) {
          const e = entries[i];
          const tr = typeof e === 'string' ? (tracks || []).find((x) => x && x.id === e) || null : resumeTrack(e);
          if (!tr) continue; /* 已经不在曲库的条目跳过 */
          if (i === at) index = list.length;
          list.push(tr);
        }
        if (index < 0) return false; /* 正在放的那首已经不在了 */
        /* 等曲库的这会儿用户已经动手了：以用户为准 */
        if (snap().track || (snap().queue || []).length || loadSeq !== 0) return false;
        const duration = Number(data.duration) > 0 ? Number(data.duration) : (list[index].duration || 0);
        let position = Number(data.position) >= 0 ? Number(data.position) : 0;
        if (duration > 0 && position >= duration - 1) position = 0; /* 存的是「已经放完」的那一拍：从头听 */
        const mode = {};
        if (typeof data.shuffle === 'boolean') mode.shuffle = data.shuffle;
        if (data.repeat === 'off' || data.repeat === 'all' || data.repeat === 'one') mode.repeat = data.repeat;
        set({ queue: list, queueIndex: index, track: list[index], position, duration, playing: false, loading: false, resumable: true, error: null, errorCase: null, ...mode });
        publishCard();
        return true;
      }

      function setMode(mode) {
        const next = mode === 'one'
          ? { shuffle: false, repeat: 'one' }
          : mode === 'shuffle'
            ? { shuffle: true, repeat: 'all' }
            : { shuffle: false, repeat: 'all' };
        set(next);
        writePrefs(next);
        syncHost({ mode: mode === 'one' ? 'single' : mode === 'shuffle' ? 'shuffle' : 'sequential' });
      }

      function cycleMode() {
        const s = snap();
        const cur = s.shuffle ? 'shuffle' : s.repeat === 'one' ? 'one' : 'order';
        setMode(cur === 'order' ? 'shuffle' : cur === 'shuffle' ? 'one' : 'order');
      }

      function stop() {
        /* 清空队列 / 停掉播放时，这一首如果出过声也要进历史（以前直接丢了） */
        const stopping = snap().track;
        if (stopping) report(stopping, true, { reason: 'stopped', startedOnly: true });
        awaitingSrc = false;
        suppressPause = false;
        flushLoudness();
        clearSkip();
        if (fade) stopFade(false);
        dropDeck('stopped'); /* §3.9：停 = 备用元素里装着的也清掉 */
        if (spare) { unbind(spare); spare = null; }
        if (audio) { audio.pause(); audio.removeAttribute('src'); audio.load(); }
        set({ track: null, playing: false, loading: false, position: 0, duration: 0, queue: [], queueIndex: -1, source: null, upNext: [], error: null, errorCase: null, rescanning: false, resumable: false });
        syncStageTexture();
        /* §3.2：停 = 上次的队列和位置一起清掉，重开之后不再摆回来 */
        stopProgress();
        syncHost({ status: 'stopped', position: 0, trackId: null, queue: [], queueFull: [], queueIndex: -1 });
        card = null;
        const ms = mediaSession();
        if (ms) ms.metadata = null; // 只有队列真空了才清卡片
      }

      /* 给一个 <audio> 元素装上全部监听与包装（创建时、逃生换元素后各一次）。 */
      function bindAudio(el) {
        el.preload = 'auto';
        el.volume = snap().volume * duckMul;
        el.muted = snap().muted;
        wrapElement(el);
        listen(el, 'timeupdate', () => {
          if (el !== audio || awaitingSrc) return;
          const patch = { position: audio.currentTime };
          if (isFinite(audio.duration) && audio.duration > 0 && audio.duration !== snap().duration) patch.duration = audio.duration;
          set(patch);
          /* §3.16 平台试听：只给 30s（或平台标了 clipStartMs 的片段）→ 到点自动切下一首 */
          const tr = snap().track;
          if (tr && tr.preview && audio.currentTime >= previewEnd(tr)) advance(true);
          /* §3.9 曲间衔接：曲末还剩几秒、下一首已经装在备用元素里 → 现在就接上，旧的那份淡出、新的淡入 */
          const fadeSec = snap().crossfade;
          if (tr && fadeSec > 0 && !fade && !advancing && deck && deck.ready && deck.id !== tr.id
            && isFinite(audio.duration) && audio.duration > 0 && audio.duration - audio.currentTime <= fadeSec) {
            advance(true, Math.round(fadeSec * 1000));
          }
        });
        for (const name of ['loadedmetadata', 'durationchange']) {
          listen(el, name, () => {
            if (el !== audio || awaitingSrc) return;
            if (isFinite(audio.duration) && audio.duration > 0) set({ duration: audio.duration });
            publishCard();
          });
        }
        listen(el, 'play', () => { if (el !== audio || awaitingSrc) return; suppressPause = false; set({ playing: true, error: null }); loudOnPlay(); syncAmbienceAudio(true); });
        listen(el, 'pause', () => { if (el !== audio || awaitingSrc || suppressPause) return; wantPlay = false; if (fade) stopFade(true); set({ playing: false }); flushLoudness(); stopProgress(); reportProgress('paused'); scheduleArm(); syncAmbienceAudio(false); /* §3.9：暂停了就不留装着歌的备用元素 */ });
        listen(el, 'playing', () => { if (el !== audio || awaitingSrc) return; suppressPause = false; failStreak = 0; startPlaySession(snap().track); set({ playing: true, loading: false, error: null, errorCase: null, soundSeq: (snap().soundSeq || 0) + 1 }); publishCard(); loudOnPlay(); startProgress(); reportProgress('playing'); syncAmbienceAudio(true); }); /* 出声了：上一次的失败结论作废；顺带记下这一段播放的开始时刻 */
        listen(el, 'waiting', () => { if (el !== audio) return; set({ loading: true }); });
        listen(el, 'canplay', () => { if (el !== audio || awaitingSrc) return; set({ loading: false }); });
        listen(el, 'ended', () => { if (el !== audio || awaitingSrc) return; wantPlay = false; flushLoudness(); advance(true); });
        listen(el, 'error', () => {
          if (el !== audio || awaitingSrc) return; // 早已换掉的旧元素 / 切歌清空阶段
          if (!snap().track) return; // stop() clears src; ignore that teardown
          if (revertCors(el)) return; // 响度均衡的跨源加载失败：已退回不带 crossorigin 重载
          onElementError(el);
        });
      }
      if (audio) bindAudio(audio);

      const ms = mediaSession();
      if (ms) {
        const handlers = {
          play: () => toggle(),
          pause: () => pause(),
          previoustrack: () => prev(),
          nexttrack: () => advance(false),
          seekto: (d) => { if (d && typeof d.seekTime === 'number') seek(d.seekTime); },
        };
        for (const [name, fn] of Object.entries(handlers)) {
          try { ms.setActionHandler(name, fn); } catch { /* action unsupported */ }
          cleanups.push(() => { try { ms.setActionHandler(name, null); } catch { /* ignore */ } });
        }
      }

      function dispose() {
        disposed = true;
        jobGen += 1;
        if (jobTimer) { clearTimeout(jobTimer); jobTimer = null; }
        loudFacts.clear();
        jobTried.clear();
        flushLoudness();
        reportProgress(snap().playing ? 'playing' : 'paused', { keepalive: true }); /* §3.2：插件停用 / 重载前的最后一报 */
        stopProgress();
        stopSleepTick();
        stopMeter();
        if (armTimer) { clearTimeout(armTimer); armTimer = null; }
        if (fade && fade.timer) clearTimeout(fade.timer);
        fade = null;
        for (const fn of cleanups.splice(0)) { try { fn(); } catch { /* ignore */ } }
        for (const el of [...elCleanups.keys()]) unbind(el); /* 主元素、备用元素、池里的：监听全摘 */
        if (audio) { audio.pause(); audio.removeAttribute('src'); audio.load(); }
        stopAmbienceAudio();
        if (ambCtx) { try { const p = ambCtx.close(); if (p && p.catch) p.catch(() => {}); } catch { /* ignore */ } ambCtx = null; }
        if (actx) { try { const p = actx.close(); if (p && p.catch) p.catch(() => {}); } catch { /* ignore */ } actx = null; }
        detachGraph();
        if (duckTimer) { clearTimeout(duckTimer); duckTimer = null; }
        localDucks.clear();
      }

      return {
        source: store,
        playTracks,
        appendTrack,
        playNext,
        queueEnd,
        playQueueNext,
        moveInQueue,
        removeFromQueue,
        playAll: (tracks, opts) => playTracks(tracks, 0, { ...(opts || {}), shuffleStart: true }),
        jumpTo,
        pause,
        toggle,
        next: () => advance(false),
        prev,
        seek,
        setVolume,
        toggleMute,
        setMode,
        cycleMode,
        setLoudness,
        forgetLoudness,
        setEqOn,
        setEqBands,
        setEqPreset,
        setFocusMode,
        setAmbience,
        setStage,
        cycleStage,
        sampleEnergy,
        setWeatherScene,
        /* §3.9 曲间衔接：0 = 播完直接接着放；1 / 2 / 3 = 曲末交叉淡入几秒 */
        setCrossfade(sec) {
          const n = FADE_CHOICES.includes(Number(sec)) ? Number(sec) : 0;
          writePrefs({ crossfade: n });
          if (n === snap().crossfade) return;
          set({ crossfade: n });
          if (!n && fade) stopFade(true);
        },
        setAutoSkip(on) {
          const autoSkip = !!on;
          if (autoSkip === snap().autoSkip) return;
          set({ autoSkip });
          writePrefs({ autoSkip });
          if (!autoSkip) clearSkip();
        },
        rescanAndRetry,
        /* §3.2 重启续播（窗口一开由 apply() 调一次） */
        restoreSession,
        /* §3.3 睡眠定时器 */
        setSleep,
        setSleepAfter,
        clearSleep,
        cycleSleep,
        sleepChoices: SLEEP_CHOICES,
        /* §3.6 压低音量 */
        beginDuck,
        endDuck,
        setHostDuck,
        audioFocus: Object.freeze({ begin: beginDuck, end: endDuck, status: duckState }),
        /* §3.1 的规则表与常数（纯函数，给测试钉住） */
        /* §3.8：曲库到了登记事实（常驻宿主订阅曲库时调）；页面可见性 / 面板开关变化时踢一脚 */
        noteTracks,
        kickLoudnessJob,
        rules: Object.freeze({ loudSourceFor, tagToSource, RG_REF_DB, PREMEASURE_MAX_BYTES, kWeightCoefficients, createKWeightFilter, LOUD_K_OFFSET_DB, afterFailure, classifyFailure, hasNextTrack, SKIP_DELAY_MS, wordFill, FINE_CLOCK_MS, MAX_CONSECUTIVE_SKIPS, queueInsertAfter, queueMove, queueRemove, resumeEntry, resumeView, resumeTrack, RESUME_MAX, PROGRESS_MS,
          EQ_FREQS, EQ_MAX_DB, EQ_PRESETS, EQ_CURVE_HZ, eqNormalizeBands, eqIsFlat, eqPresetFor, eqCoefficients, eqResponseDb, eqHeadroomDb,
          FADE_CHOICES, FADE_STEP_MS, canPreload, predictNextIndex, AMBIENCE_MODES, resolveAmbienceKind, STAGE_MODES, STAGE_SPECS, STAGE_TEXTURE_RMS, STAGE_TEXTURE_LEVEL_DB, stageTextureGain, buildStageTexture }),
        stop,
        dispose,
      };
    }

