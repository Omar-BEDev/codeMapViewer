import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  formatNodeId,
  isWebviewMessage,
  parseNodeId,
} from '../src/shared/protocol';
import {
  classifyFsEntry,
  createIgnoreMatcher,
  FILE_TYPE_BITS,
  filterAndSortDirEntries,
  getAncestorDirPaths,
} from '../src/services/workspaceScannerCore';

describe('protocol node ID parsing & validation', () => {
  it('parses valid root and nested IDs', () => {
    assert.deepEqual(parseNodeId('0:'), { rootIndex: 0, relativePath: '' });
    assert.deepEqual(parseNodeId('2:src/services/a.ts'), {
      rootIndex: 2,
      relativePath: 'src/services/a.ts',
    });
    assert.equal(formatNodeId(1, 'pkg/main.go'), '1:pkg/main.go');
  });

  it('rejects traversal, backslashes, dot segments, and malformed IDs', () => {
    const invalid = [
      '',
      '0',
      '-1:src',
      '01:src',
      'abc:src',
      '0:../secret',
      '0:src/../secret',
      '0:./src',
      '0:src/./a.ts',
      '0:src\\a.ts',
      '0:/abs/path',
      '0:trailing/',
      '0:double//slash',
      '0:null\0byte',
    ];
    for (const id of invalid) {
      assert.equal(parseNodeId(id), null, `Expected invalid ID: ${id}`);
    }
  });

  it('validates incoming webview messages', () => {
    assert.equal(isWebviewMessage({ type: 'ready' }), true);
    assert.equal(isWebviewMessage({ type: 'expandDir', id: '0:src' }), true);
    assert.equal(isWebviewMessage({ type: 'expandDir', id: '0:../etc' }), false);
    assert.equal(isWebviewMessage({ type: 'unknown' }), false);
    assert.equal(isWebviewMessage(null), false);
    assert.equal(isWebviewMessage([]), false);
  });
});

describe('workspaceScannerCore', () => {
  it('treats symlinked directories as non-expandable leaves', () => {
    const realDir = classifyFsEntry(FILE_TYPE_BITS.Directory);
    assert.deepEqual(realDir, { kind: 'dir', isSymlink: false, expandable: true });

    const symDir = classifyFsEntry(FILE_TYPE_BITS.Directory | FILE_TYPE_BITS.SymbolicLink);
    assert.deepEqual(symDir, { kind: 'file', isSymlink: true, expandable: false });

    const regularFile = classifyFsEntry(FILE_TYPE_BITS.File);
    assert.deepEqual(regularFile, { kind: 'file', isSymlink: false, expandable: true });
  });

  it('skips noisy directories while allowing files named build/dist/vendor', () => {
    const matcher = createIgnoreMatcher([]);
    const entries = filterAndSortDirEntries(
      '',
      [
        ['node_modules', FILE_TYPE_BITS.Directory],
        ['dist', FILE_TYPE_BITS.Directory],
        ['build', FILE_TYPE_BITS.File],
        ['vendor', FILE_TYPE_BITS.File],
        ['src', FILE_TYPE_BITS.Directory],
        ['alpha.ts', FILE_TYPE_BITS.File],
        ['linked-dir', FILE_TYPE_BITS.Directory | FILE_TYPE_BITS.SymbolicLink],
      ],
      matcher,
    );

    assert.deepEqual(
      entries.map((e) => [e.name, e.kind, e.expandable]),
      [
        ['src', 'dir', true],
        ['alpha.ts', 'file', true],
        ['build', 'file', true],
        ['linked-dir', 'file', false],
        ['vendor', 'file', true],
      ],
    );
  });

  it('applies nested .gitignore rules including !unignore negation', () => {
    const matcher = createIgnoreMatcher([
      { dirRelPath: '', content: '*.log\ngenerated/\n' },
      { dirRelPath: 'sub', content: '!keep.log\n*.tmp\n' },
    ]);

    assert.equal(matcher.isIgnored('debug.log', false), true);
    assert.equal(matcher.isIgnored('sub/debug.log', false), true);
    assert.equal(matcher.isIgnored('sub/keep.log', false), false);
    assert.equal(matcher.isIgnored('sub/cache.tmp', false), true);
    assert.equal(matcher.isIgnored('cache.tmp', false), false);
    assert.equal(matcher.isIgnored('generated', true), true);
    assert.equal(matcher.isIgnored('generated', false), false);
  });

  it('computes ancestor directory paths from root down', () => {
    assert.deepEqual(getAncestorDirPaths(''), ['']);
    assert.deepEqual(getAncestorDirPaths('a/b/c'), ['', 'a', 'a/b', 'a/b/c']);
  });
});
