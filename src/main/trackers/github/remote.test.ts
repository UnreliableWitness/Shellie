import { describe, expect, it } from 'vitest';
import { parseGithubRemote } from './remote';

describe('parseGithubRemote', () => {
  it('reads the https form, with and without .git', () => {
    expect(parseGithubRemote('https://github.com/Acme/web.git')).toEqual({
      owner: 'Acme',
      name: 'web',
    });
    expect(parseGithubRemote('https://github.com/Acme/web')).toEqual({
      owner: 'Acme',
      name: 'web',
    });
    expect(parseGithubRemote('https://me@github.com/Acme/web/')).toEqual({
      owner: 'Acme',
      name: 'web',
    });
  });

  it('reads the ssh:// form', () => {
    expect(parseGithubRemote('ssh://git@github.com/Acme/web.git')).toEqual({
      owner: 'Acme',
      name: 'web',
    });
  });

  it('reads the scp form', () => {
    expect(parseGithubRemote('git@github.com:Acme/web.git')).toEqual({
      owner: 'Acme',
      name: 'web',
    });
    expect(parseGithubRemote('git@github.com:Acme/web')).toEqual({
      owner: 'Acme',
      name: 'web',
    });
  });

  it('keeps dots inside a name', () => {
    expect(parseGithubRemote('https://github.com/Acme/web.site.git')).toEqual({
      owner: 'Acme',
      name: 'web.site',
    });
  });

  it('is null for other hosts and shapes', () => {
    expect(parseGithubRemote('https://gitlab.com/Acme/web.git')).toBeNull();
    expect(parseGithubRemote('https://github.com.evil.io/a/b')).toBeNull();
    expect(parseGithubRemote('https://github.com/Acme')).toBeNull();
    expect(parseGithubRemote('/local/repo.git')).toBeNull();
  });

  it('is not fooled by a look-alike host', () => {
    expect(parseGithubRemote('https://github.com@evil.example/a/b')).toBeNull();
    expect(parseGithubRemote('https://github.com.evil.example/a/b')).toBeNull();
    expect(parseGithubRemote('https://notgithub.com/a/b')).toBeNull();
    expect(parseGithubRemote('git@notgithub.com:a/b.git')).toBeNull();
  });

  it('reads http as a GitHub remote; the sign-in never sends a token over it', () => {
    expect(parseGithubRemote('http://github.com/a/b')).toEqual({
      owner: 'a',
      name: 'b',
    });
  });
});
