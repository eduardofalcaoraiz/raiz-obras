const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const html = read('index.html');
const dashboards = read('scripts/dashboards.js');
const block = (source, start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start) + start.length));

test('dashboard builds only visible payment controls and exports every row', () => {
  let controls = 0;
  const exports = new Map();
  const ctx = vm.createContext({ exports, date: String, badge: String, note: String,
    button: () => ++controls, cash: v => ({ text: v }), table: (_headers, rows) => rows.length,
    cell: (html, text) => ({ html, text }) });
  const run = vm.runInContext(block(dashboards, ' function paymentTable(', ' function portfolio(') + '\npaymentTable', ctx);
  const rows = Array.from({ length: 60 }, (_, i) => ({ i, due: '2026-12-10', value: i || null,
    p: { ben: 'Fornecedor', ticketRaiz: 100000 + i }, o: { id: 1, nome: 'Obra' }, state: 'upcoming' }));
  assert.match(run(rows, 'full', 8), /8 de 60/);
  assert.equal(controls, 8);
  assert.equal(exports.get('full').rows.length, 60);
  assert.equal(exports.get('full').rows[0][1], 100059);
  assert.equal(exports.get('full').rows[59][5], 'N\u00e3o informado');
});

test('CAPEX pregrouped budgets and normal lookup use the same total rules', () => {
  const ctx = vm.createContext({ capexUnitKey: v => v.toLowerCase(), capexActiveItems: items => items.filter(x => !x.cancelled),
    capexSaldoMarca: row => row.marca, capexSaldos: [
      { ano: 2026, marca: 'QI', unidade: 'Rio', valor: 200 }, { ano: 2026, marca: 'QI', unidade: 'Niteroi', valor: 300 },
      { ano: 2027, marca: 'QI', unidade: 'Rio', valor: 600 }, { ano: 2026, marca: 'MATRIZ', unidade: 'Rio', valor: 100 },
    ] });
  const budget = vm.runInContext(block(html, 'function capexSaldoRows(', 'function capexPendenciaLabel(') + '\ncapexBudgetStats', ctx);
  const items = [{ orcamento: 400 }, { orcamento: 1000, cancelled: true }];
  const normal = budget(items, { ano: 2026, marca: 'QI' });
  const grouped = budget(items, null, ctx.capexSaldos.slice(0, 2));
  assert.deepEqual(grouped, normal);
  assert.equal(normal.saldo, 100);
  assert.equal(budget(items, { ano: 2027, unidade: 'RIO' }).autorizado, 600);
});

test('editor opens before document loading and waits for it before writing', () => {
  const open = block(html, 'async function openPagModal(', 'function closePagModal(');
  const save = block(html, 'async function savePagForm(', 'const paymentDocUploadLocks');
  assert.ok(open.indexOf('classList.add("show")') < open.indexOf('ensurePaymentHeavyFields('));
  assert.match(save, /await ensurePaymentHeavyFields\(oldPag\)/);
  assert.match(save, /pagFormVersion!==formVersion/);
  assert.ok(save.indexOf('await ensurePaymentHeavyFields(oldPag)') < save.indexOf('await persist('));
  assert.match(save, /await applyPastDuePaidCheck/);
});
