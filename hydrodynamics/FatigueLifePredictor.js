const { MATERIAL, TURBINE } = require('./constants');

class FatigueLifePredictor {
  constructor(options = {}) {
    this.material = options.material || MATERIAL.STEEL;
    this.SNCurve = options.SNCurve || this._defaultSNCurve();
    this.safetyFactor = options.safetyFactor || 1.5;
    this.confidenceLevel = options.confidenceLevel || 0.95;
    this.designLife = options.designLife || 20;
    this._damageAccumulator = 0;
    this._cycleRecords = [];
    this._maxRecords = 50000;
  }

  _defaultSNCurve() {
    return {
      S1: 490e6,
      N1: 1e3,
      S2: 200e6,
      N2: 1e6,
      S3: 100e6,
      N3: 1e7,
      enduranceLimit: 52e6,
      slopes: { m1: 3, m2: 5, m3: 9 },
      kneePoints: { N1: 1e3, N2: 1e6, N3: 1e7 }
    };
  }

  predictFatigueLife(stressAmplitude, meanStress, options = {}) {
    const safetyFactor = options.safetyFactor || this.safetyFactor;
    const effectiveStress = this._applyGoodmanCorrection(
      stressAmplitude,
      meanStress,
      this.material.YIELD_STRENGTH
    );

    const designStress = effectiveStress * safetyFactor;
    const cyclesToFailure = this._cyclesFromSNCurve(designStress);

    const operatingRPM = options.rotationalSpeed || 20;
    const fatigueCyclesPerRev = 1;
    const fatigueCyclesPerHour = operatingRPM * 60 * fatigueCyclesPerRev;

    const lifeHours = cyclesToFailure / fatigueCyclesPerHour;
    const lifeDays = lifeHours / 24;
    const lifeYears = lifeHours / (24 * 365.25);

    const damagePerHour = fatigueCyclesPerHour / cyclesToFailure;
    const damagePerYear = damagePerHour * 24 * 365.25;

    const usageFactor = damagePerYear * this.designLife;

    const lifeCategory = this._categorizeLife(lifeYears);
    const riskLevel = this._assessRisk(usageFactor, lifeYears);

    return {
      effectiveStress,
      designStress,
      cyclesToFailure,
      lifeHours,
      lifeDays,
      lifeYears,
      damagePerHour,
      damagePerYear,
      usageFactor,
      designLife: this.designLife,
      safetyFactor,
      lifeCategory,
      riskLevel,
      enduranceCheck: designStress < this.SNCurve.enduranceLimit
    };
  }

  _applyGoodmanCorrection(stressAmplitude, meanStress, ultimateStrength) {
    if (meanStress === 0) return stressAmplitude;
    const correctedAmplitude = stressAmplitude / (1 - meanStress / ultimateStrength);
    return Math.max(stressAmplitude, correctedAmplitude);
  }

  _cyclesFromSNCurve(stressRange) {
    const sn = this.SNCurve;

    if (stressRange >= sn.S1) {
      return sn.N1 * Math.pow(sn.S1 / stressRange, sn.slopes.m1);
    }
    if (stressRange >= sn.S2) {
      return sn.N2 * Math.pow(sn.S2 / stressRange, sn.slopes.m2);
    }
    if (stressRange >= sn.S3) {
      return sn.N3 * Math.pow(sn.S3 / stressRange, sn.slopes.m3);
    }
    if (stressRange >= sn.enduranceLimit) {
      return sn.N3 * Math.pow(sn.S3 / stressRange, sn.slopes.m3);
    }
    return Infinity;
  }

  _categorizeLife(lifeYears) {
    if (lifeYears === Infinity) return { category: 'infinite', description: '无限寿命设计' };
    if (lifeYears > 50) return { category: 'very_long', description: '超长寿命(>50年)' };
    if (lifeYears > 20) return { category: 'long', description: '长寿命(20-50年)' };
    if (lifeYears > 10) return { category: 'medium', description: '中等寿命(10-20年)' };
    if (lifeYears > 5) return { category: 'short', description: '较短寿命(5-10年)' };
    if (lifeYears > 1) return { category: 'very_short', description: '短寿命(1-5年)' };
    return { category: 'critical', description: '极短寿命(<1年)' };
  }

  _assessRisk(usageFactor, lifeYears) {
    if (usageFactor > 1.0) return { level: 'critical', description: '超出设计寿命，需立即检修' };
    if (usageFactor > 0.8) return { level: 'high', description: '接近设计极限，需加强监测' };
    if (usageFactor > 0.5) return { level: 'moderate', description: '中等风险，常规检修周期' };
    if (usageFactor > 0.2) return { level: 'low', description: '低风险，正常运维' };
    return { level: 'very_low', description: '极低风险，可延长大修周期' };
  }

  accumulateDamage(cycleRanges, stressConcentrationFactor = 1.0) {
    let totalDamage = 0;
    const cycleDetails = [];

    for (const cycle of cycleRanges) {
      const stressRange = cycle.range * stressConcentrationFactor;
      const Nf = this._cyclesFromSNCurve(stressRange);
      const damage = cycle.count / Nf;

      totalDamage += damage;
      cycleDetails.push({
        stressRange,
        count: cycle.count,
        cyclesToFailure: Nf,
        damage,
        damageContribution: 0
      });
    }

    const total = totalDamage;
    cycleDetails.forEach(c => { c.damageContribution = c.damage / total; });
    cycleDetails.sort((a, b) => b.damageContribution - a.damageContribution);

    this._damageAccumulator += totalDamage;

    return {
      totalDamage,
      cumulativeDamage: this._damageAccumulator,
      remainingLife: totalDamage > 0 ? (1 - this._damageAccumulator) / totalDamage : Infinity,
      cycleDetails: cycleDetails.slice(0, 10),
      dominantDamageSource: cycleDetails[0] || null
    };
  }

  generateLifeAssessment(stressSpectrum, rotationalSpeed, numBlades = 3) {
    const totalCycles = rotationalSpeed * 60 * numBlades;
    const annualCycles = totalCycles * 24 * 365.25;

    let annualDamage = 0;
    const damageByStressRange = [];

    for (const band of stressSpectrum) {
      const stressRange = band.stressRange || band.range;
      const cyclesPerYear = band.cycles
        ? band.cycles * (annualCycles / totalCycles)
        : annualCycles * (band.fraction || 0);

      const Nf = this._cyclesFromSNCurve(stressRange);
      const damage = cyclesPerYear / Nf;
      annualDamage += damage;

      damageByStressRange.push({
        stressRange,
        cyclesPerYear,
        cyclesToFailure: Nf,
        annualDamage: damage,
        damagePercent: 0
      });
    }

    const totalAD = annualDamage;
    damageByStressRange.forEach(d => { d.damagePercent = totalAD > 0 ? (d.annualDamage / totalAD * 100) : 0; });
    damageByStressRange.sort((a, b) => b.annualDamage - a.annualDamage);

    const lifeYears = annualDamage > 0 ? 1 / annualDamage : Infinity;
    const lifeHours = lifeYears * 24 * 365.25;
    const usageFactor = annualDamage * this.designLife;

    const inspectionInterval = this._recommendInspectionInterval(usageFactor, lifeYears);
    const remainingUsefulLife = Math.max(0, this.designLife - (this._damageAccumulator / annualDamage));

    return {
      annualDamage,
      lifeYears,
      lifeHours,
      usageFactor,
      safetyFactor: this.safetyFactor,
      designLife: this.designLife,
      remainingUsefulLife,
      damageByStressRange: damageByStressRange.slice(0, 8),
      dominantDamageSource: damageByStressRange[0] || null,
      inspectionInterval,
      riskLevel: this._assessRisk(usageFactor, lifeYears),
      lifeCategory: this._categorizeLife(lifeYears),
      snCurve: {
        enduranceLimit: this.SNCurve.enduranceLimit,
        slopes: this.SNCurve.slopes,
        kneePoints: this.SNCurve.kneePoints
      }
    };
  }

  _recommendInspectionInterval(usageFactor, lifeYears) {
    if (usageFactor > 0.8 || lifeYears < 5) {
      return { months: 3, description: '每3个月一次详细检查' };
    }
    if (usageFactor > 0.5 || lifeYears < 10) {
      return { months: 6, description: '每6个月一次详细检查' };
    }
    if (usageFactor > 0.2 || lifeYears < 20) {
      return { months: 12, description: '每年一次详细检查' };
    }
    return { months: 24, description: '每两年一次详细检查' };
  }

  calculateDamageRate(loadHistory, timeStep = 0.02) {
    if (loadHistory.length < 10) return null;

    const cycles = this._rainflowCounting(loadHistory);
    const totalDamage = this.accumulateDamage(cycles);

    const totalTime = loadHistory.length * timeStep;
    const damageRate = totalDamage.totalDamage / totalTime;

    return {
      damageRate,
      damagePerHour: damageRate * 3600,
      damagePerDay: damageRate * 3600 * 24,
      damagePerYear: damageRate * 3600 * 24 * 365.25,
      predictedLifeYears: damageRate > 0 ? 1 / (damageRate * 3600 * 24 * 365.25) : Infinity,
      cyclesAnalyzed: cycles
    };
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
      const ranges = [];
      for (let i = 1; i < history.length; i++) {
        ranges.push({ range: Math.abs(history[i] - history[i - 1]), count: 0.5, mean: (history[i] + history[i - 1]) / 2 });
      }
      return ranges;
    }

    const cycles = [];
    const stack = [peaks[0]];
    for (let i = 1; i < peaks.length; i++) {
      while (stack.length >= 2) {
        const S0 = stack[stack.length - 2];
        const S1 = stack[stack.length - 1];
        const S2 = peaks[i];
        const range1 = Math.abs(S1 - S0);
        const range2 = Math.abs(S2 - S1);
        if (range2 >= range1) {
          cycles.push({ range: range1, count: 1, mean: (S1 + S0) / 2 });
          stack.pop();
        } else {
          break;
        }
      }
      stack.push(peaks[i]);
    }
    for (let j = 0; j < stack.length - 1; j++) {
      cycles.push({ range: Math.abs(stack[j + 1] - stack[j]), count: 0.5, mean: (stack[j + 1] + stack[j]) / 2 });
    }
    return cycles;
  }

  generateSNCurveData() {
    const points = [];
    const sn = this.SNCurve;
    for (let logN = 2; logN <= 10; logN += 0.2) {
      const N = Math.pow(10, logN);
      let S;
      if (N <= sn.N1) {
        S = sn.S1 * Math.pow(sn.N1 / N, 1 / sn.slopes.m1);
      } else if (N <= sn.N2) {
        S = sn.S2 * Math.pow(sn.N2 / N, 1 / sn.slopes.m2);
      } else if (N <= sn.N3) {
        S = sn.S3 * Math.pow(sn.N3 / N, 1 / sn.slopes.m3);
      } else {
        S = sn.enduranceLimit;
      }
      points.push({ N, S, logN });
    }
    return points;
  }

  reset() {
    this._damageAccumulator = 0;
    this._cycleRecords = [];
  }
}

module.exports = FatigueLifePredictor;
