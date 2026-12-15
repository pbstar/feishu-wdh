import type { InlineNode, InlineText } from '../../shared/types';
import { stripInvisible } from '../../shared/text';

// ── 行内内容提取 ──
export function extractInline(node: Node, ctx: Partial<InlineText> = {}): InlineNode[] {
  // 分栏宽度可能单独传入，也可能嵌在整栏里，不能按百分比文本过滤
  if (node instanceof Element && node.classList.contains('grid-column-percent')) return [];
  const out: InlineNode[] = [];

  node.childNodes.forEach((child) => {
    if (child.nodeType === Node.TEXT_NODE) {
      const text = stripInvisible(child.textContent ?? '');
      if (text) out.push({ text, ...ctx });
      return;
    }
    if (child.nodeType !== Node.ELEMENT_NODE) return;

    const el = child as HTMLElement;
    // 打印专用占位文案（如“附件不支持打印”）在页面上被 CSS 隐藏，不能当正文
    if (el.getAttribute('data-type') === 'print-forbidden-placeholder') return;
    // 块内多个 .ace-line 是软/硬换行的行容器，行与行之间补换行，避免文字粘连
    if (el.classList.contains('ace-line') && out.length) {
      out.push({ text: '\n', ...ctx });
    }
    out.push(...extractInlineElement(el, ctx));
  });

  return mergeInline(out);
}

function extractInlineElement(el: HTMLElement, ctx: Partial<InlineText>): InlineNode[] {
  const tag = el.tagName.toLowerCase();
  if (tag === 'img') {
    const src = el.getAttribute('src') || el.getAttribute('data-src');
    return src ? [{ type: 'image', src, alt: el.getAttribute('alt') || undefined }] : [];
  }
  if (tag === 'a') {
    return extractInline(el, { ...ctx, link: el.getAttribute('href') || undefined });
  }
  if (tag === 'br') return [{ text: '\n', ...ctx }];

  // 样式由渲染结果判定：飞书用 span + 内联样式表达加粗/斜体/删除线
  const nextCtx = { ...ctx };
  const style = getComputedStyle(el);
  if (Number(style.fontWeight) >= 600) nextCtx.bold = true;
  if (style.fontStyle === 'italic') nextCtx.italic = true;
  if (style.textDecorationLine?.includes('line-through')) nextCtx.strike = true;
  return extractInline(el, nextCtx);
}

/** 合并相邻同样式文本，去除空片段 */
function mergeInline(nodes: InlineNode[]): InlineNode[] {
  const merged: InlineNode[] = [];
  for (const n of nodes) {
    if ('type' in n) {
      merged.push(n);
      continue;
    }
    if (!n.text) continue;
    const last = merged[merged.length - 1];
    if (
      last &&
      !('type' in last) &&
      last.bold === n.bold &&
      last.italic === n.italic &&
      last.strike === n.strike &&
      last.link === n.link
    ) {
      last.text += n.text;
    } else {
      merged.push({ ...n });
    }
  }
  return merged;
}
