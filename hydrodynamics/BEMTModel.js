const { SEA_WATER, TURBINE, AIRFOIL, FLOW } = require('./constants');

class BEMTModel {
  constructor(options = {}) {
    this.rho = options.rho || SEA_WATER.DENSITY;
    this.R = options.R || TURBINE.RADIUS;
    this.B = options.B || TURBINE.NUM_BLADES;
    this.chord = options.chord || TURBINE.CHORD;
    this.airfoil = options.airfoil || AIRFOIL.NACA_63_4xx;
    this.tipSpeedRatio = options.tipSpeedRatio || FLOW.DEFAULT_TIP_SPEED_RATIO;
    this.numElements = options.numElements || 10;
    this.tipLossFactor = options.tipLossFactor || 0.95;
    this.usePrandtlTipLoss = options.usePrandtlTipLoss !== false;
    this.useGlauertCorrection = options.useGlauertCorrection !== false;
  }

  calculateLiftDrag(alpha, Mach = 0) {
    const Cl_alpha = this.airfoil.CL_ALPHA;
    const Cl_max = this.airfoil.CL_MAX;
    const alpha_stall = (this.airfoil.ALPHA_STALL * Math.PI) / 180;
    const Cd0 = this.airfoil.CD0;
    const Cd_min = this.airfoil.CD_MIN;

    let Cl;
    if (Math.abs(alpha) < alpha_stall) {
      Cl = Cl_alpha * alpha;
    } else {
      Cl = Cl_max * Math.sign(alpha);
    }

    if (Mach > 0.3) {
      Cl = Cl / Math.sqrt(1 - Math.min(Mach * Mach, 0.99));
    }

    const Cd = Cd_min + Cd0 * (alpha * alpha) * (1 + 2 * Mach * Mach);

    return { Cl, Cd };
  }

  calculateElementalForces(r, U_inf, omega, pitchAngle, localTI = 0.1) {
    const chord = this.chord;
    const radialPosition = r / this.R;
    const twist = Math.atan(1 / (this.tipSpeedRatio * radialPosition)) - 0.1;
    const pitchRad = (pitchAngle * Math.PI) / 180;

    const ur = r * omega;
    const phi = Math.atan(U_inf / ur);
    const alpha = phi - pitchRad - twist;

    const localVelocity = Math.sqrt(U_inf * U_inf + ur * ur);
    const Mach = localVelocity / SEA_WATER.SOUND_SPEED;

    const { Cl, Cd } = this.calculateLiftDrag(alpha, Mach);

    const q = 0.5 * this.rho * localVelocity * localVelocity;
    const dL = q * chord * Cl;
    const dD = q * chord * Cd;

    const F = this.calculateTipLossFactor(radialPosition, phi);

    const dFn = (dL * Math.cos(phi) + dD * Math.sin(phi)) * F;
    const dFt = (dL * Math.sin(phi) - dD * Math.cos(phi)) * F;

    return {
      r,
      radialPosition,
      alpha,
      phi,
      Cl,
      Cd,
      dL,
      dD,
      dFn,
      dFt,
      localVelocity,
      F,
      Mach,
      dynamicPressure: q
    };
  }

  calculateTipLossFactor(radialPosition, phi) {
    if (!this.usePrandtlTipLoss || radialPosition < 0.1) {
      return this.tipLossFactor;
    }

    const tip = 1 - radialPosition;
    const f = (this.B / 2) * (tip / Math.sin(phi));
    const F = (2 / Math.PI) * Math.acos(Math.exp(-f));

    return Math.max(0.1, Math.min(1, F));
  }

  calculate(meanVelocity, pitchAngle, turbulenceIntensity = 0.1, turbulenceModel) {
    const instantaneousVelocity = turbulenceModel.generateTurbulentVelocity(
      meanVelocity,
      turbulenceIntensity
    );

    const omega = (this.tipSpeedRatio * instantaneousVelocity) / this.R;
    const rotationalSpeed = (omega * 60) / (2 * Math.PI);

    let totalThrust = 0;
    let totalTorque = 0;
    const elementResults = [];

    for (let i = 0; i < this.numElements; i++) {
      const r = this.R * (0.15 + i * (0.85 / this.numElements));
      const localTI = turbulenceIntensity * (1 - 0.3 * (r / this.R));
      const element = this.calculateElementalForces(
        r,
        instantaneousVelocity,
        omega,
        pitchAngle,
        localTI
      );

      totalThrust += element.dFn;
      totalTorque += element.dFt * r;
      elementResults.push(element);
    }

    const power = totalTorque * omega;
    const thrustCoefficient = totalThrust / (0.5 * this.rho * meanVelocity * meanVelocity * Math.PI * this.R * this.R);
    const powerCoefficient = power / (0.5 * this.rho * meanVelocity * meanVelocity * meanVelocity * Math.PI * this.R * this.R);

    return {
      power: Math.max(0, power),
      thrust: Math.max(0, totalThrust),
      torque: totalTorque,
      rotationalSpeed,
      omega,
      tipSpeedRatio: this.tipSpeedRatio,
      instantaneousVelocity,
      meanVelocity,
      thrustCoefficient,
      powerCoefficient,
      elementResults,
      turbulenceIntensity,
      velocityFluctuation: instantaneousVelocity - meanVelocity
    };
  }

  calculatePowerCurve(velocityRange, pitchAngle, turbulenceIntensity = 0.1, turbulenceModel) {
    const results = [];
    for (const v of velocityRange) {
      const result = this.calculate(v, pitchAngle, turbulenceIntensity, turbulenceModel);
      results.push({
        velocity: v,
        power: result.power,
        thrust: result.thrust,
        Cp: result.powerCoefficient,
        Ct: result.thrustCoefficient
      });
    }
    return results;
  }

  getOptimalTipSpeedRatio(velocity = 2.0) {
    let bestLambda = 0;
    let bestCp = 0;
    const dummyTurbulence = {
      generateTurbulentVelocity: (v) => v
    };

    for (let lambda = 2; lambda <= 10; lambda += 0.1) {
      this.tipSpeedRatio = lambda;
      const result = this.calculate(velocity, 5, 0.01, dummyTurbulence);
      if (result.powerCoefficient > bestCp) {
        bestCp = result.powerCoefficient;
        bestLambda = lambda;
      }
    }

    return { optimalLambda: bestLambda, maxCp: bestCp };
  }

  getBladePassingFrequency(rotationalSpeed) {
    return (rotationalSpeed / 60) * this.B;
  }

  getNaturalFrequency(mode = 1) {
    const E = 210e9;
    const I = (this.chord * 0.1 * 0.1 * 0.1) / 12;
    const m = this.chord * 0.1 * this.R * 7850;
    const L = this.R;

    const freq = (mode * mode * Math.PI * Math.PI) / (2 * Math.PI) * Math.sqrt((E * I) / (m * L * L * L));
    return freq;
  }
}

module.exports = BEMTModel;
