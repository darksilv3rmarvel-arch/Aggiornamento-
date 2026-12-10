import type {
  AppBuildResult,
  AppProjectConfig,
  BuildDiagnostic,
  ProjectFileEntry,
} from '../types/appBuilder';

const FORBIDDEN_HOST_ACCESS_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /\bGEMINI_API_KEY\b/, reason: 'Riferimento non consentito a GEMINI_API_KEY nel codice generato.' },
  { pattern: /\bNOVA_CORE_V1\b/, reason: 'Tentativo di accesso diretto allo storage privato NOVA_CORE_V1.' },
  { pattern: /\bNOVA_PRIVATE_VAULT_DB\b/, reason: 'Tentativo di accesso diretto a IndexedDB privato di NOVA.' },
  { pattern: /window\.(parent|top)\.localStorage/, reason: 'Tentativo di accesso allo storage del contesto padre NOVA.' },
  { pattern: /window\.(parent|top)\.document/, reason: 'Tentativo di accesso al DOM principale di NOVA.' },
];

function stripTypeScriptAndCompileJsx(source: string, filePath: string): {
  code: string;
  diagnostics: BuildDiagnostic[];
} {
  const diagnostics: BuildDiagnostic[] = [];
  let output = '';
  let i = 0;
  const len = source.length;

  const isIdentStart = (ch: string) => /[a-zA-Z_$]/.test(ch);
  const isIdentChar = (ch: string) => /[a-zA-Z0-9_$]/.test(ch);

  const skipWs = (idx: number): number => {
    while (idx < len && /\s/.test(source[idx])) idx++;
    return idx;
  };

  const skipString = (idx: number, quote: string): number => {
    idx++; // skip opening quote
    while (idx < len) {
      if (source[idx] === '\\') {
        idx += 2;
        continue;
      }
      if (source[idx] === quote) return idx + 1;
      idx++;
    }
    return idx;
  };

  const findBalancedEnd = (idx: number, open: string, close: string): number => {
    let depth = 0;
    while (idx < len) {
      const ch = source[idx];
      if (ch === '"' || ch === "'" || ch === '`') {
        idx = skipString(idx, ch);
        continue;
      }
      if (ch === '/' && source[idx + 1] === '/') {
        while (idx < len && source[idx] !== '\n') idx++;
        continue;
      }
      if (ch === '/' && source[idx + 1] === '*') {
        idx += 2;
        while (idx < len && !(source[idx] === '*' && source[idx + 1] === '/')) idx++;
        idx += 2;
        continue;
      }
      if (ch === open) depth++;
      else if (ch === close) {
        depth--;
        if (depth === 0) return idx + 1;
      }
      idx++;
    }
    return idx;
  };

  // Pre-pass 1: Remove standalone `import type ...;` and `export type ...;` and `interface Name { ... }` and `type Name = ...;`
  const stripTypeDeclarations = (input: string): string => {
    let res = '';
    let p = 0;
    const n = input.length;

    const atLineOrStmtStart = (idx: number): boolean => {
      let j = idx - 1;
      while (j >= 0 && (input[j] === ' ' || input[j] === '\t')) j--;
      return j < 0 || input[j] === '\n' || input[j] === ';' || input[j] === '{' || input[j] === '}';
    };

    while (p < n) {
      const ch = input[p];
      if (ch === '"' || ch === "'") {
        const end = skipStrIn(input, p, ch);
        res += input.slice(p, end);
        p = end;
        continue;
      }
      if (ch === '`') {
        const end = skipTemplateIn(input, p);
        res += input.slice(p, end);
        p = end;
        continue;
      }
      if (ch === '/' && input[p + 1] === '/') {
        let end = p + 2;
        while (end < n && input[end] !== '\n') end++;
        res += input.slice(p, end);
        p = end;
        continue;
      }
      if (ch === '/' && input[p + 1] === '*') {
        let end = p + 2;
        while (end < n && !(input[end] === '*' && input[end + 1] === '/')) end++;
        end = Math.min(n, end + 2);
        res += input.slice(p, end);
        p = end;
        continue;
      }

      if (atLineOrStmtStart(p)) {
        const slice = input.slice(p);
        // import type ... ; or export type { ... };
        if (/^import\s+type\b/.test(slice) || /^export\s+type\s*\{/.test(slice)) {
          let end = p;
          while (end < n && input[end] !== ';' && input[end] !== '\n') end++;
          if (input[end] === ';') end++;
          p = end;
          continue;
        }
        // export interface ... { ... } | interface ... { ... }
        const ifaceMatch = slice.match(/^(?:export\s+)?interface\s+[a-zA-Z_$][a-zA-Z0-9_$]*(?:\s*<[^>]*>)?(?:\s+extends\s+[^{]+)?\s*\{/);
        if (ifaceMatch) {
          const bracePos = p + ifaceMatch[0].length - 1;
          p = findBalancedEndIn(input, bracePos, '{', '}');
          continue;
        }
        // export type X = ...; | type X = ...;
        const typeMatch = slice.match(/^(?:export\s+)?type\s+[a-zA-Z_$][a-zA-Z0-9_$]*(?:\s*<[^>]*>)?\s*=/);
        if (typeMatch) {
          let end = p + typeMatch[0].length;
          let depthBrace = 0;
          let depthParen = 0;
          let depthBrack = 0;
          while (end < n) {
            const c = input[end];
            if (c === '"' || c === "'") {
              end = skipStrIn(input, end, c);
              continue;
            }
            if (c === '{') depthBrace++;
            else if (c === '}') {
              if (depthBrace > 0) depthBrace--;
            } else if (c === '(') depthParen++;
            else if (c === ')') depthParen = Math.max(0, depthParen - 1);
            else if (c === '[') depthBrack++;
            else if (c === ']') depthBrack = Math.max(0, depthBrack - 1);
            else if (c === ';' && depthBrace === 0 && depthParen === 0 && depthBrack === 0) {
              end++;
              break;
            } else if (
              c === '\n' &&
              depthBrace === 0 &&
              depthParen === 0 &&
              depthBrack === 0
            ) {
              const afterNewline = input.slice(end + 1).trimStart();
              if (!afterNewline.startsWith('|') && !afterNewline.startsWith('&')) {
                break;
              }
            }
            end++;
          }
          p = end;
          continue;
        }
      }

      res += ch;
      p++;
    }
    return res;
  };

  function skipStrIn(str: string, idx: number, q: string): number {
    idx++;
    while (idx < str.length) {
      if (str[idx] === '\\') {
        idx += 2;
        continue;
      }
      if (str[idx] === q) return idx + 1;
      idx++;
    }
    return idx;
  }

  function skipTemplateIn(str: string, idx: number): number {
    idx++; // `
    while (idx < str.length) {
      if (str[idx] === '\\') {
        idx += 2;
        continue;
      }
      if (str[idx] === '`') return idx + 1;
      if (str[idx] === '$' && str[idx + 1] === '{') {
        idx = findBalancedEndIn(str, idx + 1, '{', '}');
        continue;
      }
      idx++;
    }
    return idx;
  }

  function findBalancedEndIn(str: string, idx: number, open: string, close: string): number {
    let depth = 0;
    while (idx < str.length) {
      const ch = str[idx];
      if (ch === '"' || ch === "'") {
        idx = skipStrIn(str, idx, ch);
        continue;
      }
      if (ch === '`') {
        idx = skipTemplateIn(str, idx);
        continue;
      }
      if (ch === open) depth++;
      else if (ch === close) {
        depth--;
        if (depth === 0) return idx + 1;
      }
      idx++;
    }
    return idx;
  }

  // Strip TS type declarations and common inline TS type annotations safely
  let clean = stripTypeDeclarations(source);

  // Convert `export enum Name { A = 'a', B = 1 }` -> `export const Name = { A: 'a', B: 1 };`
  clean = clean.replace(
    /(^|\n)(\s*)(?:export\s+)?enum\s+([a-zA-Z_$][a-zA-Z0-9_$]*)\s*\{([^}]*)\}/g,
    (full, lead, indent, name, body) => {
      const isExport = full.includes('export ');
      const members = body
        .split(',')
        .map((m: string) => m.trim())
        .filter(Boolean)
        .map((m: string, idx: number) => {
          if (m.includes('=')) {
            const [k, v] = m.split('=').map((x) => x.trim());
            return `${k}: ${v}`;
          }
          return `${m}: ${idx}`;
        })
        .join(', ');
      return `${lead}${indent}${isExport ? 'export ' : ''}const ${name} = { ${members} };`;
    }
  );

  const skipTypeExpression = (str: string, start: number, stopChars: Set<string>): number => {
    let idx = start;
    let dParen = 0;
    let dBrace = 0;
    let dBrack = 0;
    let dAngle = 0;
    while (idx < str.length) {
      const ch = str[idx];
      if (ch === '"' || ch === "'") {
        idx = skipStrIn(str, idx, ch);
        continue;
      }
      if (ch === '`') {
        idx = skipTemplateIn(str, idx);
        continue;
      }
      if (dParen === 0 && dBrace === 0 && dBrack === 0 && dAngle === 0 && stopChars.has(ch)) {
        break;
      }
      if (ch === '(') dParen++;
      else if (ch === ')') {
        if (dParen === 0 && stopChars.has(')')) break;
        dParen = Math.max(0, dParen - 1);
      } else if (ch === '{') dBrace++;
      else if (ch === '}') dBrace = Math.max(0, dBrace - 1);
      else if (ch === '[') dBrack++;
      else if (ch === ']') dBrack = Math.max(0, dBrack - 1);
      else if (ch === '<') dAngle++;
      else if (ch === '>') {
        if (str[idx - 1] === '=') {
          // arrow inside type e.g. `(v: string) => void`
          idx++;
          continue;
        }
        dAngle = Math.max(0, dAngle - 1);
      }
      idx++;
    }
    return idx;
  };

  const stripParamsBody = (paramStr: string): string => {
    let out = '';
    let idx = 0;
    const n = paramStr.length;
    while (idx < n) {
      while (idx < n && /\s/.test(paramStr[idx])) {
        out += paramStr[idx++];
      }
      if (idx >= n) break;
      if (paramStr.slice(idx, idx + 3) === '...') {
        out += '...';
        idx += 3;
      }
      if (paramStr[idx] === '{' || paramStr[idx] === '[') {
        const closeCh = paramStr[idx] === '{' ? '}' : ']';
        const end = findBalancedEndIn(paramStr, idx, paramStr[idx], closeCh);
        out += paramStr.slice(idx, end);
        idx = end;
      } else if (/[a-zA-Z_$]/.test(paramStr[idx])) {
        while (idx < n && /[a-zA-Z0-9_$]/.test(paramStr[idx])) {
          out += paramStr[idx++];
        }
      } else {
        out += paramStr[idx++];
        continue;
      }

      while (idx < n && /\s/.test(paramStr[idx])) idx++;
      if (paramStr[idx] === '?') {
        idx++;
        while (idx < n && /\s/.test(paramStr[idx])) idx++;
      }
      if (paramStr[idx] === ':') {
        idx = skipTypeExpression(paramStr, idx + 1, new Set([',', '=']));
      }
      while (idx < n && paramStr[idx] !== ',') {
        if (paramStr[idx] === '"' || paramStr[idx] === "'") {
          const end = skipStrIn(paramStr, idx, paramStr[idx]);
          out += paramStr.slice(idx, end);
          idx = end;
        } else if (paramStr[idx] === '`') {
          const end = skipTemplateIn(paramStr, idx);
          out += paramStr.slice(idx, end);
          idx = end;
        } else if (paramStr[idx] === '{' || paramStr[idx] === '(' || paramStr[idx] === '[') {
          const open = paramStr[idx];
          const close = open === '{' ? '}' : open === '(' ? ')' : ']';
          const end = findBalancedEndIn(paramStr, idx, open, close);
          out += paramStr.slice(idx, end);
          idx = end;
        } else {
          out += paramStr[idx++];
        }
      }
      if (paramStr[idx] === ',') {
        out += ',';
        idx++;
      }
    }
    return out;
  };

  const stripTsAnnotationsAstSafe = (input: string): string => {
    let out = '';
    let idx = 0;
    const n = input.length;

    while (idx < n) {
      const ch = input[idx];
      if (ch === '"' || ch === "'") {
        const end = skipStrIn(input, idx, ch);
        out += input.slice(idx, end);
        idx = end;
        continue;
      }
      if (ch === '`') {
        const end = skipTemplateIn(input, idx);
        out += input.slice(idx, end);
        idx = end;
        continue;
      }
      if (ch === '/' && input[idx + 1] === '/') {
        let end = idx + 2;
        while (end < n && input[end] !== '\n') end++;
        out += input.slice(idx, end);
        idx = end;
        continue;
      }
      if (ch === '/' && input[idx + 1] === '*') {
        let end = idx + 2;
        while (end < n && !(input[end] === '*' && input[end + 1] === '/')) end++;
        end = Math.min(n, end + 2);
        out += input.slice(idx, end);
        idx = end;
        continue;
      }

      // Variable declaration type annotation: `const x: Type =`
      const varDeclMatch = input
        .slice(idx)
        .match(/^(const|let|var)\s+([a-zA-Z_$][a-zA-Z0-9_$]*)\s*:/);
      if (varDeclMatch && (idx === 0 || !/[a-zA-Z0-9_$]/.test(input[idx - 1]))) {
        const afterColon = idx + varDeclMatch[0].length;
        const eqPos = skipTypeExpression(input, afterColon, new Set(['=', ';', '\n']));
        if (input[eqPos] === '=') {
          out += `${varDeclMatch[1]} ${varDeclMatch[2]} =`;
          idx = eqPos + 1;
          continue;
        }
      }

      // Generic call/ctor arguments: `useState<Foo[]>(...)`, `new Map<K, V>(...)`
      if (ch === '<' && idx > 0 && /[a-zA-Z0-9_$]/.test(input[idx - 1])) {
        let scan = idx + 1;
        let depth = 1;
        let ok = true;
        while (scan < n && depth > 0) {
          const c = input[scan];
          if (c === '\n' || c === ';') {
            ok = false;
            break;
          }
          if (c === '"' || c === "'") {
            scan = skipStrIn(input, scan, c);
            continue;
          }
          if (c === '<') depth++;
          else if (c === '>') depth--;
          scan++;
        }
        if (ok && depth === 0) {
          let after = scan;
          while (after < n && (input[after] === ' ' || input[after] === '\t')) after++;
          if (input[after] === '(') {
            idx = scan;
            continue;
          }
        }
      }

      // Function or arrow parameter list `( ... )`
      if (ch === '(') {
        const parenEnd = findBalancedEndIn(input, idx, '(', ')');
        if (parenEnd > idx + 1) {
          let afterParen = parenEnd;
          while (afterParen < n && /\s/.test(input[afterParen])) afterParen++;

          const precedingFunction = /\bfunction(?:\s+[a-zA-Z_$][a-zA-Z0-9_$]*)?\s*$/.test(
            out.trimEnd()
          );

          let hasArrow = input.slice(afterParen, afterParen + 2) === '=>';
          let returnTypeEnd = afterParen;

          if (!hasArrow && input[afterParen] === ':') {
            const candidateEnd = skipTypeExpression(
              input,
              afterParen + 1,
              new Set(['=', '{', ';', '\n', ')', ','])
            );
            let wsAfterType = candidateEnd;
            while (wsAfterType < n && /\s/.test(input[wsAfterType])) wsAfterType++;
            if (input.slice(wsAfterType, wsAfterType + 2) === '=>') {
              hasArrow = true;
              returnTypeEnd = wsAfterType;
            } else if (precedingFunction && input[wsAfterType] === '{') {
              returnTypeEnd = wsAfterType;
            }
          }

          if (hasArrow || precedingFunction) {
            const inner = input.slice(idx + 1, parenEnd - 1);
            const strippedInner = stripParamsBody(inner);
            out += `(${strippedInner})`;
            if (returnTypeEnd > afterParen) {
              out += ' ';
              idx = returnTypeEnd;
            } else {
              idx = parenEnd;
            }
            continue;
          }
        }
      }

      // `as Type` assertion (word boundary before `as`, skipping import/export alias lines)
      if (
        ch === 'a' &&
        input[idx + 1] === 's' &&
        (idx === 0 || !/[a-zA-Z0-9_$.]/.test(input[idx - 1])) &&
        /\s/.test(input[idx + 2] || '')
      ) {
        const lastNl = out.lastIndexOf('\n');
        const linePrefix = out.slice(lastNl + 1);
        const isImportOrNamedExport = /^\s*(?:import\b|export\s*\{)/.test(linePrefix);

        if (!isImportOrNamedExport) {
          let scan = idx + 2;
          while (scan < n && (input[scan] === ' ' || input[scan] === '\t')) scan++;

          const parseTypeAtom = (startPos: number): number | null => {
            let p = startPos;
            while (p < n && (input[p] === ' ' || input[p] === '\t')) p++;
            if (p >= n) return null;

            const modMatch = input.slice(p).match(/^(?:readonly|typeof|keyof)\s+/);
            if (modMatch) p += modMatch[0].length;

            const c = input[p];
            if (c === '"' || c === "'") {
              p = skipStrIn(input, p, c);
            } else if (c === '{' || c === '[' || c === '(') {
              const close = c === '{' ? '}' : c === '[' ? ']' : ')';
              p = findBalancedEndIn(input, p, c, close);
            } else if (/[a-zA-Z_$]/.test(c)) {
              const idMatch = input.slice(p).match(/^[a-zA-Z_$][a-zA-Z0-9_$]*(?:\.[a-zA-Z_$][a-zA-Z0-9_$]*)*/);
              if (!idMatch) return null;
              const head = idMatch[0];
              if (
                head === 'true' ||
                head === 'false' ||
                /^[A-Z]/.test(head) ||
                /^(?:const|string|number|boolean|unknown|any|never|void|null|undefined|object)$/.test(head)
              ) {
                p += head.length;
                while (p < n && (input[p] === ' ' || input[p] === '\t')) p++;
                if (input[p] === '<') {
                  let d = 1;
                  let g = p + 1;
                  while (g < n && d > 0) {
                    if (input[g] === '<') d++;
                    else if (input[g] === '>') d--;
                    g++;
                  }
                  if (d === 0) p = g;
                }
              } else {
                return null;
              }
            } else {
              return null;
            }

            // Optional trailing array brackets `[]`
            while (p < n) {
              let ws = p;
              while (ws < n && (input[ws] === ' ' || input[ws] === '\t')) ws++;
              if (input[ws] === '[' && input[ws + 1] === ']') {
                p = ws + 2;
              } else {
                break;
              }
            }
            return p;
          };

          let endType = parseTypeAtom(scan);
          if (endType !== null) {
            while (endType < n) {
              let ws = endType;
              while (ws < n && /\s/.test(input[ws])) ws++;
              if ((input[ws] === '|' && input[ws + 1] !== '|') || (input[ws] === '&' && input[ws + 1] !== '&')) {
                const nextAtom = parseTypeAtom(ws + 1);
                if (nextAtom !== null) {
                  endType = nextAtom;
                  continue;
                }
              }
              break;
            }
            idx = endType;
            continue;
          }
        }
      }

      // Non-null assertion `expr!` (not `!=` / `!==`, and preceded by identifier, `)`, or `]`)
      if (
        ch === '!' &&
        input[idx + 1] !== '=' &&
        idx > 0 &&
        /[a-zA-Z0-9_$)\]]/.test(input[idx - 1])
      ) {
        idx++;
        continue;
      }

      out += ch;
      idx++;
    }
    return out;
  };

  clean = stripTsAnnotationsAstSafe(clean);


  // Compile JSX to __h(...) calls cleanly using a dedicated JSX recursive parser
  try {
    output = compileJsxInSource(clean, filePath);
  } catch (err) {
    diagnostics.push({
      severity: 'error',
      file: filePath,
      message: err instanceof Error ? err.message : 'Errore sintassi JSX.',
    });
    return { code: '', diagnostics };
  }

  // Note: ignore unused loop variable warnings; keep output
  void i;
  void skipWs;
  void isIdentStart;
  void isIdentChar;
  void findBalancedEnd;

  return { code: output, diagnostics };
}

function compileJsxInSource(src: string, filePath: string): string {
  let pos = 0;
  const len = src.length;

  function peek(offset = 0): string {
    return src[pos + offset] || '';
  }

  function skipString(quote: string): string {
    const start = pos;
    pos++;
    while (pos < len) {
      if (src[pos] === '\\') {
        pos += 2;
        continue;
      }
      if (src[pos] === quote) {
        pos++;
        return src.slice(start, pos);
      }
      pos++;
    }
    return src.slice(start);
  }

  function parseTemplateLiteral(): string {
    let out = '`';
    pos++; // skip opening `
    while (pos < len) {
      const ch = src[pos];
      if (ch === '\\') {
        out += src.slice(pos, pos + 2);
        pos += 2;
        continue;
      }
      if (ch === '`') {
        out += '`';
        pos++;
        return out;
      }
      if (ch === '$' && src[pos + 1] === '{') {
        out += '${';
        pos += 2;
        out += parseJsUntil('}');
        if (src[pos] === '}') {
          out += '}';
          pos++;
        }
        continue;
      }
      out += ch;
      pos++;
    }
    return out;
  }

  function prevNonWsChar(idx: number, built: string): string {
    for (let j = built.length - 1; j >= 0; j--) {
      if (!/\s/.test(built[j])) return built[j];
    }
    return idx === 0 ? '' : '';
  }

  function looksLikeJsxStart(): boolean {
    if (src[pos] !== '<') return false;
    const next = src[pos + 1] || '';
    if (next === '>') return true; // Fragment <>
    if (!/[a-zA-Z_$]/.test(next)) return false;

    // Scan tag name + ensure valid JSX open/self-close structure, not TypeScript `<T>` or `a < b`
    let scan = pos + 1;
    while (scan < len && /[a-zA-Z0-9_$.]/.test(src[scan])) scan++;
    const afterName = src[scan] || '';
    if (afterName === '>' || afterName === '/' || /\s/.test(afterName)) {
      return true;
    }
    return false;
  }

  function parseJsxElement(): string {
    pos++; // skip <
    if (src[pos] === '>') {
      // Fragment <>...</>
      pos++;
      const children = parseJsxChildren('');
      return `__h(__Fragment, null${children.length ? ', ' + children.join(', ') : ''})`;
    }

    const nameStart = pos;
    while (pos < len && /[a-zA-Z0-9_$.]/.test(src[pos])) pos++;
    const rawTag = src.slice(nameStart, pos);
    const tagExpr = /^[a-z]/.test(rawTag) ? JSON.stringify(rawTag) : rawTag;

    // Parse attributes
    const propEntries: string[] = [];
    const spreadEntries: string[] = [];

    while (pos < len) {
      while (pos < len && /\s/.test(src[pos])) pos++;
      if (src[pos] === '/' && src[pos + 1] === '>') {
        pos += 2;
        const propsObj = buildPropsExpression(propEntries, spreadEntries);
        return `__h(${tagExpr}, ${propsObj})`;
      }
      if (src[pos] === '>') {
        pos++;
        break;
      }
      if (src[pos] === '{' && src.slice(pos, pos + 4) === '{...') {
        pos += 4;
        const spreadExpr = parseJsUntil('}').trim();
        if (src[pos] === '}') pos++;
        if (spreadExpr) spreadEntries.push(spreadExpr);
        continue;
      }

      const attrStart = pos;
      while (pos < len && /[a-zA-Z0-9_$-:]/.test(src[pos])) pos++;
      const attrName = src.slice(attrStart, pos);
      if (!attrName) {
        throw new Error(`Attributo JSX non valido in ${filePath} vicino a "${src.slice(pos, pos + 20)}"`);
      }

      while (pos < len && /\s/.test(src[pos])) pos++;
      if (src[pos] === '=') {
        pos++;
        while (pos < len && /\s/.test(src[pos])) pos++;
        if (src[pos] === '"' || src[pos] === "'") {
          const val = skipString(src[pos]);
          propEntries.push(`${JSON.stringify(attrName)}: ${val}`);
        } else if (src[pos] === '{') {
          pos++;
          const expr = parseJsUntil('}').trim();
          if (src[pos] === '}') pos++;
          propEntries.push(`${JSON.stringify(attrName)}: (${expr || 'undefined'})`);
        } else {
          throw new Error(`Valore attributo JSX mancante per "${attrName}" in ${filePath}`);
        }
      } else {
        propEntries.push(`${JSON.stringify(attrName)}: true`);
      }
    }

    const propsObj = buildPropsExpression(propEntries, spreadEntries);
    const children = parseJsxChildren(rawTag);
    return `__h(${tagExpr}, ${propsObj}${children.length ? ', ' + children.join(', ') : ''})`;
  }

  function buildPropsExpression(entries: string[], spreads: string[]): string {
    if (entries.length === 0 && spreads.length === 0) return 'null';
    if (spreads.length === 0) return `{ ${entries.join(', ')} }`;
    const parts = [...spreads];
    if (entries.length > 0) parts.push(`{ ${entries.join(', ')} }`);
    return `Object.assign({}, ${parts.join(', ')})`;
  }

  function parseJsxChildren(closingTag: string): string[] {
    const children: string[] = [];
    while (pos < len) {
      if (src[pos] === '<' && src[pos + 1] === '/') {
        pos += 2;
        const closeStart = pos;
        while (pos < len && src[pos] !== '>') pos++;
        const foundClose = src.slice(closeStart, pos).trim();
        if (pos < len && src[pos] === '>') pos++;
        if (foundClose !== closingTag) {
          throw new Error(
            `Tag JSX di chiusura </${foundClose}> non corrisponde a <${closingTag || ''}> in ${filePath}`
          );
        }
        return children;
      }

      if (src[pos] === '<') {
        if (src.slice(pos, pos + 4) === '<!--') {
          const endComment = src.indexOf('-->', pos + 4);
          pos = endComment >= 0 ? endComment + 3 : len;
          continue;
        }
        children.push(parseJsxElement());
        continue;
      }

      if (src[pos] === '{') {
        pos++;
        const expr = parseJsUntil('}').trim();
        if (src[pos] === '}') pos++;
        if (expr && !expr.startsWith('/*')) {
          children.push(`(${expr})`);
        }
        continue;
      }

      const textStart = pos;
      while (pos < len && src[pos] !== '<' && src[pos] !== '{') pos++;
      const rawText = src.slice(textStart, pos);
      // Standard JSX whitespace normalization
      const normalized = rawText.replace(/\r?\n\s*/g, ' ');
      if (normalized.trim().length > 0) {
        children.push(JSON.stringify(normalized));
      } else if (normalized === ' ') {
        children.push('" "');
      }
    }
    throw new Error(`Tag JSX <${closingTag || 'Fragment'}> non chiuso in ${filePath}`);
  }

  function parseJsUntil(stopChar: '}' | ''): string {
    let out = '';
    let braceDepth = 0;

    while (pos < len) {
      const ch = src[pos];
      if (stopChar === '}' && ch === '}' && braceDepth === 0) {
        return out;
      }
      if (ch === '"' || ch === "'") {
        out += skipString(ch);
        continue;
      }
      if (ch === '`') {
        out += parseTemplateLiteral();
        continue;
      }
      if (ch === '/' && peek(1) === '/') {
        const start = pos;
        while (pos < len && src[pos] !== '\n') pos++;
        out += src.slice(start, pos);
        continue;
      }
      if (ch === '/' && peek(1) === '*') {
        const start = pos;
        pos += 2;
        while (pos < len && !(src[pos] === '*' && src[pos + 1] === '/')) pos++;
        pos = Math.min(len, pos + 2);
        out += src.slice(start, pos);
        continue;
      }
      if (ch === '{') {
        braceDepth++;
        out += ch;
        pos++;
        continue;
      }
      if (ch === '}') {
        braceDepth = Math.max(0, braceDepth - 1);
        out += ch;
        pos++;
        continue;
      }
      if (ch === '<' && looksLikeJsxStart()) {
        const prev = prevNonWsChar(pos, out);
        // Check context where JSX can appear: after (, [, {, =>, return, :, ?, &&, ||, !, ,, ;, =, or start
        const tailWord = out.trimEnd();
        const isJsxContext =
          prev === '' ||
          '([{:?,;=!&|+->'.includes(prev) ||
          /\b(?:return|case|throw|yield|await|export|default)$/.test(tailWord);

        if (isJsxContext) {
          out += parseJsxElement();
          continue;
        }
      }
      out += ch;
      pos++;
    }
    return out;
  }

  return parseJsUntil('');
}

function transformEsModulesToCjs(code: string, currentPath: string, allFilePaths: Set<string>, diagnostics: BuildDiagnostic[]): string {
  const resolveImport = (specifier: string): string => {
    if (!specifier.startsWith('.')) return specifier;
    const baseParts = currentPath.split('/').slice(0, -1);
    const relParts = specifier.split('/');
    for (const part of relParts) {
      if (part === '.' || !part) continue;
      if (part === '..') baseParts.pop();
      else baseParts.push(part);
    }
    const base = baseParts.join('/');
    const candidates = [
      base,
      `${base}.tsx`,
      `${base}.ts`,
      `${base}.jsx`,
      `${base}.js`,
      `${base}.css`,
      `${base}.json`,
      `${base}/index.tsx`,
      `${base}/index.ts`,
      `${base}/index.js`,
    ];
    for (const c of candidates) {
      if (allFilePaths.has(c)) return c;
    }
    diagnostics.push({
      severity: 'error',
      file: currentPath,
      message: `Modulo importato non trovato: "${specifier}"`,
    });
    return base;
  };

  let out = code;

  // CSS / side-effect imports: `import './styles.css';`
  out = out.replace(
    /^\s*import\s+['"]([^'"]+)['"]\s*;?/gm,
    (_m, spec) => `require(${JSON.stringify(resolveImport(spec))});`
  );

  // Default + named: `import React, { useState, useEffect as eff } from 'react';`
  out = out.replace(
    /^\s*import\s+([a-zA-Z_$][a-zA-Z0-9_$]*)\s*,\s*\{([^}]+)\}\s+from\s+['"]([^'"]+)['"]\s*;?/gm,
    (_m, defName, named, spec) => {
      const target = JSON.stringify(resolveImport(spec));
      const mapped = named.replace(/\bas\b/g, ':');
      return `const __mod_${defName} = require(${target}); const ${defName} = __mod_${defName}.default || __mod_${defName}; const {${mapped}} = __mod_${defName};`;
    }
  );

  // Namespace: `import * as Foo from './foo';`
  out = out.replace(
    /^\s*import\s+\*\s+as\s+([a-zA-Z_$][a-zA-Z0-9_$]*)\s+from\s+['"]([^'"]+)['"]\s*;?/gm,
    (_m, ns, spec) => `const ${ns} = require(${JSON.stringify(resolveImport(spec))});`
  );

  // Named only: `import { a, b as c } from './x';`
  out = out.replace(
    /^\s*import\s+\{([^}]+)\}\s+from\s+['"]([^'"]+)['"]\s*;?/gm,
    (_m, named, spec) => {
      const mapped = named.replace(/\bas\b/g, ':');
      return `const {${mapped}} = require(${JSON.stringify(resolveImport(spec))});`;
    }
  );

  // Default only: `import App from './App';`
  out = out.replace(
    /^\s*import\s+([a-zA-Z_$][a-zA-Z0-9_$]*)\s+from\s+['"]([^'"]+)['"]\s*;?/gm,
    (_m, defName, spec) => {
      const target = JSON.stringify(resolveImport(spec));
      return `const __imp_${defName} = require(${target}); const ${defName} = __imp_${defName} && __imp_${defName}.__esModule ? __imp_${defName}.default : (__imp_${defName}.default || __imp_${defName});`;
    }
  );

  // Export transformations
  out = out.replace(
    /^\s*export\s+default\s+(?:async\s+)?function\s+([a-zA-Z_$][a-zA-Z0-9_$]*)/gm,
    (full, name) => {
      const isAsync = full.includes('async');
      return `${isAsync ? 'async ' : ''}function ${name}`;
    }
  );
  // Capture function name if exported default function was transformed above
  const defaultNamedFn = code.match(/^\s*export\s+default\s+(?:async\s+)?function\s+([a-zA-Z_$][a-zA-Z0-9_$]*)/m);
  if (defaultNamedFn) {
    out += `\nexports.__esModule = true; exports.default = ${defaultNamedFn[1]};`;
  }

  out = out.replace(/^\s*export\s+default\s+/gm, 'exports.__esModule = true; exports.default = ');

  const exportedNames: string[] = [];
  out = out.replace(
    /^\s*export\s+(?:async\s+)?function\s+([a-zA-Z_$][a-zA-Z0-9_$]*)/gm,
    (full, name) => {
      exportedNames.push(name);
      return full.replace(/^\s*export\s+/, '');
    }
  );
  out = out.replace(
    /^\s*export\s+(const|let|var)\s+([a-zA-Z_$][a-zA-Z0-9_$]*)/gm,
    (_m, kw, name) => {
      exportedNames.push(name);
      return `${kw} ${name}`;
    }
  );
  out = out.replace(
    /^\s*export\s+\{([^}]+)\}\s*;?/gm,
    (_m, list) => {
      return list
        .split(',')
        .map((item: string) => item.trim())
        .filter(Boolean)
        .map((item: string) => {
          const [localName, exportName] = item.split(/\s+as\s+/).map((s) => s.trim());
          return `exports.${exportName || localName} = ${localName};`;
        })
        .join(' ');
    }
  );
  if (exportedNames.length > 0) {
    out += '\n' + exportedNames.map((n) => `exports.${n} = ${n};`).join(' ');
  }

  return out;
}

function generateUtilityCssForSources(files: ProjectFileEntry[]): string {
  const joined = files.map((f) => f.content).join('\n');
  const rules: string[] = [
    `.flex{display:flex}`, `.inline-flex{display:inline-flex}`, `.grid{display:grid}`, `.hidden{display:none}`,
    `.flex-col{flex-direction:column}`, `.flex-wrap{flex-wrap:wrap}`, `.flex-1{flex:1 1 0%}`,
    `.items-center{align-items:center}`, `.items-start{align-items:flex-start}`,
    `.justify-between{justify-content:space-between}`, `.justify-center{justify-content:center}`,
    `.w-full{width:100%}`, `.h-full{height:100%}`, `.min-h-screen{min-height:100vh}`,
    `.grid-cols-1{grid-template-columns:repeat(1,minmax(0,1fr))}`,
    `.grid-cols-2{grid-template-columns:repeat(2,minmax(0,1fr))}`,
    `.grid-cols-3{grid-template-columns:repeat(3,minmax(0,1fr))}`,
    `.font-sans{font-family:system-ui,-apple-system,sans-serif}`, `.font-mono{font-family:ui-monospace,monospace}`,
    `.font-medium{font-weight:500}`, `.font-semibold{font-weight:600}`, `.font-bold{font-weight:700}`,
    `.text-left{text-align:left}`, `.text-center{text-align:center}`, `.text-right{text-align:right}`,
    `.text-xs{font-size:12px;line-height:16px}`, `.text-sm{font-size:14px;line-height:20px}`,
    `.text-base{font-size:16px;line-height:24px}`, `.text-lg{font-size:18px;line-height:28px}`,
    `.text-xl{font-size:20px;line-height:28px}`, `.text-2xl{font-size:24px;line-height:32px}`,
    `.rounded{border-radius:4px}`, `.rounded-lg{border-radius:8px}`, `.rounded-xl{border-radius:12px}`,
    `.rounded-2xl{border-radius:16px}`, `.rounded-full{border-radius:9999px}`,
    `.border{border:1px solid rgba(255,255,255,0.12)}`, `.cursor-pointer{cursor:pointer}`,
    `.tabular-nums{font-variant-numeric:tabular-nums}`, `.truncate{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}`,
    `.overflow-hidden{overflow:hidden}`, `.overflow-x-auto{overflow-x:auto}`,
  ];

  // Dynamic spacing & color matchers used inside generated templates
  const spacingScale: Record<string, string> = {
    '0': '0px', '1': '4px', '1.5': '6px', '2': '8px', '2.5': '10px', '3': '12px',
    '4': '16px', '5': '20px', '6': '24px', '8': '32px', '10': '40px', '12': '48px',
  };
  for (const [k, v] of Object.entries(spacingScale)) {
    const esc = k.replace('.', '\\.');
    if (joined.includes(`p-${k}`)) rules.push(`.p-${esc}{padding:${v}}`);
    if (joined.includes(`px-${k}`)) rules.push(`.px-${esc}{padding-left:${v};padding-right:${v}}`);
    if (joined.includes(`py-${k}`)) rules.push(`.py-${esc}{padding-top:${v};padding-bottom:${v}}`);
    if (joined.includes(`m-${k}`)) rules.push(`.m-${esc}{margin:${v}}`);
    if (joined.includes(`mt-${k}`)) rules.push(`.mt-${esc}{margin-top:${v}}`);
    if (joined.includes(`mb-${k}`)) rules.push(`.mb-${esc}{margin-bottom:${v}}`);
    if (joined.includes(`gap-${k}`)) rules.push(`.gap-${esc}{gap:${v}}`);
  }

  const palette: Record<string, string> = {
    'white': '#ffffff', 'black': '#000000',
    'slate-950': '#020617', 'slate-900': '#0f172a', 'slate-800': '#1e293b', 'slate-700': '#334155',
    'slate-400': '#94a3b8', 'slate-300': '#cbd5e1', 'slate-200': '#e2e8f0', 'slate-100': '#f1f5f9',
    'indigo-600': '#4f46e5', 'indigo-500': '#6366f1', 'blue-600': '#2563eb', 'blue-500': '#3b82f6',
    'emerald-600': '#059669', 'emerald-500': '#10b981', 'emerald-400': '#34d399',
    'amber-500': '#f59e0b', 'amber-400': '#fbbf24', 'red-600': '#dc2626', 'red-500': '#ef4444', 'red-400': '#f87171',
  };
  for (const [name, hex] of Object.entries(palette)) {
    if (joined.includes(`bg-${name}`)) rules.push(`.bg-${name}{background-color:${hex}}`);
    if (joined.includes(`text-${name}`)) rules.push(`.text-${name}{color:${hex}}`);
    if (joined.includes(`border-${name}`)) rules.push(`.border-${name}{border-color:${hex}}`);
  }
  return rules.join('\n');
}

const SANDBOX_REACT_RUNTIME = `
(function(global){
  var _components = [];
  var _compIdx = 0;
  var _rootComp = null;
  var _rootEl = null;
  var _pendingEffects = [];
  var _hookStates = new Map();

  function Fragment(props){ return props && props.children ? props.children : null; }
  function StrictMode(props){ return props && props.children ? props.children : null; }

  function flattenChildren(arr, out){
    for(var i=0;i<arr.length;i++){
      var c = arr[i];
      if(Array.isArray(c)) flattenChildren(c, out);
      else if(c !== null && c !== undefined && c !== false && c !== true) out.push(c);
    }
  }

  function createElement(type, props){
    var children = [];
    for(var i=2;i<arguments.length;i++) children.push(arguments[i]);
    var flat = [];
    flattenChildren(children, flat);
    var p = Object.assign({}, props || {});
    if(flat.length === 1) p.children = flat[0];
    else if(flat.length > 1) p.children = flat;
    return { $$typeof: 'nova.el', type: type, props: p, key: p.key };
  }

  var _activeInstanceKey = 'root';
  var _hookCursor = 0;
  function getSlot(){
    if(!_hookStates.has(_activeInstanceKey)) _hookStates.set(_activeInstanceKey, []);
    return _hookStates.get(_activeInstanceKey);
  }

  function useState(init){
    var key = _activeInstanceKey;
    var idx = _hookCursor++;
    var slots = getSlot();
    if(slots.length <= idx){
      slots[idx] = typeof init === 'function' ? init() : init;
    }
    var setter = function(next){
      var curSlots = _hookStates.get(key) || [];
      var val = typeof next === 'function' ? next(curSlots[idx]) : next;
      if(!Object.is(curSlots[idx], val)){
        curSlots[idx] = val;
        scheduleRender();
      }
    };
    return [slots[idx], setter];
  }

  function useReducer(reducer, initArg, initFn){
    var key = _activeInstanceKey;
    var idx = _hookCursor++;
    var slots = getSlot();
    if(slots.length <= idx){
      slots[idx] = initFn ? initFn(initArg) : initArg;
    }
    var dispatch = function(action){
      var curSlots = _hookStates.get(key) || [];
      var nextVal = reducer(curSlots[idx], action);
      if(!Object.is(curSlots[idx], nextVal)){
        curSlots[idx] = nextVal;
        scheduleRender();
      }
    };
    return [slots[idx], dispatch];
  }

  function useRef(init){
    var idx = _hookCursor++;
    var slots = getSlot();
    if(slots.length <= idx) slots[idx] = { current: init };
    return slots[idx];
  }

  function depsChanged(prev, next){
    if(!prev || !next) return true;
    if(prev.length !== next.length) return true;
    for(var i=0;i<prev.length;i++) if(!Object.is(prev[i], next[i])) return true;
    return false;
  }

  function useMemo(factory, deps){
    var idx = _hookCursor++;
    var slots = getSlot();
    if(slots.length <= idx || depsChanged(slots[idx].deps, deps)){
      slots[idx] = { value: factory(), deps: deps };
    }
    return slots[idx].value;
  }

  function useCallback(fn, deps){
    return useMemo(function(){ return fn; }, deps);
  }

  function useEffect(fn, deps){
    var key = _activeInstanceKey;
    var idx = _hookCursor++;
    var slots = getSlot();
    var prev = slots[idx];
    if(!prev || depsChanged(prev.deps, deps)){
      slots[idx] = { deps: deps, cleanup: prev && prev.cleanup };
      _pendingEffects.push({ key: key, idx: idx, fn: fn });
    }
  }

  function createContext(defaultVal){
    var ctx = { _currentValue: defaultVal };
    ctx.Provider = function(props){
      ctx._currentValue = props.value;
      return props.children || null;
    };
    return ctx;
  }
  function useContext(ctx){ return ctx._currentValue; }

  var SVG_TAGS = { svg:1, path:1, circle:1, rect:1, line:1, polyline:1, polygon:1 };
  var UNITLESS = { opacity:1, zIndex:1, fontWeight:1, lineHeight:1, flex:1, flexGrow:1, flexShrink:1, order:1 };

  function renderNode(vnode, path, isSvg){
    if(vnode === null || vnode === undefined || typeof vnode === 'boolean') return document.createTextNode('');
    if(typeof vnode === 'string' || typeof vnode === 'number') return document.createTextNode(String(vnode));
    if(Array.isArray(vnode)){
      var frag = document.createDocumentFragment();
      for(var i=0;i<vnode.length;i++) frag.appendChild(renderNode(vnode[i], path + '.' + i, isSvg));
      return frag;
    }
    if(typeof vnode.type === 'function'){
      var compKey = path + ':' + (vnode.key !== undefined ? vnode.key : (vnode.type.name || 'fn'));
      var prevKey = _activeInstanceKey;
      var prevCur = _hookCursor;
      _activeInstanceKey = compKey;
      _hookCursor = 0;
      var out = vnode.type(vnode.props || {});
      _activeInstanceKey = prevKey;
      _hookCursor = prevCur;
      return renderNode(out, compKey, isSvg);
    }

    var tag = vnode.type;
    var svgMode = isSvg || tag === 'svg';
    var el = svgMode ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag);
    var props = vnode.props || {};
    for(var k in props){
      if(!Object.prototype.hasOwnProperty.call(props, k)) continue;
      if(k === 'children' || k === 'key' || k === 'ref') continue;
      var val = props[k];
      if(k === 'className'){
        el.setAttribute('class', String(val || ''));
      } else if(k === 'htmlFor'){
        el.setAttribute('for', String(val || ''));
      } else if(k === 'style' && val && typeof val === 'object'){
        for(var sk in val){
          var sv = val[sk];
          el.style[sk] = (typeof sv === 'number' && !UNITLESS[sk]) ? (sv + 'px') : sv;
        }
      } else if(k.indexOf('on') === 0 && typeof val === 'function'){
        var evName = k.slice(2).toLowerCase();
        if(evName === 'change' && (tag === 'input' || tag === 'textarea')){
          el.addEventListener('input', val);
        } else {
          el.addEventListener(evName, val);
        }
      } else if(k === 'value' && ('value' in el)){
        el.value = val == null ? '' : val;
      } else if(k === 'checked' && ('checked' in el)){
        el.checked = Boolean(val);
      } else if(typeof val === 'boolean'){
        if(val) el.setAttribute(k, '');
      } else if(val !== undefined && val !== null){
        el.setAttribute(k, String(val));
      }
    }

    if(props.ref && typeof props.ref === 'object') props.ref.current = el;

    var ch = props.children;
    if(ch !== undefined && ch !== null){
      var list = Array.isArray(ch) ? ch : [ch];
      for(var cIdx=0; cIdx<list.length; cIdx++){
        el.appendChild(renderNode(list[cIdx], path + '/' + cIdx, svgMode));
      }
    }
    return el;
  }

  var _renderScheduled = false;
  function scheduleRender(){
    if(_renderScheduled) return;
    _renderScheduled = true;
    queueMicrotask(function(){
      _renderScheduled = false;
      performRender();
    });
  }

  function performRender(){
    if(!_rootEl || !_rootComp) return;
    var active = document.activeElement;
    var activeId = active && active.getAttribute ? active.getAttribute('data-nova-focus') : null;
    var activeTag = active ? active.tagName : null;
    var activeIdx = -1;
    var selStart = null, selEnd = null;
    if(active && (activeTag === 'INPUT' || activeTag === 'TEXTAREA')){
      var allInputs = Array.prototype.slice.call(_rootEl.querySelectorAll('input, textarea'));
      activeIdx = allInputs.indexOf(active);
      try { selStart = active.selectionStart; selEnd = active.selectionEnd; } catch(_e){}
    }

    _pendingEffects = [];
    var dom = renderNode(_rootComp, 'root', false);
    _rootEl.innerHTML = '';
    _rootEl.appendChild(dom);

    if(activeIdx >= 0){
      var restored = _rootEl.querySelectorAll('input, textarea')[activeIdx];
      if(restored){
        restored.focus();
        try { if(selStart !== null) restored.setSelectionRange(selStart, selEnd); } catch(_e){}
      }
    } else if(activeId){
      var byAttr = _rootEl.querySelector('[data-nova-focus="'+activeId+'"]');
      if(byAttr) byAttr.focus();
    }

    var effects = _pendingEffects.slice();
    _pendingEffects = [];
    for(var i=0;i<effects.length;i++){
      var ef = effects[i];
      var s = _hookStates.get(ef.key);
      if(s && s[ef.idx] && typeof s[ef.idx].cleanup === 'function'){
        try { s[ef.idx].cleanup(); } catch(_e){}
      }
      try {
        var cleanup = ef.fn();
        if(s && s[ef.idx]) s[ef.idx].cleanup = typeof cleanup === 'function' ? cleanup : null;
      } catch(err){
        console.error('Errore effect:', err && err.message ? err.message : err);
      }
    }
  }

  function createRoot(el){
    return {
      render: function(vnode){
        _rootEl = el;
        _rootComp = vnode;
        performRender();
      }
    };
  }

  var ReactRuntime = {
    createElement: createElement,
    Fragment: Fragment,
    StrictMode: StrictMode,
    useState: useState,
    useReducer: useReducer,
    useEffect: useEffect,
    useMemo: useMemo,
    useCallback: useCallback,
    useRef: useRef,
    createContext: createContext,
    useContext: useContext,
    default: null
  };
  ReactRuntime.default = ReactRuntime;

  var LucideIcons = new Proxy({}, {
    get: function(_t, name){
      return function IconStub(props){
        var size = (props && props.size) || 18;
        var cls = (props && props.className) || '';
        return createElement('svg', {
          width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
          stroke: 'currentColor', strokeWidth: '2', strokeLinecap: 'round', strokeLinejoin: 'round',
          className: cls, style: { display: 'inline-block', verticalAlign: 'middle', flexShrink: 0 }
        },
        name === 'Plus'
          ? [createElement('path', { d: 'M12 5v14' }), createElement('path', { d: 'M5 12h14' })]
          : name === 'Trash2'
          ? [createElement('path', { d: 'M3 6h18' }), createElement('path', { d: 'M8 6V4h8v2' }), createElement('path', { d: 'M19 6l-1 14H6L5 6' })]
          : name === 'Check'
          ? [createElement('polyline', { points: '20 6 9 17 4 12' })]
          : name === 'Search'
          ? [createElement('circle', { cx: '11', cy: '11', r: '7' }), createElement('path', { d: 'm21 21-4.3-4.3' })]
          : name === 'X'
          ? [createElement('path', { d: 'M18 6 6 18' }), createElement('path', { d: 'm6 6 12 12' })]
          : [createElement('circle', { cx: '12', cy: '12', r: '8' }), createElement('path', { d: 'M12 8v4l3 2' })]
        );
      };
    }
  });

  global.__NovaReact = ReactRuntime;
  global.__NovaReactDomClient = { createRoot: createRoot };
  global.__NovaLucide = LucideIcons;
  global.__h = createElement;
  global.__Fragment = Fragment;
})(window);
`;

export function compileProjectToSandboxHtml(
  files: ProjectFileEntry[],
  config: AppProjectConfig
): {
  buildResult: AppBuildResult;
  compiledHtml: string;
} {
  const startedAt = performance.now();
  const diagnostics: BuildDiagnostic[] = [];
  const testChecks: Array<{ name: string; passed: boolean; detail: string }> = [];

  const fileMap = new Map<string, ProjectFileEntry>();
  for (const f of files) {
    fileMap.set(f.path.replace(/^\/+/, ''), f);
  }
  const allPaths = new Set(fileMap.keys());

  // Security isolation static scan on generated code
  for (const file of files) {
    for (const rule of FORBIDDEN_HOST_ACCESS_PATTERNS) {
      if (rule.pattern.test(file.content)) {
        diagnostics.push({
          severity: 'error',
          file: file.path,
          message: rule.reason,
        });
      }
    }
  }
  testChecks.push({
    name: 'Isolamento segreti e memoria NOVA',
    passed: diagnostics.length === 0,
    detail:
      diagnostics.length === 0
        ? 'Nessun accesso diretto a token, chiavi API o storage NOVA rilevato.'
        : diagnostics[0].message,
  });

  const indexHtmlFile = fileMap.get('index.html');
  const isPureHtml =
    config.framework === 'html-css-js' ||
    (!fileMap.has(config.entryPoint) && Boolean(indexHtmlFile));

  if (isPureHtml && indexHtmlFile) {
    const cssText = files
      .filter((f) => f.path.endsWith('.css'))
      .map((f) => f.content)
      .join('\n');
    const jsFiles = files.filter((f) => f.path.endsWith('.js'));

    // Syntax check JS files
    for (const jf of jsFiles) {
      try {
        new Function(jf.content);
      } catch (err) {
        diagnostics.push({
          severity: 'error',
          file: jf.path,
          message: err instanceof Error ? err.message : 'Errore sintassi JavaScript.',
        });
      }
    }

    let htmlOut = indexHtmlFile.content;
    if (cssText) {
      htmlOut = htmlOut.replace('</head>', `<style>${cssText}</style></head>`);
    }
    if (jsFiles.length > 0) {
      const combinedJs = jsFiles.map((jf) => `/* ${jf.path} */\n${jf.content}`).join('\n');
      htmlOut = htmlOut.replace('</body>', `<script>${combinedJs}</script></body>`);
    }

    testChecks.push({
      name: 'Validazione sintassi HTML/CSS/JS',
      passed: diagnostics.length === 0,
      detail: diagnostics.length === 0 ? 'Tutti gli script sono sintatticamente validi.' : diagnostics[0].message,
    });

    const ok = diagnostics.filter((d) => d.severity === 'error').length === 0;
    const durationMs = Math.max(1, Math.round(performance.now() - startedAt));
    return {
      compiledHtml: htmlOut,
      buildResult: {
        id: `bld_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
        timestamp: new Date().toISOString(),
        success: ok,
        compilerEngine: 'client_ts_bundler',
        compiledFileCount: files.length,
        durationMs,
        diagnostics,
        runtimeErrors: [],
        testChecks,
        bundleSizeBytes: new TextEncoder().encode(htmlOut).length,
        summary: ok
          ? `Compilazione completata (${files.length} file in ${durationMs}ms).`
          : `Compilazione fallita con ${diagnostics.length} errori.`,
      },
    };
  }

  // Multi-file TypeScript/React compilation
  const entry = fileMap.get(config.entryPoint) ? config.entryPoint : fileMap.has('src/main.tsx') ? 'src/main.tsx' : 'src/App.tsx';
  const entryExists = fileMap.has(entry);
  testChecks.push({
    name: 'Integrità entry point progetto',
    passed: entryExists,
    detail: entryExists ? `Entry point risolto: ${entry}` : `File entry "${entry}" mancante.`,
  });

  if (!entryExists) {
    diagnostics.push({
      severity: 'error',
      file: entry,
      message: `Entry point "${entry}" non trovato nel progetto.`,
    });
  }

  const cssBundle: string[] = [];
  const moduleRegistryCode: string[] = [];
  let syntaxPassed = true;

  for (const file of files) {
    if (file.path.endsWith('.css')) {
      cssBundle.push(`/* ${file.path} */\n${file.content}`);
      moduleRegistryCode.push(`${JSON.stringify(file.path)}: function(){}`);
      continue;
    }
    if (file.path.endsWith('.json') && file.path !== 'package.json') {
      try {
        JSON.parse(file.content);
        moduleRegistryCode.push(
          `${JSON.stringify(file.path)}: function(_req, _exp, mod){ mod.exports = ${file.content}; }`
        );
      } catch {
        diagnostics.push({ severity: 'error', file: file.path, message: 'JSON non valido.' });
        syntaxPassed = false;
      }
      continue;
    }
    if (!/\.(tsx|ts|jsx|js)$/.test(file.path)) continue;

    const transpiled = stripTypeScriptAndCompileJsx(file.content, file.path);
    diagnostics.push(...transpiled.diagnostics);
    if (transpiled.diagnostics.some((d) => d.severity === 'error')) {
      syntaxPassed = false;
      continue;
    }

    const cjsCode = transformEsModulesToCjs(transpiled.code, file.path, allPaths, diagnostics);
    try {
      new Function('require', 'exports', 'module', cjsCode);
      moduleRegistryCode.push(
        `${JSON.stringify(file.path)}: function(require, exports, module){\n${cjsCode}\n}`
      );
    } catch (err) {
      syntaxPassed = false;
      diagnostics.push({
        severity: 'error',
        file: file.path,
        message: `Errore sintassi JS/TS: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  }

  testChecks.push({
    name: 'Compilazione moduli TS/JSX e risoluzione import',
    passed: syntaxPassed && diagnostics.filter((d) => d.severity === 'error').length === 0,
    detail:
      syntaxPassed && diagnostics.filter((d) => d.severity === 'error').length === 0
        ? `Compilati ${moduleRegistryCode.length} moduli senza errori.`
        : 'Rilevati errori di sintassi o import mancanti.',
  });

  const utilitiesCss = generateUtilityCssForSources(files);
  const title = files.find((f) => f.path === 'index.html')?.content.match(/<title>([^<]+)<\/title>/i)?.[1] || 'App NOVA';
  const entryExecution =
    entry === 'src/App.tsx'
      ? `var _appMod = require('src/App.tsx'); var _App = _appMod.default || _appMod.App || _appMod; window.__NovaReactDomClient.createRoot(document.getElementById('root')).render(__h(_App, null));`
      : `require(${JSON.stringify(entry)});`;

  const compiledHtml = `<!doctype html>
<html lang="it">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${title}</title>
  <style id="nova-sandbox-utilities">${utilitiesCss}</style>
  <style>${cssBundle.join('\n')}</style>
</head>
<body>
  <div id="root"></div>
  <script>${SANDBOX_REACT_RUNTIME}</script>
  <script>
    (function(){
      var React = window.__NovaReact;
      var __modules = {\n${moduleRegistryCode.join(',\n')}\n};
      var __cache = {};
      function require(id){
        if(id === 'react') return window.__NovaReact;
        if(id === 'react-dom' || id === 'react-dom/client') return window.__NovaReactDomClient;
        if(id === 'lucide-react') return window.__NovaLucide;
        if(__cache[id]) return __cache[id].exports;
        var factory = __modules[id];
        if(!factory) throw new Error('Modulo non trovato: ' + id);
        var mod = { exports: {} };
        __cache[id] = mod;
        factory(require, mod.exports, mod);
        return mod.exports;
      }
      ${entryExecution}
    })();
  </script>
</body>
</html>`;

  const hasErrors = diagnostics.some((d) => d.severity === 'error');
  const durationMs = Math.max(1, Math.round(performance.now() - startedAt));
  return {
    compiledHtml,
    buildResult: {
      id: `bld_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
      timestamp: new Date().toISOString(),
      success: !hasErrors,
      compilerEngine: 'client_ts_bundler',
      compiledFileCount: files.length,
      durationMs,
      diagnostics,
      runtimeErrors: [],
      testChecks,
      bundleSizeBytes: new TextEncoder().encode(compiledHtml).length,
      summary: hasErrors
        ? `Compilazione bloccata (${diagnostics.filter((d) => d.severity === 'error').length} errori).`
        : `Compilazione multi-file riuscita (${files.length} file, ${durationMs}ms).`,
    },
  };
}
