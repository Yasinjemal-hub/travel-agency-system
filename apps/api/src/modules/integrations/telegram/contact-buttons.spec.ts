import { CALL_KEYBOARD, callRequest, fileText, MAX_TELEGRAM_FILE, parseCallButton, sentFile, tooBig } from './contact-buttons';

describe('buttons for reaching an agent', () => {
  it('every call button reads back, and nothing else does', () => {
    expect(CALL_KEYBOARD.inline_keyboard[0].map((b) => parseCallButton(b.callback_data))).toEqual(['morning', 'afternoon', 'evening']);
    for (const bad of [undefined, null, 5, '', 'call:', 'call:night', 'call:morning ', 'xcall:morning']) expect(parseCallButton(bad)).toBeNull();
  });

  it('staff read the time and the number', () => {
    expect(callRequest('evening', '+251911223344')).toBe('Please call me back in the evening on +251911223344.');
  });

  it.each([{ animation: {}, document: { file_id: 'x' } }, { sticker: { file_id: 'x' } }, { new_chat_title: 'x' }, { text: 'hi' }, { document: {} }, { photo: [] }])('%j is not a file for staff', (m) => expect(sentFile(m)).toBeNull());

  it('a photo is taken in its largest size, a file keeps its name without path or control characters', () => {
    expect(sentFile({ photo: [{ file_id: 'small' }, { file_id: 'large', file_size: 5 }] })).toEqual({ kind: 'photo', fileId: 'large', fileName: 'photo.jpg', sizeBytes: 5 });
    expect(sentFile({ document: { file_id: 'd', file_name: '../a\u202e/tic\u0000ket.pdf' } })).toEqual({ kind: 'document', fileId: 'd', fileName: 'ticket.pdf', sizeBytes: null });
    expect(sentFile({ document: { file_id: 'd', file_name: `${'x'.repeat(400)}.pdf` } })!.fileName).toMatch(/^x{196}\.pdf$/);
  });

  it('staff read what arrived and the words sent with it', () => {
    expect(fileText(sentFile({ photo: [{ file_id: 'p' }] })!, 'my passport')).toBe('[Photo] my passport');
    expect(fileText(sentFile({ document: { file_id: 'd', file_name: 'a.pdf' } })!, '')).toBe('[File: a.pdf]');
    const big = sentFile({ video: { file_id: 'v', file_size: MAX_TELEGRAM_FILE + 1 } })!;
    expect([tooBig(big), fileText(big, '')]).toEqual([true, '[Video, too large to receive]']);
  });
});
