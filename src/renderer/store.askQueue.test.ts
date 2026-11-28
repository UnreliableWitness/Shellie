import { beforeEach, describe, expect, it } from 'vitest';
import { useStore } from './store';
import { installFakeApi } from './test-helpers/fakeApi';

const s = () => useStore.getState();
const K = 'dream:r1:p1';

beforeEach(() => {
  installFakeApi({});
  useStore.setState({ askDrafts: {}, askQueue: {} });
});

describe('what is being written in an ask box, and the one ask that may wait', () => {
  it('keeps a draft per thread', () => {
    s().setAskDraft(K, (d) => ({ ...d, text: 'make it shorter' }));
    s().setAskDraft('brain:t1', (d) => ({ ...d, text: 'why?' }));
    expect(s().askDrafts[K]).toEqual({ text: 'make it shorter', quote: null });
    s().setAskDraft(K, () => ({ text: '', quote: null }));
    expect(s().askDrafts[K]).toBeUndefined();
    expect(s().askDrafts['brain:t1'].text).toBe('why?');
  });

  it('queues what is in the box, once', () => {
    s().setAskDraft(K, () => ({
      text: '  and shorter  ',
      quote: 'the example',
    }));
    s().queueAsk(K);
    expect(s().askQueue[K]).toEqual({
      text: 'and shorter',
      quote: 'the example',
    });
    expect(s().askDrafts[K]).toBeUndefined();
    s().setAskDraft(K, () => ({ text: 'a third', quote: null }));
    s().queueAsk(K);
    expect(s().askQueue[K].text).toBe('and shorter');
    expect(s().askDrafts[K].text).toBe('a third');
  });

  it('queues nothing from an empty box', () => {
    s().setAskDraft(K, () => ({ text: '   ', quote: null }));
    s().queueAsk(K);
    expect(s().askQueue).toEqual({});
  });

  it('hands the waiting ask over to be sent, once', () => {
    s().setAskDraft(K, () => ({ text: 'next', quote: null }));
    s().queueAsk(K);
    expect(s().takeQueuedAsk(K)).toEqual({ text: 'next', quote: null });
    expect(s().takeQueuedAsk(K)).toBeNull();
  });

  it('puts the waiting ask back in the box, before what was typed since', () => {
    s().setAskDraft(K, () => ({ text: 'next', quote: 'q' }));
    s().queueAsk(K);
    s().setAskDraft(K, () => ({ text: 'typed since', quote: null }));
    s().returnQueuedAsk(K);
    expect(s().askQueue[K]).toBeUndefined();
    expect(s().askDrafts[K]).toEqual({
      text: 'next\ntyped since',
      quote: 'q',
    });
    // Nothing waiting: nothing changes.
    s().returnQueuedAsk(K);
    expect(s().askDrafts[K].text).toBe('next\ntyped since');
  });
});
