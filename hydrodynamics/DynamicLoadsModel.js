const { SEA_WATER, TURBINE, MATERIAL } = require('./constants');

class DynamicLoadsModel {
  constructor(options = {}) {
    this.rho = options.rho || SEA_WATER.DENSITY;
    this.R = options.R || TURBINE.RADIUS;
    this.B = options.B || TURBINE.NUM_BLADES;
    this.chord = options.chord || TURBINE.CHORD;
    this.material = options.material || MATERIAL.STEEL;
    this.fatigueCoefficient = options.fatigueCoefficient || this.material.FATIGUE_COEFFICIENT;
    this.useRainflowCounting = options.useRainflowCounting !== false;
    this._loadHistory = [];
    this._maxHistoryLength = 10000;
  }

  calculateDynamicThrust(meanThrust, velocityFluctuation, meanVelocity, dynamicAmplification = 1.5) {
    const thrustFluctuation = 2 * meanThrust * (velocityFluctuation / meanVelocity);
    const dynamicThrust = meanThrust + thrustFluctuation * dynamicAmplification;
    return {
      mean: meanThrust,
      dynamic: dynamicThrust,
      fluctuation: thrustFluctuation,
      amplificationFactor: dynamicAmplification,
      ratio: dynamicThrust / meanThrust
    };
  }

  calculateDynamicTorque(meanTorque, velocityFluctuation, meanVelocity) {
    const torqueFluctuation = 3 * meanTorque * (velocityFluctuation / meanVelocity);
    const dynamicTorque = meanTorque + torqueFluctuation;
    return {
      mean: meanTorque,
      dynamic: dynamicTorque,
      fluctuation: torqueFluctuation,
      ratio: dynamicTorque / meanTorque
    };
  }

  calculateBladeRootLoads(elementResults, turbulenceIntensity, rotationalSpeed) {
    const rootBendingMoment = elementResults.reduce((sum, el) => {
      return sum + el.dFn * (this.R - el.r);
    }, 0);

    const centrifugalForce = 0.5 * this.B * 7850 * 0.1 * this.chord * this.R * this.R * Math.pow(rotationalSpeed * Math.PI / 30, 2);

    const dynamicAmplitude = rootBendingMoment * turbulenceIntensity * 1.5;
    const maxMoment = rootBendingMoment + dynamicAmplitude;
    const minMoment = Math.max(0, rootBendingMoment - dynamicAmplitude);

    const stressAmplitude = (maxMoment - minMoment) * (this.chord / 2) / this._calculateMomentOfInertia();

    return {
      rootBendingMoment,
      centrifugalForce,
      dynamicAmplitude,
      maxMoment,
      minMoment,
      momentRange: maxMoment - minMoment,
      stressAmplitude,
      meanStress: (maxMoment + minMoment) * (this.chord / 2) / (2 * this._calculateMomentOfInertia()),
      fatigueStressRange: 2 * stressAmplitude
    };
  }

  _calculateMomentOfInertia() {
    const chord = this.chord;
    const thickness = 0.25 * chord;
    const webThickness = 0.04 * chord;
    return (chord * thickness * thickness * thickness) / 12 - ((chord - 2 * webThickness) * (thickness - 2 * webThickness) ** 3) / 12;
  }

  calculateFatigueDamage(loadHistory, materialS = 100e6, m = 3) {
    if (loadHistory.length < 2) {
      return { damage: 0, cycles: 0, damageRate: 0 };
    }

    const ranges = this.useRainflowCounting
      ? this._rainflowCounting(loadHistory)
      : this._simpleCycleCounting(loadHistory);

    let totalDamage = 0;
    let totalCycles = 0;

    for (const cycle of ranges) {
      const stressRange = cycle.range * this.chord / 2 / this._calculateMomentOfInertia();
      const cyclesToFailure = Math.pow(materialS / stressRange, m);
      const damage = cycle.count / cyclesToFailure;
      totalDamage += damage;
      totalCycles += cycle.count;
    }

    const lifeHours = 1 / (totalDamage * (3600 / (loadHistory.length * 0.02)));

    return {
      damage: totalDamage,
      cycles: totalCycles,
      damageRate: totalDamage / (loadHistory.length * 0.02),
      lifeHours,
      lifeDays: lifeHours / 24,
      lifeYears: lifeHours / (24 * 365),
      cycleCount: ranges
    };
  }

  _simpleCycleCounting(history) {
    const ranges = [];
    for (let i = 1; i < history.length; i++) {
      const range = Math.abs(history[i] - history[i - 1]);
      if (range > 0.01 * Math.max(...history)) {
        ranges.push({ range, count: 0.5, mean: (history[i] + history[i - 1]) / 2 });
      }
    }
    return ranges;
  }

  _rainflowCounting(history) {
    const peaks = [];
    for (let i = 1; i < history.length - 1; i++) {
      if ((history[i] > history[i - 1] && history[i] >= history[i + 1]) ||
          (history[i] < history[i - 1] && history[i] <= history[i + 1])) {
        peaks.push(history[i]);
      }
    }

    if (peaks.length < 3) {
      return this._simpleCycleCounting(history);
    }

    const cycles = [];
    let i = 0;

    while (i < peaks.length - 2) {
      const S0 = peaks[i];
      const S1 = peaks[i + 1];
      const S2 = peaks[i + 2];

      const range1 = Math.abs(S1 - S0);
      const range2 = Math.abs(S2 - S1);

      if (range2 >= range1) {
        cycles.push({
          range: range1,
          count: 1,
          mean: (S1 + S0) / 2
        });
        peaks.splice(i, 2);
        i = Math.max(0, i - 2);
      } else {
        i++;
      }
    }

    for (let j = 0; j < peaks.length - 1; j++) {
      cycles.push({
        range: Math.abs(peaks[j + 1] - peaks[j]),
        count: 0.5,
        mean: (peaks[j + 1] + peaks[j]) / 2
      });
    }

    return cycles;
  }

  calculateEquivalentFatigueLoad(loadHistory, nEquiv = 1e7, m = 3) {
    if (loadHistory.length < 2) {
      return 0;
    }

    const ranges = this._simpleCycleCounting(loadHistory);
    let sum = 0;
    let totalCycles = 0;

    for (const cycle of ranges) {
      sum += cycle.count * Math.pow(cycle.range, m);
      totalCycles += cycle.count;
    }

    const Feq = Math.pow(sum / nEquiv, 1 / m);

    return {
      equivalentLoad: Feq,
      totalCycles,
      referenceCycles: nEquiv,
      damageExponent: m
    };
  }

  addLoadRecord(loadData) {
    const record = {
      time: Date.now(),
      ...loadData
    };
    this._loadHistory.push(record);
    if (this._loadHistory.length > this._maxHistoryLength) {
      this._loadHistory.shift();
    }
    return record;
  }

  getLoadStatistics() {
    if (this._loadHistory.length === 0) return null;

    const thrusts = this._loadHistory.map(h => h.thrust || 0);
    const powers = this._loadHistory.map(h => h.power || 0);

    return {
      sampleCount: this._loadHistory.length,
      thrust: {
        mean: this._mean(thrusts),
        std: this._std(thrusts),
        min: Math.min(...thrusts),
        max: Math.max(...thrusts),
        range: Math.max(...thrusts) - Math.min(...thrusts)
      },
      power: {
        mean: this._mean(powers),
        std: this._std(powers),
        min: Math.min(...powers),
        max: Math.max(...powers),
        range: Math.max(...powers) - Math.min(...powers)
      }
    };
  }

  _mean(arr) {
    return arr.reduce((a, b) => a + b, 0) / arr.length;
  }

  _std(arr) {
    const m = this._mean(arr);
    return Math.sqrt(arr.reduce((s, v) => s + (v - m) ** 2, 0) / arr.length);
  }

  getLoadSpectrum(loadSeries, sampleRate = 10) {
    const n = loadSeries.length;
    const spectrum = [];
    const frequencies = [];

    const mean = this._mean(loadSeries);
    const centered = loadSeries.map(v => v - mean);

    for (let k = 0; k < n / 2; k++) {
      const f = k * sampleRate / n;
      frequencies.push(f);

      let real = 0;
      let imag = 0;
      for (let t = 0; t < n; t++) {
        const angle = -2 * Math.PI * k * t / n;
        real += centered[t] * Math.cos(angle);
        imag += centered[t] * Math.sin(angle);
      }

      const amplitude = Math.sqrt(real * real + imag * imag) / (n / 2);
      spectrum.push(amplitude * amplitude);
    }

    return {
      frequencies,
      spectrum,
      sampleRate,
      n
    };
  }

  reset() {
    this._loadHistory = [];
  }
}

module.exports = DynamicLoadsModel;
