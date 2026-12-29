/* importers.js: open other Python notebook formats as .nb.md.
 *
 *   toNbMd(text, name) -> .nb.md source text
 *
 * Jupyter .ipynb, Python scripts with `# %%` cells, and Markdown notebooks
 * (Quarto .qmd, R Markdown .Rmd, MyST / Jupytext .md). A file that is already
 * .nb.md is returned unchanged. Cells in another language come across as text
 * to read; only Python runs.
 */

import { serializeNbMd, newCell, isPython, outputBlock, mimeBlock } from './nbmd.js';

const ext = (name) => (String(name).split(/[?#]/)[0].match(/\.[a-z0-9]+$/i) || [''])[0].toLowerCase();
const md = (source) => newCell('markdown', String(source).trim());
const code = (source, lang) => newCell('code', String(source).trimEnd(), { lang: !lang || isPython(lang) ? 'python' : lang.toLowerCase() });
const text = (s) => (Array.isArray(s) ? s.join('') : String(s ?? ''));

// A Jupyter output, kept so that the reader sees it before Python has started.
function output(o) {
  if (o.output_type === 'stream') return outputBlock('stream', `name: ${o.name || 'stdout'}`, text(o.text).trimEnd());
  if (o.output_type === 'error') return outputBlock('error', `ename: ${o.ename || 'Error'}`, (o.traceback || [`${o.ename}: ${o.evalue}`]).join('\n'));
  return mimeBlock('display_data', Object.fromEntries(Object.entries(o.data || {}).map(([k, v]) => [k, /json$/.test(k) ? v : text(v)])));
}

function fromIpynb(src) {
  const nb = JSON.parse(src);
  const lang = nb.metadata?.kernelspec?.language || nb.metadata?.language_info?.name;
  const cells = (nb.cells || []).filter((c) => text(c.source).trim())
    .map((c) => (c.cell_type === 'code' ? { ...code(text(c.source), lang), outputs: (c.outputs || []).map(output) } : md(text(c.source))));
  return serializeNbMd({ cells });
}

// ```python, ```{python}, ```{r, echo=FALSE} → cells. A block with no language, or
// in one that is not a notebook language (bash, json…), stays prose.
const RUNNABLE = /^(python3?|py|ipython3?|r|julia|matlab|octave)$/i;
function fromMarkdown(src) {
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  let i = 0, frontmatter = null;
  if (lines[0] === '---') { const e = lines.indexOf('---', 1); if (e > 0) { frontmatter = lines.slice(1, e).join('\n'); i = e + 1; } }
  const cells = [];
  let prose = [];
  const flush = () => { const s = prose.join('\n').trim(); if (s) cells.push(md(s)); prose = []; };
  while (i < lines.length) {
    const m = /^(`{3,}|~{3,})(.*)$/.exec(lines[i]);
    if (!m) { prose.push(lines[i++]); continue; }
    const start = i++;
    const close = new RegExp(`^\\${m[1][0]}{${m[1].length},}\\s*$`);
    while (i < lines.length && !close.test(lines[i])) i++;
    const lang = (/^\s*\{?\s*([\w+-]+)/.exec(m[2]) || [])[1] || '';
    if (RUNNABLE.test(lang)) { flush(); cells.push(code(lines.slice(start + 1, i).join('\n'), lang)); }
    else prose.push(...lines.slice(start, i + 1));
    i++;
  }
  flush();
  return serializeNbMd({ frontmatter, cells });
}

// A script: `# %%` starts a code cell, `# %% [markdown]` a prose cell written in comments.
function fromScript(src) {
  const cells = [];
  let kind = 'code', title = '', body = [];
  const flush = () => {
    const s = body.join('\n').trim();
    if (kind === 'markdown') {
      const prose = s.replace(/^("""|''')|("""|''')$/g, '').split('\n').map((l) => l.replace(/^# ?/, '')).join('\n').trim();
      if (prose) cells.push(md(prose));
    } else {
      if (title) cells.push(md(`## ${title}`));
      if (s) cells.push(code(s));
    }
    body = [];
  };
  for (const line of src.replace(/\r\n?/g, '\n').split('\n')) {
    const m = /^#\s*%%(.*)$/.exec(line);
    if (!m) { body.push(line); continue; }
    flush();
    kind = /\[(markdown|md)\]/i.test(m[1]) ? 'markdown' : 'code';
    title = kind === 'code' ? m[1].trim() : '';
  }
  flush();
  return serializeNbMd({ cells });
}

export function toNbMd(src, name = '') {
  const e = ext(name);
  if (/\.nb\.md(?:[?#]|$)/i.test(name) || /^`{3,}.*\{(jupyter\.)?code-cell/m.test(src)) return src;
  if (e === '.ipynb' || (/^\s*\{/.test(src) && /"cells"\s*:/.test(src))) return fromIpynb(src);
  if (e === '.py') return fromScript(src);
  if (['.qmd', '.rmd', '.md'].includes(e) || /^(`{3,}|~{3,})/m.test(src)) return fromMarkdown(src);
  return src;
}
