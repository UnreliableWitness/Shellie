import type * as Monaco from 'monaco-editor';
import { useEffect, useRef, useState } from 'react';
import type { SentenceProblem } from '../../../../shared/ontologySentences';
import { monacoTheme, useColorScheme } from '../../../colorScheme';
import { loadMonaco } from '../../../review/loadMonaco';

/**
 * The ontology's text: Monaco once it has loaded (a plain text box until then, and for good when it cannot load),
 * with each problem marked on its line and listed below, where choosing one goes to its line.
 */
export function SentenceEditor({
  value,
  onChange,
  readOnly = false,
  problems,
  reveal,
  label,
  language = 'plaintext',
}: {
  value: string;
  onChange?: (text: string) => void;
  readOnly?: boolean;
  problems: SentenceProblem[];
  /** A line to bring into view, once for each new object: the same one is not carried out again as the text changes. */
  reveal?: { line: number };
  label: string;
  language?: 'plaintext' | 'yaml';
}) {
  const [m, setM] = useState<typeof Monaco | null>(null);
  const editor = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const scheme = useColorScheme();
  const latest = useRef({ value, onChange });
  latest.current = { value, onChange };

  useEffect(() => {
    let live = true;
    loadMonaco().then(
      (x) => live && setM(x),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    if (!m || !host.current) return;
    const e = m.editor.create(host.current, {
      value: latest.current.value,
      language,
      theme: monacoTheme(scheme),
      readOnly,
      wordWrap: 'on',
      minimap: { enabled: false },
      lineNumbers: 'on',
      scrollBeyondLastLine: false,
      automaticLayout: true,
      fontSize: 14,
      lineHeight: 24,
      renderLineHighlight: 'line',
      ariaLabel: label,
    });
    editor.current = e;
    const sub = e.onDidChangeModelContent(() => {
      const text = e.getValue();
      if (text !== latest.current.value) latest.current.onChange?.(text);
    });
    return () => {
      sub.dispose();
      e.dispose();
      editor.current = null;
    };
    // The editor is made once per loaded Monaco; the other values reach it through the effects below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [m]);

  useEffect(() => {
    m?.editor.setTheme(monacoTheme(scheme));
  }, [m, scheme]);
  useEffect(() => {
    editor.current?.updateOptions({ readOnly });
  }, [m, readOnly]);
  useEffect(() => {
    const e = editor.current;
    if (e && e.getValue() !== value) e.setValue(value);
  }, [m, value]);
  useEffect(() => {
    const model = editor.current?.getModel();
    if (!m || !model) return;
    const last = model.getLineCount();
    m.editor.setModelMarkers(
      model,
      'ontology',
      problems.map((p) => {
        const line = Math.min(Math.max(p.line, 1), last);
        return {
          severity: m.MarkerSeverity.Warning,
          message: p.hint,
          startLineNumber: line,
          startColumn: 1,
          endLineNumber: line,
          endColumn: model.getLineMaxColumn(line),
        };
      }),
    );
  }, [m, problems]);
  useEffect(() => {
    if (reveal && reveal.line > 0)
      editor.current?.revealLineInCenter(reveal.line);
  }, [m, reveal]);

  return (
    <div className="ontology-editor">
      <div
        ref={host}
        className="ontology-editor-host"
        hidden={m === null}
        data-testid="ontology-editor-host"
      />
      {m === null && (
        <textarea
          className="ontology-editor-plain"
          aria-label={label}
          value={value}
          readOnly={readOnly}
          spellCheck={false}
          onChange={(e) => onChange?.(e.target.value)}
        />
      )}
      {problems.length > 0 && (
        <ul className="ontology-editor-problems" aria-label="Lines to fix">
          {problems.map((p) => (
            <li key={`${p.line}:${p.hint}`}>
              <button
                type="button"
                onClick={() => editor.current?.revealLineInCenter(p.line)}
              >
                Line {p.line}: {p.hint}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
