import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { MapCard } from '../system/systemLayout';
import { MapCanvas } from './MapCanvas';

const card = (name: string): MapCard => ({
  id: name,
  x: 0,
  y: 0,
  w: 157,
  h: 88,
  name,
  sub: '',
  kindKey: name,
  outside: false,
  opens: false,
});

function draw(names: string[]) {
  return render(
    <MapCanvas
      layout={{
        cards: names.map(card),
        frames: [],
        arrows: [],
        width: 600,
        height: 200,
      }}
      selected={null}
      look={() => ({ icon: '', family: 'x' })}
      onPick={vi.fn()}
      onOpen={vi.fn()}
      onSelectFrame={vi.fn()}
      mapRef={null}
      canvasRef={null}
    />,
  );
}

describe('MapCanvas', () => {
  it('lets a camel-case card name wrap between its words, not inside one', () => {
    // In the app `fieldMapping` broke as `fieldMappi` / `ng` on a 157px card.
    draw(['fieldMapping', 'gap']);
    const name = screen.getByText('fieldMapping');
    expect(name.innerHTML).toBe('field<wbr>Mapping');
    expect(screen.getByText('gap').innerHTML).toBe('gap');
  });
});
