// src/renderer/review/monacoSetup.ts
import { monacoTheme, type Paint } from '../look';
import * as monaco from 'monaco-editor';
import EditorWorker from 'monaco-editor/editor/editor.worker?worker';
import CssWorker from 'monaco-editor/language/css/css.worker?worker';
import HtmlWorker from 'monaco-editor/language/html/html.worker?worker';
import JsonWorker from 'monaco-editor/language/json/json.worker?worker';
import TsWorker from 'monaco-editor/language/typescript/ts.worker?worker';

// Bundled workers only: no CDN, and the packaged CSP allows scripts from 'self'.
self.MonacoEnvironment = {
  getWorker(_id: string, label: string) {
    if (label === 'json') return new JsonWorker();
    if (label === 'css' || label === 'scss' || label === 'less')
      return new CssWorker();
    if (label === 'html' || label === 'handlebars' || label === 'razor')
      return new HtmlWorker();
    if (label === 'typescript' || label === 'javascript') return new TsWorker();
    return new EditorWorker();
  },
};

// A diff is read, not compiled: no squiggles from missing imports or types.
type Diagnostics = {
  setDiagnosticsOptions?: (o: Record<string, boolean>) => void;
};
const ts = (
  monaco as unknown as {
    typescript?: {
      typescriptDefaults?: Diagnostics;
      javascriptDefaults?: Diagnostics;
    };
  }
).typescript;
for (const d of [ts?.typescriptDefaults, ts?.javascriptDefaults])
  d?.setDiagnosticsOptions?.({
    noSemanticValidation: true,
    noSyntaxValidation: true,
    noSuggestionDiagnostics: true,
  });
(
  monaco as unknown as { json?: { jsonDefaults?: Diagnostics } }
).json?.jsonDefaults?.setDiagnosticsOptions?.({ validate: false });

// The colours of tokens.css and look-classic.css, as Monaco cannot read CSS variables.
const THEMES: Record<Paint, monaco.editor.IStandaloneThemeData> = {
  'syntax-dark': {
    base: 'vs-dark',
    inherit: true,
    rules: [],
    colors: {
      'editor.background': '#171a21',
      'editorGutter.background': '#171a21',
      'editor.lineHighlightBackground': '#ffffff0a',
      'editorLineNumber.foreground': '#ffffff59',
      'editorLineNumber.activeForeground': '#ffffffe6',
      'diffEditor.insertedTextBackground': '#4fd1a533',
      'diffEditor.removedTextBackground': '#ff7b7233',
      'diffEditor.insertedLineBackground': '#4fd1a514',
      'diffEditor.removedLineBackground': '#ff7b7214',
      'diffEditor.unchangedRegionBackground': '#1f232c',
      'scrollbarSlider.background': '#ffffff1f',
    },
  },
  'syntax-light': {
    base: 'vs',
    inherit: true,
    rules: [],
    colors: {
      'editor.background': '#f7f8fa',
      'editorGutter.background': '#f7f8fa',
      'editor.lineHighlightBackground': '#0000000a',
      'editorLineNumber.foreground': '#00000073',
      'editorLineNumber.activeForeground': '#000000e6',
      'diffEditor.insertedTextBackground': '#0b755326',
      'diffEditor.removedTextBackground': '#b3261e26',
      'diffEditor.insertedLineBackground': '#0b755312',
      'diffEditor.removedLineBackground': '#b3261e12',
      'diffEditor.unchangedRegionBackground': '#eceff3',
      'scrollbarSlider.background': '#0000001f',
    },
  },
  'classic-dark': {
    base: 'vs-dark',
    inherit: true,
    rules: [],
    colors: {
      'editor.background': '#201f1e',
      'editorGutter.background': '#201f1e',
      'editor.lineHighlightBackground': '#ffffff0a',
      'editorLineNumber.foreground': '#ffffff59',
      'editorLineNumber.activeForeground': '#ffffffe6',
      'diffEditor.insertedTextBackground': '#6ccb5f33',
      'diffEditor.removedTextBackground': '#f1707b33',
      'diffEditor.insertedLineBackground': '#6ccb5f14',
      'diffEditor.removedLineBackground': '#f1707b14',
      'diffEditor.unchangedRegionBackground': '#252423',
      'scrollbarSlider.background': '#ffffff1f',
    },
  },
  'classic-light': {
    base: 'vs',
    inherit: true,
    rules: [],
    colors: {
      'editor.background': '#faf9f8',
      'editorGutter.background': '#faf9f8',
      'editor.lineHighlightBackground': '#0000000a',
      'editorLineNumber.foreground': '#00000073',
      'editorLineNumber.activeForeground': '#000000e6',
      'diffEditor.insertedTextBackground': '#107c1026',
      'diffEditor.removedTextBackground': '#a4262c26',
      'diffEditor.insertedLineBackground': '#107c1012',
      'diffEditor.removedLineBackground': '#a4262c12',
      'diffEditor.unchangedRegionBackground': '#f3f2f1',
      'scrollbarSlider.background': '#0000001f',
    },
  },
};
for (const [paint, data] of Object.entries(THEMES))
  monaco.editor.defineTheme(monacoTheme(paint as Paint), data);

export { monaco };
