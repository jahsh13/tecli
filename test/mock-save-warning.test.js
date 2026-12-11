'use strict';

// A save that Costpoint holds on a warning (the 2026-12-07 Flexible Time Bank
// notice) commits once the client acknowledges it, like the browser. The same
// hold can land on the 206 of a sign or a Correct.

const { test, describe, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { startMock } = require('./mock-helper');

const FTB_WARNING =
  '[2026-12-13] - Warning - You will need to use or reverse your remaining Flexible Time Bank hours prior to signing your final timesheet of the fiscal year: 01/01/2027.';

describe('mock save held on a warning', () => {
  let mock;
  beforeEach(async () => {
    mock = await startMock();
  });
  afterEach(() => mock.stop());

  test('save acknowledges the warning, commits and reports it', async () => {
    mock.warnSave(0, FTB_WARNING);
    const cp = await mock.launch();
    await cp.set(0, 15, 10.5);
    const result = await cp.save();
    assert.deepEqual(result.warnings, [FTB_WARNING]);
    assert.equal((await mock.launch()).getData().projects[0].hours[15], 10.5);
  });

  test('a real save error still fails with the warning set', async () => {
    mock.warnSave(0, FTB_WARNING);
    mock.failSave(0, 'Timesheet is read only');
    const cp = await mock.launch();
    await cp.set(0, 15, 10.5);
    await assert.rejects(() => cp.save(), /Timesheet is read only/);
    assert.equal((await mock.launch()).getData().projects[0].hours[15], 8);
  });

  test('a save without a warning reports none', async () => {
    const cp = await mock.launch();
    await cp.set(0, 15, 4);
    assert.deepEqual((await cp.save()).warnings, []);
  });

  test('sign acknowledges the warning, signs and reports it', async () => {
    mock.warnSave(0, FTB_WARNING);
    const cp = await mock.launch();
    const result = await cp.sign();
    assert.deepEqual(result.warnings, [FTB_WARNING]);
    assert.equal(cp.getData().timesheetStatusCode, 'S');
    assert.equal(mock.db.period(0).status, 'S');
  });

  test('a real sign error still fails with the warning set', async () => {
    mock.warnSave(0, FTB_WARNING);
    mock.failSave(0, 'Timesheet is read only');
    const cp = await mock.launch();
    await assert.rejects(() => cp.sign(), /Timesheet is read only/);
    assert.equal(mock.db.period(0).status, 'O');
  });

  test('Correct acknowledges the warning and the next save reports it', async () => {
    mock.warnSave(1, FTB_WARNING);
    const cp = await mock.launch();
    await cp.selectPeriod(1);
    await cp.set(0, 5, 4);
    assert.equal(mock.db.period(1).status, 'O');
    await assert.rejects(() => cp.save(), { name: 'RevisionRequiredError' });
    const result = await cp.saveWithExplanation('late correction');
    assert.deepEqual(result.warnings, [FTB_WARNING]);
  });
});
