import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LinkedText, githubUrl } from './LinkedText';

describe('LinkedText', () => {
  it('links a github.com address at the end of the message', () => {
    render(
      <LinkedText text="Authorise this token for acme: https://github.com/orgs/acme/sso" />,
    );
    expect(
      screen.getByRole('link', { name: /Open on GitHub/ }),
    ).toHaveAttribute('href', 'https://github.com/orgs/acme/sso');
    expect(document.body).toHaveTextContent('Authorise this token for acme.');
  });

  it.each([
    'Go to https://evil.example/github.com/login',
    'Go to https://github.com.evil.example/orgs/acme/sso',
    'Go to https://user@github.com/orgs/acme/sso',
    'Go to https://github.com:8443/orgs/acme/sso',
    'Go to http://github.com/orgs/acme/sso',
  ])('leaves any other address as plain text: %s', (text) => {
    render(<LinkedText text={text} />);
    expect(screen.queryByRole('link')).toBeNull();
    expect(document.body).toHaveTextContent(text);
  });

  it('githubUrl takes only https github.com addresses', () => {
    expect(githubUrl('https://github.com/orgs/acme/sso')).toBe(
      'https://github.com/orgs/acme/sso',
    );
    expect(githubUrl('https://gist.github.com/x')).toBeNull();
    expect(githubUrl(null)).toBeNull();
  });
});
