import { test } from 'node:test';
import assert from 'node:assert/strict';
import { supplierFromUrl } from '../src/shared.js';

test('agrupa o fornecedor pelo domínio do link', () => {
  assert.equal(supplierFromUrl('https://www.LojaContas.com.br/pedido/123?x=1'), 'lojacontas.com.br');
  assert.equal(supplierFromUrl('lojacontas.com.br/produto'), 'lojacontas.com.br');
  assert.equal(supplierFromUrl('http://perfis.example#topo'), 'perfis.example');
  assert.equal(supplierFromUrl('  '), '');
  assert.equal(supplierFromUrl(null), '');
});
