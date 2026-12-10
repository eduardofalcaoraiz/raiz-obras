const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { stripTypeScriptTypes } = require('node:module');
const { join } = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const { date } = require('./capex-cycle.js');

const source = readFileSync(join(__dirname, '../supabase/functions/zeev-capex-sync/index.ts'), 'utf8');
const start = source.indexOf('async function registerCapexItems(');
const registration = stripTypeScriptTypes(source.slice(start, source.indexOf('\n}', start) + 2));
const cycleStart = source.indexOf('function ticketCapexCycle(');
const cycle = stripTypeScriptTypes(source.slice(cycleStart, source.indexOf('\n}', cycleStart) + 2));

function fixture({ stored, budget = 100 } = {}) {
  const writes = [];
  const lookups = [];
  const ctx = vm.createContext({
    parseTicketIdList: () => [123],
    restAll: async () => [{ id: 1, nome: 'Unidade A' }],
    findTargetCapexUnit: (units) => units[0],
    rest: async (path, options) => {
      if (!options) return [];
      writes.push([path, options.method, JSON.parse(options.body)]);
      if (options.method === 'POST') return [{ id: 7 }];
      return [];
    },
    ticketDigits: String,
    dateOnly: date,
    normKey: (value) => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(),
    fieldNames: (field) => [field.name, field.label].filter(Boolean),
    loadTicketsByIds: async () => new Map(stored ? [[123, stored]] : []),
    loadGenericTicketFromZeev: async (ticket) => {
      lookups.push(['generic', ticket.zeev_instance_id]);
      return { ...ticket, pedido: 'Servico' };
    },
    loadRegisterTicketFromKnownFlow: async (ticket, flow) => {
      lookups.push(['known', ticket.zeev_instance_id, flow]);
      return { ...ticket, pedido: 'Servico' };
    },
    consolidateLinkedFinanceCapex: async () => ({ done: false }),
    capexPayloadFromTicket: (ticket) => ({ pedido: ticket.pedido, orcamento: budget, aprovado: true }),
  });
  vm.runInContext(`${cycle}\n${registration}`, ctx);
  return {
    writes,
    lookups,
    run: async (input = {}) => JSON.parse(JSON.stringify(await ctx.registerCapexItems({
      ticketIds: '123', unidadeName: 'Unidade A', ano: 2026, fileLimit: 0, ...input,
    }))),
  };
}

test('missing snapshot uses the generic Zeev lookup when no flow is supplied', async () => {
  const f = fixture();
  const result = await f.run();
  assert.deepEqual(f.lookups, [['generic', 123]]);
  assert.deepEqual(result.errors, []);
  assert.equal(result.inserted[0].valor, 100);
});

test('missing snapshot uses the known-flow lookup when a flow is supplied', async () => {
  const f = fixture();
  const result = await f.run({ flow_id: '365' });
  assert.deepEqual(f.lookups, [['known', 123, 365]]);
  assert.deepEqual(result.errors, []);
  assert.equal(result.inserted[0].valor, 100);
});

test('zero resolved budget neither inserts an approved item nor updates the queue', async () => {
  const f = fixture({ stored: { zeev_instance_id: 123, pedido: 'Servico' }, budget: 0 });
  const result = await f.run();
  assert.deepEqual(f.lookups, []);
  assert.deepEqual(f.writes, []);
  assert.deepEqual(result.inserted, []);
  assert.deepEqual(result.skipped, [{ tr: 123, reason: 'valor_nao_encontrado_no_zeev' }]);
});

test('legacy batch leaves multi-year installments for the transactional registration flow', async () => {
  const f = fixture({ stored: { zeev_instance_id: 123, pedido: 'Servico', pagamento_json: { parcelas: [
    { numero: 1, vencimento: '2026-12-20', valor: 50 },
    { numero: 2, vencimento: '2027-01-20', valor: 50 },
  ] } } });
  assert.deepEqual((await f.run()).skipped, [{ tr: 123, reason: 'vencimentos_do_ciclo_a_conferir' }]);
  assert.deepEqual(f.writes, []);
});
