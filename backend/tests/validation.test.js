const test = require('node:test');
const assert = require('node:assert/strict');
const { validateNewOrder } = require('../index');

test('accepts a valid laundry order', () => {
  const result = validateNewOrder({
    customer_name: 'Budi',
    service_id: 1,
    weight: 2.5
  });
  assert.equal(result.valid, true);
  assert.deepEqual(result.value, {
    customerName: 'Budi',
    serviceId: 1,
    weight: 2.5
  });
});

test('rejects an empty customer name', () => {
  const result = validateNewOrder({
    customer_name: '  ',
    service_id: 1,
    weight: 2
  });
  assert.equal(result.valid, false);
});

test('rejects invalid service identifiers', () => {
  const result = validateNewOrder({
    customer_name: 'Budi',
    service_id: -1,
    weight: 2
  });
  assert.equal(result.valid, false);
});

test('rejects zero, negative, non-numeric, and excessive weight', () => {
  for (const weight of [0, -1, 'abc', 101]) {
    assert.equal(validateNewOrder({
      customer_name: 'Budi',
      service_id: 1,
      weight
    }).valid, false);
  }
});

const { isValidName, isValidPhone } = require('../index');

test('accepts realistic names (incl. Unicode) and rejects markup payloads', () => {
  for (const ok of ['Budi', "Siti Nur'aini", 'Dr. Andi, S.T.', 'José Müller', 'Guest Customer']) {
    assert.equal(isValidName(ok), true, ok);
  }
  for (const bad of ['', '<script>alert(1);</script>', 'a"b', 'x'.repeat(101), '{{7*7}}', 'name;DROP']) {
    assert.equal(isValidName(bad), false, bad);
  }
});

test('accepts phone numbers and rejects non-numeric payloads', () => {
  for (const ok of ['081234567890', '+62 812-3456-7890']) assert.equal(isValidPhone(ok), true, ok);
  for (const bad of ['', 'customers', '../../etc/passwd', '<script>', '12345', '1'.repeat(25)]) {
    assert.equal(isValidPhone(bad), false, bad);
  }
});
