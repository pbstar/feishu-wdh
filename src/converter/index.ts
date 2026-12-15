import type { BlockNode, DocumentModel, ListBlock, TableBlock } from '../shared/types';
import { numberListBlocks } from '../shared/lists';
import { fenceFor, renderInline, renderTableCell } from './rules';

function renderList(list: ListBlock, start: number): string {
  const lines: string[] = [];
  list.items.forEach((item, i) => {
    const marker = list.ordered ? `${start + i}.` : '-';
    const content = renderInline(item.children).trim().replace(/\n/g, '<br>');
    lines.push(`${marker} ${content}`);
    if (!item.childBlocks?.length) return;

    // GFM 子块每行都要对齐父项正文，序号达到两位数时缩进也要随之增加
    const indent = ' '.repeat(marker.length + 1);
    const children = renderBlocks(item.childBlocks, true);
    if (!children) return;
    if (content && item.childBlocks[0].type !== 'list') lines.push('');
    lines.push(children.replace(/^(?=.)/gm, indent));
  });
  return lines.join('\n');
}

function renderTable({ rows }: TableBlock): string {
  if (!rows.length) return '';
  const [header, ...body] = rows;
  const cols = rows.reduce((max, row) => Math.max(max, row.length), 0);
  const pad = (row: typeof header) => {
    const cells = row.map(renderTableCell);
    while (cells.length < cols) cells.push('');
    return `| ${cells.join(' | ')} |`;
  };
  const separator = `| ${Array(cols).fill('---').join(' | ')} |`;
  return [pad(header), separator, ...body.map(pad)].join('\n');
}

function renderBlock(block: BlockNode, start: number): string {
  switch (block.type) {
    case 'heading':
      // 标题内不能有换行，硬换行合并为空格
      return `${'#'.repeat(block.level)} ${renderInline(block.children).replace(/\n+/g, ' ').trim()}`;
    case 'paragraph':
      // 段内换行按硬换行输出，避免 GFM 软换行把两行合并成一行
      return renderInline(block.children).trim().replace(/\n/g, '<br>');
    case 'list':
      return renderList(block, start);
    case 'quote':
      return renderBlocks(block.children)
        .split('\n')
        .map((line) => (line ? `> ${line}` : '>'))
        .join('\n');
    case 'code': {
      const fence = fenceFor(block.code);
      return `${fence}${block.language ?? ''}\n${block.code}\n${fence}`;
    }
    case 'table':
      return renderTable(block);
    case 'image': {
      const path = block.localPath || block.src;
      return `![${block.alt ?? ''}](${path})`;
    }
    case 'divider':
      return '---';
  }
}

/** 相邻同类型列表项紧排；图片、段落等独立块之间保留空行。 */
function renderBlocks(blocks: BlockNode[], nested = false): string {
  const parts: string[] = [];
  let previous: BlockNode | undefined;
  for (const { block, start } of numberListBlocks(blocks, nested)) {
    const rendered = renderBlock(block, start);
    if (!rendered.trim()) continue;
    const sameList =
      previous?.type === 'list' && block.type === 'list' && previous.ordered === block.ordered;
    if (previous && !sameList) parts.push('');
    parts.push(rendered);
    previous = block;
  }
  return parts.join('\n');
}

/** 节点树 → GFM Markdown 全文 */
export function toMarkdown(doc: DocumentModel): string {
  return [`# ${doc.title}`, renderBlocks(doc.blocks)].filter(Boolean).join('\n\n') + '\n';
}
