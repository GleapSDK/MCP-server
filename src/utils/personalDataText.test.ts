// What the pattern scan of a connection that hides personal data replaces in free text, and what it must leave alone:
// ids, dates, versions and amounts a model needs to keep working with a ticket.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { knownPeople, maskKnownPeople, maskPersonalText } from './personalDataText.js';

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

describe('a contact Gleap knows by name is replaced where a text names them', () => {
  const sara = knownPeople({ names: ['Sara Miller'], userIds: ['player-8812'] });
  const masked: Array<[string, string, string]> = [
    ['the first name in a reply', "I'm sorry your order hasn't arrived, Sara. I've passed this on.", "I'm sorry your order hasn't arrived, [name]. I've passed this on."],
    ['the full name', 'Customer Sara Miller reports a crash', 'Customer [name] reports a crash'],
    ['the last name alone', 'Ms Miller called again', 'Ms [name] called again'],
    ['a possessive', "Sara's account is locked", "[name]'s account is locked"],
    ['another letter case', 'thanks, sara. Regards, SARA MILLER', 'thanks, [name]. Regards, [name]'],
    ['a name in a link', 'http://localhost:4455/?case=K4&name=Sara&lang=de', 'http://localhost:4455/?case=K4&name=[name]&lang=de'],
    ['a name joined by a dash, a dot or an underscore', '/users/sara-miller and sara_miller or sara.miller', '/users/[name] and [name] or [name]'],
    ["the customer's own user id", 'lookup for player-8812 failed', 'lookup for [user id] failed'],
    ['the user id next to a label or in a path', 'user:player-8812 at /u/player-8812.json', 'user:[user id] at /u/[user id].json'],
  ];
  for (const [name, input, expected] of masked) {
    test(name, () => assert.equal(maskKnownPeople(input, sara), expected));
  }

  const kept: Array<[string, string]> = [
    ['a longer word that starts with the name', 'Sarah and the Millers are other people'],
    ['the name inside another word', 'the windmiller and Saraband'],
    ['a text without the name', 'The game freezes on level 3.'],
    ['another user id', 'lookup for player-8813 and player-88120 failed'],
  ];
  for (const [name, input] of kept) {
    test(`stays: ${name}`, () => assert.equal(maskKnownPeople(input, sara), input));
  }

  test('a short name stored in lower case is found as stored and capitalized', () => {
    assert.equal(maskKnownPeople('Hi Wei, hi wei', knownPeople({ names: ['wei'], userIds: [] })), 'Hi [name], hi [name]');
  });

  test('a name with letters outside ASCII keeps its word boundaries', () => {
    const people = knownPeople({ names: ['Jörg Łukasz'], userIds: [] });
    assert.equal(maskKnownPeople('Jörg schrieb, Łukasz auch, Jörgen nicht', people), '[name] schrieb, [name] auch, Jörgen nicht');
  });

  test('a name with combining marks is one word', () => {
    assert.equal(maskKnownPeople('नमस्ते सारा जी', knownPeople({ names: ['सारा'], userIds: [] })), 'नमस्ते [name] जी');
  });

  test('a name in a script without spaces is found inside a run of text', () => {
    const people = knownPeople({ names: ['王伟', '田中 太郎'], userIds: [] });
    assert.equal(maskKnownPeople('王伟さん、田中様、田中太郎', people), '[name]さん、[name]様、[name]');
  });

  test('words that are no names are not taken from a contact called by one', () => {
    const people = knownPeople({ names: ['Test User', 'Guest', 'Anna von Berg', 'Billing'], userIds: ['42', '1234'] });
    assert.equal(
      maskKnownPeople('Test the User flow as Guest: Test User and Anna, von Berg, Billing question 42 of 1234', people),
      'Test the User flow as Guest: [name] and [name], von [name], Billing question 42 of 1234',
    );
  });

  test('a name that is also an everyday word is replaced only when capitalized', () => {
    const people = knownPeople({ names: ['mark page', 'Will May'], userIds: [] });
    assert.equal(
      maskKnownPeople('Mark wrote: mark it as done, I will, you may, see page 2. Will and Page agree.', people),
      '[name] wrote: mark it as done, I will, you may, see page 2. [name] and [name] agree.',
    );
  });

  test('a particle that is the first or the last word of a name is a name', () => {
    assert.equal(maskKnownPeople('Sorry about that, Ben.', knownPeople({ names: ['Ben Miller'], userIds: [] })), 'Sorry about that, [name].');
    assert.equal(maskKnownPeople('Van wrote', knownPeople({ names: ['Van Nguyen'], userIds: [] })), '[name] wrote');
    assert.equal(maskKnownPeople('Frau Das schrieb, das ist gut', knownPeople({ names: ['Anita Das'], userIds: [] })), 'Frau [name] schrieb, das ist gut');
  });

  test('a name of two letters is replaced where somebody is addressed, and in the whole name', () => {
    const people = knownPeople({ names: ['Ed Miller', 'Li'], userIds: [] });
    assert.equal(
      maskKnownPeople('Hi Ed, thanks. Sorry about that, Ed. Ed Miller wrote. Education and Ed Sheeran. Dear Li, the Li ion cell', people),
      'Hi [name], thanks. Sorry about that, [name]. [name] wrote. Education and Ed Sheeran. Dear [name], the Li ion cell',
    );
  });

  test('a name that is a handle is replaced as a whole, never by the words inside it', () => {
    const people = knownPeople({ names: ['gleap_devs', 'dom99', 'x.sara.x'], userIds: [] });
    assert.equal(
      maskKnownPeople('Antwort aus dem Gleap-Dashboard von gleap_devs und Gleap Devs, dom99 and Dom, sara and x.sara.x', people),
      'Antwort aus dem Gleap-Dashboard von [name] und [name], [name] and Dom, sara and [name]',
    );
  });

  test('a handle next to a real name: the real name still counts', () => {
    const people = knownPeople({ names: ['Sara Miller (sara_m92)'], userIds: [] });
    assert.equal(maskKnownPeople('Sara wrote as sara_m92; m92 is a model', people), '[name] wrote as [name]; m92 is a model');
  });

  test('a handle made of letters: its words count as a name only when capitalized', () => {
    const people = knownPeople({ names: ['sara.miller', 'dark_knight'], userIds: [] });
    assert.equal(
      maskKnownPeople('Sorry about that, Sara. Ms Miller wrote as sara.miller; a miller grinds, the dark mode and the knight class stay', people),
      'Sorry about that, [name]. Ms [name] wrote as [name]; a miller grinds, the dark mode and the knight class stay',
    );
    // In lower or upper case a word of a handle is a word, not a name.
    assert.equal(maskKnownPeople('thanks, sara and SARA', people), 'thanks, sara and SARA');
  });

  test('a handle with a number: its letter-only words still count capitalized, the word with the number never alone', () => {
    const people = knownPeople({ names: ['john_smith_92', 'sara.m92'], userIds: [] });
    assert.equal(
      maskKnownPeople('Hi John, Mr Smith wrote as john_smith_92 and Sara as sara.m92; john, the m92 and model 92 stay', people),
      'Hi [name], Mr [name] wrote as [name] and [name] as [name]; john, the m92 and model 92 stay',
    );
  });

  test('everyday and two-letter words of a handle are no names', () => {
    const names = ['the_real_john_92', 'not_so_fast_7', 'i_am_sam_3', 'a.schmidt92', 'it_admin_01', 'ed_miller_5'];
    const people = knownPeople({ names, userIds: [] });
    assert.equal(
      maskKnownPeople('The update is not so fast. Thanks so much, John. Sorry, I am late. Not now, Sam', people),
      'The update is not so fast. Thanks so much, [name]. Sorry, I am late. Not now, [name]',
    );
    assert.equal(
      maskKnownPeople('Thanks a lot, it works for a.schmidt92. Hi Ed, an ed tech tip', people),
      'Thanks a lot, it works for [name]. Hi [name], an ed tech tip',
    );
  });

  test('a word of a handle with a capital inside is found as it is written', () => {
    const people = knownPeople({ names: ['McGregor_92'], userIds: [] });
    assert.equal(maskKnownPeople('Hi McGregor, or Mcgregor; mcgregor stays', people), 'Hi [name], or [name]; mcgregor stays');
  });

  test('a particle inside a handle stays a particle next to a number', () => {
    const people = knownPeople({ names: ['anna_von_92'], userIds: [] });
    assert.equal(maskKnownPeople('Von Anfang an, Anna', people), 'Von Anfang an, [name]');
  });

  test('a handle with a number in a script without spaces is replaced only as a whole', () => {
    const people = knownPeople({ names: ['用户_83921', '快乐_小猫_88', '游客 4821'], userIds: [] });
    assert.equal(maskKnownPeople('用户无法登录, 游客 too, 快乐 and 用户_83921', people), '用户无法登录, 游客 too, 快乐 and [name]');
  });

  test('a real name glued to a number', () => {
    const people = knownPeople({ names: ['Sara Miller-92'], userIds: [] });
    assert.equal(maskKnownPeople('Miller and Sara wrote; a miller grinds', people), '[name] and [name] wrote; a miller grinds');
  });

  test('a number in a name is no name of its own', () => {
    const people = knownPeople({ names: ['Anna 2024', 'Guest 12345', 'Lena 2.0'], userIds: [] });
    assert.equal(
      maskKnownPeople('Anna 2024 and Anna asked on 2024-11-03 about order 12345 and version 2.0', people),
      '[name] and [name] asked on 2024-11-03 about order 12345 and version 2.0',
    );
  });

  test('names joined by other punctuation are still names', () => {
    const people = knownPeople({ names: ['Smith,John', 'Sara/Tom', 'ジョン・スミス'], userIds: [] });
    assert.equal(maskKnownPeople('Hi John, Smith here. Sara and Tom too, ジョンさん', people), 'Hi [name], [name] here. [name] and [name] too, [name]さん');
  });

  test('a short handle is replaced as written, capitalized and in upper case', () => {
    const people = knownPeople({ names: ['bo7'], userIds: [] });
    assert.equal(maskKnownPeople('bo7, Bo7 and BO7 wrote; bO7 did not', people), '[name], [name] and [name] wrote; bO7 did not');
  });

  test('a one-word handle is found whatever the number of other names', () => {
    const names = [...Array.from({ length: 400 }, (_, i) => `Person Family${i} Longname`), 'dom99'];
    assert.equal(maskKnownPeople('dom99 and DOM99 wrote', knownPeople({ names, userIds: [] })), '[name] and [name] wrote');
  });

  test("Gleap's own name is no contact name", () => {
    const people = knownPeople({ names: ['Gleap Support', 'Gleap'], userIds: [] });
    assert.equal(maskKnownPeople('Open the Gleap dashboard, says Gleap Support', people), 'Open the Gleap dashboard, says [name]');
  });

  test('a user id with other characters is found as it is', () => {
    assert.equal(maskKnownPeople('id auth0|65f1c2 failed', knownPeople({ names: [], userIds: ['auth0|65f1c2'] })), 'id [user id] failed');
  });

  test('a user id that is an everyday word is no user id', () => {
    const people = knownPeople({ names: [], userIds: ['guest', 'undefined', 'null', 'admin', 'test', 'user', 'demo'] });
    const text = 'Cannot read properties of undefined (reading user): guest or admin, null in test and demo';
    assert.equal(maskKnownPeople(text, people), text);
  });

  test('an email address or an empty value as a name names nobody', () => {
    const people = knownPeople({ names: ['dom@studio.test', '', '  ', 'x'], userIds: ['', 'dom@studio.test'] });
    assert.equal(maskKnownPeople('dom@studio.test wrote x', people), 'dom@studio.test wrote x');
  });

  test('no known people: the same string, whatever it holds', () => {
    assert.equal(maskKnownPeople('Sara wrote', knownPeople({ names: [], userIds: [] })), 'Sara wrote');
  });

  test('many contacts with long names are still scanned fast', () => {
    const names = Array.from({ length: 2_000 }, (_, i) => `Person${i} Family${i}`);
    const people = knownPeople({ names, userIds: names.map((_, i) => `player-${i}`) });
    const started = performance.now();
    maskKnownPeople(`${'Person '.repeat(50_000)} Person7 Family1999`, people);
    assert.ok(performance.now() - started < 1_500, 'the scan took over 1.5 seconds');
  });
});
