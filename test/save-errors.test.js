#!/usr/bin/env node
'use strict';

// save() raises RevisionRequiredError only for the explanation prompt; every
// other failed 206 surfaces the server's message.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const codec = require('../mock/codec');
const protocol = require('../protocol');
const DirectClient = require('../direct');
const { isSessionError } = require('../session');

const { RevisionRequiredError } = DirectClient;
const EXPLANATION = 'Explanation or Reject Reason is required.';

function stubClient(responses) {
  const client = Object.create(DirectClient.prototype);
  client.sid = 'SID';
  client.lastPutId = 0;
  client.periodIdx = 0;
  const parent = new Array(688).fill('');
  parent[3] = '2026-10-18';
  parent[4] = 'O';
  client.parentData = { rowNums: ['0'], rowFlags: ['0'], rows: [parent] };
  const child = new Array(402).fill('');
  client.childData = { rowNums: ['0'], rowFlags: ['0'], rows: [child] };
  client._buildTableRows = () => {};
  client._fetchRevisionDetails = async () => [];
  client._postServlet = async () => responses.shift();
  return client;
}

test('a read-only 206 failure surfaces the server message', async () => {
  const resp = codec.buildResponse([
    { rsKey: 0, cmdCd: 206, rescd: -1, error: 'Timesheet is read only' },
    { rsKey: -1, cmdCd: 507 },
  ]);
  const client = stubClient([resp]);
  await assert.rejects(
    () => client.save(),
    err => {
      assert.ok(!(err instanceof RevisionRequiredError), 'not a revision prompt');
      assert.match(err.message, /Timesheet is read only/);
      return true;
    }
  );
});

test('the explanation error on 206 is a revision prompt', async () => {
  const resp = codec.buildResponse([
    { rsKey: 0, cmdCd: 206, rescd: -1, error: EXPLANATION },
    { rsKey: -1, cmdCd: 507 },
  ]);
  const client = stubClient([resp]);
  await assert.rejects(() => client.save(), RevisionRequiredError);
});

test('finds the 206 result code when it is not the first frame', () => {
  const resp = codec.buildResponse([
    { rsKey: 1, cmdCd: 205, rescd: 12 },
    { rsKey: 0, cmdCd: 205, rescd: 10 },
    { rsKey: 0, cmdCd: 206, rescd: -1, error: EXPLANATION },
    { rsKey: -1, cmdCd: 507 },
  ]);
  const client = Object.create(DirectClient.prototype);
  assert.equal(client._isSaveRevisionRequired(protocol.parseResponse(resp)), true);
});

test('a negative code on another frame is not a revision prompt', () => {
  const resp = codec.buildResponse([
    { rsKey: 0, cmdCd: 206, rescd: 1 },
    { rsKey: 1, cmdCd: 204, rescd: -12, error: EXPLANATION },
    { rsKey: -1, cmdCd: 507 },
  ]);
  const client = Object.create(DirectClient.prototype);
  assert.equal(client._isSaveRevisionRequired(protocol.parseResponse(resp)), false);
});

test('an HTML reply to the 206 is an unknown outcome, not a session error', async () => {
  const client = stubClient([
    '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Transitional//EN"><html><body>x</body></html>',
  ]);
  await assert.rejects(
    () => client.save(),
    err => {
      assert.ok(err instanceof DirectClient.SaveOutcomeUnknownError, err.message);
      assert.equal(isSessionError(err), false);
      assert.match(err.message, /Do not retry/);
      return true;
    }
  );
});

test('an HTML reply to the re-fetch after a save without rows is an unknown outcome', async () => {
  const saved = codec.buildResponse([
    { rsKey: 0, cmdCd: 206 },
    { rsKey: -1, cmdCd: 507 },
  ]);
  const client = stubClient([saved, '<html><body>x</body></html>']);
  await assert.rejects(() => client.save(), DirectClient.SaveOutcomeUnknownError);
});

// The 206 reply of a browser save that Costpoint held on a warning, as
// captured 2026-12-07 (HAR, error slot verbatim). Field 8 of the detail is the
// severity: 2 warning; the revision prompt in captured/prev-period-edit/017
// carries 3.
const FTB_WARNING =
  '\n[2026-12-13] - Warning - You will need to use or reverse your remaining Flexible Time Bank hours prior to signing your final timesheet of the fiscal year: 01/01/2027.';
const FTB_DETAIL = [
  'TMMTIMESHEET',
  '0',
  'TMMTS',
  '17028',
  '-1',
  'EN',
  '-60000',
  'null',
  '2',
  '.0',
  '17028.TMMTS',
  'null',
  false,
  false,
  -60000,
];

function heldResponse(messages) {
  const resp = codec.buildResponse([
    { rsKey: 0, cmdCd: 206, rescd: -1, error: 'placeholder' },
    { rsKey: -1, cmdCd: 507 },
  ]);
  return resp.replace(JSON.stringify([['placeholder', []]]), JSON.stringify(messages));
}

function recordingClient(responses) {
  const client = stubClient(responses);
  const sent = [];
  client._postServlet = async body => {
    sent.push(new URLSearchParams(body));
    return responses.shift();
  };
  return { client, sent };
}

test('a save held on a warning is acknowledged with a bare G=true 206', async () => {
  const acked = codec.buildResponse([
    { rsKey: 0, cmdCd: 206 },
    { rsKey: -1, cmdCd: 507 },
  ]);
  const { client, sent } = recordingClient([heldResponse([[FTB_WARNING, FTB_DETAIL]]), acked, acked]);
  const result = await client.save();
  assert.deepEqual(result.warnings, [FTB_WARNING.trim()]);
  const ack = sent[1];
  assert.ok(ack.get('cmd').startsWith('206ATMMTIMESHEETC\x05DGtrueP\x07C0P\x07UtrueP\x07K0P\x07VtrueP\x07C\x05'));
  assert.equal(ack.get('data').replaceAll('K\x01', ''), '', 'the ack carries no PUT data');
});

test('a 206 error with error severity fails and is not acknowledged', async () => {
  const detail = [...FTB_DETAIL];
  detail[8] = '3';
  const { client, sent } = recordingClient([heldResponse([['Account required', detail]])]);
  await assert.rejects(() => client.save(), /Save error: Account required/);
  assert.equal(sent.length, 1);
});

test('a warning next to an error fails the save', async () => {
  const detail = [...FTB_DETAIL];
  detail[8] = '3';
  const { client, sent } = recordingClient([
    heldResponse([
      [FTB_WARNING, FTB_DETAIL],
      ['Account required', detail],
    ]),
  ]);
  await assert.rejects(() => client.save(), /Account required/);
  assert.equal(sent.length, 1);
});

test('a failed acknowledge fails the save', async () => {
  const refused = codec.buildResponse([
    { rsKey: 0, cmdCd: 206, rescd: -1, error: 'Timesheet is read only' },
    { rsKey: -1, cmdCd: 507 },
  ]);
  const { client } = recordingClient([heldResponse([[FTB_WARNING, FTB_DETAIL]]), refused]);
  await assert.rejects(() => client.save(), /Timesheet is read only/);
});
