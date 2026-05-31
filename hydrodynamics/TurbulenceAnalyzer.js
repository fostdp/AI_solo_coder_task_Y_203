const { FLOW, SEA_WATER } = require('./constants');

class TurbulenceAnalyzer {
  constructor(options = {}) {
    this.bufferSize = options.bufferSize || 2048;
    this.sampleRate = options.sampleRate || 10;
    this._velocityBuffer = [];
    this._fluctuationBuffer = [];
    this._timeBuffer = [];
    this._spectralCache = null;
    this._cacheValid = false;
  }

  addSample(time, velocity, meanVelocity) {
    this._velocityBuffer.push(velocity);
    this._fluctuationBuffer.push(velocity - meanVelocity);
    this._timeBuffer.push(time);

    if (this._velocityBuffer.length > this.bufferSize) {
      this._velocityBuffer.shift();
      this._fluctuationBuffer.shift();
      this._timeBuffer.shift();
    }

    this._cacheValid = false;
  }

  getComprehensiveStatistics() {
    const n = this._velocityBuffer.length;
    if (n < 2) return null;

    const mean = this._mean(this._velocityBuffer);
    const variance = this._variance(this._velocityBuffer);
    const stdDev = Math.sqrt(variance);
    const rms = this._rms(this._fluctuationBuffer);
    const skewness = this._skewness(this._velocityBuffer);
    const kurtosis = this._kurtosis(this._velocityBuffer);
    const ti = stdDev / mean;

    const sorted = [...this._velocityBuffer].sort((a, b) => a - b);
    const median = sorted[Math.floor(n / 2)];
    const p95 = sorted[Math.floor(n * 0.95)];
    const p99 = sorted[Math.floor(n * 0.99)];
    const p05 = sorted[Math.floor(n * 0.05)];
    const p01 = sorted[Math.floor(n * 0.01)];

    const max = sorted[n - 1];
    const min = sorted[0];
    const range = max - min;
    const gustFactor = max / mean;
    const turbulenceScale = range / mean;

    const autocorr = this._autocorrelation(this._fluctuationBuffer, Math.min(50, n - 1));
    const integralTimeScale = this._integralTimeScale(autocorr, 1 / this.sampleRate);
    const integralLengthScale = integralTimeScale * mean;

    const spectral = this._computeSpectralStatistics();

    return {
      basic: { sampleCount: n, mean, variance, stdDev, rms, median },
      distribution: { skewness, kurtosis, turbulenceIntensity: ti },
      extremes: { max, min, range, gustFactor, turbulenceScale },
      percentiles: { p01, p05, p50: median, p95, p99 },
      correlation: { autocorrelation: autocorr, integralTimeScale, integralLengthScale },
      spectral
    };
  }

  _computeSpectralStatistics() {
    const n = this._fluctuationBuffer.length;
    if (n < 8) return null;

    const paddedLength = Math.pow(2, Math.ceil(Math.log2(n)));
    const padded = [...this._fluctuationBuffer, ...new Array(paddedLength - n).fill(0)];

    const window = this._hannWindow(paddedLength);
    const windowed = padded.map((v, i) => v * window[i]);

    const fft = this._fft(windowed);
    const halfN = paddedLength / 2;
    const spectrum = [];
    const frequencies = [];
    const windowPower = window.reduce((s, w) => s + w * w, 0) / paddedLength;

    for (let i = 0; i < halfN; i++) {
      const f = i * this.sampleRate / paddedLength;
      frequencies.push(f);
      const mag2 = (fft[i].re * fft[i].re + fft[i].im * fft[i].im) / (paddedLength * windowPower * this.sampleRate);
      spectrum.push(mag2);
    }

    const totalVariance = spectrum.reduce((s, v) => s + v, 0) * (this.sampleRate / paddedLength);

    let dominantFreq = 0;
    let dominantPower = 0;
    for (let i = 1; i < halfN; i++) {
      if (spectrum[i] > dominantPower) {
        dominantPower = spectrum[i];
        dominantFreq = frequencies[i];
      }
    }

    const energyFreq = this._energyWeightedFrequency(frequencies, spectrum);

    const bandwidth = this._spectralBandwidth(frequencies, spectrum, dominantFreq);

    const oneThirdOctave = this._oneThirdOctaveBands(frequencies, spectrum);

    return {
      frequencies,
      psd: spectrum,
      totalVariance,
      dominantFrequency: dominantFreq,
      dominantPower,
      energyFrequency: energyFreq,
      bandwidth,
      oneThirdOctaveBands: oneThirdOctave
    };
  }

  _energyWeightedFrequency(freqs, spectrum) {
    let weightedSum = 0;
    let totalPower = 0;
    for (let i = 1; i < freqs.length; i++) {
      weightedSum += freqs[i] * spectrum[i];
      totalPower += spectrum[i];
    }
    return totalPower > 0 ? weightedSum / totalPower : 0;
  }

  _spectralBandwidth(freqs, spectrum, peakFreq) {
    const peakIdx = freqs.findIndex(f => f >= peakFreq);
    if (peakIdx < 0) return 0;
    const peakPower = spectrum[peakIdx];
    const halfPower = peakPower / 2;

    let lowerIdx = peakIdx;
    while (lowerIdx > 0 && spectrum[lowerIdx] > halfPower) lowerIdx--;
    let upperIdx = peakIdx;
    while (upperIdx < freqs.length - 1 && spectrum[upperIdx] > halfPower) upperIdx++;

    return freqs[upperIdx] - freqs[lowerIdx];
  }

  _oneThirdOctaveBands(frequencies, spectrum) {
    const bands = [];
    const centerFreqs = [0.1, 0.125, 0.16, 0.2, 0.25, 0.315, 0.4, 0.5, 0.63, 0.8, 1.0, 1.25, 1.6, 2.0, 2.5, 3.15, 4.0, 5.0];

    for (const fc of centerFreqs) {
      const fLow = fc / Math.pow(2, 1 / 6);
      const fHigh = fc * Math.pow(2, 1 / 6);
      let bandPower = 0;

      for (let i = 0; i < frequencies.length; i++) {
        if (frequencies[i] >= fLow && frequencies[i] < fHigh) {
          bandPower += spectrum[i];
        }
      }

      bands.push({ centerFreq: fc, power: bandPower, fLow, fHigh });
    }

    return bands;
  }

  generateTurbulenceReport() {
    const stats = this.getComprehensiveStatistics();
    if (!stats) return null;

    const ti = stats.distribution.turbulenceIntensity;
    const gust = stats.extremes.gustFactor;
    const skew = stats.distribution.skewness;
    const kurt = stats.distribution.kurtosis;

    let qualityClass;
    if (ti < 0.05) qualityClass = 'A';
    else if (ti < 0.10) qualityClass = 'B';
    else if (ti < 0.16) qualityClass = 'C';
    else qualityClass = 'D';

    let stabilityClass;
    if (Math.abs(skew) < 0.1 && Math.abs(kurt) < 0.5) stabilityClass = 'neutral';
    else if (skew > 0.3) stabilityClass = 'convective';
    else if (skew < -0.3) stabilityClass = 'stable';
    else stabilityClass = 'transitional';

    const gustRisk = gust > 1.8 ? 'high' : gust > 1.4 ? 'moderate' : 'low';
    const fatigueRisk = ti > 0.15 ? 'high' : ti > 0.08 ? 'moderate' : 'low';

    return {
      qualityClass,
      qualityDescription: { A: '低湍流', B: '中等湍流', C: '较高湍流', D: '高湍流' }[qualityClass],
      stabilityClass,
      stabilityDescription: { neutral: '中性稳定', convective: '对流不稳定', stable: '稳定层结', transitional: '过渡态' }[stabilityClass],
      gustRisk,
      fatigueRisk,
      statistics: stats,
      recommendations: this._generateRecommendations(qualityClass, gustRisk, fatigueRisk, stats)
    };
  }

  _generateRecommendations(qualityClass, gustRisk, fatigueRisk, stats) {
    const recs = [];
    if (qualityClass === 'D') {
      recs.push('湍流强度过高，建议增加叶片疲劳安全系数');
      recs.push('考虑安装导流装置降低来流湍流');
    }
    if (gustRisk === 'high') {
      recs.push('阵风因子偏高，需加强变桨控制系统响应速度');
    }
    if (fatigueRisk === 'high') {
      recs.push('疲劳载荷偏高，建议缩短检修周期');
    }
    if (stats.distribution.kurtosis > 3) {
      recs.push('峭度异常，存在间歇性强脉动，需关注极端载荷');
    }
    if (stats.spectral && stats.spectral.dominantFrequency > 0) {
      const fDom = stats.spectral.dominantFrequency;
      recs.push(`主脉动频率${fDom.toFixed(2)}Hz，需避开叶片固有频率`);
    }
    if (recs.length === 0) {
      recs.push('湍流条件良好，机组可正常运行');
    }
    return recs;
  }

  _autocorrelation(data, maxLag) {
    const n = data.length;
    const variance = this._variance(data);
    if (variance < 1e-12) return new Array(maxLag + 1).fill(0);

    const result = [];
    for (let lag = 0; lag <= maxLag; lag++) {
      let sum = 0;
      const count = n - lag;
      for (let i = 0; i < count; i++) {
        sum += data[i] * data[i + lag];
      }
      result.push(sum / (count * variance));
    }
    return result;
  }

  _integralTimeScale(autocorr, dt) {
    if (autocorr.length < 2) return 0;
    let integral = 0;
    for (let i = 0; i < autocorr.length - 1; i++) {
      integral += (autocorr[i] + autocorr[i + 1]) * dt / 2;
      if (autocorr[i + 1] <= 0) break;
    }
    return integral;
  }

  _fft(input) {
    const n = input.length;
    if (n === 1) return [{ re: input[0], im: 0 }];

    const even = [];
    const odd = [];
    for (let i = 0; i < n; i += 2) {
      even.push(input[i]);
      odd.push(input[i + 1]);
    }

    const fftEven = this._fft(even);
    const fftOdd = this._fft(odd);

    const result = new Array(n);
    for (let k = 0; k < n / 2; k++) {
      const angle = -2 * Math.PI * k / n;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const oddRe = fftOdd[k].re * cos - fftOdd[k].im * sin;
      const oddIm = fftOdd[k].re * sin + fftOdd[k].im * cos;

      result[k] = { re: fftEven[k].re + oddRe, im: fftEven[k].im + oddIm };
      result[k + n / 2] = { re: fftEven[k].re - oddRe, im: fftEven[k].im - oddIm };
    }
    return result;
  }

  _hannWindow(n) {
    const w = [];
    for (let i = 0; i < n; i++) {
      w.push(0.5 * (1 - Math.cos(2 * Math.PI * i / (n - 1))));
    }
    return w;
  }

  _mean(arr) { return arr.reduce((a, b) => a + b, 0) / arr.length; }
  _variance(arr) { const m = this._mean(arr); return arr.reduce((s, v) => s + (v - m) ** 2, 0) / arr.length; }
  _rms(arr) { return Math.sqrt(arr.reduce((s, v) => s + v * v, 0) / arr.length); }
  _skewness(arr) { const m = this._mean(arr); const s = Math.sqrt(this._variance(arr)); return s === 0 ? 0 : arr.reduce((sum, v) => sum + ((v - m) / s) ** 3, 0) / arr.length; }
  _kurtosis(arr) { const m = this._mean(arr); const s = Math.sqrt(this._variance(arr)); return s === 0 ? 0 : arr.reduce((sum, v) => sum + ((v - m) / s) ** 4, 0) / arr.length - 3; }

  reset() {
    this._velocityBuffer = [];
    this._fluctuationBuffer = [];
    this._timeBuffer = [];
    this._cacheValid = false;
  }
}

module.exports = TurbulenceAnalyzer;
