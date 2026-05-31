const TurbulenceModel = require('./TurbulenceModel');
const BEMTModel = require('./BEMTModel');
const CavitationModel = require('./CavitationModel');
const DynamicLoadsModel = require('./DynamicLoadsModel');
const PowerSpectrumModel = require('./PowerSpectrumModel');
const TurbulenceAnalyzer = require('./TurbulenceAnalyzer');
const FatigueLifePredictor = require('./FatigueLifePredictor');
const { SEA_WATER, TURBINE, FLOW, CAVITATION, SPECTRUM, MATERIAL } = require('./constants');

class Hydrodynamics {
  constructor(options = {}) {
    this.options = {
      rho: SEA_WATER.DENSITY,
      R: TURBINE.RADIUS,
      B: TURBINE.NUM_BLADES,
      chord: TURBINE.CHORD,
      depth: 10,
      tipSpeedRatio: FLOW.DEFAULT_TIP_SPEED_RATIO,
      turbulenceIntensity: FLOW.DEFAULT_TURBULENCE,
      pitchAngle: FLOW.DEFAULT_PITCH_ANGLE,
      ...options
    };

    this.turbulenceModel = new TurbulenceModel({
      type: options.turbulenceType,
      seed: options.seed
    });

    this.bemtModel = new BEMTModel({
      rho: this.options.rho,
      R: this.options.R,
      B: this.options.B,
      chord: this.options.chord,
      tipSpeedRatio: this.options.tipSpeedRatio,
      numElements: options.numElements
    });

    this.cavitationModel = new CavitationModel({
      depth: this.options.depth,
      criticalSigma: options.criticalSigma || CAVITATION.CRITICAL_SIGMA
    });

    this.dynamicLoadsModel = new DynamicLoadsModel({
      rho: this.options.rho,
      R: this.options.R,
      B: this.options.B
    });

    this.powerSpectrumModel = new PowerSpectrumModel({
      numPoints: options.numSpectrumPoints || SPECTRUM.DEFAULT_NUM_POINTS,
      sampleRate: options.sampleRate || SPECTRUM.DEFAULT_SAMPLE_RATE
    });

    this.turbulenceAnalyzer = new TurbulenceAnalyzer({
      bufferSize: options.analyzerBufferSize || 2048,
      sampleRate: options.sampleRate || SPECTRUM.DEFAULT_SAMPLE_RATE
    });

    this.fatigueLifePredictor = new FatigueLifePredictor({
      material: options.material || MATERIAL.STEEL,
      safetyFactor: options.safetyFactor || 1.5,
      designLife: options.designLife || 20
    });

    this._lastResult = null;
    this._simulationTime = 0;
    this._isRunning = false;
  }

  calculate(meanVelocity, pitchAngle, turbulenceIntensity, options = {}) {
    const velocity = Math.max(FLOW.MIN_VELOCITY, Math.min(FLOW.MAX_VELOCITY, meanVelocity));
    const pitch = Math.max(FLOW.MIN_PITCH_ANGLE, Math.min(FLOW.MAX_PITCH_ANGLE, pitchAngle));
    const ti = Math.max(FLOW.MIN_TURBULENCE, Math.min(FLOW.MAX_TURBULENCE, turbulenceIntensity));

    this.options.turbulenceIntensity = ti;
    this.options.pitchAngle = pitch;

    const bemtResult = this.bemtModel.calculate(
      velocity, pitch, ti, this.turbulenceModel
    );

    const cavitationResult = this.cavitationModel.calculateCavitationNumberAtRadius(
      velocity, bemtResult.omega, this.options.R * 0.7, pitch
    );

    const cavitationRisk = this.cavitationModel.assessRisk(cavitationResult.cavitationNumber);

    const cavitationPerformance = this.cavitationModel.calculatePerformanceDegradation(
      cavitationResult.cavitationNumber,
      bemtResult.elementResults[Math.floor(bemtResult.elementResults.length / 2)]?.Cl || 1.0,
      bemtResult.elementResults[Math.floor(bemtResult.elementResults.length / 2)]?.Cd || 0.05
    );

    const dynamicThrust = this.dynamicLoadsModel.calculateDynamicThrust(
      bemtResult.thrust,
      bemtResult.velocityFluctuation,
      velocity
    );

    const dynamicTorque = this.dynamicLoadsModel.calculateDynamicTorque(
      bemtResult.torque,
      bemtResult.velocityFluctuation,
      velocity
    );

    const bladeRootLoads = this.dynamicLoadsModel.calculateBladeRootLoads(
      bemtResult.elementResults,
      ti,
      bemtResult.rotationalSpeed
    );

    const spectrumResult = this.powerSpectrumModel.generateSpectrum(
      bemtResult.power,
      ti,
      this.options.B,
      bemtResult.rotationalSpeed
    );

    const loadRecord = {
      time: this._simulationTime,
      power: bemtResult.power,
      thrust: dynamicThrust.dynamic,
      torque: dynamicTorque.dynamic,
      bendingMoment: bladeRootLoads.rootBendingMoment,
      stress: bladeRootLoads.stressAmplitude
    };
    this.dynamicLoadsModel.addLoadRecord(loadRecord);
    this.powerSpectrumModel.addTimeSeriesSample(
      this._simulationTime, bemtResult.power, dynamicThrust.dynamic, dynamicTorque.dynamic
    );

    this.turbulenceAnalyzer.addSample(
      this._simulationTime,
      bemtResult.instantaneousVelocity,
      velocity
    );

    const cavitationDamage = this.cavitationModel.calculateCavitationDamage(
      cavitationResult.cavitationNumber,
      cavitationResult.localVelocity
    );

    const noiseLevel = this.cavitationModel.calculateNoiseLevel(
      cavitationResult.cavitationNumber,
      cavitationResult.tipSpeedRatio
    );

    const result = {
      power: Math.max(0, bemtResult.power),
      powerDynamic: dynamicTorque.dynamic * bemtResult.omega,
      thrust: Math.max(0, bemtResult.thrust),
      thrustDynamic: dynamicThrust.dynamic,
      torque: bemtResult.torque,
      torqueDynamic: dynamicTorque.dynamic,
      rotationalSpeed: bemtResult.rotationalSpeed,
      omega: bemtResult.omega,
      tipSpeedRatio: bemtResult.tipSpeedRatio,
      instantaneousVelocity: bemtResult.instantaneousVelocity,
      meanVelocity: velocity,
      velocityFluctuation: bemtResult.velocityFluctuation,
      turbulenceIntensity: ti,
      pitchAngle: pitch,
      thrustCoefficient: bemtResult.thrustCoefficient,
      powerCoefficient: bemtResult.powerCoefficient,
      cavitationNumber: cavitationResult.cavitationNumber,
      cavitationRisk: cavitationRisk.level,
      cavitationDescription: cavitationRisk.name,
      cavitationRiskDetail: cavitationRisk,
      cavitationPerformance,
      cavitationDamage,
      noiseLevel,
      powerSpectrum: spectrumResult.spectrum,
      powerFrequencies: spectrumResult.frequencies,
      powerStd: spectrumResult.powerStd,
      dominantFrequency: spectrumResult.dominantFrequency,
      spectrumPeaks: spectrumResult.peaks,
      bladePassingFrequency: spectrumResult.bladePassingFreq,
      rotationalFrequency: spectrumResult.rotationalFreq,
      dynamicThrust,
      dynamicTorque,
      bladeRootLoads,
      elementResults: bemtResult.elementResults,
      spectrumSerialized: this.powerSpectrumModel.serializeForDatabase(spectrumResult),
      simulationTime: this._simulationTime,
      timestamp: Date.now(),
      fatigueLifePrediction: this.fatigueLifePredictor.predictFatigueLife(
        bladeRootLoads.stressAmplitude,
        bladeRootLoads.meanStress,
        { rotationalSpeed: bemtResult.rotationalSpeed, numBlades: this.options.B }
      ),
      turbulenceReport: this.turbulenceAnalyzer.generateTurbulenceReport()
    };

    this._lastResult = result;
    return result;
  }

  simulateTimeStep(meanVelocity, pitchAngle, turbulenceIntensity, dt = 0.02) {
    this._simulationTime += dt;
    return this.calculate(meanVelocity, pitchAngle, turbulenceIntensity);
  }

  runSimulation(meanVelocity, pitchAngle, turbulenceIntensity, duration, sampleRate = 10) {
    const dt = 1 / sampleRate;
    const n = Math.floor(duration * sampleRate);
    const results = [];

    for (let i = 0; i < n; i++) {
      const t = i * dt;
      const result = this.simulateTimeStep(meanVelocity, pitchAngle, turbulenceIntensity, dt);
      results.push(result);
    }

    return {
      duration,
      sampleRate,
      numSamples: n,
      results,
      statistics: this.getStatistics(results)
    };
  }

  getStatistics(results = null) {
    const data = results || this._lastResult ? [this._lastResult] : [];
    if (data.length === 0) return null;

    const powers = data.map(r => r.power);
    const thrusts = data.map(r => r.thrust);
    const velocities = data.map(r => r.instantaneousVelocity);

    const mean = arr => arr.reduce((a, b) => a + b, 0) / arr.length;
    const std = arr => {
      const m = mean(arr);
      return Math.sqrt(arr.reduce((s, v) => s + (v - m) ** 2, 0) / arr.length);
    };

    return {
      sampleCount: data.length,
      power: {
        mean: mean(powers),
        std: std(powers),
        min: Math.min(...powers),
        max: Math.max(...powers),
        coefficientOfVariation: std(powers) / mean(powers)
      },
      thrust: {
        mean: mean(thrusts),
        std: std(thrusts),
        min: Math.min(...thrusts),
        max: Math.max(...thrusts)
      },
      velocity: {
        mean: mean(velocities),
        std: std(velocities)
      },
      turbulenceIntensity: std(velocities) / mean(velocities)
    };
  }

  getFatigueAnalysis(loadType = 'thrust') {
    const history = this.dynamicLoadsModel._loadHistory.map(h => h[loadType] || h.thrust);
    return this.dynamicLoadsModel.calculateFatigueDamage(history);
  }

  getEquivalentFatigueLoad(loadType = 'thrust') {
    const history = this.dynamicLoadsModel._loadHistory.map(h => h[loadType] || h.thrust);
    return this.dynamicLoadsModel.calculateEquivalentFatigueLoad(history);
  }

  getPowerSpectrumFromTimeSeries() {
    const powers = this.powerSpectrumModel._timeSeriesData.map(d => d.power);
    return this.powerSpectrumModel.computeWelchMethod(powers);
  }

  getLoadSpectrum(loadType = 'power') {
    const data = this.powerSpectrumModel._timeSeriesData.map(d => d[loadType]);
    return this.powerSpectrumModel.getLoadSpectrum(data);
  }

  getCavitationMap(velocityRange, depthRange) {
    return this.cavitationModel.getCavitationMap(velocityRange, depthRange);
  }

  getPowerCurve(velocityRange, pitchAngle, turbulenceIntensity = 0.1) {
    return this.bemtModel.calculatePowerCurve(
      velocityRange, pitchAngle, turbulenceIntensity, this.turbulenceModel
    );
  }

  getTimeSeriesData() {
    return {
      loadHistory: this.dynamicLoadsModel._loadHistory,
      powerHistory: this.powerSpectrumModel._timeSeriesData,
      simulationTime: this._simulationTime
    };
  }

  getTurbulenceAnalysis() {
    return this.turbulenceAnalyzer.getComprehensiveStatistics();
  }

  getTurbulenceReport() {
    return this.turbulenceAnalyzer.generateTurbulenceReport();
  }

  getFatigueLifeAssessment(stressSpectrum, rotationalSpeed) {
    return this.fatigueLifePredictor.generateLifeAssessment(stressSpectrum, rotationalSpeed, this.options.B);
  }

  getSNCurveData() {
    return this.fatigueLifePredictor.generateSNCurveData();
  }

  serializePowerSpectrum() {
    return this.powerSpectrumModel.serializeForDatabase(this._lastResult || {});
  }

  deserializePowerSpectrum(jsonString) {
    return this.powerSpectrumModel.deserializeFromDatabase(jsonString);
  }

  reset() {
    this.turbulenceModel.reset();
    this.dynamicLoadsModel.reset();
    this.powerSpectrumModel.reset();
    this.turbulenceAnalyzer.reset();
    this.fatigueLifePredictor.reset();
    this._lastResult = null;
    this._simulationTime = 0;
  }

  clone() {
    return new Hydrodynamics({ ...this.options });
  }

  static getConstants() {
    return { SEA_WATER, TURBINE, FLOW, CAVITATION, SPECTRUM };
  }
}

module.exports = Hydrodynamics;
