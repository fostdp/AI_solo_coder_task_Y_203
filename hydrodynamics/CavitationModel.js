const { SEA_WATER, ATMOSPHERE, TURBINE, CAVITATION } = require('./constants');

class CavitationModel {
  constructor(options = {}) {
    this.depth = options.depth || 10;
    this.criticalSigma = options.criticalSigma || CAVITATION.CRITICAL_SIGMA;
    this.marginSigma = options.marginSigma || CAVITATION.MARGIN_SIGMA;
    this.inceptionFactor = options.inceptionFactor || CAVITATION.INCEPTION_FACTOR;
    this.surfaceRoughness = options.surfaceRoughness || 5e-6;
    this.nucleiDensity = options.nucleiDensity || 1e8;
  }

  calculateStaticPressure(depth) {
    return ATMOSPHERE.PRESSURE + SEA_WATER.DENSITY * ATMOSPHERE.GRAVITY * depth;
  }

  calculateCavitationNumber(velocity, depth = this.depth, localPressureCoefficient = -1.0) {
    const P_static = this.calculateStaticPressure(depth);
    const P_v = SEA_WATER.VAPOR_PRESSURE;
    const P_dynamic = 0.5 * SEA_WATER.DENSITY * velocity * velocity;
    const P_local = P_static + localPressureCoefficient * P_dynamic;

    const sigma = (P_local - P_v) / P_dynamic;

    return Math.max(0.01, sigma);
  }

  calculateCavitationNumberAtRadius(meanVelocity, omega, r, pitchAngle) {
    const tipSpeed = omega * TURBINE.RADIUS;
    const tipSpeedRatio = tipSpeed / meanVelocity;
    const localTangential = omega * r;
    const localRelative = Math.sqrt(meanVelocity * meanVelocity + localTangential * localTangential);
    const sigma = this.calculateCavitationNumber(localRelative);

    return {
      r,
      radialPosition: r / TURBINE.RADIUS,
      localVelocity: localRelative,
      cavitationNumber: sigma,
      tipSpeedRatio
    };
  }

  assessRisk(sigma) {
    const critical = this.criticalSigma;
    const margin = this.marginSigma;

    let level = 0;
    let name = '无空化';
    let description = '';

    if (sigma < critical - margin) {
      level = 3;
      name = '严重空化';
      description = '叶片表面发生大面积蒸汽腔，材料侵蚀风险极高';
    } else if (sigma < critical) {
      level = 2;
      name = '中空化';
      description = '局部空化发生，可能导致材料侵蚀和性能下降';
    } else if (sigma < critical + margin) {
      level = 1;
      name = '轻微空化风险';
      description = '接近空化起始条件，高流速下可能发生';
    }

    const info = CAVITATION.DESCRIPTIONS[level] || CAVITATION.DESCRIPTIONS[0];

    return {
      level,
      name,
      description,
      color: info.color,
      criticalSigma: this.criticalSigma,
      marginSigma: this.marginSigma,
      sigma
    };
  }

  calculateCavitationInception(velocity, Re, surfaceRoughness = this.surfaceRoughness) {
    const sigma_i = 4.64 * Math.sqrt(Re * surfaceRoughness) / (Re * surfaceRoughness + 100);
    return sigma_i;
  }

  calculateCavitationDamage(sigma, velocity, timeExposure = 1.0, material = 'steel') {
    if (sigma >= this.criticalSigma) {
      return { damageRate: 0, erosionRate: 0, risk: 'low' };
    }

    const sigmaRatio = sigma / this.criticalSigma;
    const intensity = Math.max(0, 1 - sigmaRatio);
    const velocityFactor = Math.pow(velocity / 10, 2);

    let materialFactor = 1.0;
    if (material === 'stainless_steel') materialFactor = 0.5;
    if (material === 'titanium') materialFactor = 0.2;
    if (material === 'rubber') materialFactor = 0.1;

    const damageRate = intensity * velocityFactor * materialFactor * timeExposure;
    const erosionRate = damageRate * 1e-9;

    return {
      damageRate,
      erosionRate,
      intensity,
      massLoss: erosionRate * 7850,
      risk: intensity < 0.3 ? 'low' : intensity < 0.6 ? 'medium' : 'high'
    };
  }

  calculateNoiseLevel(sigma, tipSpeedRatio) {
    if (sigma >= this.criticalSigma) {
      return { level: 0, description: '无空化噪声', spl: 100 };
    }

    const sigmaRatio = sigma / this.criticalSigma;
    const intensity = Math.max(0, 1 - sigmaRatio);
    const baseSpl = 120;
    const spl = baseSpl + intensity * 40 + tipSpeedRatio * 5;

    return {
      level: intensity,
      intensity,
      spl,
      description: intensity > 0.5 ? '高强度空化噪声' : '中等空化噪声',
      dominantFrequency: 1000 * (1 + intensity * 2)
    };
  }

  calculatePerformanceDegradation(sigma, Cl, Cd) {
    if (sigma >= this.criticalSigma) {
      return { Cl_cav: Cl, Cd_cav: Cd, efficiency: 1.0 };
    }

    const k = Math.max(0, 1 - sigma / this.criticalSigma);
    const Cl_cav = Cl * (1 - 0.3 * k);
    const Cd_cav = Cd * (1 + 2 * k);
    const efficiency = Cl_cav / Cd_cav / (Cl / Cd);

    return {
      Cl_cav,
      Cl,
      Cd_cav,
      Cd,
      efficiency,
      degradationFactor: k,
      liftLoss: Cl - Cl_cav,
      dragIncrease: Cd_cav - Cd
    };
  }

  getCavitationMap(velocityRange, depthRange) {
    const map = [];
    for (const v of velocityRange) {
      for (const d of depthRange) {
        const sigma = this.calculateCavitationNumber(v, d);
        const risk = this.assessRisk(sigma);
        map.push({
          velocity: v,
          depth: d,
          sigma,
          riskLevel: risk.level,
          riskName: risk.name
        });
      }
    }
    return map;
  }

  getRequiredDepth(velocity, minSigma) {
    const P_dynamic = 0.5 * SEA_WATER.DENSITY * velocity * velocity;
    const P_required = minSigma * P_dynamic + SEA_WATER.VAPOR_PRESSURE;
    const depth_required = (P_required - ATMOSPHERE.PRESSURE) / (SEA_WATER.DENSITY * ATMOSPHERE.GRAVITY);
    return Math.max(0, depth_required);
  }
}

module.exports = CavitationModel;
