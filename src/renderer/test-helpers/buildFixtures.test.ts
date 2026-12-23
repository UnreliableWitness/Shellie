import { afterEach, expect, it } from 'vitest';
import { useStore } from '../store';
import {
  BUILD_SAMPLES,
  BUILD_TASK,
  buildingView,
  sampleBuild,
  sampleWork,
} from './buildFixtures';
import { installFakeApi } from './fakeApi';

afterEach(() => useStore.setState({ botWork: {} }));

it.each(BUILD_SAMPLES)('the sample %s is a build a page can show', (name) => {
  const b = sampleBuild(name);
  expect(b.item.title).toContain('Discount');
  expect(JSON.stringify(b)).not.toMatch(/session-of|"\/|:\\\\/);
  if (b.state === 'waiting') expect(b.waits?.says).toBeTruthy();
});

it('holds each state there is', () => {
  expect(new Set(BUILD_SAMPLES.map((n) => sampleBuild(n).state)).size).toBe(8);
  expect(buildingView('ready', 'waitsPaused').building?.current).toMatchObject({
    waits: { why: 'paused' },
  });
});

it('what the bot does in tasks is there after a reload', async () => {
  const work = sampleWork('stuck');
  installFakeApi({ 'bot:work': () => work });
  await useStore.getState().load();
  expect(useStore.getState().botWork[BUILD_TASK]).toMatchObject({
    state: 'stuck',
    yours: true,
  });
});

it('and the app loads all the same when that cannot be told', async () => {
  installFakeApi({
    'bot:work': () => Promise.reject(new Error('no')),
  });
  await useStore.getState().load();
  expect(useStore.getState().botWork).toEqual({});
  expect(useStore.getState().settings).not.toBeNull();
});
