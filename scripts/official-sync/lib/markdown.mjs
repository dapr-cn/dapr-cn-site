// Blog post HTML -> plain text (for size) and -> Markdown (the source a translator reads).
// Covers the tags the Dapr blog uses; anything else is dropped to its text. Deterministic, Node built-ins only.
import { SourceError } from './errors.mjs';

const NAMED_ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', copy: '©', reg: '®', trade: '™', middot: '·', times: '×',
};

export function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (match, body) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return NAMED_ENTITIES[body] ?? match;
  });
}

const stripNoise = (html) => html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '');

/** Plain text on one line: used for the source hash and for the size bound. */
export function htmlToText(html) {
  return decodeEntities(stripNoise(html).replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

/**
 * Locates the article body of a Dapr blog post (Hugo docsy layout): the `td-content` block, without its
 * title (`<h1>`) and byline, and without the previous/next navigation.
 */
export function extractPostBody(html) {
  const open = html.indexOf('class="td-content"');
  if (open < 0) throw new SourceError('blog', 'article body (td-content) not found');
  const start = html.indexOf('>', open) + 1;
  const nav = html.indexOf('list-unstyled d-flex justify-content-between', start);
  // Cut at the `<ul` that opens the navigation, not inside it; otherwise at the end of <main>.
  const end = nav >= 0 ? html.lastIndexOf('<', nav) : html.indexOf('</main>', start);
  if (end < 0) throw new SourceError('blog', 'article body end not found');
  let body = html.slice(start, end);
  body = body.replace(/^\s*<h1\b[^>]*>[\s\S]*?<\/h1>/i, '');
  body = body.replace(/<div class="td-byline[^"]*">[\s\S]*?<\/div>/i, '');
  return body;
}

const BLOCK_TAGS = new Set(['p', 'div', 'section', 'article', 'header', 'footer', 'figure', 'figcaption', 'main']);

/**
 * Converts an article body to Markdown. Code blocks, block quotes and tables become placeholders first, so
 * their inner text keeps its layout; the rest is a single pass over the tags.
 */
export function htmlToMarkdown(html, { baseUrl = '' } = {}) {
  const blocks = [];
  const keep = (markdown) => {
    blocks.push(markdown);
    return `\n\n\u0000B${blocks.length - 1}\u0000\n\n`;
  };

  let src = stripNoise(html);
  src = src.replace(/<pre\b[^>]*>([\s\S]*?)<\/pre>/gi, (_, inner) => {
    const language = (/class="[^"]*language-([\w+#.-]+)/i.exec(inner) ?? [])[1] ?? '';
    const code = decodeEntities(inner.replace(/<[^>]+>/g, '')).replace(/\s+$/, '');
    return keep(`\`\`\`${language}\n${code}\n\`\`\``);
  });
  src = src.replace(/<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/gi, (_, inner) => {
    const quoted = htmlToMarkdown(inner, { baseUrl })
      .split('\n')
      .map((line) => (line ? `> ${line}` : '>'))
      .join('\n');
    return keep(quoted);
  });
  src = src.replace(/<table\b[^>]*>([\s\S]*?)<\/table>/gi, (_, inner) => {
    const rows = [...inner.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map((row) =>
      [...row[1].matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi)].map((cell) => htmlToText(cell[1]).replace(/\|/g, '\\|')),
    );
    if (rows.length === 0) return '';
    const line = (cells) => `| ${cells.join(' | ')} |`;
    const table = [line(rows[0]), line(rows[0].map(() => '---')), ...rows.slice(1).map(line)];
    return keep(table.join('\n'));
  });

  let out = '';
  const stack = [];
  const lists = [];
  const tokens = src.matchAll(/<\/?([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>|([^<]+)|</g);
  for (const token of tokens) {
    if (token[3] !== undefined || token[0] === '<') {
      out += decodeEntities(token[3] ?? '<').replace(/\s+/g, ' ');
      continue;
    }
    const closing = token[0][1] === '/';
    const tag = token[1].toLowerCase();
    const attributes = token[2] ?? '';
    if (closing) {
      closeTag(tag);
      continue;
    }
    if (/^h[1-6]$/.test(tag)) {
      out += `\n\n${'#'.repeat(Number(tag[1]))} `;
    } else if (tag === 'a') {
      const href = (/href="([^"]*)"/i.exec(attributes) ?? [])[1] ?? '';
      stack.push({ tag, start: out.length, href: resolveHref(decodeEntities(href), baseUrl) });
    } else if (tag === 'strong' || tag === 'b' || tag === 'em' || tag === 'i' || tag === 'code') {
      stack.push({ tag, start: out.length });
    } else if (tag === 'img') {
      const alt = decodeEntities((/alt="([^"]*)"/i.exec(attributes) ?? [])[1] ?? '');
      const imageSrc = decodeEntities((/src="([^"]*)"/i.exec(attributes) ?? [])[1] ?? '');
      out += `![${alt}](${resolveHref(imageSrc, baseUrl)})`;
    } else if (tag === 'br') {
      out += '\n';
    } else if (tag === 'hr') {
      out += '\n\n---\n\n';
    } else if (tag === 'ul' || tag === 'ol') {
      out = `${out.replace(/\s*$/, '')}${lists.length > 0 ? '\n' : '\n\n'}`;
      lists.push({ ordered: tag === 'ol', count: 0 });
    } else if (tag === 'li') {
      const top = lists[lists.length - 1];
      const marker = top?.ordered ? `${++top.count}. ` : '- ';
      out = `${out.replace(/\s*$/, '')}\n${'  '.repeat(Math.max(0, lists.length - 1))}${marker}`;
    } else if (BLOCK_TAGS.has(tag) || tag === 'tr') {
      out += '\n\n';
    }
  }
  while (stack.length > 0) closeTag(stack[stack.length - 1].tag);

  function closeTag(tag) {
    if (/^h[1-6]$/.test(tag) || BLOCK_TAGS.has(tag) || tag === 'tr') {
      out += '\n\n';
      return;
    }
    if (tag === 'ul' || tag === 'ol') {
      lists.pop();
      out = `${out.replace(/\s*$/, '')}${lists.length > 0 ? '\n' : '\n\n'}`;
      return;
    }
    if (tag === 'li') return;
    closeInline(tag);
  }

  /** Closes the innermost open inline element of this name and wraps the text it produced. */
  function closeInline(tag) {
    const wrapper = { strong: '**', b: '**', em: '*', i: '*', code: '`' }[tag];
    const index = findLast(stack, (entry) => entry.tag === tag);
    if (index < 0) return;
    const [entry] = stack.splice(index, 1);
    const inner = out.slice(entry.start);
    out = out.slice(0, entry.start);
    const text = inner.trim();
    if (entry.tag === 'a') {
      out += text ? `[${text}](${entry.href})` : '';
    } else if (text && wrapper) {
      out += `${inner.match(/^\s*/)[0]}${wrapper}${text}${wrapper}${inner.match(/\s*$/)[0]}`;
    } else {
      out += inner;
    }
  }

  // Blocks take the place of their placeholders with a blank line on each side (the whitespace around a
  // placeholder was collapsed while the text was read).
  let result = out.replace(/[ \t]*\u0000B(\d+)\u0000[ \t]*/g, (_, index) => `\n\n${blocks[Number(index)]}\n\n`);
  result = result.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return `${result}\n`;
}

function findLast(list, predicate) {
  for (let index = list.length - 1; index >= 0; index -= 1) {
    if (predicate(list[index])) return index;
  }
  return -1;
}

function resolveHref(href, baseUrl) {
  if (!href || href.startsWith('#') || !baseUrl) return href;
  try {
    return new URL(href, baseUrl).href;
  } catch {
    return href;
  }
}
