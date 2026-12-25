import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { extractDocComment } from '../src/services/commentExtractor';

describe('extractDocComment', () => {
  it('extracts JSDoc comments and skips decorators', () => {
    const src = [
      '/**',
      ' * Computes total price.',
      ' * @param qty Item count',
      ' */',
      '@memoize()',
      'export function totalPrice(qty: number) {',
      '  return qty * 10;',
      '}',
    ].join('\n');

    const doc = extractDocComment(src, 5, 'typescript');
    assert.equal(doc, 'Computes total price.\n@param qty Item count');
  });

  it('extracts consecutive // comments and skips Go directives', () => {
    const src = [
      '// next advances the lexer by one rune.',
      '// It returns EOF when exhausted.',
      '//go:noinline',
      '//nolint:unused',
      'func (lx *Lexer) next() rune {',
      '  return 0',
      '}',
    ].join('\n');

    const doc = extractDocComment(src, 4, 'foo.go');
    assert.equal(doc, 'next advances the lexer by one rune.\nIt returns EOF when exhausted.');
  });

  it('ignores blank-line-separated comments and trailing comments', () => {
    const src = [
      '// unrelated section comment',
      '',
      'const prev = 1; // trailing comment',
      'export function run() {}',
    ].join('\n');

    assert.equal(extractDocComment(src, 3, 'index.ts'), undefined);
  });

  it('extracts Python docstrings below multi-line signatures', () => {
    const src = [
      'def fetch_user(',
      '    user_id: int,',
      '    include_roles: bool = False,',
      ') -> dict:',
      '    """Fetch a user record.',
      '    Returns a dict payload.',
      '    """',
      '    return {}',
    ].join('\n');

    const doc = extractDocComment(src, 0, 'service.py');
    assert.equal(doc, 'Fetch a user record.\nReturns a dict payload.');
  });

  it('falls back to Python # comments above when no docstring exists', () => {
    const src = [
      '# Helper that formats a greeting.',
      '@staticmethod',
      'def greet(name: str) -> str:',
      '    return f"hi {name}"',
    ].join('\n');

    assert.equal(extractDocComment(src, 2, 'python'), 'Helper that formats a greeting.');
  });

  it('truncates long comments gracefully near 600 characters', () => {
    const long = `/** ${'a'.repeat(800)} */\nfunction big() {}`;
    const doc = extractDocComment(long, 1, 'big.ts');
    assert.ok(doc);
    assert.ok(doc.length <= 600);
    assert.ok(doc.endsWith('…'));
  });
});
