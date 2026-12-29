/* The renderer: elements in, page out. It does not know which kernel made them.
 *
 *   renderElements(mount, elements, setState)
 *
 * setState(label, value, {once}) is called on widget interaction; the caller
 * owns state and rerunning.
 *
 * Layout elements: {type:'region', target:'sidebar'|'main'} routes following
 * elements; {type:'columns', count} / {type:'nextcol'} / {type:'endcols'}
 * build column groups. A sidebar is created only if something lands in it.
 *
 * The sidebar collapses like Streamlit's: a « toggle inside it, a floating »
 * to reopen. The open/collapsed choice lives on the mount element's dataset so
 * it survives reruns; narrow viewports start collapsed (and the CSS turns the
 * sidebar into a slide-in overlay there).
 */

import { highlight } from './highlight.js';

export const fmtNum = (v) =>
  Number.isInteger(v) ? String(v) : v.toPrecision(3).replace(/\.?0+$/, '');

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined) node.textContent = text;
  return node;
}

// Text, or the HTML that md.js made (already escaped) for prose cells.
function richText(tag, cls, e) {
  const node = el(tag, cls);
  if (e.html !== undefined) node.innerHTML = e.html;
  else node.textContent = e.text ?? '';
  return node;
}

// A saved figure is drawn as an image, so nothing inside it can run. Its black ink
// takes the page's text color, as in a live figure.
function svgImage(svg, mount) {
  if (svg.includes('currentColor')) {
    const ink = getComputedStyle(mount).color;
    svg = svg.replaceAll('currentColor', ink).replace(/<svg /, `<svg style="fill:${ink}" `);
  }
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

export function renderElements(mount, elements, setState) {
  const scrollY = window.scrollY;
  mount.innerHTML = '';

  const layout = el('div', 'nr-layout');
  const sidebar = el('aside', 'nr-sidebar');
  const sidebarContent = el('div', 'nr-sidebar-content');
  sidebar.appendChild(sidebarContent);
  const main = el('div', 'nr-main');
  layout.append(sidebar, main);
  mount.appendChild(layout);

  let region = main;          // current top-level region
  let container = main;      // current insertion point (region or a column)
  let colGroup = null;       // active {wrap, cols, i}
  let metricRow = null;
  let sidebarUsed = false;

  const put = (node) => container.appendChild(node);

  for (const e of elements) {
    if (e.type !== 'metric') metricRow = null;

    switch (e.type) {
      // ---- layout ----------------------------------------------------------
      case 'region': {
        colGroup = null;
        region = e.target === 'sidebar' ? sidebarContent : main;
        container = region;
        if (e.target === 'sidebar') sidebarUsed = true;
        break;
      }
      case 'columns': {
        const wrap = el('div', 'nr-columns');
        const n = Math.max(1, Math.min(6, Number(e.count) || 2));
        const cols = [];
        for (let i = 0; i < n; i++) {
          const c = el('div', 'nr-col');
          wrap.appendChild(c);
          cols.push(c);
        }
        region.appendChild(wrap);
        colGroup = { cols, i: 0 };
        container = cols[0];
        break;
      }
      case 'nextcol': {
        if (colGroup) {
          colGroup.i = Math.min(colGroup.i + 1, colGroup.cols.length - 1);
          container = colGroup.cols[colGroup.i];
        }
        break;
      }
      case 'endcols': {
        colGroup = null;
        container = region;
        break;
      }

      // ---- static ----------------------------------------------------------
      case 'title': put(richText('div', 'nr-title', e)); break;
      case 'header': put(richText('div', 'nr-header', e)); break;
      case 'text': put(richText('div', 'nr-text', e)); break;
      case 'caption': put(richText('div', 'nr-caption', e)); break;
      case 'divider': put(el('hr', 'nr-divider')); break;
      case 'raw': put(el('pre', 'nr-raw', e.text)); break;
      case 'code': {
        const pre = el('pre', 'nr-code', e.text);
        if (e.lang === 'python') pre.innerHTML = highlight(e.text);
        put(pre);
        break;
      }
      case 'loading': {
        const box = el('div', 'nr-loading');
        box.append(el('span', 'spin'), el('span', 'nr-loading-text', e.text));
        put(box);
        break;
      }
      case 'image': {
        const box = el('div', 'nr-figure');
        const img = document.createElement('img');
        img.src = e.svg ? svgImage(e.svg, mount) : e.src; img.alt = 'saved figure';
        if (e.svg?.includes('currentColor')) img.className = 'ink';
        box.appendChild(img);
        put(box);
        break;
      }
      case 'error': put(el('div', 'nr-error', e.text)); break;

      case 'metric': {
        if (!metricRow) { metricRow = el('div', 'nr-metric-row'); put(metricRow); }
        const card = el('div', 'nr-metric');
        card.appendChild(el('div', 'label', e.label));
        card.appendChild(el('div', 'value', e.value));
        if (e.delta !== undefined && e.delta !== null && e.delta !== '') {
          const up = !String(e.delta).startsWith('-');
          const d = el('div', `delta ${up ? 'up' : 'down'}`, `${up ? '▲' : '▼'} ${String(e.delta).replace(/^-/, '')}`);
          card.appendChild(d);
        }
        metricRow.appendChild(card);
        break;
      }

      case 'dataframe': {
        const box = el('div', 'nr-dataframe');
        const table = el('table');
        if (e.columns?.length) {
          const tr = el('tr');
          for (const c of e.columns) tr.appendChild(el('th', null, String(c)));
          table.appendChild(tr);
        }
        const rows = e.data ?? [];
        for (const row of rows) {
          const tr = el('tr');
          const cells = Array.isArray(row) ? row : [row];
          for (const v of cells) {
            tr.appendChild(el('td', null, typeof v === 'number' ? fmtNum(Math.round(v * 1e6) / 1e6) : String(v)));
          }
          table.appendChild(tr);
        }
        box.appendChild(table);
        if (e.truncated) box.appendChild(el('div', 'nr-caption', `showing first ${rows.length} rows`));
        put(box);
        break;
      }

      case 'figure': {
        const box = el('div', 'nr-figure');
        if (e.svg) box.innerHTML = e.svg;
        put(box);
        break;
      }

      // ---- widgets ---------------------------------------------------------
      case 'slider': {
        const w = el('div', 'nr-widget');
        w.appendChild(el('label', 'wlabel', e.label));
        const row = el('div', 'nr-slider-row');
        const input = document.createElement('input');
        input.type = 'range';
        input.min = e.min; input.max = e.max; input.step = e.step; input.value = e.value;
        const val = el('span', 'val', fmtNum(e.value));
        input.addEventListener('input', () => { val.textContent = fmtNum(Number(input.value)); });
        input.addEventListener('change', () => setState(e.label, Number(input.value)));
        row.append(input, val);
        w.appendChild(row);
        put(w);
        break;
      }

      case 'number_input': {
        const w = el('div', 'nr-widget');
        w.appendChild(el('label', 'wlabel', e.label));
        const input = document.createElement('input');
        input.type = 'number';
        if (e.min !== undefined) input.min = e.min;
        if (e.max !== undefined) input.max = e.max;
        if (e.step !== undefined) input.step = e.step;
        input.value = e.value;
        input.addEventListener('change', () => setState(e.label, Number(input.value)));
        w.appendChild(input);
        put(w);
        break;
      }

      case 'checkbox': {
        const w = el('div', 'nr-widget');
        const lab = el('label', 'nr-check');
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.checked = !!e.value;
        input.addEventListener('change', () => setState(e.label, input.checked));
        lab.append(input, document.createTextNode(e.label));
        w.appendChild(lab);
        put(w);
        break;
      }

      case 'selectbox': {
        const w = el('div', 'nr-widget');
        w.appendChild(el('label', 'wlabel', e.label));
        const sel = document.createElement('select');
        for (const opt of e.options ?? []) {
          const o = document.createElement('option');
          o.value = opt; o.textContent = opt; o.selected = opt === e.value;
          sel.appendChild(o);
        }
        sel.addEventListener('change', () => setState(e.label, sel.value));
        w.appendChild(sel);
        put(w);
        break;
      }

      case 'radio': {
        const w = el('div', 'nr-widget');
        w.appendChild(el('label', 'wlabel', e.label));
        const group = el('div', 'nr-radio-group');
        for (const opt of e.options ?? []) {
          const lab = el('label', 'nr-check');
          const input = document.createElement('input');
          input.type = 'radio';
          input.name = `nr-radio-${e.label}`;
          input.checked = opt === e.value;
          input.addEventListener('change', () => { if (input.checked) setState(e.label, opt); });
          lab.append(input, document.createTextNode(opt));
          group.appendChild(lab);
        }
        w.appendChild(group);
        put(w);
        break;
      }

      case 'multiselect': {
        const w = el('div', 'nr-widget');
        w.appendChild(el('label', 'wlabel', e.label));
        const group = el('div', 'nr-radio-group');
        const chosen = new Set(e.value ?? []);
        for (const opt of e.options ?? []) {
          const lab = el('label', 'nr-check');
          const input = document.createElement('input');
          input.type = 'checkbox';
          input.checked = chosen.has(opt);
          input.addEventListener('change', () => {
            if (input.checked) chosen.add(opt); else chosen.delete(opt);
            setState(e.label, [...chosen]);
          });
          lab.append(input, document.createTextNode(opt));
          group.appendChild(lab);
        }
        w.appendChild(group);
        put(w);
        break;
      }

      case 'text_input': {
        const w = el('div', 'nr-widget');
        w.appendChild(el('label', 'wlabel', e.label));
        const input = document.createElement('input');
        input.type = 'text';
        input.value = e.value ?? '';
        input.addEventListener('change', () => setState(e.label, input.value));
        w.appendChild(input);
        put(w);
        break;
      }

      case 'button': {
        const w = el('div', 'nr-widget');
        const btn = el('button', 'nr-button', e.label);
        btn.addEventListener('click', () => setState(e.label, true, { once: true }));
        w.appendChild(btn);
        put(w);
        break;
      }
    }
  }

  layout.classList.toggle('has-sidebar', sidebarUsed);
  if (!sidebarUsed) {
    sidebar.remove();
  } else {
    // Streamlit-style collapse. State survives reruns via mount.dataset;
    // narrow screens start collapsed (the CSS overlays the sidebar there).
    if (!mount.dataset.slSidebar) {
      const narrow = typeof window.matchMedia === 'function' &&
        window.matchMedia('(max-width: 768px)').matches;
      mount.dataset.slSidebar = narrow ? 'collapsed' : 'open';
    }
    const collapseBtn = el('button', 'nr-sidebar-toggle', '«');
    collapseBtn.title = 'Collapse sidebar';
    sidebar.insertBefore(collapseBtn, sidebarContent);
    const expandBtn = el('button', 'nr-sidebar-open', '»');
    expandBtn.title = 'Open sidebar';
    layout.appendChild(expandBtn);
    const apply = () => {
      layout.classList.toggle('sidebar-collapsed', mount.dataset.slSidebar === 'collapsed');
    };
    collapseBtn.addEventListener('click', () => { mount.dataset.slSidebar = 'collapsed'; apply(); });
    expandBtn.addEventListener('click', () => { mount.dataset.slSidebar = 'open'; apply(); });
    apply();
  }
  window.scrollTo(0, scrollY);
}
