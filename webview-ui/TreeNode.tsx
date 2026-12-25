import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import type { TreeNodeItem } from '../src/shared/protocol';

export interface CodeMapNodeData extends Record<string, unknown> {
  item: TreeNodeItem;
  expanded: boolean;
  loading: boolean;
  hasParent: boolean;
}

export type CodeMapFlowNode = Node<CodeMapNodeData, 'codemap'>;

export function getKindBadge(kind: TreeNodeItem['kind']): { label: string; className: string } {
  switch (kind) {
    case 'dir':
      return { label: 'dir', className: 'badge-dir' };
    case 'file':
      return { label: 'file', className: 'badge-file' };
    case 'function':
      return { label: 'fn', className: 'badge-function' };
    case 'method':
      return { label: 'm', className: 'badge-method' };
    case 'constructor':
      return { label: 'new', className: 'badge-constructor' };
    case 'class':
      return { label: 'C', className: 'badge-class' };
    case 'struct':
      return { label: 'S', className: 'badge-struct' };
    case 'interface':
      return { label: 'I', className: 'badge-interface' };
    case 'enum':
      return { label: 'E', className: 'badge-enum' };
    case 'type':
      return { label: 'T', className: 'badge-type' };
    case 'external':
      return { label: 'pkg', className: 'badge-external' };
    case 'circular':
      return { label: '↻', className: 'badge-circular' };
  }
}

export function TreeNode({ data }: NodeProps<CodeMapFlowNode>) {
  const { item, expanded, loading, hasParent } = data;
  const badge = getKindBadge(item.kind);
  const canExpand = item.expandable;

  const classes = [
    'cm-node',
    `cm-kind-${item.kind}`,
    expanded ? 'is-expanded' : '',
    loading ? 'is-loading' : '',
    item.isExternal ? 'is-external' : '',
    item.isCircular ? 'is-circular' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={classes}>
      {hasParent && (
        <Handle type="target" position={Position.Left} className="cm-handle" isConnectable={false} />
      )}
      <span className={`cm-badge ${badge.className}`}>{badge.label}</span>
      <span className="cm-label" title={item.name}>
        {item.isExternal && item.packageName
          ? `📦 ${item.packageName} · ${item.name}`
          : item.isCircular
            ? `↻ ${item.name}`
            : item.name}
      </span>
      {canExpand && (
        <span className="cm-chevron" aria-hidden="true">
          {loading ? '…' : expanded ? '▾' : '▸'}
        </span>
      )}
      {canExpand && (
        <Handle type="source" position={Position.Right} className="cm-handle" isConnectable={false} />
      )}
    </div>
  );
}
