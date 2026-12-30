/* A code box that is plain text to the browser and colored to the eye: a textarea over
 * the same text, highlighted. Nothing to download, and phone keyboards work in it.
 *
 *   codeEditor({ value, label, color, onInput, onRun }) -> element, with .focus()
 *
 * Ctrl/⌘+Enter runs. Tab indents, and Shift+Tab takes it back; after Escape, Tab moves on.
 */

const INDENT = '    ';

export function codeEditor({ value, label, color, onInput, onRun = () => {} }) {
  const box = document.createElement('div'); box.className = 'ed';
  const shown = document.createElement('pre'); shown.setAttribute('aria-hidden', 'true');
  const text = document.createElement('textarea');
  Object.assign(text, { value, spellcheck: false, autocapitalize: 'off', autocomplete: 'off', rows: 1 });
  text.setAttribute('autocorrect', 'off'); text.setAttribute('aria-label', label);
  const paint = () => { shown.innerHTML = color(text.value) + '\n'; };   // the last line has a height too
  text.addEventListener('input', () => { paint(); onInput(text.value); });

  // execCommand keeps the browser's own undo working
  const put = (s) => document.execCommand(s ? 'insertText' : 'delete', false, s);
  const lineStart = (at) => text.value.lastIndexOf('\n', at - 1) + 1;
  let leaving = false;
  text.addEventListener('blur', () => { leaving = false; });
  text.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (e.key === 'Escape') { leaving = true; return; }
    const { selectionStart: a, selectionEnd: b } = text;
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); onRun(); }
    else if (e.key === 'Enter' && !e.shiftKey && !e.altKey) {
      const line = text.value.slice(lineStart(a), a);
      const indent = /^[ \t]*/.exec(line)[0] + (/:\s*(#.*)?$/.test(line) ? INDENT : '');
      if (indent) { e.preventDefault(); put('\n' + indent); }
    } else if (e.key === 'Tab' && !leaving && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      if (a === b && !e.shiftKey) { put(INDENT); return; }
      const from = lineStart(a), end = b + /^.*/.exec(text.value.slice(b))[0].length;   // whole lines
      const before = text.value.slice(from, end);
      const after = e.shiftKey ? before.replace(/^ {1,4}/gm, '') : before.replace(/^(?=.)/gm, INDENT);
      if (after === before) return;
      text.setSelectionRange(from, end); put(after);
      if (a === b) { const at = Math.max(from, a + after.length - before.length); text.setSelectionRange(at, at); }
      else text.setSelectionRange(from, from + after.length);
    }
    leaving = false;
  });
  box.append(shown, text); paint();
  box.focus = () => text.focus();
  return box;
}
