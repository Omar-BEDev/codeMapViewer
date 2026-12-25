import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  Controls,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Edge,
  type NodeMouseHandler,
} from '@xyflow/react';
import type {
  CallDirection,
  DependencyEcosystem,
  DependencyEntry,
  DependencyUsage,
  HostMessage,
  TreeNodeItem,
  WebviewMessage,
} from '../src/shared/protocol';
import { layoutTreeLeftToRight } from './layout';
import { PackagesDrawer } from './PackagesDrawer';
import { getKindBadge, TreeNode, type CodeMapFlowNode } from './TreeNode';

interface VsCodeApi {
  postMessage(message: WebviewMessage): void;
}

declare function acquireVsCodeApi(): VsCodeApi;

const vscodeApi: VsCodeApi | null =
  typeof acquireVsCodeApi === 'function' ? acquireVsCodeApi() : null;

const nodeTypes = {
  codemap: TreeNode,
};

interface ViewportAnchor {
  nodeId: string;
  oldX: number;
  oldY: number;
  viewportX: number;
  viewportY: number;
  zoom: number;
  expectExpanded: boolean;
}

interface HoverState {
  item: TreeNodeItem;
  x: number;
  y: number;
}

const TOOLTIP_WIDTH = 340;
const TOOLTIP_EST_HEIGHT = 200;
const TOOLTIP_OFFSET = 14;

function NodeTooltip({ hover }: { hover: HoverState }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: TOOLTIP_WIDTH, height: TOOLTIP_EST_HEIGHT });

  useLayoutEffect(() => {
    if (ref.current) {
      const rect = ref.current.getBoundingClientRect();
      setSize({ width: rect.width || TOOLTIP_WIDTH, height: rect.height || TOOLTIP_EST_HEIGHT });
    }
  }, [hover.item]);

  const vw = window.innerWidth;
  const vh = window.innerHeight;

  const flipY = hover.y + TOOLTIP_OFFSET + size.height > vh - 8;
  const top = flipY
    ? Math.max(8, hover.y - TOOLTIP_OFFSET - size.height)
    : hover.y + TOOLTIP_OFFSET;

  const flipX = hover.x + TOOLTIP_OFFSET + size.width > vw - 8;
  const left = flipX
    ? Math.max(8, hover.x - TOOLTIP_OFFSET - size.width)
    : hover.x + TOOLTIP_OFFSET;

  const { item } = hover;
  const badge = getKindBadge(item.kind);
  const isJumpable = Boolean(item.fileId);

  return (
    <div
      ref={ref}
      role="tooltip"
      className="cm-tooltip"
      style={{ top, left }}
    >
      <div className="cm-tooltip-header">
        <span className={`cm-badge ${badge.className}`}>{badge.label}</span>
        <span className="cm-tooltip-title">{item.name}</span>
      </div>

      {item.detail && <div className="cm-tooltip-detail">{item.detail}</div>}

      <div className="cm-tooltip-meta">
        <span>{item.relativePath || item.name}</span>
        {item.line !== undefined && <span>Line {item.line + 1}</span>}
      </div>

      {item.docComment && <pre className="cm-tooltip-doc">{item.docComment}</pre>}

      {item.notice && <div className="cm-tooltip-notice">{item.notice}</div>}

      {item.isExternal && item.packageName && (
        <div className="cm-tooltip-meta">External package: {item.packageName}</div>
      )}

      {isJumpable && (
        <div className="cm-tooltip-hint">Double-click to open side-by-side</div>
      )}
    </div>
  );
}

function isCallableKind(kind: TreeNodeItem['kind']): boolean {
  return kind === 'function' || kind === 'method' || kind === 'constructor';
}

function CodeMapCanvas() {
  const reactFlow = useReactFlow();
  const [nodesById, setNodesById] = useState<Map<string, TreeNodeItem>>(() => new Map());
  const [childrenByParent, setChildrenByParent] = useState<Map<string, string[]>>(() => new Map());
  const [callChildrenByKey, setCallChildrenByKey] = useState<Map<string, string[]>>(() => new Map());
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [loadingIds, setLoadingIds] = useState<Set<string>>(() => new Set());
  const [direction, setDirection] = useState<CallDirection>('outgoing');
  const [emptyNotice, setEmptyNotice] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [hover, setHover] = useState<HoverState | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [depsLoaded, setDepsLoaded] = useState(false);
  const [depsLoading, setDepsLoading] = useState(false);
  const [depEntries, setDepEntries] = useState<DependencyEntry[]>([]);
  const [depNotice, setDepNotice] = useState<string | null>(null);
  const [usagesByName, setUsagesByName] = useState<
    Record<string, { loading: boolean; usages: DependencyUsage[]; notice?: string }>
  >({});

  const anchorRef = useRef<ViewportAnchor | null>(null);
  const directionRef = useRef<CallDirection>(direction);
  directionRef.current = direction;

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
          setCallChildrenByKey(new Map());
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
        case 'fileSymbols': {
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
            const grouped = new Map<string, string[]>();
            grouped.set(msg.parentId, []);
            for (const child of msg.children) {
              const p = child.parentId ?? msg.parentId;
              const list = grouped.get(p) ?? [];
              list.push(child.id);
              grouped.set(p, list);
            }
            for (const [parentKey, ids] of grouped.entries()) {
              next.set(parentKey, ids);
            }
            return next;
          });
          setExpandedIds((prev) => new Set(prev).add(msg.parentId));
          setStatusMessage(msg.notice ?? null);
          break;
        }
        case 'callChildren': {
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
          const key = `${msg.parentId}::${msg.direction}`;
          setCallChildrenByKey((prev) => {
            const next = new Map(prev);
            next.set(
              key,
              msg.children.map((c) => c.id),
            );
            return next;
          });
          if (msg.direction === directionRef.current) {
            setExpandedIds((prev) => new Set(prev).add(msg.parentId));
          }
          setStatusMessage(msg.notice ?? null);
          break;
        }
        case 'dependencies': {
          setDepsLoading(false);
          setDepsLoaded(true);
          setDepEntries(msg.entries);
          setDepNotice(msg.notice ?? null);
          break;
        }
        case 'dependencyUsages': {
          setUsagesByName((prev) => ({
            ...prev,
            [msg.name]: {
              loading: false,
              usages: msg.usages,
              notice: msg.notice,
            },
          }));
          break;
        }
        case 'error': {
          if (msg.nodeId) {
            setLoadingIds((prev) => {
              const next = new Set(prev);
              next.delete(msg.nodeId!);
              return next;
            });
            if (anchorRef.current?.nodeId === msg.nodeId) {
              anchorRef.current = null;
            }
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
      const childIds = isCallableKind(item.kind)
        ? callChildrenByKey.get(`${item.id}::${direction}`) ?? childrenByParent.get(item.id) ?? []
        : childrenByParent.get(item.id) ?? [];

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
          label: child.edgeLabel,
          labelStyle: child.edgeLabel
            ? { fontSize: 10, fill: 'var(--cm-fg)', fontWeight: 500 }
            : undefined,
          labelBgStyle: child.edgeLabel
            ? { fill: 'var(--cm-surface)', fillOpacity: 0.92 }
            : undefined,
          labelBgPadding: child.edgeLabel ? [4, 2] : undefined,
          labelBgBorderRadius: 3,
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
  }, [nodesById, childrenByParent, callChildrenByKey, direction, expandedIds, loadingIds]);

  // Anchor the clicked node at its previous screen position after layout shifts on expand/collapse.
  useLayoutEffect(() => {
    const anchor = anchorRef.current;
    if (!anchor) {
      return;
    }
    const isNowExpanded = expandedIds.has(anchor.nodeId);
    if (isNowExpanded !== anchor.expectExpanded) {
      return;
    }
    const targetNode = flowNodes.find((n) => n.id === anchor.nodeId);
    anchorRef.current = null;
    if (!targetNode) {
      return;
    }
    const dx = targetNode.position.x - anchor.oldX;
    const dy = targetNode.position.y - anchor.oldY;
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) {
      return;
    }
    void reactFlow.setViewport(
      {
        x: anchor.viewportX - dx * anchor.zoom,
        y: anchor.viewportY - dy * anchor.zoom,
        zoom: anchor.zoom,
      },
      { duration: 0 },
    );
  }, [flowNodes, expandedIds, reactFlow]);

  const onNodeClick: NodeMouseHandler<CodeMapFlowNode> = useCallback(
    (event, node) => {
      // Ignore double-clicks so opening a file/symbol doesn't collapse its node.
      if (event.detail >= 2) {
        return;
      }

      const item = node.data.item;
      if (!item.expandable) {
        return;
      }

      const viewport = reactFlow.getViewport();
      const willExpand = !expandedIds.has(item.id);
      anchorRef.current = {
        nodeId: item.id,
        oldX: node.position.x,
        oldY: node.position.y,
        viewportX: viewport.x,
        viewportY: viewport.y,
        zoom: viewport.zoom,
        expectExpanded: willExpand,
      };

      if (!willExpand) {
        setExpandedIds((prev) => {
          const next = new Set(prev);
          next.delete(item.id);
          return next;
        });
        return;
      }

      if (isCallableKind(item.kind)) {
        const cacheKey = `${item.id}::${direction}`;
        if (callChildrenByKey.has(cacheKey)) {
          setExpandedIds((prev) => new Set(prev).add(item.id));
          return;
        }
        if (item.fileId && item.line !== undefined && item.character !== undefined) {
          // Walk parentId chain to collect canonical keys for cycle detection.
          const ancestorKeys: string[] = [];
          let cur: TreeNodeItem | undefined = item;
          const seen = new Set<string>();
          while (cur && !seen.has(cur.id)) {
            seen.add(cur.id);
            if (cur.canonicalKey) {
              ancestorKeys.push(cur.canonicalKey);
            }
            cur = cur.parentId ? nodesById.get(cur.parentId) : undefined;
          }

          setLoadingIds((prev) => new Set(prev).add(item.id));
          post({
            type: 'expandCall',
            id: item.id,
            fileId: item.fileId,
            line: item.line,
            character: item.character,
            direction,
            ancestorKeys,
          });
        }
        return;
      }

      if (childrenByParent.has(item.id)) {
        setExpandedIds((prev) => new Set(prev).add(item.id));
        return;
      }

      if (item.kind === 'dir') {
        setLoadingIds((prev) => new Set(prev).add(item.id));
        post({ type: 'expandDir', id: item.id });
      } else if (item.kind === 'file') {
        setLoadingIds((prev) => new Set(prev).add(item.id));
        post({ type: 'expandFile', id: item.id });
      }
    },
    [expandedIds, childrenByParent, callChildrenByKey, direction, nodesById, post, reactFlow],
  );

  const onNodeDoubleClick: NodeMouseHandler<CodeMapFlowNode> = useCallback(
    (_event, node) => {
      const item = node.data.item;
      if (!item.fileId) {
        return;
      }
      post({
        type: 'openTarget',
        fileId: item.fileId,
        line: item.line,
        character: item.character,
      });
    },
    [post],
  );

  const onNodeMouseEnter: NodeMouseHandler<CodeMapFlowNode> = useCallback((event, node) => {
    setHover({ item: node.data.item, x: event.clientX, y: event.clientY });
  }, []);

  const onNodeMouseMove: NodeMouseHandler<CodeMapFlowNode> = useCallback((event, node) => {
    setHover((prev) =>
      prev && prev.item.id === node.data.item.id
        ? { item: node.data.item, x: event.clientX, y: event.clientY }
        : { item: node.data.item, x: event.clientX, y: event.clientY },
    );
  }, []);

  const onNodeMouseLeave: NodeMouseHandler<CodeMapFlowNode> = useCallback(() => {
    setHover(null);
  }, []);

  const handleDirectionChange = useCallback((nextDir: CallDirection) => {
    setDirection((prev) => {
      if (prev === nextDir) {
        return prev;
      }
      // Collapse expanded call branches cleanly so stale direction edges don't linger.
      setExpandedIds((curExpanded) => {
        const next = new Set<string>();
        for (const id of curExpanded) {
          const item = nodesById.get(id);
          if (item && !isCallableKind(item.kind)) {
            next.add(id);
          }
        }
        return next;
      });
      setStatusMessage(`Call hierarchy direction: ${nextDir === 'outgoing' ? 'Outgoing' : 'Incoming'}`);
      return nextDir;
    });
  }, [nodesById]);

  const handleReset = useCallback(() => {
    setExpandedIds(new Set());
    setCallChildrenByKey(new Map());
    setHover(null);
    anchorRef.current = null;
    requestAnimationFrame(() => {
      void reactFlow.fitView({ padding: 0.2, duration: 200 });
    });
  }, [reactFlow]);

  const handleFitView = useCallback(() => {
    void reactFlow.fitView({ padding: 0.2, duration: 200 });
  }, [reactFlow]);

  const handleToggleDrawer = useCallback(() => {
    setDrawerOpen((prev) => {
      const next = !prev;
      if (next && !depsLoaded && !depsLoading) {
        setDepsLoading(true);
        post({ type: 'loadDependencies' });
      }
      return next;
    });
  }, [depsLoaded, depsLoading, post]);

  const handleRefreshDeps = useCallback(() => {
    setDepsLoading(true);
    setUsagesByName({});
    post({ type: 'loadDependencies' });
  }, [post]);

  const handleFindUsages = useCallback(
    (name: string, ecosystem: DependencyEcosystem) => {
      setUsagesByName((prev) => ({
        ...prev,
        [name]: { loading: true, usages: [] },
      }));
      post({ type: 'findDependencyUsages', name, ecosystem });
    },
    [post],
  );

  const handleOpenUsage = useCallback(
    (usage: DependencyUsage) => {
      post({
        type: 'openTarget',
        fileId: usage.fileId,
        line: usage.line,
        character: 0,
      });
    },
    [post],
  );

  return (
    <div className="cm-app">
      <header className="cm-toolbar">
        <div className="cm-toolbar-title">CodeMap Viewer</div>
        <div className="cm-toolbar-actions">
          <div className="cm-segmented" role="group" aria-label="Call hierarchy direction">
            <button
              type="button"
              className={`cm-seg-btn ${direction === 'outgoing' ? 'is-active' : ''}`}
              aria-pressed={direction === 'outgoing'}
              onClick={() => handleDirectionChange('outgoing')}
            >
              Outgoing
            </button>
            <button
              type="button"
              className={`cm-seg-btn ${direction === 'incoming' ? 'is-active' : ''}`}
              aria-pressed={direction === 'incoming'}
              onClick={() => handleDirectionChange('incoming')}
            >
              Incoming
            </button>
          </div>
          <button
            type="button"
            className={`cm-btn ${drawerOpen ? 'is-active' : ''}`}
            aria-pressed={drawerOpen}
            onClick={handleToggleDrawer}
          >
            Packages{depsLoaded ? ` (${depEntries.length})` : ''}
          </button>
          <button type="button" className="cm-btn" onClick={handleFitView}>
            Fit View
          </button>
          <button type="button" className="cm-btn" onClick={handleReset}>
            Reset Canvas
          </button>
        </div>
      </header>

      <div className="cm-workspace">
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
              onNodeDoubleClick={onNodeDoubleClick}
              onNodeMouseEnter={onNodeMouseEnter}
              onNodeMouseMove={onNodeMouseMove}
              onNodeMouseLeave={onNodeMouseLeave}
              onPaneClick={() => setHover(null)}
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

          {hover && <NodeTooltip hover={hover} />}

          {statusMessage && (
            <div className="cm-status-banner" role="status">
              {statusMessage}
            </div>
          )}
        </main>

        <PackagesDrawer
          open={drawerOpen}
          loading={depsLoading}
          entries={depEntries}
          notice={depNotice}
          usagesByName={usagesByName}
          onClose={() => setDrawerOpen(false)}
          onRefresh={handleRefreshDeps}
          onFindUsages={handleFindUsages}
          onOpenUsage={handleOpenUsage}
        />
      </div>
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
