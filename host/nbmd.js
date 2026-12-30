/* .nb.md: read and write a Markdown Jupyter notebook (JEP #103).
 *
 * A document is a list of cells:
 *   markdown   prose, split by a `+++` line
 *   code       a fenced block tagged `{jupyter.code-cell}`
 *
 *     ```python {jupyter.code-cell}
 *     f = nr.slider("frequency", 1, 8, 2)
 *     ```
 *
 * Code is Python. The language word is optional when reading, and `{code-cell}`
 * (MyST, Jupytext) is accepted. A cell in another language is kept as it is and
 * never run.
 *
 * What this app does not use, it carries through unchanged: cell ids and other
 * parameters in the braces, cell metadata, `+++` metadata and saved outputs.
 */

const FENCE = /^(`{3,})\s*([\w+-]+)?\s*(?:\{([^\s}]+)([^]*)\})?\s*$/;
const isCell = (tag) => tag === 'jupyter.code-cell' || tag === 'code-cell';
const PYTHON = new Set(['python', 'python3', 'py', 'ipython', 'ipython3', 'pyodide']);
export const isPython = (lang) => PYTHON.has(String(lang || '').toLowerCase());

let _id = 0;
const nextId = () => `c${++_id}`;

export const newCell = (kind, source = '', extra = {}) =>
  ({ id: nextId(), kind, ...(kind === 'code' ? { lang: 'python' } : {}), source, ...extra });

// The language of unlabelled cells: the header's kernelspec, else Python.
function headerLang(frontmatter) {
  const m = /^\s*(?:language|kernel):[ \t]*["']?([\w+-]+)/m.exec(frontmatter || '');
  return !m || isPython(m[1]) ? 'python' : m[1].toLowerCase();
}

export function parseNbMd(text) {
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n');
  let i = 0;
  let frontmatter = null;
  if (lines[0] === '---') {
    const end = lines.indexOf('---', 1);
    if (end > 0) { frontmatter = lines.slice(1, end).join('\n'); i = end + 1; }
  }
  const defaultLang = headerLang(frontmatter);

  const cells = [];
  let md = [];
  let sep = '';                                   // metadata on the last `+++`
  const flush = () => {
    const src = md.join('\n').trim();
    if (src) { cells.push(newCell('markdown', src, sep ? { sep } : {})); sep = ''; }
    md = [];
  };
  // The body of the fence opened on line i; leaves i after the closing fence.
  const block = (ticks) => {
    const close = new RegExp(`^\`{${ticks.length},}\\s*$`);
    const body = [];
    for (i++; i < lines.length && !close.test(lines[i]); i++) body.push(lines[i]);
    i++;
    return body;
  };

  while (i < lines.length) {
    const line = lines[i];
    const f = FENCE.exec(line);
    if (f && isCell(f[3])) {
      flush();
      const body = block(f[1]);
      const lang = f[2] ? (isPython(f[2]) ? 'python' : f[2].toLowerCase()) : defaultLang;
      const cell = newCell('code', '', { lang });
      if (f[4].trim()) cell.params = f[4].trim();
      let n = 0;                                  // cell metadata: a YAML block or `:key: value` lines
      if (body[0] === '---' && body.indexOf('---', 1) > 0) n = body.indexOf('---', 1) + 1;
      else while (/^:[A-Za-z_][\w-]*:(\s|$)/.test(body[n] ?? '')) n++;
      if (n) { cell.meta = body.slice(0, n).join('\n'); if (body[n]?.trim() === '') n++; }
      cell.source = body.slice(n).join('\n').trimEnd();
      cells.push(cell);
    } else if (f && f[3] === 'jupyter.output' && cells.at(-1)?.kind === 'code' && !md.join('').trim()) {
      const start = i;
      block(f[1]);
      (cells.at(-1).outputs ??= []).push(lines.slice(start, i).join('\n'));
      md = [];
    } else if (/^`{3,}/.test(line)) {             // an ordinary code block: prose, whatever it contains
      const start = i;
      block(/^`+/.exec(line)[0]);
      md.push(...lines.slice(start, i));
    } else if (/^\+\+\+(\s|$)/.test(line)) {
      flush(); sep = line.slice(3).trim(); i++;
    } else { md.push(line); i++; }
  }
  flush();
  return { frontmatter, cells };
}

export function serializeNbMd({ frontmatter = null, cells = [] }) {
  const out = [];
  if (frontmatter?.trim()) out.push(`---\n${frontmatter.trim()}\n---`);
  cells.forEach((cell, k) => {
    if (cell.kind === 'markdown') {
      const split = cell.sep || (k > 0 && cells[k - 1].kind === 'markdown');
      out.push((split ? `+++${cell.sep ? ` ${cell.sep}` : ''}\n\n` : '') + cell.source.trim());
      return;
    }
    const longest = Math.max(2, ...(cell.source.match(/^`{3,}/gm) || []).map((t) => t.length));
    const ticks = '`'.repeat(longest + 1);
    const params = cell.params ? ` ${cell.params}` : '';
    out.push(`${ticks}${cell.lang || 'python'} {jupyter.code-cell${params}}\n${cell.meta ? `${cell.meta}\n\n` : ''}${cell.source}\n${ticks}`);
    out.push(...(cell.outputs || []));
  });
  return out.join('\n\n') + '\n';
}

// ---------------------------------------------------------------- saved results
// What a cell showed, as Jupyter outputs in the file:
//   printed text       a stream
//   an error           an error
//   a figure           display_data, image/svg+xml
//   everything else    display_data: widgets, metrics and tables as the list of
//                      elements render.js draws, plus plain text for other readers
const ELEMENTS = 'application/vnd.numerical-run.elements+json';

export function outputBlock(type, header, body) {
  const text = `${header ? `---\n${header}\n---\n` : ''}${body}`;
  const longest = Math.max(2, ...(text.match(/^`{3,}/gm) || []).map((t) => t.length));
  const ticks = '`'.repeat(longest + 1);
  return `${ticks}{jupyter.output output_type=${type}}\n${text}\n${ticks}`;
}
export const mimeBlock = (type, data) =>
  outputBlock(type, '', Object.entries(data).map(([k, v]) => JSON.stringify({ [k]: v })).join('\n'));

const plain = (e) => ({ metric: () => `${e.label}: ${e.value}`, dataframe: () => `[table, ${e.data?.length ?? 0} rows]` }[e.type]?.()
  ?? (e.text !== undefined ? String(e.text) : 'value' in e ? `${e.label}: ${e.value}` : ''));

export function toOutputs(elements = []) {
  const out = [];
  let group = [];
  const flush = () => {
    if (group.length) out.push(mimeBlock('display_data', { [ELEMENTS]: group, 'text/plain': group.map(plain).filter(Boolean).join('\n') }));
    group = [];
  };
  for (const e of elements) {
    if (e.type === 'raw') { flush(); out.push(outputBlock('stream', 'name: stdout', e.text)); }
    else if (e.type === 'error') { flush(); out.push(outputBlock('error', 'ename: Error', e.text)); }
    else if (e.type === 'figure') { flush(); out.push(mimeBlock('display_data', { 'image/svg+xml': e.svg })); }
    else if (KNOWN.has(e.type)) group.push(e);
  }
  flush();
  return out;
}

// Saved outputs → page elements, shown until Python has run. A file comes from
// whoever wrote it, so nothing in it becomes HTML in the page: an SVG is drawn as
// an image, an element is one of the known types, and saved HTML is ignored.
export const WIDGETS = new Set(['slider', 'number_input', 'checkbox', 'selectbox', 'radio', 'multiselect', 'text_input', 'button']);
const KNOWN = new Set([...WIDGETS, 'region', 'columns', 'nextcol', 'endcols', 'title', 'header', 'text', 'caption', 'divider', 'code', 'metric', 'dataframe']);

export function savedElements(cell) {
  const els = [];
  for (const raw of cell.outputs || []) {
    const lines = raw.split('\n');
    const type = /output_type=["']?(\w+)/.exec(lines[0])?.[1];
    let body = lines.slice(1, -1);
    if (body[0] === '---' && body.indexOf('---', 1) > 0) body = body.slice(body.indexOf('---', 1) + 1);
    if (type === 'stream' || type === 'error') {
      els.push({ type: type === 'error' ? 'error' : 'raw', text: body.join('\n').replace(/\x1b\[[\d;]*m/g, '') });
      continue;
    }
    const data = {};
    for (const l of body) { try { Object.assign(data, JSON.parse(l)); } catch { /* not a MIME line */ } }
    const str = (v) => (Array.isArray(v) ? v.join('') : String(v));
    if (Array.isArray(data[ELEMENTS])) {
      for (const e of data[ELEMENTS]) if (KNOWN.has(e?.type)) { const { html, svg, ...rest } = e; els.push(rest); }
      continue;
    }
    const img = ['image/png', 'image/jpeg'].find((t) => data[t]);
    if (data['image/svg+xml']) els.push({ type: 'image', svg: str(data['image/svg+xml']) });
    else if (img) els.push({ type: 'image', src: `data:${img};base64,${str(data[img]).replace(/\s/g, '')}` });
    else if (data['text/plain']) els.push({ type: 'raw', text: str(data['text/plain']) });
  }
  return els;
}
