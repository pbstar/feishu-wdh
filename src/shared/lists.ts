import type { BlockNode } from './types';

/** 飞书每项各占一块。同一列表项内穿插的图片、引用或段落不打断子列表编号。 */
export function numberListBlocks(blocks: BlockNode[], nested: boolean) {
  let next = 1;
  return blocks.map((block) => {
    const start = next;
    if (block.type === 'list') {
      next = block.ordered ? start + block.items.length : 1;
    } else if (!nested) {
      next = 1;
    }
    return { block, start };
  });
}
