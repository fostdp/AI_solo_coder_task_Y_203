const express = require('express');
const cors = require('cors');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();
const Hydrodynamics = require('./hydrodynamics');
const { FLOW, CAVITATION } = require('./hydrodynamics/constants');

const app = express();
const PORT = 3001;

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public'), { etag: false, maxAge: 0 }));
app.use((req, res, next) => {
  if (req.url.endsWith('.js') || req.url.endsWith('.css')) {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  }
  next();
});

const db = new sqlite3.Database('./data/turbine.db', (err) => {
  if (err) {
    console.error('数据库连接失败:', err.message);
  } else {
    console.log('数据库连接成功');
  }
});

const hydrodynamics = new Hydrodynamics();

function checkColumn(table, column, type) {
  db.all(`PRAGMA table_info(${table})`, [], (err, rows) => {
    if (err) return;
    const exists = rows.some(row => row.name === column);
    if (!exists) {
      db.run(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`, (err) => {
        if (err) console.log(`列 ${column} 已存在或添加失败`);
      });
    }
  });
}

db.serialize(() => {
  db.run(`
    CREATE TABLE IF NOT EXISTS flow_params (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      velocity REAL NOT NULL,
      pitch_angle REAL NOT NULL,
      turbulence_intensity REAL NOT NULL DEFAULT 0.1,
      instantaneous_velocity REAL,
      velocity_fluctuation REAL,
      timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS power_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      velocity REAL NOT NULL,
      pitch_angle REAL NOT NULL,
      power REAL NOT NULL,
      power_dynamic REAL,
      thrust REAL NOT NULL,
      thrust_dynamic REAL,
      torque REAL,
      torque_dynamic REAL,
      rotational_speed REAL NOT NULL,
      omega REAL,
      tip_speed_ratio REAL,
      thrust_coefficient REAL,
      power_coefficient REAL,
      cavitation_number REAL,
      cavitation_risk INTEGER DEFAULT 0,
      cavitation_description TEXT,
      power_spectrum TEXT,
      power_spectrum_full TEXT,
      turbulence_intensity REAL DEFAULT 0.1,
      power_std REAL,
      dominant_frequency REAL,
      blade_passing_freq REAL,
      rotational_freq REAL,
      bending_moment REAL,
      stress_amplitude REAL,
      fatigue_damage REAL,
      instantaneous_velocity REAL,
      velocity_fluctuation REAL,
      noise_spl REAL,
      noise_level REAL,
      simulation_time REAL,
      timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  const columnsToAdd = [
    ['power_snapshots', 'power_dynamic', 'REAL'],
    ['power_snapshots', 'thrust_dynamic', 'REAL'],
    ['power_snapshots', 'torque', 'REAL'],
    ['power_snapshots', 'torque_dynamic', 'REAL'],
    ['power_snapshots', 'omega', 'REAL'],
    ['power_snapshots', 'tip_speed_ratio', 'REAL'],
    ['power_snapshots', 'thrust_coefficient', 'REAL'],
    ['power_snapshots', 'power_coefficient', 'REAL'],
    ['power_snapshots', 'cavitation_description', 'TEXT'],
    ['power_snapshots', 'power_spectrum_full', 'TEXT'],
    ['power_snapshots', 'dominant_frequency', 'REAL'],
    ['power_snapshots', 'blade_passing_freq', 'REAL'],
    ['power_snapshots', 'rotational_freq', 'REAL'],
    ['power_snapshots', 'bending_moment', 'REAL'],
    ['power_snapshots', 'stress_amplitude', 'REAL'],
    ['power_snapshots', 'fatigue_damage', 'REAL'],
    ['power_snapshots', 'instantaneous_velocity', 'REAL'],
    ['power_snapshots', 'velocity_fluctuation', 'REAL'],
    ['power_snapshots', 'noise_spl', 'REAL'],
    ['power_snapshots', 'noise_level', 'REAL'],
    ['power_snapshots', 'simulation_time', 'REAL'],
    ['flow_params', 'instantaneous_velocity', 'REAL'],
    ['flow_params', 'velocity_fluctuation', 'REAL']
  ];

  columnsToAdd.forEach(([table, column, type]) => checkColumn(table, column, type));
});

function validateParams(velocity, pitchAngle, turbulenceIntensity) {
  const errors = [];
  
  if (velocity === undefined) {
    errors.push('缺少流速参数');
  } else if (velocity < FLOW.MIN_VELOCITY || velocity > FLOW.MAX_VELOCITY) {
    errors.push(`流速应在 ${FLOW.MIN_VELOCITY}-${FLOW.MAX_VELOCITY} m/s 之间`);
  }
  
  if (pitchAngle === undefined) {
    errors.push('缺少桨距角参数');
  } else if (pitchAngle < FLOW.MIN_PITCH_ANGLE || pitchAngle > FLOW.MAX_PITCH_ANGLE) {
    errors.push(`桨距角应在 ${FLOW.MIN_PITCH_ANGLE}-${FLOW.MAX_PITCH_ANGLE}° 之间`);
  }
  
  if (turbulenceIntensity !== undefined && (turbulenceIntensity < FLOW.MIN_TURBULENCE || turbulenceIntensity > FLOW.MAX_TURBULENCE)) {
    errors.push(`湍流强度应在 ${FLOW.MIN_TURBULENCE * 100}%-${FLOW.MAX_TURBULENCE * 100}% 之间`);
  }
  
  return errors;
}

app.post('/api/calculate', (req, res) => {
  const { velocity, pitchAngle, turbulenceIntensity = FLOW.DEFAULT_TURBULENCE, duration, sampleRate } = req.body;
  
  const errors = validateParams(velocity, pitchAngle, turbulenceIntensity);
  if (errors.length > 0) {
    return res.status(400).json({ error: errors.join('; ') });
  }
  
  const turbulence = Math.max(FLOW.MIN_TURBULENCE, Math.min(FLOW.MAX_TURBULENCE, turbulenceIntensity));
  
  let result;
  
  if (duration && duration > 0) {
    const sr = sampleRate || 10;
    result = hydrodynamics.runSimulation(velocity, pitchAngle, turbulence, duration, sr);
  } else {
    result = hydrodynamics.calculate(velocity, pitchAngle, turbulence);
  }
  
  db.run(
    `INSERT INTO flow_params (velocity, pitch_angle, turbulence_intensity, instantaneous_velocity, velocity_fluctuation) VALUES (?, ?, ?, ?, ?)`,
    [velocity, pitchAngle, turbulence, result.instantaneousVelocity, result.velocityFluctuation],
    function(err) {
      if (err) {
        console.error('插入流场参数失败:', err);
      }
    }
  );
  
  const spectrumJson = JSON.stringify({
    spectrum: result.powerSpectrum,
    frequencies: result.powerFrequencies,
    dominantFrequency: result.dominantFrequency,
    peaks: result.spectrumPeaks,
    powerStd: result.powerStd,
    bladePassingFreq: result.bladePassingFrequency,
    rotationalFreq: result.rotationalFrequency
  });
  
  const fatigueDamage = result.bladeRootLoads ? hydrodynamics.getFatigueAnalysis('bendingMoment').damage : 0;
  
  db.run(
    `INSERT INTO power_snapshots (
      velocity, pitch_angle, power, power_dynamic, thrust, thrust_dynamic, torque, torque_dynamic,
      rotational_speed, omega, tip_speed_ratio, thrust_coefficient, power_coefficient,
      cavitation_number, cavitation_risk, cavitation_description,
      power_spectrum, power_spectrum_full, turbulence_intensity, power_std,
      dominant_frequency, blade_passing_freq, rotational_freq,
      bending_moment, stress_amplitude, fatigue_damage,
      instantaneous_velocity, velocity_fluctuation,
      noise_spl, noise_level, simulation_time
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      velocity, pitchAngle, result.power, result.powerDynamic, result.thrust, result.thrustDynamic,
      result.torque, result.torqueDynamic, result.rotationalSpeed, result.omega, result.tipSpeedRatio,
      result.thrustCoefficient, result.powerCoefficient, result.cavitationNumber, result.cavitationRisk,
      result.cavitationDescription, spectrumJson, result.spectrumSerialized, turbulence, result.powerStd,
      result.dominantFrequency, result.bladePassingFrequency, result.rotationalFrequency,
      result.bladeRootLoads?.rootBendingMoment, result.bladeRootLoads?.stressAmplitude, fatigueDamage,
      result.instantaneousVelocity, result.velocityFluctuation,
      result.noiseLevel?.spl, result.noiseLevel?.intensity, result.simulationTime
    ],
    function(err) {
      if (err) {
        console.error('插入功率快照失败:', err);
      }
    }
  );
  
  res.json(result);
});

app.post('/api/simulate', (req, res) => {
  const { velocity, pitchAngle, turbulenceIntensity = FLOW.DEFAULT_TURBULENCE, duration = 10, sampleRate = 10 } = req.body;
  
  const errors = validateParams(velocity, pitchAngle, turbulenceIntensity);
  if (errors.length > 0) {
    return res.status(400).json({ error: errors.join('; ') });
  }
  
  const turbulence = Math.max(FLOW.MIN_TURBULENCE, Math.min(FLOW.MAX_TURBULENCE, turbulenceIntensity));
  const simulation = hydrodynamics.runSimulation(velocity, pitchAngle, turbulence, duration, sampleRate);
  
  simulation.results.forEach((result, i) => {
    if (i % Math.max(1, Math.floor(sampleRate / 2)) === 0) {
      db.run(
        `INSERT INTO power_snapshots (velocity, pitch_angle, power, thrust, rotational_speed, cavitation_number, cavitation_risk, power_spectrum, turbulence_intensity, power_std, simulation_time) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          velocity, pitchAngle, result.power, result.thrust, result.rotationalSpeed,
          result.cavitationNumber, result.cavitationRisk,
          JSON.stringify({ spectrum: result.powerSpectrum, frequencies: result.powerFrequencies }),
          turbulence, result.powerStd, result.simulationTime
        ]
      );
    }
  });
  
  res.json(simulation);
});

app.post('/api/fatigue', (req, res) => {
  const { loadType = 'thrust' } = req.body;
  
  try {
    const fatigue = hydrodynamics.getFatigueAnalysis(loadType);
    const equivalentLoad = hydrodynamics.getEquivalentFatigueLoad(loadType);
    const loadStats = hydrodynamics.dynamicLoadsModel.getLoadStatistics();
    
    res.json({
      fatigue,
      equivalentLoad,
      loadStatistics: loadStats,
      loadType
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/spectrum', (req, res) => {
  const { loadType = 'power', method = 'welch' } = req.body;
  
  try {
    let spectrum;
    if (method === 'welch') {
      spectrum = hydrodynamics.getPowerSpectrumFromTimeSeries();
    } else {
      spectrum = hydrodynamics.getLoadSpectrum(loadType);
    }
    
    const stats = hydrodynamics.powerSpectrumModel.getTimeSeriesStatistics();
    
    res.json({
      spectrum,
      statistics: stats,
      method,
      loadType
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/cavitation-map', (req, res) => {
  const vMin = parseFloat(req.query.vMin) || 0.5;
  const vMax = parseFloat(req.query.vMax) || 5;
  const vStep = parseFloat(req.query.vStep) || 0.5;
  const dMin = parseFloat(req.query.dMin) || 5;
  const dMax = parseFloat(req.query.dMax) || 30;
  const dStep = parseFloat(req.query.dStep) || 5;
  
  const velocities = [];
  const depths = [];
  
  for (let v = vMin; v <= vMax; v += vStep) velocities.push(v);
  for (let d = dMin; d <= dMax; d += dStep) depths.push(d);
  
  const map = hydrodynamics.getCavitationMap(velocities, depths);
  res.json({ velocities, depths, map });
});

app.get('/api/power-curve', (req, res) => {
  const vMin = parseFloat(req.query.vMin) || 0.5;
  const vMax = parseFloat(req.query.vMax) || 5;
  const vStep = parseFloat(req.query.vStep) || 0.2;
  const pitchAngle = parseFloat(req.query.pitchAngle) || FLOW.DEFAULT_PITCH_ANGLE;
  const turbulenceIntensity = parseFloat(req.query.turbulenceIntensity) || FLOW.DEFAULT_TURBULENCE;
  
  const velocities = [];
  for (let v = vMin; v <= vMax; v += vStep) velocities.push(v);
  
  const curve = hydrodynamics.getPowerCurve(velocities, pitchAngle, turbulenceIntensity);
  res.json({ velocities, pitchAngle, turbulenceIntensity, curve });
});

app.get('/api/snapshots', (req, res) => {
  const limit = parseInt(req.query.limit) || 50;
  db.all(
    `SELECT * FROM power_snapshots ORDER BY timestamp DESC LIMIT ?`,
    [limit],
    (err, rows) => {
      if (err) {
        console.error('查询快照失败:', err);
        return res.status(500).json({ error: '查询失败' });
      }
      res.json(rows);
    }
  );
});

app.get('/api/snapshots/:id/spectrum', (req, res) => {
  const id = parseInt(req.params.id);
  db.get(
    `SELECT power_spectrum_full, power_spectrum FROM power_snapshots WHERE id = ?`,
    [id],
    (err, row) => {
      if (err) {
        console.error('查询频谱失败:', err);
        return res.status(500).json({ error: '查询失败' });
      }
      if (!row) {
        return res.status(404).json({ error: '快照不存在' });
      }
      
      let spectrumData = null;
      if (row.power_spectrum_full) {
        spectrumData = hydrodynamics.deserializePowerSpectrum(row.power_spectrum_full);
      }
      if (!spectrumData && row.power_spectrum) {
        try {
          spectrumData = JSON.parse(row.power_spectrum);
        } catch (e) {
          spectrumData = null;
        }
      }
      
      res.json({ id, spectrumData });
    }
  );
});

app.get('/api/flow-params', (req, res) => {
  const limit = parseInt(req.query.limit) || 50;
  db.all(
    `SELECT * FROM flow_params ORDER BY timestamp DESC LIMIT ?`,
    [limit],
    (err, rows) => {
      if (err) {
        console.error('查询流场参数失败:', err);
        return res.status(500).json({ error: '查询失败' });
      }
      res.json(rows);
    }
  );
});

app.get('/api/statistics', (req, res) => {
  db.all(
    `SELECT 
      AVG(power) as avg_power, MAX(power) as max_power, MIN(power) as min_power,
      AVG(thrust) as avg_thrust, MAX(thrust) as max_thrust,
      AVG(rotational_speed) as avg_rpm,
      AVG(cavitation_number) as avg_cavitation,
      AVG(turbulence_intensity) as avg_ti,
      AVG(power_std) as avg_power_std,
      AVG(fatigue_damage) as avg_fatigue,
      COUNT(*) as total_snapshots,
      SUM(CASE WHEN cavitation_risk >= 2 THEN 1 ELSE 0 END) as cavitation_events
    FROM power_snapshots`,
    [],
    (err, row) => {
      if (err) {
        return res.status(500).json({ error: '查询失败' });
      }
      res.json(row[0]);
    }
  );
});

app.delete('/api/snapshots', (req, res) => {
  db.run(`DELETE FROM power_snapshots`, function(err) {
    if (err) {
      console.error('清空功率快照失败:', err);
      return res.status(500).json({ error: '清空失败' });
    }
    
    db.run(`DELETE FROM flow_params`, function(err) {
      if (err) {
        console.error('清空流场参数失败:', err);
        return res.status(500).json({ error: '清空失败' });
      }
      hydrodynamics.reset();
      res.json({ message: '数据已清空，水动力模型已重置' });
    });
  });
});

app.delete('/api/reset', (req, res) => {
  hydrodynamics.reset();
  res.json({ message: '水动力模型已重置，内部状态已清除' });
});

app.post('/api/turbulence-analysis', (req, res) => {
  try {
    const stats = hydrodynamics.getTurbulenceAnalysis();
    const report = hydrodynamics.getTurbulenceReport();
    res.json({ statistics: stats, report });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.post('/api/fatigue-life', (req, res) => {
  const { stressAmplitude, meanStress, rotationalSpeed } = req.body;

  try {
    if (stressAmplitude !== undefined && meanStress !== undefined) {
      const prediction = hydrodynamics.fatigueLifePredictor.predictFatigueLife(
        stressAmplitude,
        meanStress,
        { rotationalSpeed: rotationalSpeed || 20, numBlades: 3 }
      );
      const snCurve = hydrodynamics.getSNCurveData();
      res.json({ prediction, snCurve });
    } else if (hydrodynamics._lastResult) {
      const r = hydrodynamics._lastResult;
      const prediction = hydrodynamics.fatigueLifePredictor.predictFatigueLife(
        r.bladeRootLoads.stressAmplitude,
        r.bladeRootLoads.meanStress,
        { rotationalSpeed: r.rotationalSpeed, numBlades: 3 }
      );
      const snCurve = hydrodynamics.getSNCurveData();
      res.json({ prediction, snCurve });
    } else {
      res.status(400).json({ error: '需要提供应力幅和平均应力，或先执行计算' });
    }
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/sn-curve', (req, res) => {
  try {
    const snCurve = hydrodynamics.getSNCurveData();
    res.json({ snCurve, material: MATERIAL.STEEL });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/flow-field', (req, res) => {
  const velocity = parseFloat(req.query.velocity) || 2.0;
  const turbulenceIntensity = parseFloat(req.query.turbulenceIntensity) || 0.1;
  const gridX = parseInt(req.query.gridX) || 20;
  const gridY = parseInt(req.query.gridY) || 10;

  try {
    const field = hydrodynamics.turbulenceModel.generateTurbulenceField(
      velocity, turbulenceIntensity, gridX * gridY
    );

    const wakeField = [];
    const turbineX = Math.floor(gridX * 0.3);
    const Ct = 0.8;
    const k = 0.04;
    for (let j = 0; j < gridY; j++) {
      for (let i = turbineX; i < gridX; i++) {
        const x = (i - turbineX) * 10;
        const D = 10;
        const deficit = Ct / (2 * Math.pow(1 + k * x / D, 2));
        const wakeV = velocity * (1 - deficit);
        const turbulenceLocal = turbulenceIntensity * (1 + 0.5 * deficit);
        wakeField.push({ i, j, wakeVelocity: wakeV, deficit, turbulenceLocal });
      }
    }

    res.json({ velocity, turbulenceIntensity, gridX, gridY, field, wakeField });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

app.get('/api/health', (req, res) => {
  const stats = hydrodynamics.getTimeSeriesData();
  res.json({
    status: 'ok',
    simulationTime: stats.simulationTime,
    sampleCount: stats.loadHistory.length,
    models: {
      turbulence: true,
      bemt: true,
      cavitation: true,
      dynamicLoads: true,
      powerSpectrum: true,
      turbulenceAnalyzer: true,
      fatigueLifePredictor: true
    },
    database: true
  });
});

app.listen(PORT, () => {
  console.log(`服务器运行在 http://localhost:${PORT}`);
  console.log(`潮流能水轮机模拟系统 - 统一水动力框架版本`);
  console.log(`已加载模块: 湍流模型 | BEMT理论 | 空化分析 | 动态载荷 | 功率谱分析 | 湍流统计 | 疲劳寿命`);
  console.log(`请在浏览器中打开 http://localhost:${PORT}`);
});
