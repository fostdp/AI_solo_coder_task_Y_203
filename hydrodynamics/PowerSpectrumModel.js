const { SPECTRUM, FLOW } = require('./constants');

class PowerSpectrumModel {
  constructor(options = {}) {
    this.numPoints = options.numPoints || SPECTRUM.DEFAULT_NUM_POINTS;
    this.sampleRate = options.sampleRate || SPECTRUM.DEFAULT_SAMPLE_RATE;
    this.frequencyResolution = options.frequencyResolution || SPECTRUM.FREQUENCY_RESOLUTION;
    this.peakThreshold = options.peakThreshold || SPECTRUM.PEAK_THRESHOLD;
    this.peakHarmonics = options.peakHarmonics || [1, 3, 6];
    this._timeSeriesData = [];
    this._maxTimeSeries = 10000;
  }

  generateSpectrum(meanPower, turbulenceIntensity = 0.1, numBlades = 3, rotationalSpeed = 20) {
    const spectrum = new Array(this.numPoints);
    const frequencies = new Array(this.numPoints);
    const nyquist = this.sampleRate / 2;

    const bladePassingFreq = (rotationalSpeed / 60) * numBlades;
    const rotationalFreq = rotationalSpeed / 60;

    for (let i = 0; i < this.numPoints; i++) {
      const f = (i / this.numPoints) * nyquist;
      frequencies[i] = f;

      let amplitude = this._spectralModel(f, meanPower, turbulenceIntensity, rotationalFreq, bladePassingFreq);

      const noise = (Math.random() - 0.5) * amplitude * 0.3;
      spectrum[i] = Math.max(0, amplitude + noise);
    }

    const totalPower = spectrum.reduce((a, b) => a + b, 0);
    const normalizedSpectrum = spectrum.map(s => s / totalPower);

    const powerVariance = meanPower * meanPower * turbulenceIntensity * turbulenceIntensity * 0.5;
    const powerStd = Math.sqrt(powerVariance);

    const peaks = this._findPeaks(normalizedSpectrum, frequencies);

    const dominantIdx = normalizedSpectrum.slice(1).indexOf(Math.max(...normalizedSpectrum.slice(1))) + 1;
    const dominantFrequency = frequencies[dominantIdx] || 0.001;

    return {
      frequencies,
      spectrum: normalizedSpectrum,
      rawSpectrum: spectrum,
      powerStd,
      dominantFrequency,
      peaks,
      sampleRate: this.sampleRate,
      numPoints: this.numPoints,
      bladePassingFreq,
      rotationalFreq,
      turbulenceIntensity
    };
  }

  _spectralModel(f, meanPower, turbulenceIntensity, rotationalFreq, bladePassingFreq) {
    if (f === 0) {
      return meanPower;
    }

    let amplitude = 0;

    amplitude += meanPower * 0.4 * turbulenceIntensity * Math.exp(-Math.pow((f - rotationalFreq) / 0.05, 2));

    for (let n = 1; n <= 3; n++) {
      const bpf = n * bladePassingFreq;
      amplitude += meanPower * 0.2 * turbulenceIntensity * Math.exp(-Math.pow((f - bpf) / 0.1, 2));
    }

    if (f < 0.1) {
      amplitude += meanPower * 0.3 * (1 / Math.sqrt(f + 0.01));
    } else if (f < 1) {
      amplitude += meanPower * 0.1 * Math.exp(-f * 2);
    } else {
      amplitude += meanPower * 0.02 * Math.exp(-f);
    }

    return amplitude;
  }

  _findPeaks(spectrum, frequencies) {
    const peaks = [];
    const threshold = this.peakThreshold * Math.max(...spectrum.slice(1));

    for (let i = 2; i < spectrum.length - 2; i++) {
      if (spectrum[i] > threshold &&
          spectrum[i] > spectrum[i - 1] &&
          spectrum[i] > spectrum[i + 1] &&
          spectrum[i] > spectrum[i - 2] &&
          spectrum[i] > spectrum[i + 2]) {
        peaks.push({
          frequency: frequencies[i],
          amplitude: spectrum[i],
          index: i
        });
      }
    }

    peaks.sort((a, b) => b.amplitude - a.amplitude);
    return peaks.slice(0, 5);
  }

  addTimeSeriesSample(time, power, thrust, torque) {
    const sample = { time, power, thrust, torque };
    this._timeSeriesData.push(sample);
    if (this._timeSeriesData.length > this._maxTimeSeries) {
      this._timeSeriesData.shift();
    }
    return sample;
  }

  computeFFT(signal) {
    const n = signal.length;
    if (n === 0) return { frequencies: [], spectrum: [] };

    const paddedLength = Math.pow(2, Math.ceil(Math.log2(n)));
    const padded = [...signal, ...new Array(paddedLength - n).fill(0)];

    const result = this._cooleyTukeyFFT(padded);
    const frequencies = [];
    const spectrum = [];
    const nyquist = this.sampleRate / 2;

    for (let i = 0; i < paddedLength / 2; i++) {
      frequencies.push(i * this.sampleRate / paddedLength);
      const magnitude = Math.sqrt(result[i].re * result[i].re + result[i].im * result[i].im);
      spectrum.push(magnitude / (paddedLength / 2));
    }

    return {
      frequencies,
      spectrum,
      n: paddedLength,
      sampleRate: this.sampleRate
    };
  }

  _cooleyTukeyFFT(input) {
    const n = input.length;

    if (n === 1) {
      return [{ re: input[0], im: 0 }];
    }

    const even = [];
    const odd = [];
    for (let i = 0; i < n; i += 2) {
      even.push(input[i]);
      odd.push(input[i + 1]);
    }

    const fftEven = this._cooleyTukeyFFT(even);
    const fftOdd = this._cooleyTukeyFFT(odd);

    const result = new Array(n);
    for (let k = 0; k < n / 2; k++) {
      const angle = -2 * Math.PI * k / n;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const oddRe = fftOdd[k].re * cos - fftOdd[k].im * sin;
      const oddIm = fftOdd[k].re * sin + fftOdd[k].im * cos;

      result[k] = {
        re: fftEven[k].re + oddRe,
        im: fftEven[k].im + oddIm
      };

      result[k + n / 2] = {
        re: fftEven[k].re - oddRe,
        im: fftEven[k].im - oddIm
      };
    }

    return result;
  }

  computeWelchMethod(timeSeries, windowSize = 256, overlap = 0.5) {
    const step = Math.floor(windowSize * (1 - overlap));
    const numSegments = Math.floor((timeSeries.length - windowSize) / step) + 1;

    if (numSegments <= 0) {
      return this.computeFFT(timeSeries);
    }

    const window = this._hannWindow(windowSize);
    let avgSpectrum = null;

    for (let i = 0; i < numSegments; i++) {
      const start = i * step;
      const segment = timeSeries.slice(start, start + windowSize);
      const mean = segment.reduce((a, b) => a + b, 0) / windowSize;
      const centered = segment.map(v => v - mean);
      const windowed = centered.map((v, j) => v * window[j]);

      const fft = this._cooleyTukeyFFT(windowed);
      const spectrum = fft.slice(0, windowSize / 2).map(c => {
        const mag = Math.sqrt(c.re * c.re + c.im * c.im);
        return mag * mag;
      });

      if (!avgSpectrum) {
        avgSpectrum = spectrum;
      } else {
        for (let j = 0; j < spectrum.length; j++) {
          avgSpectrum[j] += spectrum[j];
        }
      }
    }

    avgSpectrum = avgSpectrum.map(v => v / numSegments);
    const total = avgSpectrum.reduce((a, b) => a + b, 0);
    const normalized = avgSpectrum.map(v => v / total);

    const frequencies = [];
    for (let i = 0; i < windowSize / 2; i++) {
      frequencies.push(i * this.sampleRate / windowSize);
    }

    return {
      frequencies,
      spectrum: normalized,
      rawSpectrum: avgSpectrum,
      numSegments,
      windowSize,
      overlap
    };
  }

  _hannWindow(n) {
    const window = [];
    for (let i = 0; i < n; i++) {
      window.push(0.5 * (1 - Math.cos(2 * Math.PI * i / (n - 1))));
    }
    return window;
  }

  getTimeSeriesStatistics() {
    if (this._timeSeriesData.length === 0) return null;

    const powers = this._timeSeriesData.map(s => s.power);
    const thrusts = this._timeSeriesData.map(s => s.thrust);

    return {
      sampleCount: this._timeSeriesData.length,
      timeSpan: this._timeSeriesData[this._timeSeriesData.length - 1].time - this._timeSeriesData[0].time,
      power: {
        mean: this._mean(powers),
        std: this._std(powers),
        min: Math.min(...powers),
        max: Math.max(...powers),
        variance: this._variance(powers),
        skewness: this._skewness(powers),
        kurtosis: this._kurtosis(powers)
      },
      thrust: {
        mean: this._mean(thrusts),
        std: this._std(thrusts),
        min: Math.min(...thrusts),
        max: Math.max(...thrusts)
      }
    };
  }

  _mean(arr) {
    return arr.reduce((a, b) => a + b, 0) / arr.length;
  }

  _variance(arr) {
    const m = this._mean(arr);
    return arr.reduce((s, v) => s + (v - m) ** 2, 0) / arr.length;
  }

  _std(arr) {
    return Math.sqrt(this._variance(arr));
  }

  _skewness(arr) {
    const m = this._mean(arr);
    const s = this._std(arr);
    if (s === 0) return 0;
    return arr.reduce((sum, v) => sum + ((v - m) / s) ** 3, 0) / arr.length;
  }

  _kurtosis(arr) {
    const m = this._mean(arr);
    const s = this._std(arr);
    if (s === 0) return 0;
    return arr.reduce((sum, v) => sum + ((v - m) / s) ** 4, 0) / arr.length - 3;
  }

  serializeForDatabase(spectrumData) {
    return JSON.stringify({
      frequencies: spectrumData.frequencies,
      spectrum: spectrumData.spectrum,
      dominantFrequency: spectrumData.dominantFrequency,
      peaks: spectrumData.peaks,
      sampleRate: spectrumData.sampleRate,
      numPoints: spectrumData.numPoints,
      powerStd: spectrumData.powerStd,
      bladePassingFreq: spectrumData.bladePassingFreq,
      rotationalFreq: spectrumData.rotationalFreq,
      turbulenceIntensity: spectrumData.turbulenceIntensity,
      timestamp: Date.now()
    });
  }

  deserializeFromDatabase(jsonString) {
    try {
      return JSON.parse(jsonString);
    } catch (e) {
      console.error('功率谱反序列化失败:', e);
      return null;
    }
  }

  reset() {
    this._timeSeriesData = [];
  }
}

module.exports = PowerSpectrumModel;
