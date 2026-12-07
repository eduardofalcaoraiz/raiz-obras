const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync(require.resolve('../index.html'), 'utf8');
const selectors = new Map(['ci-m-obra-id', 'zo-obra-id'].map(id => [id, { value: '' }]));
const context = vm.createContext({
  document: { getElementById: id => selectors.get(id) },
  escHtml: value => value.replace(/[<&"]/g, ch => ({ '<': '&lt;', '&': '&amp;', '"': '&quot;' })[ch]),
  obras: [
    { id: 11, nome: 'Cidade Alta', subtitulo_obra: 'Nova ala' },
    { id: 12, nome: 'Cidade Alta', subtitulo_obra: ' Bloco infantil & reforma ' },
    { id: 13, nome: 'Alfa', subtitulo_obra: 'alfa' },
    { id: 14, nome: 'Beta' },
  ],
});
for (const [start, end] of [['obraSelectLabel', 'capexSetObraEscopo'], ['populateZeevObraSelect', 'setZeevObraEscopo']]) {
  const from = html.indexOf('function ' + start + '(');
  const to = html.indexOf('function ' + end + '(', from);
  assert.ok(from >= 0 && to > from);
  vm.runInContext(html.slice(from, to), context);
}
context.populateCapexObraSelect(12);
context.populateZeevObraSelect('11');
const [capex, zeev] = [...selectors.values()];
assert.equal(capex.innerHTML, zeev.innerHTML);
assert.match(capex.innerHTML, /value="12">Cidade Alta \u00b7 Bloco infantil &amp; reforma/);
assert.match(capex.innerHTML, /value="11">Cidade Alta \u00b7 Nova ala/);
assert.match(capex.innerHTML, /value="13">Alfa<\/option>.*value="14">Beta<\/option>/);
assert.equal(capex.value, '12');
assert.equal(zeev.value, '11');
assert.equal(context.obras[0].id, 11);
console.log('PASS: both work selectors distinguish subtitles and preserve selected IDs');
