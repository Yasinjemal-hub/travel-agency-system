import { CALL_KEYBOARD, callRequest, fileNote, parseCallButton, sentFile } from './contact-buttons';

describe('buttons for reaching an agent', () => {
  it('every call button reads back, and nothing else does', () => {
    expect(CALL_KEYBOARD.inline_keyboard[0].map((b) => parseCallButton(b.callback_data))).toEqual(['morning', 'afternoon', 'evening']);
    for (const bad of [undefined, null, 5, '', 'call:', 'call:night', 'call:morning ', 'xcall:morning']) expect(parseCallButton(bad)).toBeNull();
  });

  it('staff read the time and the number', () => {
    expect(callRequest('evening', '+251911223344')).toBe('Please call me back in the evening on +251911223344.');
  });

  it.each([
    [{ photo: [{}] }, 'photo'],
    [{ document: {} }, 'file'],
    [{ voice: {} }, 'voice message'],
    [{ animation: {}, document: {} }, null], // a GIF
    [{ sticker: {} }, null],
    [{ new_chat_title: 'x' }, null],
    [{ text: 'hi' }, null],
  ])('%j is a file: %s', (m, kind) => expect(sentFile(m)).toBe(kind));

  it('the words sent with a file are kept', () => {
    expect(fileNote('photo', 'my passport')).toMatch(/sent a photo\] my passport$/);
    expect(fileNote('photo')).toMatch(/sent a photo\]$/);
  });
});
