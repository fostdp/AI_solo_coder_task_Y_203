const { FLOW, SEA_WATER, TURBINE } = require('./constants');

let _boxMullerSpare = null;

class TurbulenceModel {
  constructor(options = {}) {
    this.type = options.type || 'von_karman';
    this.seed = options.seed || Date.now();
    this.timeStep = options.timeStep || 0.02;
    this._currentTime = 0;
    this._history = [];
    this._maxHistory = 1000;
  }

  static random() {
    return Math.random();
  }

  static boxMuller(mu = 0, sigma = 1) {
    if (_boxMullerSpare !== null) {
      const spare = _boxMullerSpare;
      _boxMullerSpare = null;
      return mu + spare * sigma;
    }

    let u1, u2;
    do {
      u1 = Math.random();
      u2 = Math.random();
    } while (u1 <= Number.EPSILON);

    const z0 = Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
    const z1 = Math.sqrt(-2.0 * Math.log(u1)) * Math.sin(2.0 * Math.PI * u2);
    _boxMullerSpare = z1;

    return mu + z0 * sigma;
  }

  generateTurbulentVelocity(meanVelocity, turbulenceIntensity, options = {}) {
    const ti = Math.max(FLOW.MIN_TURBULENCE, Math.min(FLOW.MAX_TURBULENCE, turbulenceIntensity));
    const stdDev = meanVelocity * ti;
    const turbulentVelocity = meanVelocity + TurbulenceModel.boxMuller(0, stdDev);

    const minVel = options.minVelocity || 0.1;
    const maxVel = options.maxVelocity || meanVelocity * 3;

    const velocity = Math.max(minVel, Math.min(maxVel, turbulentVelocity));

    const entry = {
      time: this._currentTime,
      mean: meanVelocity,
      instantaneous: velocity,
      fluctuation: velocity - meanVelocity,
      turbulenceIntensity: ti
    };

    this._history.push(entry);
    if (this._history.length > this._maxHistory) {
      this._history.shift();
    }

    this._currentTime += this.timeStep;

    return velocity;
  }

  generateTurbulenceField(meanVelocity, turbulenceIntensity, gridSize = 3) {
    const field = [];
    for (let i = 0; i < gridSize; i++) {
      for (let j = 0; j < gridSize; j++) {
        const velocity = this.generateTurbulentVelocity(meanVelocity, turbulenceIntensity);
        field.push({
          i, j,
          u: velocity,
          v: TurbulenceModel.boxMuller(0, meanVelocity * turbulenceIntensity * 0.3),
          w: TurbulenceModel.boxMuller(0, meanVelocity * turbulenceIntensity * 0.1)
        });
      }
    }
    return field;
  }

  generateTurbulenceTimeSeries(meanVelocity, turbulenceIntensity, duration = 10, sampleRate = 10) {
    const n = Math.floor(duration * sampleRate);
    const dt = 1 / sampleRate;
    const time = [];
    const velocities = [];
    const fluctuations = [];

    const originalTimeStep = this.timeStep;
    this.timeStep = dt;

    for (let i = 0; i < n; i++) {
      const t = i * dt;
      time.push(t);
      const v = this.generateTurbulentVelocity(meanVelocity, turbulenceIntensity);
      velocities.push(v);
      fluctuations.push(v - meanVelocity);
    }

    this.timeStep = originalTimeStep;

    const mean = velocities.reduce((a, b) => a + b, 0) / n;
    const variance = velocities.reduce((sum, v) => sum + (v - mean) ** 2, 0) / n;
    const stdDev = Math.sqrt(variance);
    const actualTI = stdDev / mean;
    const max = Math.max(...velocities);
    const min = Math.min(...velocities);
    const gustFactor = max / mean;

    return {
      time,
      velocities,
      fluctuations,
      statistics: {
        mean,
        stdDev,
        variance,
        actualTI,
        max,
        min,
        gustFactor,
        turbulenceIntensity
      },
      sampleRate,
      duration
    };
  }

  getIntegralLengthScale(meanVelocity, depth = 10) {
    const Lx = 1.5 * depth;
    const Ly = 0.5 * Lx;
    const Lz = 0.3 * Lx;
    return { Lx, Ly, Lz };
  }

  getTurbulenceIntensityProfile(depth, surfaceTI = 0.1, bottomTI = 0.05) {
    const z = Math.max(0.1, depth);
    const ti = surfaceTI * Math.exp(-0.1 * z) + bottomTI * (1 - Math.exp(-0.1 * z));
    return ti;
  }

  getStatistics() {
    if (this._history.length === 0) {
      return null;
    }

    const velocities = this._history.map(h => h.instantaneous);
    const fluctuations = this._history.map(h => h.fluctuation);

    const mean = velocities.reduce((a, b) => a + b, 0) / velocities.length;
    const variance = velocities.reduce((sum, v) => sum + (v - mean) ** 2, 0) / velocities.length;
    const stdDev = Math.sqrt(variance);
    const rms = Math.sqrt(fluctuations.reduce((sum, f) => sum + f * f, 0) / fluctuations.length);
    const skewness = fluctuations.reduce((sum, f) => sum + (f / stdDev) ** 3, 0) / fluctuations.length;
    const kurtosis = fluctuations.reduce((sum, f) => sum + (f / stdDev) ** 4, 0) / fluctuations.length - 3;

    const autocorrelation = [];
    const maxLag = Math.min(20, fluctuations.length - 1);
    for (let lag = 0; lag <= maxLag; lag++) {
      let sum = 0;
      for (let i = 0; i < fluctuations.length - lag; i++) {
        sum += fluctuations[i] * fluctuations[i + lag];
      }
      autocorrelation.push(sum / (fluctuations.length - lag) / variance);
    }

    return {
      sampleCount: velocities.length,
      mean,
      variance,
      stdDev,
      rms,
      skewness,
      kurtosis,
      turbulenceIntensity: stdDev / mean,
      min: Math.min(...velocities),
      max: Math.max(...velocities),
      autocorrelation,
      integralTimeScale: this._calculateIntegralTimeScale(autocorrelation, this.timeStep)
    };
  }

  _calculateIntegralTimeScale(autocorrelation, dt) {
    if (autocorrelation.length < 2) return 0;
    let integral = 0;
    for (let i = 0; i < autocorrelation.length - 1; i++) {
      integral += (autocorrelation[i] + autocorrelation[i + 1]) * dt / 2;
      if (autocorrelation[i + 1] <= 0) break;
    }
    return integral;
  }

  vonKarmanSpectrum(frequency, meanVelocity, turbulenceIntensity, lengthScale) {
    const f = Math.max(0.001, frequency);
    const L = lengthScale;
    const sigma = meanVelocity * turbulenceIntensity;

    const tau = L / meanVelocity;
    const x = f * tau;

    const numerator = 4 * x * x;
    const denominator = (1 + 70.8 * x * x) ** (5 / 6);
    const S = sigma * sigma * tau * numerator / denominator;

    return S;
  }

  kaimalSpectrum(frequency, meanVelocity, turbulenceIntensity, z = 10) {
    const f = Math.max(0.001, frequency);
    const sigma = meanVelocity * turbulenceIntensity;
    const L = 0.59 * z;

    const n = f * L / meanVelocity;
    const S = sigma * sigma * (4 * n) / (f * (1 + 6 * n) ** (5 / 3));

    return S;
  }

  reset() {
    this._currentTime = 0;
    this._history = [];
    _boxMullerSpare = null;
  }
}

module.exports = TurbulenceModel;
