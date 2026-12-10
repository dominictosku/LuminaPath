import { extractErrorMessage } from './extract-error';

describe('extractErrorMessage', () => {
  it('extracts RFC 9457 ProblemDetails detail when present', () => {
    const err = {
      error: {
        status: 403,
        title: 'Forbidden',
        detail: 'You do not have permission to access this resource.',
      },
    };
    expect(extractErrorMessage(err, 'Fallback')).toBe('You do not have permission to access this resource.');
  });

  it('falls back to RFC 9457 ProblemDetails title when detail is absent', () => {
    const err = {
      error: {
        status: 429,
        title: 'Too many requests.',
      },
    };
    expect(extractErrorMessage(err, 'Fallback')).toBe('Too many requests.');
  });

  it('still prioritizes validation errors over title/detail', () => {
    const err = {
      error: {
        title: 'One or more validation errors occurred.',
        errors: { Name: ['Name is required.'] },
      },
    };
    expect(extractErrorMessage(err, 'Fallback')).toBe('Name is required.');
  });
});
