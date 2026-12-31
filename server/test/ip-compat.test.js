import test from 'node:test';
import assert from 'node:assert/strict';
import ip from 'ip';

test('IP compatibility shim preserves tracker address conversion APIs', () => {
  const ipv4 = ip.toBuffer('8.8.8.8');
  assert.deepEqual([...ipv4], [8, 8, 8, 8]);
  assert.equal(ip.toString(ipv4), '8.8.8.8');

  const ipv6 = ip.toBuffer('2606:4700:4700::1111');
  assert.equal(ip.toString(ipv6), '2606:4700:4700::1111');
});

test('IP compatibility shim rejects non-public and mapped-private addresses', () => {
  for (const address of [
    '127.0.0.1',
    '10.0.0.1',
    '192.168.1.1',
    '169.254.1.1',
    '::1',
    '::ffff:127.0.0.1',
    '::ffff:10.0.0.1',
    'not-an-ip'
  ]) {
    assert.equal(ip.isPublic(address), false, `${address} must not be public`);
  }
  assert.equal(ip.isPublic('8.8.8.8'), true);
  assert.equal(ip.isPublic('2606:4700:4700::1111'), true);
});

test('IP compatibility shim validates address formats', () => {
  assert.equal(ip.isV4Format('8.8.8.8'), true);
  assert.equal(ip.isV4Format('8.8.8'), false);
  assert.equal(ip.isV6Format('2606:4700:4700::1111'), true);
  assert.equal(ip.isV6Format('not-an-ip'), false);
});
