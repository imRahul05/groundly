import type { Parent, Root, Table } from 'mdast';
import { CHART_FENCE_LANGUAGE } from '@groundly/shared';

/** Table attribute that carries the model's chart hint. */
export const CHART_HINT_ATTRIBUTE = 'data-chart-hint';

/**
 * Moves each ```chart hint onto the table above it and removes the fence, so a
 * hint never shows as code, even half-written while an answer streams.
 */
export function remarkChartHints() {
  return (tree: Root): void => {
    let lastTable: Table | null = null;

    const visit = (parent: Parent): void => {
      parent.children = parent.children.filter((child, index) => {
        if (child.type === 'table') {
          lastTable = child;
          return true;
        }
        if (child.type === 'code') {
          const language = child.lang ?? '';
          const isUnfinishedFence =
            parent === tree &&
            index === parent.children.length - 1 &&
            child.value === '' &&
            CHART_FENCE_LANGUAGE.startsWith(language);
          if (language !== CHART_FENCE_LANGUAGE) {
            return !isUnfinishedFence;
          }
          if (lastTable) {
            lastTable.data = {
              ...lastTable.data,
              hProperties: { [CHART_HINT_ATTRIBUTE]: child.value },
            };
            lastTable = null;
          }
          return false;
        }
        if ('children' in child) {
          visit(child);
        }
        return true;
      });
    };
    visit(tree);
  };
}
