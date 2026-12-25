import dagre from '@dagrejs/dagre';
import type { Edge, Node } from '@xyflow/react';

export const NODE_WIDTH = 220;
export const NODE_HEIGHT = 42;

export function layoutTreeLeftToRight<N extends Node>(
  nodes: N[],
  edges: Edge[],
): { nodes: N[]; edges: Edge[] } {
  if (nodes.length === 0) {
    return { nodes: [], edges: [] };
  }

  const graph = new dagre.graphlib.Graph();
  graph.setDefaultEdgeLabel(() => ({}));
  graph.setGraph({
    rankdir: 'LR',
    nodesep: 20,
    ranksep: 88,
    marginx: 24,
    marginy: 24,
  });

  // Track original insertion order so sibling nodes remain top-to-bottom in natural order.
  const orderIndex = new Map<string, number>();
  nodes.forEach((node, idx) => {
    orderIndex.set(node.id, idx);
    graph.setNode(node.id, { width: NODE_WIDTH, height: NODE_HEIGHT });
  });

  for (const edge of edges) {
    graph.setEdge(edge.source, edge.target);
  }

  dagre.layout(graph);

  const positioned = nodes.map((node) => {
    const pos = graph.node(node.id);
    return {
      ...node,
      position: {
        x: pos ? pos.x - NODE_WIDTH / 2 : 0,
        y: pos ? pos.y - NODE_HEIGHT / 2 : 0,
      },
    };
  });

  // Enforce natural sibling order within each rank column (x bucket).
  const byParent = new Map<string, string[]>();
  for (const edge of edges) {
    const list = byParent.get(edge.source) ?? [];
    list.push(edge.target);
    byParent.set(edge.source, list);
  }

  const posMap = new Map<string, N>();
  for (const n of positioned) {
    posMap.set(n.id, n);
  }

  for (const children of byParent.values()) {
    if (children.length < 2) {
      continue;
    }
    const childNodes = children
      .map((id) => posMap.get(id))
      .filter((n): n is N => n !== undefined);
    if (childNodes.length < 2) {
      continue;
    }
    // Check if they share the same rank (x coordinate).
    const firstX = childNodes[0].position.x;
    if (!childNodes.every((n) => Math.abs(n.position.x - firstX) < 1)) {
      continue;
    }
    const sortedYs = childNodes.map((n) => n.position.y).sort((a, b) => a - b);
    const orderedBySource = [...childNodes].sort(
      (a, b) => (orderIndex.get(a.id) ?? 0) - (orderIndex.get(b.id) ?? 0),
    );
    orderedBySource.forEach((node, i) => {
      node.position = { x: node.position.x, y: sortedYs[i] };
    });
  }

  return { nodes: positioned, edges };
}
