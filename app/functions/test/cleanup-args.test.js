'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const { parseArgs } = require('../scripts/cleanup-args');

test('is a dry run unless --apply is given', () => {
  assert.deepEqual(parseArgs(['--project', 'demo-x']), {
    project: 'demo-x',
    apply: false,
  });
  assert.equal(parseArgs(['--apply', '--project', 'demo-x']).apply, true);
});

for (const argv of [
  [],
  ['--apply'],
  ['--project'],
  ['--project', '--apply'],
  ['--project', 'demo-x', '--aply'],
  ['--project', 'a', '--project', 'b'],
  ['demo-x', '--apply'],
]) {
  test(`refuses [${argv.join(' ')}]`, () => {
    assert.ok(parseArgs(argv).error);
  });
}
