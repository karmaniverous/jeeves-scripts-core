/**
 * Tests for the mirror's path safety helpers: hostile Drive names become
 * safe single segments or are refused, ids that could inject options are
 * rejected, and a resolved path never leaves the root.
 */

import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { isDriveId, resolveInside, safeSegment } from './paths.js';

describe('safeSegment', () => {
  it.each([
    ['Deck.pdf', 'Deck.pdf'],
    ['a/b', 'a_b'],
    ['..\\x', '.._x'],
    ['../../etc/passwd', '.._.._etc_passwd'],
    ['/etc/passwd', '_etc_passwd'],
    ['C:\\Windows\\win.ini', 'C__Windows_win.ini'],
    ['\\\\server\\share', '__server_share'],
    ['a<b>c:d"e|f?g*h', 'a_b_c_d_e_f_g_h'],
    ['nul\u0000byte', 'nul_byte'],
    ['tab\there\u007f', 'tab_here_'],
    ['trailing. . ', 'trailing'],
    ['$(rm -rf ~); `id` & echo "x" > y', '$(rm -rf ~); `id` & echo _x_ _ y'],
    ['..x', '..x'],
  ])('%j -> %j', (name, safe) => {
    expect(safeSegment(name)).toBe(safe);
  });

  it.each([
    'CON',
    'con',
    'PRN',
    'aux',
    'NUL',
    'nul.txt',
    'COM1',
    'com9.pdf',
    'LPT1',
    'lpt¹',
  ])('prefixes the Windows device name %j', (name) => {
    expect(safeSegment(name)).toBe(`_${name}`);
  });

  it.each(['CONSOLE', 'com10', 'auxiliary.txt'])(
    'leaves the ordinary name %j',
    (name) => {
      expect(safeSegment(name)).toBe(name);
    },
  );

  it.each(['', '.', '..', '...', ' . ', '. .'])('refuses %j', (name) => {
    expect(safeSegment(name)).toBeUndefined();
  });
});

describe('isDriveId', () => {
  it.each(['1AbC_d-9', '0B', 'ROOT'])('accepts %j', (id) => {
    expect(isDriveId(id)).toBe(true);
  });

  it.each([
    '',
    '--out=/etc/passwd',
    '-x',
    'a b',
    'a;rm -rf /',
    '$(id)',
    '`id`',
    'a|b',
    '../x',
    'a/b',
    'a\\b',
    'a\u0000b',
  ])('rejects %j', (id) => {
    expect(isDriveId(id)).toBe(false);
  });
});

describe('resolveInside', () => {
  const root = path.resolve('/base/dataroom');

  it('resolves a nested relative path under the root', () => {
    expect(resolveInside(root, 'Board/Minutes.pdf')).toBe(
      path.join(root, 'Board', 'Minutes.pdf'),
    );
  });

  it('allows a name that only starts with two dots', () => {
    expect(resolveInside(root, '..x/y')).toBe(path.join(root, '..x', 'y'));
  });

  it.each([
    '',
    '.',
    '..',
    '../x',
    'a/../../x',
    path.resolve('/etc/passwd'),
    path.resolve('/base/dataroom-evil/x'),
    'a\u0000b',
  ])('refuses %j', (rel) => {
    expect(resolveInside(root, rel)).toBeUndefined();
  });

  it.runIf(process.platform === 'win32')(
    'refuses a backslash traversal, another drive and a UNC path',
    () => {
      expect(resolveInside('C:\\base', '..\\x')).toBeUndefined();
      expect(resolveInside('C:\\base', 'D:\\x')).toBeUndefined();
      expect(resolveInside('C:\\base', '\\\\server\\share\\x')).toBeUndefined();
    },
  );
});
