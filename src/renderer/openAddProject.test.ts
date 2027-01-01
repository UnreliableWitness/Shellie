import { beforeEach, expect, it } from 'vitest';
import { dropSignInElsewhere } from './openAddProject';
import { useStore } from './store';
import { installFakeApi } from './test-helpers/fakeApi';

beforeEach(() => useStore.setState({ screen: { kind: 'home' } }));

it('drops a GitHub sign-in when the person goes from My work to a page that adds no project', () => {
  const { calls } = installFakeApi({
    'github:connect:cancel': () => undefined,
  });
  const stop = dropSignInElsewhere();
  const go = useStore.getState().go;
  go({ kind: 'get-started' });
  go({ kind: 'home' });
  expect(calls).toHaveLength(0);
  go({ kind: 'settings' });
  go({ kind: 'sprint' });
  expect(calls.map((c) => c.channel)).toEqual(['github:connect:cancel']);
  stop();
});
