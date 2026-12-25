const MAX_DOC_LENGTH = 600;

const C_LIKE_DIRECTIVE_RE = /^\/\/\s*(?:go:|nolint|eslint-|ts-|@ts-|prettier-ignore|noinspection|pragma\b)/i;
const DECORATOR_OR_ATTR_RE = /^(?:@\w|#\[)/;
const PY_DEF_OR_CLASS_RE = /^\s*(?:async\s+)?(?:def|class)\s+\w+/;

export function truncateDoc(text: string, maxLength: number = MAX_DOC_LENGTH): string {
  const cleaned = text.trim();
  if (cleaned.length <= maxLength) {
    return cleaned;
  }
  const sliced = cleaned.slice(0, maxLength - 1).trimEnd();
  return `${sliced}…`;
}

function stripBlockComment(rawLines: string[]): string {
  const joined = rawLines.join('\n').trim();
  let body = joined;
  if (body.startsWith('/**')) {
    body = body.slice(3);
  } else if (body.startsWith('/*')) {
    body = body.slice(2);
  }
  if (body.endsWith('*/')) {
    body = body.slice(0, -2);
  }
  const cleaned = body
    .split('\n')
    .map((line) => line.replace(/^\s*\* ?/, '').trimEnd())
    .join('\n')
    .trim();
  return truncateDoc(cleaned);
}

function stripLineCommentPrefix(trimmed: string, prefix: '//' | '#'): string {
  if (prefix === '//') {
    return trimmed.replace(/^\/\/\/?\s?/, '').trimEnd();
  }
  return trimmed.replace(/^#\s?/, '').trimEnd();
}

function isPythonFile(fileNameOrLang: string): boolean {
  const lower = fileNameOrLang.toLowerCase();
  return lower === 'python' || lower.endsWith('.py') || lower.endsWith('.pyi');
}

function extractPythonDocstringBelow(lines: string[], declLine: number): string | undefined {
  // Advance past multi-line def/class signature until the line ending with ':'.
  let i = declLine;
  let foundColon = false;
  let parenDepth = 0;

  while (i < lines.length && i <= declLine + 25) {
    const line = lines[i];
    // Track parentheses loosely (ignoring trailing comments).
    const codeOnly = line.replace(/#.*$/, '');
    for (const ch of codeOnly) {
      if (ch === '(' || ch === '[' || ch === '{') {
        parenDepth++;
      } else if (ch === ')' || ch === ']' || ch === '}') {
        parenDepth = Math.max(0, parenDepth - 1);
      }
    }
    const trimmedCode = codeOnly.trimEnd();
    if (parenDepth === 0 && trimmedCode.endsWith(':')) {
      foundColon = true;
      break;
    }
    // Single-line suite like `def f(): """doc"""`
    if (parenDepth === 0 && /:\s*(?:[rRuUfFbB]{0,2})(?:"""|''')/.test(trimmedCode)) {
      const afterColon = trimmedCode.slice(trimmedCode.indexOf(':') + 1).trim();
      const q = afterColon.includes('"""') ? '"""' : "'''";
      const start = afterColon.indexOf(q) + 3;
      const end = afterColon.indexOf(q, start);
      if (end !== -1) {
        return truncateDoc(afterColon.slice(start, end)) || undefined;
      }
    }
    i++;
  }

  if (!foundColon) {
    return undefined;
  }

  // First non-empty line after header must open a triple-quoted string.
  let docStart = i + 1;
  while (docStart < lines.length && lines[docStart].trim() === '') {
    docStart++;
  }
  if (docStart >= lines.length) {
    return undefined;
  }

  const first = lines[docStart].trim();
  const quoteMatch = /^(?:[rRuUfFbB]{0,2})("""|''')/.exec(first);
  if (!quoteMatch) {
    return undefined;
  }
  const quote = quoteMatch[1];
  const rest = first.slice(quoteMatch[0].length);

  // Single-line docstring.
  const closeIdx = rest.indexOf(quote);
  if (closeIdx !== -1) {
    const content = rest.slice(0, closeIdx);
    return truncateDoc(content) || undefined;
  }

  const collected: string[] = [];
  for (let k = docStart + 1; k < lines.length; k++) {
    const cur = lines[k];
    const endIdx = cur.indexOf(quote);
    if (endIdx !== -1) {
      const before = cur.slice(0, endIdx).trimEnd();
      if (before.trim().length > 0) {
        collected.push(before);
      }
      break;
    }
    collected.push(cur);
  }

  // Dedent subsequent lines cleanly (PEP 257), leaving the already-trimmed opening line alone.
  const nonEmpty = collected.filter((l) => l.trim().length > 0);
  const minIndent = nonEmpty.reduce((min, l) => {
    const m = /^(\s*)/.exec(l);
    return Math.min(min, m ? m[1].length : 0);
  }, Infinity);
  const dedented = collected.map((l) =>
    (Number.isFinite(minIndent) ? l.slice(minIndent) : l).trimEnd(),
  );
  const allLines = rest.trim().length > 0 ? [rest.trim(), ...dedented] : dedented;
  const normalized = allLines.join('\n').trim();

  return normalized ? truncateDoc(normalized) : undefined;
}

function extractHashCommentsAbove(lines: string[], startLine: number): string | undefined {
  let i = startLine - 1;
  // Skip Python decorators directly above def/class.
  while (i >= 0 && lines[i].trim().startsWith('@')) {
    i--;
  }
  if (i < 0 || lines[i].trim() === '') {
    return undefined;
  }
  const commentLines: string[] = [];
  while (i >= 0) {
    const trimmed = lines[i].trim();
    if (trimmed.startsWith('#') && !trimmed.startsWith('#!')) {
      commentLines.push(stripLineCommentPrefix(trimmed, '#'));
      i--;
    } else {
      break;
    }
  }
  if (commentLines.length === 0) {
    return undefined;
  }
  commentLines.reverse();
  const joined = commentLines.join('\n').trim();
  return joined ? truncateDoc(joined) : undefined;
}

function extractCLikeCommentAbove(lines: string[], declLine: number): string | undefined {
  let i = declLine - 1;

  // Skip decorators / attributes (e.g., `@decorator`, `#[derive(...)]`) directly above declaration.
  while (i >= 0) {
    const trimmed = lines[i].trim();
    if (DECORATOR_OR_ATTR_RE.test(trimmed)) {
      i--;
      continue;
    }
    break;
  }

  if (i < 0) {
    return undefined;
  }

  const immediate = lines[i].trim();
  // Blank line separates unrelated comments from this declaration.
  if (immediate === '') {
    return undefined;
  }

  // Case 1: Block comment / JSDoc ending on the line directly above (possibly single-line).
  if (immediate.endsWith('*/')) {
    const blockLines: string[] = [];
    let foundStart = false;
    while (i >= 0) {
      const cur = lines[i];
      blockLines.push(cur);
      if (cur.trimStart().startsWith('/*')) {
        foundStart = true;
        break;
      }
      // Make sure there isn't code before `/*` on the same line (trailing comment).
      const openIdx = cur.indexOf('/*');
      if (openIdx !== -1) {
        const prefix = cur.slice(0, openIdx).trim();
        if (prefix.length === 0) {
          foundStart = true;
        }
        break;
      }
      i--;
    }
    if (!foundStart) {
      return undefined;
    }
    blockLines.reverse();
    const cleaned = stripBlockComment(blockLines);
    return cleaned || undefined;
  }

  // Case 2: Consecutive `//` line comments directly above declaration (skipping directives).
  if (immediate.startsWith('//')) {
    const collected: string[] = [];
    while (i >= 0) {
      const trimmed = lines[i].trim();
      if (!trimmed.startsWith('//')) {
        break;
      }
      if (C_LIKE_DIRECTIVE_RE.test(trimmed)) {
        i--;
        continue;
      }
      collected.push(stripLineCommentPrefix(trimmed, '//'));
      i--;
    }
    if (collected.length === 0) {
      return undefined;
    }
    collected.reverse();
    const joined = collected.join('\n').trim();
    return joined ? truncateDoc(joined) : undefined;
  }

  return undefined;
}

/**
 * Extracts a clean leading comment or docstring for a symbol declared at 0-based `declLine`.
 */
export function extractDocComment(
  sourceText: string,
  declLine: number,
  languageOrFileName: string,
): string | undefined {
  if (!sourceText || declLine < 0) {
    return undefined;
  }
  const lines = sourceText.split(/\r?\n/);
  if (declLine >= lines.length) {
    return undefined;
  }

  if (isPythonFile(languageOrFileName)) {
    const declText = lines[declLine];
    if (PY_DEF_OR_CLASS_RE.test(declText)) {
      const doc = extractPythonDocstringBelow(lines, declLine);
      if (doc) {
        return doc;
      }
    }
    return extractHashCommentsAbove(lines, declLine);
  }

  return extractCLikeCommentAbove(lines, declLine);
}
