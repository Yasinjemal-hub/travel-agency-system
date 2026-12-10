import { describe, expect, it, vi } from 'vitest';
import { ApiError } from './api';
import { applyApiErrors, errorText } from './errors';

/** The two members applyApiErrors uses; a real react-hook-form object provides both. */
const fakeForm = (fields: Record<string, unknown>) => ({ getValues: () => fields, setError: vi.fn() });
const validation = (...messages: string[]) => new ApiError(400, 'VALIDATION_ERROR', 'x', { validationErrors: messages });

describe('applyApiErrors', () => {
  it('puts a server validation message under the field it names', () => {
    const form = fakeForm({ origin: '', destination: '' });
    expect(applyApiErrors(form as never, validation('origin must be a 3-letter IATA code'))).toBe(true);
    expect(form.setError).toHaveBeenCalledWith('origin', { type: 'server', message: 'origin must be a 3-letter IATA code' });
  });

  it('returns false when no message names a field of this form', () => {
    const form = fakeForm({ origin: '' });
    expect(applyApiErrors(form as never, validation('optionId must be a UUID'))).toBe(false);
    expect(form.setError).not.toHaveBeenCalled();
  });

  it('returns false for anything that is not an API validation error', () => {
    const form = fakeForm({ origin: '' });
    expect(applyApiErrors(form as never, new Error('network down'))).toBe(false);
    expect(applyApiErrors(form as never, new ApiError(409, 'CONFLICT', 'taken'))).toBe(false);
  });
});

describe('errorText', () => {
  it('uses the API message, or the fallback for anything else', () => {
    expect(errorText(new ApiError(409, 'CONFLICT', 'Phone already registered'))).toBe('Phone already registered');
    expect(errorText(new Error('boom'), 'Could not save.')).toBe('Could not save.');
  });
});
