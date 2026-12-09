// What the pattern scan of a connection that hides personal data replaces in free text, and what it must leave alone:
// ids, dates, versions and amounts a model needs to keep working with a ticket.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { maskPersonalText } from './personalDataText.js';

describe('personal data in free text is replaced by a placeholder', () => {
  const masked: Array<[string, string, string]> = [
    ['an email address', 'Write to dom.player+test@studio-games.co.uk please', 'Write to [email] please'],
    ['an email address in angle brackets', 'From: Dom <dom@example.org>', 'From: Dom <[email]>'],
    ['two email addresses', 'a@b.io, c@d.io', '[email], [email]'],
    ['an international phone number', 'Call +43 660 1234567 today', 'Call [phone] today'],
    ['a phone number with 00', 'Tel 0049 30 123456 78', 'Tel [phone]'],
    ['a US phone number', 'My number is (555) 123-4567.', 'My number is [phone].'],
    ['an Austrian phone number with a slash', 'Bitte 0660/123 45 67 anrufen', 'Bitte [phone] anrufen'],
    ['a national number without separators', 'Mobil 015112345678', 'Mobil [phone]'],
    ['a card number', 'Card 4111 1111 1111 1111 was charged', 'Card [card] was charged'],
    ['an IPv4 address', 'Login from 203.0.113.42 failed', 'Login from [ip] failed'],
    ['an IPv4 address in a link', 'see http://203.0.113.42/admin', 'see http://[ip]/admin'],
    ['an email address encoded in a link', 'https://app.test/reset?email=dom%40studio.test&x=1', 'https://app.test/reset?email=[email]&x=1'],
    ['a US phone number with dashes', 'Call 555-123-4567 now', 'Call [phone] now'],
  ];
  for (const [name, input, expected] of masked) {
    test(name, () => assert.equal(maskPersonalText(input), expected));
  }
});

describe('what is not personal data stays as it is', () => {
  const kept: Array<[string, string]> = [
    ['a ticket number', 'See ticket #143790 and 229378'],
    ['an object id', 'Contact 6acd609dbadbf99395c76a7f wrote again'],
    ['an object id of digits only', 'id 012345678901234567890123'],
    ['a UUID', 'device 550e8400-1234-5678-9012-446655440000'],
    ['an ISO timestamp', 'created 2026-12-09T10:30:00.000Z'],
    ['a date with a time', 'on 2026-12-09 10:30:00 it broke'],
    ['a European date with a time', 'am 09.12.2026 10:30 gemeldet'],
    ['an amount with thousands separators', 'Revenue was 12.345.678 last year'],
    ['a version with a v', 'Crash in v1.12.0.3 on start'],
    ['a browser version', 'Chrome 120.0.6099.129'],
    ['a link with numbers in its path', 'https://app.example.com/orders/2026/4567/8901'],
    ['a mention without a domain', 'thanks @anna and @gleap/sdk'],
    ['a short number', 'Level 42, 1500 coins, error 404'],
    ['the browser version of a user agent', 'Mozilla/5.0 (Macintosh) Chrome/120.0.0.0 Safari/537.36'],
    ['an order number in groups', 'Order 4502-883-1120 has not arrived'],
    ['an invoice number', 'invoice 2026-0012345 is wrong'],
    ['a serial number in groups', 'Serial 12345 67890 12'],
    ['a unix timestamp', 'at 1765276200 and 1765276200000'],
  ];
  for (const [name, input] of kept) {
    test(name, () => assert.equal(maskPersonalText(input), input));
  }

  test('text without personal data comes back as the same string', () => {
    assert.equal(maskPersonalText(''), '');
    assert.equal(maskPersonalText('The game freezes on level 3.'), 'The game freezes on level 3.');
  });
});

describe('options', () => {
  test('emailsOnly also finds an encoded address', () => {
    assert.equal(maskPersonalText('https://x.test/a?m=dom%40example.org', { emailsOnly: true }), 'https://x.test/a?m=[email]');
  });

  test('emailsOnly leaves numbers alone: a link keeps working', () => {
    assert.equal(
      maskPersonalText('https://x.test/a?mail=dom@example.org&tel=+436601234567', { emailsOnly: true }),
      'https://x.test/a?mail=[email]&tel=+436601234567',
    );
  });

  test('keepIps keeps a four part version number', () => {
    assert.equal(maskPersonalText('1.12.0.3', { keepIps: true }), '1.12.0.3');
    assert.equal(maskPersonalText('1.12.0.3'), '[ip]');
  });
});

test('a long run without personal data is scanned in linear time', () => {
  const started = performance.now();
  maskPersonalText(`${'a'.repeat(200_000)} ${'1'.repeat(200_000)} ${'a.b-'.repeat(50_000)}`);
  assert.ok(performance.now() - started < 1_000, 'the scan took over a second');
});
