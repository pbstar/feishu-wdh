// 飞书 docx 块提取。
// 正文由 .block[data-block-type] 系列块组成，块类型直接决定语义；
// 不再兼容旧版文档的 h1/ul/table 等标签结构。

import type {
  BlockNode,
  InlineNode,
  KeyedBlock,
  ListBlock,
  ListItem,
  TableBlock,
} from '../../shared/types';
import { numberListBlocks } from '../../shared/lists';
import { stripInvisible } from '../../shared/text';
import { BLOCK_ID_ATTR, CODE_SCROLLER_SELECTOR } from '../selectors';
import { extractInline } from './inline';

// ── 表格 ──
// 表头行（sticky-row-wrapper）与正文行被拆进两个 <table>，
// querySelectorAll('tr') 按文档顺序先取 sticky 表头行、再取正文行，恰好还原完整表格。
function extractTable(el: HTMLElement): TableBlock {
  const rows: InlineNode[][][] = [];
  el.querySelectorAll('tr').forEach((tr) => {
    const cells: InlineNode[][] = [];
    tr.querySelectorAll('td, th').forEach((cell) => cells.push(extractCellInline(cell)));
    if (cells.length) rows.push(cells);
  });
  return { type: 'table', rows };
}

/**
 * 单元格内容：单元格里可能有多段文本和列表块（列表项是块级子元素），
 * 逐个块提取并压平成带换行的行内内容，列表项补上项目符号。
 */
function extractCellInline(cell: Element): InlineNode[] {
  const blockEls = cell.querySelectorAll<HTMLElement>(':scope > .render-unit-wrapper > .block');
  if (!blockEls.length) return extractInline(cell);
  return cellBlocksToInline(Array.from(blockEls).flatMap(elementToBlock), 0);
}

/** 表格只能输出行内内容，递归保留列表项下的图片、引用和段落 */
function cellBlocksToInline(blocks: BlockNode[], depth: number): InlineNode[] {
  const out: InlineNode[] = [];
  for (const { block, start } of numberListBlocks(blocks, depth > 0)) {
    const nodes = cellBlockToInline(block, depth, start);
    if (!nodes.length) continue;
    if (out.length) out.push({ text: '\n' });
    out.push(...nodes);
  }
  return out;
}

function cellBlockToInline(block: BlockNode, depth: number, start: number): InlineNode[] {
  switch (block.type) {
    case 'heading':
    case 'paragraph':
      return block.children;
    case 'list':
      return listToInline(block, depth, start);
    case 'quote':
      return cellBlocksToInline(block.children, depth);
    case 'image':
      return [{ type: 'image', src: block.src, alt: block.alt }];
    case 'code':
      return [{ text: block.code }];
    default:
      return [];
  }
}

/** 列表压平成单元格内联内容：项目符号 + 缩进嵌套 */
function listToInline(list: ListBlock, depth: number, start: number): InlineNode[] {
  const out: InlineNode[] = [];
  list.items.forEach((item, i) => {
    if (out.length) out.push({ text: '\n' });
    const marker = list.ordered ? `${start + i}. ` : '• ';
    out.push({ text: '  '.repeat(depth) + marker }, ...item.children);
    if (!item.childBlocks) return;
    const nodes = cellBlocksToInline(item.childBlocks, depth + 1);
    if (nodes.length) out.push({ text: '\n' }, ...nodes);
  });
  return out;
}

// ── 代码块 ──
/** 代码正文在内部滚动区里，取它可避开语言标签、复制按钮等外框文本 */
export function getCodeElement(el: HTMLElement): HTMLElement {
  return el.querySelector<HTMLElement>(CODE_SCROLLER_SELECTOR) ?? el;
}

/** 代码正文由 Slate 按行渲染成 .ace-line；没有行元素时用渲染文本兜底 */
export function extractCode(el: HTMLElement): string {
  const lines = el.querySelectorAll<HTMLElement>('.ace-line');
  if (!lines.length) return stripInvisible(el.innerText).replace(/\n+$/, '');
  return Array.from(lines)
    .map((line) => stripInvisible(line.textContent ?? ''))
    .join('\n')
    .replace(/\n+$/, '');
}

/** 代码语言：头部语言按钮的文本（如 JSON、纯文本），纯文本不标围栏语言 */
function detectLanguage(el: HTMLElement): string | undefined {
  const label = stripInvisible(el.querySelector<HTMLElement>('.code-block-header-btn')?.textContent ?? '').trim();
  if (!label) return undefined;
  const key = label.toLowerCase();
  return key === '纯文本' || key === 'plain text' ? 'text' : key;
}

// ── 列表块 ──
// 结构：block[data-block-type=ordered|bullet|todo] > .list-wrapper > .list
// （按钮序号 + .list-content），嵌套项在 .list-children 里递归
const LIST_BLOCK_TYPES = new Set(['ordered', 'bullet', 'todo']);

function extractDocxList(el: HTMLElement, ordered: boolean): ListBlock {
  return { type: 'list', ordered, items: [docxListItem(el)] };
}

/** 解析一个列表项块（含其嵌套子项） */
function docxListItem(el: HTMLElement): ListItem {
  // 无序/有序列表正文在 .list-content，待办列表在 .todo-block_content
  const content = el.querySelector<HTMLElement>('.list-content, .todo-block_content');
  const childBlocks = docxChildBlocks(el);
  // 虚拟化时父项正文可能还没渲染，不能把下级列表的正文当作父项内容
  const own = content?.closest('.block') === el ? content : null;
  const body = own ?? (childBlocks.length ? null : el);
  return {
    key: getBlockId(el) ?? undefined,
    children: body ? extractInline(body) : [],
    childBlocks: childBlocks.length ? childBlocks : undefined,
  };
}

/** 只解析直接子块，孙级交给各块自己处理，避免把嵌套图片采集两遍 */
function docxChildBlocks(el: HTMLElement): KeyedBlock[] {
  // 无序/有序列表的 .list-children 与 .list 平级挂在 .list-wrapper 下，
  // 待办列表没有 .list-wrapper，直接挂在块上
  const box =
    el.querySelector<HTMLElement>(':scope > .list-wrapper > .list-children') ??
    el.querySelector<HTMLElement>(':scope > .list-children');
  if (!box) return [];
  const children = box.querySelectorAll<HTMLElement>(
    ':scope > .render-unit-wrapper > .block[data-block-type]',
  );
  return Array.from(children).flatMap(extractKeyedBlocks);
}

/** 分栏、标题可展开出多个子块。优先保留最内层块 ID，仅同一块拆分时用序号区分。 */
function extractKeyedBlocks(el: HTMLElement, index: number): KeyedBlock[] {
  const id = getBlockId(el) ?? `unkeyed-${index}`;
  return elementToBlock(el).map((block, i) => ({ ...block, key: block.key ?? `${id}:${i}` }));
}

// ── 单个元素 → 块节点 ──
export function elementToBlock(el: HTMLElement): BlockNode[] {
  const type = el.getAttribute('data-block-type') ?? '';

  const heading = /^heading([1-9])$/.exec(type);
  if (heading) return extractHeading(el, Number(heading[1]));
  if (LIST_BLOCK_TYPES.has(type)) return [extractDocxList(el, type === 'ordered')];

  if (type === 'code') {
    const codeEl = getCodeElement(el);
    return [{ type: 'code', language: detectLanguage(el), code: extractCode(codeEl) }];
  }

  if (type === 'table') return [extractTable(el)];
  if (type === 'divider') return [{ type: 'divider' }];
  if (type === 'quote_container') {
    return [{ type: 'quote', children: extractChildBlocks(el) }];
  }

  // 其他容器块（如高亮块）内部还有子块时下钻，避免被压平成一个段落
  if (el.querySelector(`[${BLOCK_ID_ATTR}]`)) return extractChildBlocks(el);

  // 文本块、图片块等：提取行内内容，独立图片拆成图片块
  return inlineToBlocks(extractInline(el));
}

function extractHeading(el: HTMLElement, depth: number): BlockNode[] {
  // 文档标题已占用 H1，章节标题整体降一级，保持单一 H1 层级
  const level = Math.min(6, depth + 1) as 1 | 2 | 3 | 4 | 5 | 6;
  const own = el.querySelector<HTMLElement>('.heading-content');
  if (!own) return [{ type: 'heading', level, children: extractInline(el) }];
  // 标题只取自身内容和自动编号，嵌套子块单独输出
  const order = el.querySelector<HTMLElement>('.heading-order');
  const inline = [...(order ? extractInline(order) : []), ...extractInline(own)];
  const childrenBox = el.querySelector<HTMLElement>('.heading-children');
  const subBlocks = childrenBox ? extractChildBlocks(childrenBox) : [];
  return [{ type: 'heading', level, children: inline }, ...subBlocks];
}

/** 将行内内容拆分：独立图片提升为 ImageBlock，其余归为段落 */
function inlineToBlocks(inline: InlineNode[]): BlockNode[] {
  const blocks: BlockNode[] = [];
  let buffer: InlineNode[] = [];
  const flush = () => {
    const hasText = buffer.some((n) => !('type' in n) && n.text.trim());
    if (hasText) blocks.push({ type: 'paragraph', children: buffer });
    buffer = [];
  };
  for (const n of inline) {
    if ('type' in n && n.type === 'image') {
      flush();
      blocks.push({ type: 'image', src: n.src, alt: n.alt });
    } else {
      buffer.push(n);
    }
  }
  flush();
  return blocks;
}

/** 提取容器块内部的子块，单屏内递归，不跨屏 */
function extractChildBlocks(root: HTMLElement): BlockNode[] {
  const children = Array.from(root.children) as HTMLElement[];
  if (!children.length) return inlineToBlocks(extractInline(root));
  return children.flatMap((child, index) =>
    child.hasAttribute(BLOCK_ID_ATTR) ? extractKeyedBlocks(child, index) : elementToBlock(child),
  );
}

/** 块 ID：正文块唯一标识，跨屏采集去重与列表项合并都依赖它 */
export function getBlockId(el: HTMLElement): string | null {
  return el.getAttribute(BLOCK_ID_ATTR);
}
