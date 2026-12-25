import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  goModParser,
  lineUsesPackage,
  packageJsonParser,
  parseManifestFile,
  requirementsTxtParser,
} from '../src/services/dependencyServiceCore';

describe('dependencyServiceCore manifest parsers', () => {
  it('parses package.json prod, dev, and peer dependencies', () => {
    const pkg = JSON.stringify({
      name: 'demo',
      dependencies: { react: '^18.3.0' },
      devDependencies: { typescript: '^5.7.0' },
      peerDependencies: { 'react-dom': '>=18' },
    });

    const entries = packageJsonParser.parse(pkg, 'package.json');
    assert.deepEqual(entries, [
      { name: 'react', version: '^18.3.0', scope: 'prod', manifestPath: 'package.json', ecosystem: 'npm' },
      { name: 'typescript', version: '^5.7.0', scope: 'dev', manifestPath: 'package.json', ecosystem: 'npm' },
      { name: 'react-dom', version: '>=18', scope: 'peer', manifestPath: 'package.json', ecosystem: 'npm' },
    ]);
  });

  it('parses go.mod single and block require entries and tags indirect', () => {
    const goMod = [
      'module example.com/app',
      '',
      'go 1.22',
      '',
      'require github.com/pkg/errors v0.9.1',
      '',
      'require (',
      '\tgithub.com/BurntSushi/toml v1.4.0',
      '\tgolang.org/x/sys v0.20.0 // indirect',
      ')',
    ].join('\n');

    const entries = goModParser.parse(goMod, 'go.mod');
    assert.deepEqual(
      entries.map((e) => [e.name, e.version, e.scope]),
      [
        ['github.com/pkg/errors', 'v0.9.1', 'prod'],
        ['github.com/BurntSushi/toml', 'v1.4.0', 'prod'],
        ['golang.org/x/sys', 'v0.20.0', 'indirect'],
      ],
    );
  });

  it('parses requirements.txt skipping comments, blanks, options, and markers', () => {
    const req = [
      '# Core dependencies',
      '',
      '-r base.txt',
      '--index-url https://pypi.org/simple',
      'requests>=2.31.0 # HTTP client',
      'flask==3.0.2; python_version >= "3.8"',
      'uvicorn[standard]>=0.29',
      'numpy',
    ].join('\n');

    const entries = requirementsTxtParser.parse(req, 'requirements.txt');
    assert.deepEqual(
      entries.map((e) => [e.name, e.version, e.scope]),
      [
        ['requests', '>=2.31.0', 'prod'],
        ['flask', '==3.0.2', 'prod'],
        ['uvicorn[standard]', '>=0.29', 'prod'],
        ['numpy', '*', 'prod'],
      ],
    );
  });

  it('dispatches via parseManifestFile and matches source usages', () => {
    assert.equal(parseManifestFile('README.md', '', 'README.md'), null);
    assert.ok(parseManifestFile('package.json', '{"dependencies":{"ignore":"^6"}}', 'package.json'));

    assert.equal(lineUsesPackage("import React from 'react';", 'react', 'npm'), true);
    assert.equal(lineUsesPackage("import { createRoot } from 'react-dom/client';", 'react', 'npm'), false);
    assert.equal(lineUsesPackage("import { useState } from 'react';", 'react', 'npm'), true);
    assert.equal(lineUsesPackage('const x = require("lodash/map");', 'lodash', 'npm'), true);
    assert.equal(lineUsesPackage('\t"github.com/BurntSushi/toml"', 'github.com/BurntSushi/toml', 'go'), true);
    assert.equal(lineUsesPackage('from requests import Session', 'requests', 'python'), true);
    assert.equal(lineUsesPackage('# import requests', 'requests', 'python'), false);
  });
});
