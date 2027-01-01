import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkName, subjectNames } from '../lib/subjects.ts';

test('asignaturas: une la lista guardada y las que solo aparecen en clases', () => {
  assert.deepEqual(subjectNames({ 'Física': { lang: 'es', terms: '' } }, [{ subject: 'Álgebra' }, {}, { subject: 'Física' }]), ['Álgebra', 'Física']);
});
test('asignaturas: nombres vacíos o repetidos', () => {
  assert.ok('error' in checkName('  ', []));
  assert.ok('error' in checkName('algebra', ['Álgebra']));
  assert.deepEqual(checkName(' álgebra  II ', ['Álgebra']), { name: 'álgebra II' });
  assert.deepEqual(checkName('ÁLGEBRA', ['Álgebra'], 'Álgebra'), { name: 'ÁLGEBRA' });
});
