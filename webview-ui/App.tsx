import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Background,
  Controls,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Edge,
  type NodeMouseHandler,
} from '@xyflow/react';
import type { HostMessage, TreeNodeItem, WebviewMessage } from '../src/shared/protocol';
import { layoutTreeLeftToRight } from './layout';
import { TreeNode, type CodeMapFlowNode } from './TreeNode';

interface VsCodeApi {
  postMessage(message: WebviewMessage): void;
}

declare function acquireVsCodeApi(): VsCodeApi;

const vscodeApi: VsCodeApi | null =
  typeof acquireVsCodeApi === 'function' ? acquireVsCodeApi() : null;

const nodeTypes = {
  codemap: TreeNode,
};

function CodeMapCanvas() {
  const reactFlow = useReactFlow();
  const [nodesById, setNodesById] = useState<Map<string, TreeNodeItem>>(() => new Map());
  const [childrenByParent, setChildrenByParent] = useState<Map<string, string[]>>(() => new Map());
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [loadingIds, setLoadingIds] = useState<Set<string>>(() => new Set());
  const [emptyNotice, setEmptyNotice] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const post = useCallback((msg: WebviewMessage) => {
    vscodeApi?.postMessage(msg);
  }, []);

  useEffect(() => {
    const onMessage = (event: MessageEvent<HostMessage>) => {
      const msg = event.data;
      if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string') {
        return;
      }

      switch (msg.type) {
        case 'init': {
          const map = new Map<string, TreeNodeItem>();
          for (const root of msg.roots) {
            map.set(root.id, root);
          }
          setNodesById(map);
          setChildrenByParent(new Map());
          setExpandedIds(new Set());
          setLoadingIds(new Set());
          setEmptyNotice(msg.roots.length === 0 ? msg.notice ?? 'No workspace folder is open.' : null);
          setStatusMessage(null);
          break;
        }
        case 'dirChildren': {
          setLoadingIds((prev) => {
            const next = new Set(prev);
            next.delete(msg.parentId);
            return next;
          });
          setNodesById((prev) => {
            const next = new Map(prev);
            const parent = next.get(msg.parentId);
            if (parent) {
              next.set(msg.parentId, { ...parent, notice: msg.notice });
            }
            for (const child of msg.children) {
              next.set(child.id, child);
            }
            return next;
          });
          setChildrenByParent((prev) => {
            const next = new Map(prev);
            next.set(
              msg.parentId,
              msg.children.map((c) => c.id),
            );
            return next;
          });
          setExpandedIds((prev) => new Set(prev).add(msg.parentId));
          setStatusMessage(msg.notice ?? null);
          break;
        }
        case 'error': {
          if (msg.nodeId) {
            setLoadingIds((prev) => {
              const next = new Set(prev);
              next.delete(msg.nodeId!);
              return next;
            });
          }
          setStatusMessage(msg.message);
          break;
        }
      }
    };

    window.addEventListener('message', onMessage);
    post({ type: 'ready' });
    return () => window.removeEventListener('message', onMessage);
  }, [post]);

  const { flowNodes, flowEdges } = useMemo(() => {
    const visibleItems: TreeNodeItem[] = [];
    const edges: Edge[] = [];
    const visited = new Set<string>();

    const walk = (item: TreeNodeItem) => {
      if (visited.has(item.id)) {
        return;
      }
      visited.add(item.id);
      visibleItems.push(item);

      if (!expandedIds.has(item.id)) {
        return;
      }
      const childIds = childrenByParent.get(item.id) ?? [];
      for (const childId of childIds) {
        const child = nodesById.get(childId);
        if (!child) {
          continue;
        }
        edges.push({
          id: `${item.id}->${child.id}`,
          source: item.id,
          target: child.id,
          type: 'smoothstep',
        });
        walk(child);
      }
    };

    for (const item of nodesById.values()) {
      if (item.parentId === null) {
        walk(item);
      }
    }

    const rawNodes: CodeMapFlowNode[] = visibleItems.map((item) => ({
      id: item.id,
      type: 'codemap',
      position: { x: 0, y: 0 },
      data: {
        item,
        expanded: expandedIds.has(item.id),
        loading: loadingIds.has(item.id),
        hasParent: item.parentId !== null,
      },
    }));

    const laidOut = layoutTreeLeftToRight(rawNodes, edges);
    return { flowNodes: laidOut.nodes, flowEdges: laidOut.edges };
  }, [nodesById, childrenByParent, expandedIds, loadingIds]);

  const onNodeClick: NodeMouseHandler<CodeMapFlowNode> = useCallback(
    (_event, node) => {
      const item = node.data.item;
      if (!item.expandable) {
        return;
      }
      if (expandedIds.has(item.id)) {
        setExpandedIds((prev) => {
          const next = new Set(prev);
          next.delete(item.id);
          return next;
        });
        return;
      }
      if (item.kind === 'dir') {
        if (childrenByParent.has(item.id)) {
          setExpandedIds((prev) => new Set(prev).add(item.id));
        } else {
          setLoadingIds((prev) => new Set(prev).add(item.id));
          post({ type: 'expandDir', id: item.id });
        }
      }
    },
    [expandedIds, childrenByParent, post],
  );

  const handleReset = useCallback(() => {
    setExpandedIds(new Set());
    requestAnimationFrame(() => {
      void reactFlow.fitView({ padding: 0.2, duration: 200 });
    });
  }, [reactFlow]);

  const handleFitView = useCallback(() => {
    void reactFlow.fitView({ padding: 0.2, duration: 200 });
  }, [reactFlow]);

  return (
    <div className="cm-app">
      <header className="cm-toolbar">
        <div className="cm-toolbar-title">CodeMap Viewer</div>
        <div className="cm-toolbar-actions">
          <button type="button" className="cm-btn" onClick={handleFitView}>
            Fit View
          </button>
          <button type="button" className="cm-btn" onClick={handleReset}>
            Reset Canvas
          </button>
        </div>
      </header>

      <main className="cm-canvas-wrap">
        {emptyNotice ? (
          <div className="cm-empty-state">
            <h2>No workspace open</h2>
            <p>{emptyNotice}</p>
          </div>
        ) : (
          <ReactFlow
            nodes={flowNodes}
            edges={flowEdges}
            nodeTypes={nodeTypes}
            onNodeClick={onNodeClick}
            fitView
            fitViewOptions={{ padding: 0.25 }}
            minZoom={0.2}
            maxZoom={2}
            nodesDraggable={false}
            nodesConnectable={false}
            proOptions={{ hideAttribution: true }}
          >
            <Background gap={24} size={1} />
            <Controls showInteractive={false} />
          </ReactFlow>
        )}

        {statusMessage && (
          <div className="cm-status-banner" role="status">
            {statusMessage}
          </div>
        )}
      </main>
    </div>
  );
}

export function App() {
  return (
    <ReactFlowProvider>
      <CodeMapCanvas />
    </ReactFlowProvider>
  );
}
