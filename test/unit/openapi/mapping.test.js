'use strict';

const assert = require('node:assert/strict');
const { mapDevice, valueFor } = require('./load')('mapping');

describe('Open API state mapping', () => {
    const field = (data, key) => {
        const result = mapDevice(data).find(entry => entry.key === key);
        if (!result) {
            throw new Error('Missing mapped field');
        }
        return result;
    };
    it('preserves actual zero values and false states', () => {
        assert.equal(field({ common: { battery: 0 } }, 'common.battery').val, 0);
        assert.equal(field({ state: { arm: false } }, 'state.arm').val, false);
        assert.equal(field({ state: { arm: false } }, 'state.arm').q, 0);
    });
    it('marks missing values unknown instead of reporting zero or off', () => {
        assert.partialDeepStrictEqual(field({}, 'common.battery'), { val: null, q: 2 });
        assert.partialDeepStrictEqual(field({}, 'state.arm'), { val: null, q: 2 });
    });
    it('does not coerce arrays, booleans or blank strings into measurements', () => {
        assert.equal(valueFor([], 'number'), null);
        assert.equal(valueFor(false, 'number'), null);
        assert.equal(valueFor(' ', 'number'), null);
    });
    it('uses the v3 longitude/latitude mapping and millisecond timestamps', () => {
        const data = { position: { x: '8.5', y: '48.1', ts: 1700000000 } };
        assert.equal(field(data, 'position.longitude').val, 8.5);
        assert.equal(field(data, 'position.latitude').val, 48.1);
        assert.equal(field(data, 'position.ts').val, 1700000000000);
    });
    it('does not label a beacon percentage as battery voltage', () => {
        assert.equal(field({ common: { battery: 70, battery_type: 'percent' } }, 'common.battery').common.unit, '%');
        assert.equal(field({ common: { battery: 12, battery_type: 'volt' } }, 'common.battery').common.unit, 'V');
        assert.equal(Object.hasOwn(field({ common: { battery: 12 } }, 'common.battery').common, 'unit'), false);
    });
    it('does not report an undocumented online status as offline', () => {
        assert.partialDeepStrictEqual(field({ status: 0 }, 'online'), { val: null, q: 2 });
    });
    it('marks a missing balance unknown after a previous result', () => {
        assert.partialDeepStrictEqual(field({}, 'balance.entries'), { val: null, q: 2 });
    });
    it('never exposes unknown fields or authentication secrets as states', () => {
        const result = mapDevice({ skey: 'private', cookie: 'private', password: 'private', common: { ctemp: 18 } });
        assert.equal(
            result.some(entry => /skey|password|cookie/.test(entry.key)),
            false,
        );
        assert.ok(!JSON.stringify(result).includes('private'));
    });
    it('keeps SIM balance values and their currency together', () => {
        const data = { balance: [{ key: 'active', value: 0, currency: 'EUR', token: 'private' }] };
        const balances = JSON.parse(String(field(data, 'balance.entries').val));
        assert.partialDeepStrictEqual(balances[0], { key: 'active', value: 0, currency: 'EUR' });
        assert.equal(Object.hasOwn(balances[0], 'token'), false);
    });
});
