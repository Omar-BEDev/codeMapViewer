import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  classifyCallTarget,
  extractExternalPackageName,
  resolveCyclesAndDedupe,
} from '../src/services/callServiceCore';

describe('callServiceCore', () => {
  const roots = [{ rootIndex: 0, fsPath: '/workspace/my-app' }];

  it('classifies workspace source files as internal and skipped/outside dirs as external', () => {
    const internal = classifyCallTarget('/workspace/my-app/src/lexer.go', roots);
    assert.deepEqual(internal, {
      isExternal: false,
      rootIndex: 0,
      relativePath: 'src/lexer.go',
    });

    const nodeMod = classifyCallTarget(
      '/workspace/my-app/node_modules/@xyflow/react/dist/index.d.ts',
      roots,
    );
    assert.deepEqual(nodeMod, {
      isExternal: true,
      packageName: '@xyflow/react',
    });

    const vendorGo = classifyCallTarget('/workspace/my-app/vendor/pkg/errors/errors.go', roots);
    assert.equal(vendorGo.isExternal, true);

    const outside = classifyCallTarget('/usr/local/go/src/fmt/print.go', roots);
    assert.deepEqual(outside, {
      isExternal: true,
      packageName: 'fmt',
    });

    // A file literally named `build` inside workspace is still internal.
    const buildFile = classifyCallTarget('/workspace/my-app/build', roots);
    assert.deepEqual(buildFile, {
      isExternal: false,
      rootIndex: 0,
      relativePath: 'build',
    });
  });

  it('extracts package names across JS/TS, Go, and Python', () => {
    assert.equal(extractExternalPackageName('/repo/node_modules/lodash/map.js'), 'lodash');
    assert.equal(
      extractExternalPackageName('/repo/node_modules/@types/node/fs.d.ts'),
      '@types/node',
    );
    assert.equal(
      extractExternalPackageName('/go/pkg/mod/github.com/BurntSushi/toml@v1.4.0/decode.go'),
      'github.com/BurntSushi/toml',
    );
    assert.equal(extractExternalPackageName('/usr/local/go/src/encoding/json/decode.go'), 'encoding/json');
    assert.equal(
      extractExternalPackageName('/repo/.venv/lib/python3.11/site-packages/requests/api.py'),
      'requests',
    );
    assert.equal(extractExternalPackageName('/usr/lib/python3.12/json/__init__.py'), 'json');
  });

  it('detects direct recursion and ancestor cycles while deduplicating sibling edges', () => {
    const res = resolveCyclesAndDedupe(
      '0:a.ts:10:0',
      ['0:root.ts:1:0', '0:a.ts:10:0'],
      [
        { name: 'selfCall', isExternal: false, canonicalKey: '0:a.ts:10:0' },
        { name: 'cycleToRoot', isExternal: false, canonicalKey: '0:root.ts:1:0' },
        { name: 'helper', isExternal: false, canonicalKey: '0:b.ts:5:0' },
        { name: 'helperDup', isExternal: false, canonicalKey: '0:b.ts:5:0' },
        { name: 'log', isExternal: true, canonicalKey: 'ext:fmt:log', packageName: 'fmt' },
        { name: 'log', isExternal: true, canonicalKey: 'ext:fmt:log', packageName: 'fmt' },
      ],
    );

    assert.deepEqual(
      res.map((r) => [r.target.name, r.isCircular]),
      [
        ['selfCall', true],
        ['cycleToRoot', true],
        ['helper', false],
        ['log', false],
      ],
    );
  });
});
