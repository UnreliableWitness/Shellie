import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => {
  const state = {
    load: null as null | (() => Promise<unknown>),
    markers: [] as { startLineNumber: number; message: string }[][],
    revealed: [] as number[],
    options: [] as Record<string, unknown>[],
  };
  const model = {
    v: '',
    getValue: () => model.v,
    setValue: (x: string) => (model.v = x),
    getLineMaxColumn: () => 80,
    getLineCount: () => 99,
    dispose: () => undefined,
  };
  const monaco = {
    MarkerSeverity: { Warning: 4 },
    editor: {
      setTheme: () => undefined,
      setModelMarkers: (_m: unknown, _o: string, list: never[]) =>
        state.markers.push(list),
      create: (_host: HTMLElement, options: Record<string, unknown>) => {
        state.options.push(options);
        model.v = String(options.value ?? '');
        return {
          getModel: () => model,
          getValue: () => model.v,
          setValue: (x: string) => (model.v = x),
          onDidChangeModelContent: () => ({ dispose: () => undefined }),
          updateOptions: (o: Record<string, unknown>) => state.options.push(o),
          revealLineInCenter: (n: number) => state.revealed.push(n),
          layout: () => undefined,
          dispose: () => undefined,
        };
      },
    },
  };
  return { state, monaco };
});
vi.mock('../../../review/loadMonaco', () => ({
  loadMonaco: () =>
    fake.state.load ? fake.state.load() : new Promise(() => {}),
}));

import { SentenceEditor } from './SentenceEditor';

const PROBLEMS = [
  { line: 2, text: 'It sometimes.', hint: 'Say how many.' },
  { line: 5, text: 'Nonsense.', hint: 'Start a kind.' },
];

beforeEach(() => {
  fake.state.load = null;
  fake.state.markers.length = 0;
  fake.state.revealed.length = 0;
  fake.state.options.length = 0;
});

describe('SentenceEditor', () => {
  it('is a text box until the editor loads: shows the text and reports changes', () => {
    const onChange = vi.fn();
    render(
      <SentenceEditor
        value="A note is a page."
        onChange={onChange}
        problems={[]}
        label="This brain's own ontology"
      />,
    );
    const box = screen.getByLabelText("This brain's own ontology");
    expect(box).toHaveValue('A note is a page.');
    fireEvent.change(box, { target: { value: 'A memo is a page.' } });
    expect(onChange).toHaveBeenCalledWith('A memo is a page.');
  });

  it('can be read only', () => {
    render(
      <SentenceEditor value="x" readOnly problems={[]} label="Built in" />,
    );
    expect(screen.getByLabelText('Built in')).toHaveAttribute('readonly');
  });

  it('lists each problem with its line', () => {
    render(<SentenceEditor value="x" problems={PROBLEMS} label="Own" />);
    expect(
      screen.getByRole('button', { name: 'Line 2: Say how many.' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Line 5: Start a kind.' }),
    ).toBeInTheDocument();
  });

  it('marks the problems in the editor once it has loaded, and goes to a line', async () => {
    fake.state.load = () => Promise.resolve(fake.monaco);
    const { rerender } = render(
      <SentenceEditor value="x" problems={PROBLEMS} label="Own" />,
    );
    await act(async () => {});
    expect(fake.state.markers.at(-1)?.map((m) => m.startLineNumber)).toEqual([
      2, 5,
    ]);
    expect(fake.state.markers.at(-1)?.[0].message).toBe('Say how many.');
    fireEvent.click(
      screen.getByRole('button', { name: 'Line 5: Start a kind.' }),
    );
    expect(fake.state.revealed).toEqual([5]);
    const reveal = { line: 7 };
    rerender(
      <SentenceEditor value="x" problems={[]} label="Own" reveal={reveal} />,
    );
    expect(fake.state.revealed).toEqual([5, 7]);
    expect(fake.state.markers.at(-1)).toEqual([]);
    // The same ask is not carried out again when the text changes: typing must not scroll the editor away.
    rerender(
      <SentenceEditor value="xy" problems={[]} label="Own" reveal={reveal} />,
    );
    expect(fake.state.revealed).toEqual([5, 7]);
    rerender(
      <SentenceEditor
        value="xy"
        problems={[]}
        label="Own"
        reveal={{ line: 7 }}
      />,
    );
    expect(fake.state.revealed).toEqual([5, 7, 7]);
  });
});
