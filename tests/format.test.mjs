// node --test tests/      the .nb.md format and the importers, no browser needed
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parseNbMd, serializeNbMd, savedElements } from '../host/nbmd.js';
import { toNbMd } from '../host/importers.js';

const shape = (d) => d.cells.map((c) => [c.kind, c.lang, c.source]);
const examples = new URL('../host/examples/', import.meta.url);

test('every example survives a save, twice', () => {
  for (const f of fs.readdirSync(examples).filter((n) => n.endsWith('.nb.md'))) {
    const doc = parseNbMd(fs.readFileSync(new URL(f, examples), 'utf8'));
    assert.ok(doc.cells.length, f);
    assert.ok(doc.cells.every((c) => c.kind === 'markdown' || c.lang === 'python'), `${f}: Python only`);
    const saved = serializeNbMd(doc);
    assert.deepEqual(shape(parseNbMd(saved)), shape(doc), f);
    assert.equal(serializeNbMd(parseNbMd(saved)), saved, f);
  }
});

test('a code cell is Python with or without the language word', () => {
  for (const head of ['{jupyter.code-cell}', 'python {jupyter.code-cell}', '{code-cell}', '{jupyter.code-cell execution_count=3 id=ab12}']) {
    const [c] = parseNbMd('```' + head + '\nx = 1\n```\n').cells;
    assert.deepEqual([c.kind, c.lang, c.source], ['code', 'python', 'x = 1'], head);
  }
});

test('ids, metadata and saved outputs written by another tool are kept', () => {
  const src = '---\nmetadata:\n  kernelspec:\n    language: python\n---\n\n```python {jupyter.code-cell id=ab12}\n---\ntags: [hide]\n---\n\nprint(1)\n```\n\n```{jupyter.output output_type=stream}\n---\nname: stdout\n---\n1\n```\n\n+++ {"slide": true}\n\nDone\n';
  const doc = parseNbMd(src);
  assert.deepEqual(shape(doc), [['code', 'python', 'print(1)'], ['markdown', undefined, 'Done']]);
  assert.deepEqual(savedElements(doc.cells[0]), [{ type: 'raw', text: '1' }]);
  assert.equal(serializeNbMd(doc), src);
});

test('saved images show, saved HTML does not', () => {
  const doc = parseNbMd('```{jupyter.code-cell}\nx\n```\n```{jupyter.output output_type=display_data}\n{"text/html": "<script>1</script>"}\n{"image/png": "aGk="}\n```\n');
  assert.deepEqual(savedElements(doc.cells[0]), [{ type: 'image', src: 'data:image/png;base64,aGk=' }]);
});

test('other languages are kept, and are not Python', () => {
  assert.equal(parseNbMd('```matlab {jupyter.code-cell}\nx = 1;\n```\n').cells[0].lang, 'matlab');
  assert.equal(parseNbMd('---\nkernelspec:\n  language: julia\n---\n```{jupyter.code-cell}\nx\n```\n').cells[0].lang, 'julia');
});

test('a fence inside prose or inside code does not split a cell', () => {
  const prose = '````\n```python {jupyter.code-cell}\nx\n```\n````';
  assert.deepEqual(shape(parseNbMd(prose)), [['markdown', undefined, prose]]);
  const doc = { cells: [{ kind: 'code', lang: 'python', source: 's = """\n```\n"""' }] };
  assert.equal(parseNbMd(serializeNbMd(doc)).cells[0].source, doc.cells[0].source);
});

test('Jupyter, a script and Quarto give the same code', () => {
  const [a, b, c] = ['ipynb', 'py', 'qmd'].map((e) => {
    const f = `damped-wave.${e}`;
    return parseNbMd(toNbMd(fs.readFileSync(new URL(`import/${f}`, examples), 'utf8'), f)).cells.filter((x) => x.kind === 'code').map((x) => x.source.replace('%matplotlib inline\n', ''));
  });
  assert.equal(a.length, 2);
  assert.deepEqual(a, b); assert.deepEqual(a, c);
});
