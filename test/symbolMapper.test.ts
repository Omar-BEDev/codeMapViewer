import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  formatGoSymbolName,
  mapProviderSymbols,
  VSCODE_SYMBOL_KIND,
} from '../src/services/symbolMapper';

describe('symbolMapper', () => {
  it('maps hierarchical DocumentSymbol[] and hoists structural children', () => {
    const src = [
      'export class Engine {',
      '  constructor() {}',
      '  start() {}',
      '}',
      'export const handler = async (req: Request) => {};',
      'const count = 42;',
    ].join('\n');

    const result = mapProviderSymbols(
      [
        {
          name: 'Engine',
          kind: VSCODE_SYMBOL_KIND.Class,
          range: { start: { line: 0, character: 0 }, end: { line: 3, character: 1 } },
          selectionRange: { start: { line: 0, character: 13 }, end: { line: 0, character: 19 } },
          children: [
            {
              name: 'constructor',
              kind: VSCODE_SYMBOL_KIND.Constructor,
              range: { start: { line: 1, character: 2 }, end: { line: 1, character: 18 } },
              selectionRange: { start: { line: 1, character: 2 }, end: { line: 1, character: 13 } },
            },
            {
              name: 'start',
              kind: VSCODE_SYMBOL_KIND.Method,
              range: { start: { line: 2, character: 2 }, end: { line: 2, character: 12 } },
              selectionRange: { start: { line: 2, character: 2 }, end: { line: 2, character: 7 } },
            },
          ],
        },
        {
          name: 'handler',
          kind: VSCODE_SYMBOL_KIND.Constant,
          range: { start: { line: 4, character: 0 }, end: { line: 4, character: 50 } },
          selectionRange: { start: { line: 4, character: 13 }, end: { line: 4, character: 20 } },
        },
        {
          name: 'count',
          kind: VSCODE_SYMBOL_KIND.Constant,
          range: { start: { line: 5, character: 0 }, end: { line: 5, character: 17 } },
          selectionRange: { start: { line: 5, character: 6 }, end: { line: 5, character: 11 } },
        },
      ],
      'src/engine.ts',
      src,
    );

    assert.equal(result.length, 2);
    assert.equal(result[0].name, 'Engine');
    assert.equal(result[0].kind, 'class');
    assert.deepEqual(
      result[0].children.map((c) => [c.name, c.kind]),
      [
        ['constructor', 'constructor'],
        ['start', 'method'],
      ],
    );
    assert.equal(result[1].name, 'handler');
    assert.equal(result[1].kind, 'function');
  });

  it('supports flat SymbolInformation[] results', () => {
    const result = mapProviderSymbols(
      [
        {
          name: 'MyInterface',
          kind: VSCODE_SYMBOL_KIND.Interface,
          location: { range: { start: { line: 5, character: 0 }, end: { line: 8, character: 1 } } },
        },
        {
          name: 'init',
          kind: VSCODE_SYMBOL_KIND.Function,
          location: { range: { start: { line: 1, character: 0 }, end: { line: 3, character: 1 } } },
        },
      ],
      'src/types.ts',
    );

    assert.deepEqual(
      result.map((s) => [s.name, s.kind, s.line]),
      [
        ['init', 'function', 1],
        ['MyInterface', 'interface', 5],
      ],
    );
  });

  it('formats Go receiver methods and includes top-level type declarations', () => {
    const goSrc = [
      'type TokenID int',
      'func (lx *Lexer) next() rune {',
      '  return 0',
      '}',
    ].join('\n');

    assert.equal(
      formatGoSymbolName('(*Lexer).next', undefined, goSrc.split('\n')[1]),
      '(lx *Lexer) next',
    );
    assert.equal(formatGoSymbolName('(*Lexer).next', undefined, undefined), '(*Lexer) next');

    const mapped = mapProviderSymbols(
      [
        {
          name: 'TokenID',
          kind: VSCODE_SYMBOL_KIND.Variable,
          range: { start: { line: 0, character: 0 }, end: { line: 0, character: 16 } },
          selectionRange: { start: { line: 0, character: 5 }, end: { line: 0, character: 12 } },
        },
        {
          name: '(*Lexer).next',
          kind: VSCODE_SYMBOL_KIND.Method,
          range: { start: { line: 1, character: 0 }, end: { line: 3, character: 1 } },
          selectionRange: { start: { line: 1, character: 17 }, end: { line: 1, character: 21 } },
        },
      ],
      'toml/lexer.go',
      goSrc,
    );

    assert.deepEqual(
      mapped.map((s) => [s.name, s.kind]),
      [
        ['TokenID', 'type'],
        ['(lx *Lexer) next', 'method'],
      ],
    );
  });
});
