import {
  act,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { installFakeApi } from '../../../test-helpers/fakeApi';
import {
  projectView,
  viewRepo,
} from '../../../test-helpers/projectViewFixture';
import {
  ProjectOfferChip,
  takeOfferRead,
  useProjectOffer,
} from './ProjectOffer';

describe('useProjectOffer', () => {
  it('offers when the project page is missing', async () => {
    installFakeApi({
      'brain:project:get': () =>
        projectView({
          project: { ...projectView().project, state: 'proposed' },
        }),
    });
    const { result } = renderHook(() => useProjectOffer('b1', true));
    await waitFor(() => expect(result.current.offer).toBe(true));
  });

  it('offers when a repository of this computer is not in the brain', async () => {
    installFakeApi({
      'brain:project:get': () =>
        projectView({
          repositories: [
            viewRepo(),
            viewRepo({ state: 'proposed', path: 'p' }),
          ],
        }),
    });
    const { result } = renderHook(() => useProjectOffer('b1', true));
    await waitFor(() => expect(result.current.offer).toBe(true));
  });

  it('does not offer when everything is in the brain, or when the project cannot be proposed', async () => {
    const { calls } = installFakeApi({
      'brain:project:get': () => projectView({ repositories: [viewRepo()] }),
    });
    const { result } = renderHook(() => useProjectOffer('b1', true));
    await waitFor(() =>
      expect(calls.map((c) => c.channel)).toContain('brain:project:get'),
    );
    expect(result.current.offer).toBe(false);
    installFakeApi({
      'brain:project:get': () =>
        projectView({
          project: {
            ...projectView().project,
            state: 'proposed',
            facts: null,
          },
        }),
    });
    const again = renderHook(() => useProjectOffer('b1', true));
    await act(async () => undefined);
    expect(again.result.current.offer).toBe(false);
  });

  it('reads nothing while not enabled, once when enabled, and follows the views it is given', async () => {
    const { calls } = installFakeApi({
      'brain:project:get': () => projectView(),
    });
    const count = () =>
      calls.filter((c) => c.channel === 'brain:project:get').length;
    const { rerender, result } = renderHook(
      ({ on }) => useProjectOffer('b1', on),
      { initialProps: { on: false } },
    );
    await act(async () => undefined);
    expect(count()).toBe(0);
    rerender({ on: true });
    await waitFor(() => expect(count()).toBe(1));
    rerender({ on: true });
    await act(async () => undefined);
    expect(count()).toBe(1);
    act(() =>
      result.current.follow(
        projectView({
          project: { ...projectView().project, state: 'proposed' },
        }),
      ),
    );
    expect(result.current.offer).toBe(true);
    expect(count()).toBe(1);
  });

  it('hands its read to the Project view once', async () => {
    installFakeApi({ 'brain:project:get': () => projectView() });
    renderHook(() => useProjectOffer('b9', true));
    expect(takeOfferRead('b9')).not.toBeNull();
    expect(takeOfferRead('b9')).toBeNull();
  });

  it('offers nothing when the read fails', async () => {
    installFakeApi({
      'brain:project:get': () => {
        throw new Error('no');
      },
    });
    const { result } = renderHook(() => useProjectOffer('b1', true));
    await act(async () => undefined);
    expect(result.current.offer).toBe(false);
  });
});

describe('ProjectOfferChip', () => {
  it('says Describe the project and opens the view', async () => {
    const onOpen = vi.fn();
    render(<ProjectOfferChip onOpen={onOpen} />);
    await userEvent.click(
      screen.getByRole('button', { name: 'Describe the project' }),
    );
    expect(onOpen).toHaveBeenCalled();
  });
});
