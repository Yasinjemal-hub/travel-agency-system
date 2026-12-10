import { readFileSync } from 'fs';
import { join } from 'path';
import {
  ALLOWED_PLACEHOLDERS,
  htmlToPlainText,
  renderTemplateBody,
  SAMPLE_TEMPLATE_DATA,
  telegramHtmlProblems,
  unknownPlaceholders,
} from './template-render';

describe('template rendering (TPL-02, TPL-03, TPL-05)', () => {
  it('substitutes placeholders and HTML-escapes every value', () => {
    const out = renderTemplateBody('Hi <b>{customer_name}</b>, PNR {pnr}', { customer_name: '<a href="x">Eve</a> & co', pnr: 'AB12' });
    expect(out).toBe('Hi <b>&lt;a href=&quot;x&quot;&gt;Eve&lt;/a&gt; &amp; co</b>, PNR AB12');
    expect(telegramHtmlProblems(out)).toEqual([]);
  });

  it('TEXT templates get raw values (no &amp; in plain-text messages)', () => {
    expect(renderTemplateBody('Hi {customer_name}', { customer_name: 'Abebe & Sons' }, false)).toBe('Hi Abebe & Sons');
  });

  it('a placeholder with no value becomes empty (never "{pnr}" in front of a customer)', () => {
    expect(renderTemplateBody('PNR: {pnr}.', {})).toBe('PNR: .');
  });

  it('leaves text that is not an allowed placeholder alone', () => {
    expect(renderTemplateBody('{secret} {customer_name}', { customer_name: 'A', secret: 'x' } as any)).toBe('{secret} A');
  });

  it('reports unknown placeholders once each', () => {
    expect(unknownPlaceholders('{customer_name} {passport} {passport}')).toEqual(['{passport}']);
    expect(unknownPlaceholders(ALLOWED_PLACEHOLDERS.join(' '))).toEqual([]);
  });

  it('every allowed placeholder has a preview sample', () => {
    for (const ph of ALLOWED_PLACEHOLDERS) expect(SAMPLE_TEMPLATE_DATA[ph.slice(1, -1)]).toBeTruthy();
  });

  describe('Telegram markup check', () => {
    it.each([
      ['<b>ok</b> <i>x</i> <a href="https://a.et">l</a>', []],
      ['<b>open', ['<b> is never closed']],
      ['<b><i>x</b></i>', ['</b> does not close the tag opened before it', '</i> does not close the tag opened before it']],
      ['<div>x</div>', ['<div> is not supported by Telegram (use b, i, u, s, code, pre, a, blockquote)']],
      ['1 < 2', ['a "<" that is not part of a tag: write &lt;']],
      ['Tom & Jerry', ['a bare "&": write &amp;']],
      ['<a href="javascript:alert(1)">x</a>', ['<a> needs href="https://..."']],
    ])('%s', (body, problems) => {
      expect(telegramHtmlProblems(body)).toEqual(problems);
    });
  });

  it('plain-text fallback strips tags and unescapes', () => {
    expect(htmlToPlainText('<b>Hi</b> &amp; <a href="https://a.et">site</a> 1 &lt; 2')).toBe('Hi & site (https://a.et) 1 < 2');
  });

  it('the seeded templates are valid (placeholders and markup)', () => {
    const seed = readFileSync(join(__dirname, '../../../prisma/seed.ts'), 'utf8');
    const bodies = [...seed.matchAll(/body: '((?:[^'\\]|\\.)*)'/g)].map((m) => m[1].replace(/\\n/g, '\n'));
    expect(bodies.length).toBeGreaterThanOrEqual(5);
    for (const b of bodies) {
      expect(unknownPlaceholders(b)).toEqual([]);
      expect(telegramHtmlProblems(b)).toEqual([]);
    }
  });
});
