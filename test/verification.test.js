const http = require('http');

const Hydrodynamics = require('../hydrodynamics');

const BASE_URL = 'http://localhost:3001';

function postCalc(velocity, pitchAngle, turbulenceIntensity) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({ velocity, pitchAngle, turbulenceIntensity });
    const options = {
      hostname: 'localhost',
      port: 3001,
      path: '/api/calculate',
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }
    };
    const req = http.request(options, res => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try { resolve(JSON.parse(data)); }
        catch (e) { reject(new Error(`解析失败: ${data.slice(0, 200)}`)); }
      });
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

function getSnapshots(limit = 50) {
  return new Promise((resolve, reject) => {
    http.get(`${BASE_URL}/api/snapshots?limit=${limit}`, res => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try { resolve(JSON.parse(data)); }
        catch (e) { reject(new Error(`解析失败: ${data.slice(0, 200)}`)); }
      });
    }).on('error', reject);
  });
}

function mean(arr) {
  return arr.reduce((a, b) => a + b, 0) / arr.length;
}

function stdDev(arr) {
  const m = mean(arr);
  const variance = arr.reduce((sum, v) => sum + (v - m) ** 2, 0) / arr.length;
  return Math.sqrt(variance);
}

function covariance(x, y) {
  const mx = mean(x);
  const my = mean(y);
  return x.reduce((sum, xi, i) => sum + (xi - mx) * (y[i] - my), 0) / x.length;
}

function pearsonCorrelation(x, y) {
  const sx = stdDev(x);
  const sy = stdDev(y);
  if (sx === 0 || sy === 0) return 0;
  return covariance(x, y) / (sx * sy);
}

async function runTest1() {
  const testName = '测试1: 湍流强度从5%到20%变化时功率标准差是否增加';
  console.log(`\n${'='.repeat(70)}`);
  console.log(testName);
  console.log('='.repeat(70));
  
  const turbulenceLevels = [0.05, 0.10, 0.15, 0.20];
  const samplesPerLevel = 200;
  const velocity = 2.0;
  const pitchAngle = 5;
  
  const results = {};
  const assertionResults = [];
  const failures = [];
  
  for (const ti of turbulenceLevels) {
    const powers = [];
    const powerStds = [];
    
    for (let i = 0; i < samplesPerLevel; i++) {
      try {
        const res = await postCalc(velocity, pitchAngle, ti);
        powers.push(res.power);
        powerStds.push(res.powerStd);
      } catch (e) {
        failures.push({ turbulence: ti, sample: i, error: e.message });
      }
    }
    
    results[ti] = {
      powerMean: mean(powers),
      powerStd: stdDev(powers),
      reportedPowerStd: mean(powerStds),
      sampleCount: powers.length,
      minPower: Math.min(...powers),
      maxPower: Math.max(...powers)
    };
    
    console.log(`\n  TI=${(ti * 100).toFixed(0)}%:`);
    console.log(`    样本数: ${powers.length}`);
    console.log(`    功率均值: ${mean(powers).toFixed(2)} W`);
    console.log(`    功率实测标准差: ${stdDev(powers).toFixed(2)} W`);
    console.log(`    功率范围: [${Math.min(...powers).toFixed(2)}, ${Math.max(...powers).toFixed(2)}] W`);
    console.log(`    后端报告powerStd: ${mean(powerStds).toFixed(2)} W`);
  }
  
  console.log('\n  ---- 断言 ----');
  
  const ti05Std = results[0.05].powerStd;
  const ti10Std = results[0.10].powerStd;
  const ti15Std = results[0.15].powerStd;
  const ti20Std = results[0.20].powerStd;
  
  const a1 = ti10Std > ti05Std;
  const a1desc = `TI=10%功率标准差(${ti10Std.toFixed(2)}) > TI=5%(${ti05Std.toFixed(2)})`;
  assertionResults.push({ assert: 'A1', desc: a1desc, pass: a1 });
  if (!a1) failures.push({ assert: 'A1', desc: a1desc });
  console.log(`  [${a1 ? 'PASS' : 'FAIL'}] ${a1desc}`);
  
  const a2 = ti15Std > ti10Std;
  const a2desc = `TI=15%功率标准差(${ti15Std.toFixed(2)}) > TI=10%(${ti10Std.toFixed(2)})`;
  assertionResults.push({ assert: 'A2', desc: a2desc, pass: a2 });
  if (!a2) failures.push({ assert: 'A2', desc: a2desc });
  console.log(`  [${a2 ? 'PASS' : 'FAIL'}] ${a2desc}`);
  
  const a3 = ti20Std > ti15Std;
  const a3desc = `TI=20%功率标准差(${ti20Std.toFixed(2)}) > TI=15%(${ti15Std.toFixed(2)})`;
  assertionResults.push({ assert: 'A3', desc: a3desc, pass: a3 });
  if (!a3) failures.push({ assert: 'A3', desc: a3desc });
  console.log(`  [${a3 ? 'PASS' : 'FAIL'}] ${a3desc}`);
  
  const a4 = ti20Std > ti05Std;
  const a4desc = `TI=20%功率标准差(${ti20Std.toFixed(2)}) > TI=5%(${ti05Std.toFixed(2)}) — 单调递增`;
  assertionResults.push({ assert: 'A4', desc: a4desc, pass: a4 });
  if (!a4) failures.push({ assert: 'A4', desc: a4desc });
  console.log(`  [${a4 ? 'PASS' : 'FAIL'}] ${a4desc}`);
  
  const tiArray = turbulenceLevels.map(ti => results[ti].powerStd);
  const tiValues = turbulenceLevels;
  const corr = pearsonCorrelation(tiValues, tiArray);
  const a5 = corr > 0.8;
  const a5desc = `功率标准差与湍流强度的Pearson相关系数 r=${corr.toFixed(4)} > 0.8 (强正相关)`;
  assertionResults.push({ assert: 'A5', desc: a5desc, pass: a5 });
  if (!a5) failures.push({ assert: 'A5', desc: a5desc });
  console.log(`  [${a5 ? 'PASS' : 'FAIL'}] ${a5desc}`);
  
  const a6 = ti20Std > ti05Std * 2;
  const a6desc = `TI=20%标准差(${ti20Std.toFixed(2)}) > TI=5%标准差的2倍(${(ti05Std * 2).toFixed(2)}) — 显著差异`;
  assertionResults.push({ assert: 'A6', desc: a6desc, pass: a6 });
  if (!a6) failures.push({ assert: 'A6', desc: a6desc });
  console.log(`  [${a6 ? 'PASS' : 'FAIL'}] ${a6desc}`);
  
  return { testName, assertionResults, failures };
}

async function runTest2() {
  const testName = '测试2: 流速从1到3m/s变化时功率是否立方增加';
  console.log(`\n${'='.repeat(70)}`);
  console.log(testName);
  console.log('='.repeat(70));
  
  const velocities = [1.0, 1.5, 2.0, 2.5, 3.0];
  const samplesPerVelocity = 20;
  const pitchAngle = 5;
  const ti = 0.02;
  
  const results = {};
  const assertionResults = [];
  const failures = [];
  
  for (const v of velocities) {
    const powers = [];
    for (let i = 0; i < samplesPerVelocity; i++) {
      try {
        const res = await postCalc(v, pitchAngle, ti);
        powers.push(res.power);
      } catch (e) {
        failures.push({ velocity: v, sample: i, error: e.message });
      }
    }
    results[v] = {
      powerMean: mean(powers),
      powerStd: stdDev(powers),
      sampleCount: powers.length
    };
    console.log(`\n  V=${v.toFixed(1)} m/s:`);
    console.log(`    功率均值: ${mean(powers).toFixed(2)} W`);
    console.log(`    功率实测标准差: ${stdDev(powers).toFixed(2)} W`);
  }
  
  const P1 = results[1.0].powerMean;
  const P1_5 = results[1.5].powerMean;
  const P2 = results[2.0].powerMean;
  const P2_5 = results[2.5].powerMean;
  const P3 = results[3.0].powerMean;
  
  const idealRatio_1_5 = (1.5 ** 3) / (1.0 ** 3);
  const idealRatio_2 = (2.0 ** 3) / (1.0 ** 3);
  const idealRatio_2_5 = (2.5 ** 3) / (1.0 ** 3);
  const idealRatio_3 = (3.0 ** 3) / (1.0 ** 3);
  
  const actualRatio_1_5 = P1_5 / P1;
  const actualRatio_2 = P2 / P1;
  const actualRatio_2_5 = P2_5 / P1;
  const actualRatio_3 = P3 / P1;
  
  console.log('\n  ---- 功率比对比 (实际 vs 理想v³比) ----');
  console.log(`  V=1.5: 实际比=${actualRatio_1_5.toFixed(3)}, 理想v³比=${idealRatio_1_5.toFixed(3)}, 偏差=${((actualRatio_1_5 / idealRatio_1_5 - 1) * 100).toFixed(1)}%`);
  console.log(`  V=2.0: 实际比=${actualRatio_2.toFixed(3)}, 理想v³比=${idealRatio_2.toFixed(3)}, 偏差=${((actualRatio_2 / idealRatio_2 - 1) * 100).toFixed(1)}%`);
  console.log(`  V=2.5: 实际比=${actualRatio_2_5.toFixed(3)}, 理想v³比=${idealRatio_2_5.toFixed(3)}, 偏差=${((actualRatio_2_5 / idealRatio_2_5 - 1) * 100).toFixed(1)}%`);
  console.log(`  V=3.0: 实际比=${actualRatio_3.toFixed(3)}, 理想v³比=${idealRatio_3.toFixed(3)}, 偏差=${((actualRatio_3 / idealRatio_3 - 1) * 100).toFixed(1)}%`);
  
  console.log('\n  ---- 断言 ----');
  
  const logPowers = velocities.map(v => Math.log(results[v].powerMean));
  const logVelocities = velocities.map(v => Math.log(v));
  const exponent = covariance(logVelocities, logPowers) / covariance(logVelocities, logVelocities);
  const a1 = exponent > 2.5 && exponent < 3.5;
  const a1desc = `P-v指数(对数回归斜率)=${exponent.toFixed(4)}, 预期接近3.0 (2.5 < n < 3.5)`;
  assertionResults.push({ assert: 'B1', desc: a1desc, pass: a1 });
  if (!a1) failures.push({ assert: 'B1', desc: a1desc });
  console.log(`  [${a1 ? 'PASS' : 'FAIL'}] ${a1desc}`);
  
  const dev1_5 = Math.abs(actualRatio_1_5 / idealRatio_1_5 - 1);
  const a2 = dev1_5 < 0.15;
  const a2desc = `V=1.5功率比偏差=${(dev1_5 * 100).toFixed(1)}% < 15% (实际${actualRatio_1_5.toFixed(3)} vs 理想${idealRatio_1_5.toFixed(3)})`;
  assertionResults.push({ assert: 'B2', desc: a2desc, pass: a2 });
  if (!a2) failures.push({ assert: 'B2', desc: a2desc });
  console.log(`  [${a2 ? 'PASS' : 'FAIL'}] ${a2desc}`);
  
  const dev2 = Math.abs(actualRatio_2 / idealRatio_2 - 1);
  const a3 = dev2 < 0.15;
  const a3desc = `V=2.0功率比偏差=${(dev2 * 100).toFixed(1)}% < 15% (实际${actualRatio_2.toFixed(3)} vs 理想${idealRatio_2.toFixed(3)})`;
  assertionResults.push({ assert: 'B3', desc: a3desc, pass: a3 });
  if (!a3) failures.push({ assert: 'B3', desc: a3desc });
  console.log(`  [${a3 ? 'PASS' : 'FAIL'}] ${a3desc}`);
  
  const dev3 = Math.abs(actualRatio_3 / idealRatio_3 - 1);
  const a4 = dev3 < 0.15;
  const a4desc = `V=3.0功率比偏差=${(dev3 * 100).toFixed(1)}% < 15% (实际${actualRatio_3.toFixed(3)} vs 理想${idealRatio_3.toFixed(3)})`;
  assertionResults.push({ assert: 'B4', desc: a4desc, pass: a4 });
  if (!a4) failures.push({ assert: 'B4', desc: a4desc });
  console.log(`  [${a4 ? 'PASS' : 'FAIL'}] ${a4desc}`);
  
  const a5 = P3 > P2 && P2 > P1_5 && P1_5 > P1;
  const a5desc = `功率随流速单调递增: P(1.0)=${P1.toFixed(0)} < P(1.5)=${P1_5.toFixed(0)} < P(2.0)=${P2.toFixed(0)} < P(3.0)=${P3.toFixed(0)}`;
  assertionResults.push({ assert: 'B5', desc: a5desc, pass: a5 });
  if (!a5) failures.push({ assert: 'B5', desc: a5desc });
  console.log(`  [${a5 ? 'PASS' : 'FAIL'}] ${a5desc}`);
  
  const a6 = actualRatio_3 > 10;
  const a6desc = `V=3/V=1功率比=${actualRatio_3.toFixed(2)} > 10 (接近27=3³)`;
  assertionResults.push({ assert: 'B6', desc: a6desc, pass: a6 });
  if (!a6) failures.push({ assert: 'B6', desc: a6desc });
  console.log(`  [${a6 ? 'PASS' : 'FAIL'}] ${a6desc}`);
  
  return { testName, assertionResults, failures };
}

async function runTest3() {
  const testName = '测试3: 统一水动力框架模块完整性验证';
  console.log(`\n${'='.repeat(70)}`);
  console.log(testName);
  console.log('='.repeat(70));
  
  const assertionResults = [];
  const failures = [];
  
  console.log('\n  直接测试Hydrodynamics类...');
  const hydro = new Hydrodynamics();
  
  const a0 = hydro.turbulenceModel !== undefined && 
              hydro.bemtModel !== undefined &&
              hydro.cavitationModel !== undefined &&
              hydro.dynamicLoadsModel !== undefined &&
              hydro.powerSpectrumModel !== undefined;
  const a0desc = `所有5个水动力模块已加载: ${a0 ? '是' : '否'}`;
  assertionResults.push({ assert: 'D0', desc: a0desc, pass: a0 });
  if (!a0) failures.push({ assert: 'D0', desc: a0desc });
  console.log(`  [${a0 ? 'PASS' : 'FAIL'}] ${a0desc}`);
  
  console.log('\n  ---- 模块功能验证 ----');
  
  const tiResult = hydro.turbulenceModel.generateTurbulentVelocity(2.0, 0.1);
  const a1 = tiResult > 1.0 && tiResult < 3.0;
  const a1desc = `湍流速度生成在合理范围内: ${tiResult.toFixed(3)} m/s`;
  assertionResults.push({ assert: 'D1', desc: a1desc, pass: a1 });
  if (!a1) failures.push({ assert: 'D1', desc: a1desc });
  console.log(`  [${a1 ? 'PASS' : 'FAIL'}] ${a1desc}`);
  
  const cavNum = hydro.cavitationModel.calculateCavitationNumber(10.0);
  const a2 = cavNum > 0 && cavNum < 5;
  const a2desc = `高流速10m/s时空化数合理: σ=${cavNum.toFixed(3)}`;
  assertionResults.push({ assert: 'D2', desc: a2desc, pass: a2 });
  if (!a2) failures.push({ assert: 'D2', desc: a2desc });
  console.log(`  [${a2 ? 'PASS' : 'FAIL'}] ${a2desc}`);
  
  const cavRisk = hydro.cavitationModel.assessRisk(cavNum);
  const a3 = cavRisk.level >= 2;
  const a3desc = `高流速时空化风险等级>=2: 等级=${cavRisk.level} (${cavRisk.name})`;
  assertionResults.push({ assert: 'D3', desc: a3desc, pass: a3 });
  if (!a3) failures.push({ assert: 'D3', desc: a3desc });
  console.log(`  [${a3 ? 'PASS' : 'FAIL'}] ${a3desc}`);
  
  const calcResult = hydro.calculate(2.0, 5, 0.1);
  const a4 = calcResult.instantaneousVelocity !== undefined && 
              calcResult.velocityFluctuation !== undefined;
  const a4desc = `脉动速度相关字段存在: 瞬时=${calcResult.instantaneousVelocity?.toFixed(3)}, 脉动=${calcResult.velocityFluctuation?.toFixed(3)}`;
  assertionResults.push({ assert: 'D4', desc: a4desc, pass: a4 });
  if (!a4) failures.push({ assert: 'D4', desc: a4desc });
  console.log(`  [${a4 ? 'PASS' : 'FAIL'}] ${a4desc}`);
  
  const a5 = calcResult.thrustDynamic !== undefined &&
              calcResult.torqueDynamic !== undefined;
  const a5desc = `动态载荷字段存在: 动推力=${calcResult.thrustDynamic?.toFixed(0)}N, 动扭矩=${calcResult.torqueDynamic?.toFixed(0)}N·m`;
  assertionResults.push({ assert: 'D5', desc: a5desc, pass: a5 });
  if (!a5) failures.push({ assert: 'D5', desc: a5desc });
  console.log(`  [${a5 ? 'PASS' : 'FAIL'}] ${a5desc}`);
  
  const a6 = calcResult.bladeRootLoads !== undefined &&
              calcResult.bladeRootLoads.rootBendingMoment !== undefined &&
              calcResult.bladeRootLoads.stressAmplitude !== undefined &&
              !isNaN(calcResult.bladeRootLoads.stressAmplitude);
  const a6desc = `叶片根载荷字段存在: 弯矩=${calcResult.bladeRootLoads?.rootBendingMoment?.toFixed(0)}N·m, 应力幅=${calcResult.bladeRootLoads?.stressAmplitude?.toFixed(0)}Pa`;
  assertionResults.push({ assert: 'D6', desc: a6desc, pass: a6 });
  if (!a6) failures.push({ assert: 'D6', desc: a6desc });
  console.log(`  [${a6 ? 'PASS' : 'FAIL'}] ${a6desc}`);
  
  const a7 = calcResult.powerSpectrum !== undefined &&
              Array.isArray(calcResult.powerSpectrum) &&
              calcResult.powerSpectrum.length > 0;
  const a7desc = `功率谱数组存在: 长度=${calcResult.powerSpectrum?.length}`;
  assertionResults.push({ assert: 'D7', desc: a7desc, pass: a7 });
  if (!a7) failures.push({ assert: 'D7', desc: a7desc });
  console.log(`  [${a7 ? 'PASS' : 'FAIL'}] ${a7desc}`);
  
  const a8 = calcResult.spectrumSerialized !== undefined &&
              typeof calcResult.spectrumSerialized === 'string';
  const a8desc = `序列化频谱数据存在: 长度=${calcResult.spectrumSerialized?.length}字符`;
  assertionResults.push({ assert: 'D8', desc: a8desc, pass: a8 });
  if (!a8) failures.push({ assert: 'D8', desc: a8desc });
  console.log(`  [${a8 ? 'PASS' : 'FAIL'}] ${a8desc}`);
  
  const a9 = calcResult.bladePassingFrequency !== undefined &&
              calcResult.rotationalFrequency !== undefined;
  const a9desc = `特征频率字段存在: 叶频=${calcResult.bladePassingFrequency?.toFixed(3)}Hz, 转频=${calcResult.rotationalFrequency?.toFixed(3)}Hz`;
  assertionResults.push({ assert: 'D9', desc: a9desc, pass: a9 });
  if (!a9) failures.push({ assert: 'D9', desc: a9desc });
  console.log(`  [${a9 ? 'PASS' : 'FAIL'}] ${a9desc}`);
  
  hydro.simulateTimeStep(2.0, 5, 0.1, 0.02);
  hydro.simulateTimeStep(2.0, 5, 0.1, 0.02);
  const fatigue = hydro.getFatigueAnalysis('thrust');
  const a10 = fatigue !== undefined && fatigue.damage !== undefined;
  const a10desc = `疲劳分析功能正常: 累计损伤=${fatigue.damage.toExponential(2)}`;
  assertionResults.push({ assert: 'D10', desc: a10desc, pass: a10 });
  if (!a10) failures.push({ assert: 'D10', desc: a10desc });
  console.log(`  [${a10 ? 'PASS' : 'FAIL'}] ${a10desc}`);
  
  const eqLoad = hydro.getEquivalentFatigueLoad('thrust');
  const a11 = eqLoad !== undefined && eqLoad.equivalentLoad !== undefined;
  const a11desc = `等效疲劳载荷计算正常: Feq=${eqLoad.equivalentLoad.toFixed(0)}N`;
  assertionResults.push({ assert: 'D11', desc: a11desc, pass: a11 });
  if (!a11) failures.push({ assert: 'D11', desc: a11desc });
  console.log(`  [${a11 ? 'PASS' : 'FAIL'}] ${a11desc}`);
  
  hydro.reset();
  const a12 = hydro._simulationTime === 0;
  const a12desc = `模型重置功能正常: 仿真时间重置为0`;
  assertionResults.push({ assert: 'D12', desc: a12desc, pass: a12 });
  if (!a12) failures.push({ assert: 'D12', desc: a12desc });
  console.log(`  [${a12 ? 'PASS' : 'FAIL'}] ${a12desc}`);
  
  return { testName, assertionResults, failures };
}

async function runTest4() {
  const testName = '测试4: 后端功率快照是否已增加功率谱数值';
  console.log(`\n${'='.repeat(70)}`);
  console.log(testName);
  console.log('='.repeat(70));
  
  const assertionResults = [];
  const failures = [];
  
  console.log('\n  发送计算请求以生成快照...');
  const calcRes = await postCalc(2.0, 5, 0.1);
  console.log(`  计算结果: power=${calcRes.power.toFixed(2)}, powerStd=${calcRes.powerStd.toFixed(2)}`);
  
  const snapshots = await getSnapshots(5);
  console.log(`  获取到${snapshots.length}条快照`);
  
  if (snapshots.length === 0) {
    const desc = '快照数据不为空';
    assertionResults.push({ assert: 'C0', desc, pass: false });
    failures.push({ assert: 'C0', desc });
    console.log(`  [FAIL] ${desc}`);
    return { testName, assertionResults, failures };
  }
  
  const s = snapshots[0];
  console.log(`  最新快照字段: ${Object.keys(s).join(', ')}`);
  console.log(`  cavitation_number: ${s.cavitation_number}`);
  console.log(`  cavitation_risk: ${s.cavitation_risk}`);
  console.log(`  turbulence_intensity: ${s.turbulence_intensity}`);
  console.log(`  power_std: ${s.power_std}`);
  console.log(`  power_spectrum (前100字符): ${(s.power_spectrum || '').slice(0, 100)}...`);
  
  console.log('\n  ---- 断言 ----');
  
  const a1 = s.power_spectrum !== null && s.power_spectrum !== undefined;
  const a1desc = `power_spectrum字段存在: ${a1 ? '是' : '否'}`;
  assertionResults.push({ assert: 'C1', desc: a1desc, pass: a1 });
  if (!a1) failures.push({ assert: 'C1', desc: a1desc });
  console.log(`  [${a1 ? 'PASS' : 'FAIL'}] ${a1desc}`);
  
  let spectrumData = null;
  if (a1) {
    try {
      spectrumData = JSON.parse(s.power_spectrum);
    } catch (e) {
      // not valid JSON
    }
  }
  
  const a2 = spectrumData !== null;
  const a2desc = `power_spectrum可解析为JSON: ${a2 ? '是' : '否'}`;
  assertionResults.push({ assert: 'C2', desc: a2desc, pass: a2 });
  if (!a2) failures.push({ assert: 'C2', desc: a2desc });
  console.log(`  [${a2 ? 'PASS' : 'FAIL'}] ${a2desc}`);
  
  const a3 = spectrumData && Array.isArray(spectrumData.spectrum) && spectrumData.spectrum.length > 0;
  const a3desc = `spectrum数组存在且非空: ${a3 ? `长度=${spectrumData.spectrum.length}` : '否'}`;
  assertionResults.push({ assert: 'C3', desc: a3desc, pass: !!a3 });
  if (!a3) failures.push({ assert: 'C3', desc: a3desc });
  console.log(`  [${a3 ? 'PASS' : 'FAIL'}] ${a3desc}`);
  
  const a4 = spectrumData && Array.isArray(spectrumData.frequencies) && spectrumData.frequencies.length > 0;
  const a4desc = `frequencies数组存在且非空: ${a4 ? `长度=${spectrumData.frequencies.length}` : '否'}`;
  assertionResults.push({ assert: 'C4', desc: a4desc, pass: !!a4 });
  if (!a4) failures.push({ assert: 'C4', desc: a4desc });
  console.log(`  [${a4 ? 'PASS' : 'FAIL'}] ${a4desc}`);
  
  const a5 = typeof s.power_std === 'number' && s.power_std > 0;
  const a5desc = `power_std字段为正数: ${a5 ? s.power_std.toFixed(4) : `值=${s.power_std}`}`;
  assertionResults.push({ assert: 'C5', desc: a5desc, pass: a5 });
  if (!a5) failures.push({ assert: 'C5', desc: a5desc });
  console.log(`  [${a5 ? 'PASS' : 'FAIL'}] ${a5desc}`);
  
  const a6 = typeof s.cavitation_number === 'number' && s.cavitation_number > 0;
  const a6desc = `cavitation_number字段为正数: ${a6 ? s.cavitation_number.toFixed(4) : `值=${s.cavitation_number}`}`;
  assertionResults.push({ assert: 'C6', desc: a6desc, pass: a6 });
  if (!a6) failures.push({ assert: 'C6', desc: a6desc });
  console.log(`  [${a6 ? 'PASS' : 'FAIL'}] ${a6desc}`);
  
  const a7 = typeof s.cavitation_risk === 'number' && s.cavitation_risk >= 0;
  const a7desc = `cavitation_risk字段为非负整数: ${a7 ? s.cavitation_risk : `值=${s.cavitation_risk}`}`;
  assertionResults.push({ assert: 'C7', desc: a7desc, pass: a7 });
  if (!a7) failures.push({ assert: 'C7', desc: a7desc });
  console.log(`  [${a7 ? 'PASS' : 'FAIL'}] ${a7desc}`);
  
  const a8 = typeof s.turbulence_intensity === 'number' && s.turbulence_intensity > 0;
  const a8desc = `turbulence_intensity字段为正数: ${a8 ? s.turbulence_intensity.toFixed(4) : `值=${s.turbulence_intensity}`}`;
  assertionResults.push({ assert: 'C8', desc: a8desc, pass: a8 });
  if (!a8) failures.push({ assert: 'C8', desc: a8desc });
  console.log(`  [${a8 ? 'PASS' : 'FAIL'}] ${a8desc}`);
  
  if (a3 && a4) {
    const specLen = spectrumData.spectrum.length;
    const freqLen = spectrumData.frequencies.length;
    const a9 = specLen === freqLen;
    const a9desc = `spectrum长度(${specLen}) == frequencies长度(${freqLen})`;
    assertionResults.push({ assert: 'C9', desc: a9desc, pass: a9 });
    if (!a9) failures.push({ assert: 'C9', desc: a9desc });
    console.log(`  [${a9 ? 'PASS' : 'FAIL'}] ${a9desc}`);
    
    const specSum = spectrumData.spectrum.reduce((a, b) => a + b, 0);
    const a10 = Math.abs(specSum - 1.0) < 0.05;
    const a10desc = `归一化功率谱总和≈1.0: 实际=${specSum.toFixed(4)}`;
    assertionResults.push({ assert: 'C10', desc: a10desc, pass: a10 });
    if (!a10) failures.push({ assert: 'C10', desc: a10desc });
    console.log(`  [${a10 ? 'PASS' : 'FAIL'}] ${a10desc}`);
    
    const hasDominant = typeof spectrumData.dominantFrequency === 'number' && spectrumData.dominantFrequency > 0;
    const a11 = hasDominant;
    const a11desc = `dominantFrequency存在且为正数: ${spectrumData.dominantFrequency}`;
    assertionResults.push({ assert: 'C11', desc: a11desc, pass: a11 });
    if (!a11) failures.push({ assert: 'C11', desc: a11desc });
    console.log(`  [${a11 ? 'PASS' : 'FAIL'}] ${a11desc}`);
  }
  
  return { testName, assertionResults, failures };
}

async function main() {
  console.log('╔══════════════════════════════════════════════════════════════════╗');
  console.log('║   潮流能水轮机水动力模拟 - 统一水动力框架重构验证测试         ║');
  console.log('╚══════════════════════════════════════════════════════════════════╝');
  
  try {
    await postCalc(2.0, 5, 0.1);
    console.log('✓ 服务器连接正常\n');
  } catch (e) {
    console.error(`✗ 服务器连接失败: ${e.message}`);
    console.error('  请确保服务器运行在 http://localhost:3001');
    process.exit(1);
  }
  
  const allResults = [];
  const allFailures = [];
  
  try {
    const r1 = await runTest1();
    allResults.push(r1);
    allFailures.push(...r1.failures);
  } catch (e) {
    console.error(`测试1异常: ${e.message}`);
    allFailures.push({ test: 1, error: e.message });
  }
  
  try {
    const r2 = await runTest2();
    allResults.push(r2);
    allFailures.push(...r2.failures);
  } catch (e) {
    console.error(`测试2异常: ${e.message}`);
    allFailures.push({ test: 2, error: e.message });
  }
  
  try {
    const r3 = await runTest3();
    allResults.push(r3);
    allFailures.push(...r3.failures);
  } catch (e) {
    console.error(`测试3异常: ${e.message}`);
    allFailures.push({ test: 3, error: e.message });
  }
  
  try {
    const r4 = await runTest4();
    allResults.push(r4);
    allFailures.push(...r4.failures);
  } catch (e) {
    console.error(`测试4异常: ${e.message}`);
    allFailures.push({ test: 4, error: e.message });
  }
  
  console.log('\n\n');
  console.log('╔══════════════════════════════════════════════════════════════════╗');
  console.log('║                      测试结果汇总                              ║');
  console.log('╚══════════════════════════════════════════════════════════════════╝');
  
  let totalPass = 0;
  let totalFail = 0;
  
  for (const r of allResults) {
    const pass = r.assertionResults.filter(a => a.pass).length;
    const fail = r.assertionResults.filter(a => !a.pass).length;
    totalPass += pass;
    totalFail += fail;
    console.log(`\n  ${r.testName}`);
    console.log(`    通过: ${pass}  失败: ${fail}`);
  }
  
  console.log('\n  ─────────────────────────────');
  console.log(`  总计: 通过 ${totalPass} / 失败 ${totalFail} / 合计 ${totalPass + totalFail}`);
  console.log(`  通过率: ${((totalPass / (totalPass + totalFail)) * 100).toFixed(1)}%`);
  
  if (allFailures.length > 0) {
    console.log('\n\n');
    console.log('╔══════════════════════════════════════════════════════════════════╗');
    console.log('║                      失败用例明细                              ║');
    console.log('╚══════════════════════════════════════════════════════════════════╝');
    for (const f of allFailures) {
      console.log(`\n  [${f.assert || 'ERR'}] ${f.desc || f.error || JSON.stringify(f)}`);
    }
  } else {
    console.log('\n  ✓ 所有断言全部通过!');
  }
  
  console.log('\n');
  process.exit(totalFail > 0 ? 1 : 0);
}

main();
