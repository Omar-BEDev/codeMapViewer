import { useMemo, useState } from 'react';
import type {
  DependencyEcosystem,
  DependencyEntry,
  DependencyUsage,
} from '../src/shared/protocol';

interface PackagesDrawerProps {
  open: boolean;
  loading: boolean;
  entries: DependencyEntry[];
  notice: string | null;
  usagesByName: Record<string, { loading: boolean; usages: DependencyUsage[]; notice?: string }>;
  onClose: () => void;
  onRefresh: () => void;
  onFindUsages: (name: string, ecosystem: DependencyEcosystem) => void;
  onOpenUsage: (usage: DependencyUsage) => void;
}

export function PackagesDrawer({
  open,
  loading,
  entries,
  notice,
  usagesByName,
  onClose,
  onRefresh,
  onFindUsages,
  onOpenUsage,
}: PackagesDrawerProps) {
  const [query, setQuery] = useState('');
  const [expandedPkg, setExpandedPkg] = useState<string | null>(null);

  const grouped = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = q
      ? entries.filter(
          (e) =>
            e.name.toLowerCase().includes(q) ||
            e.version.toLowerCase().includes(q) ||
            e.scope.toLowerCase().includes(q) ||
            e.manifestPath.toLowerCase().includes(q) ||
            e.ecosystem.toLowerCase().includes(q),
        )
      : entries;

    const byManifest = new Map<string, { ecosystem: DependencyEcosystem; items: DependencyEntry[] }>();
    for (const item of filtered) {
      const existing = byManifest.get(item.manifestPath);
      if (existing) {
        existing.items.push(item);
      } else {
        byManifest.set(item.manifestPath, {
          ecosystem: item.ecosystem,
          items: [item],
        });
      }
    }

    return Array.from(byManifest.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [entries, query]);

  if (!open) {
    return null;
  }

  const handleRowClick = (entry: DependencyEntry) => {
    const rowKey = `${entry.manifestPath}::${entry.name}`;
    if (expandedPkg === rowKey) {
      setExpandedPkg(null);
      return;
    }
    setExpandedPkg(rowKey);
    if (!usagesByName[entry.name]) {
      onFindUsages(entry.name, entry.ecosystem);
    }
  };

  return (
    <aside className="cm-drawer" aria-label="Packages and dependencies">
      <div className="cm-drawer-header">
        <div className="cm-drawer-title">Packages ({entries.length})</div>
        <div className="cm-drawer-header-actions">
          <button type="button" className="cm-btn cm-btn-sm" onClick={onRefresh} disabled={loading}>
            {loading ? 'Loading…' : 'Refresh'}
          </button>
          <button
            type="button"
            className="cm-btn cm-btn-sm"
            onClick={onClose}
            aria-label="Close packages drawer"
          >
            ✕
          </button>
        </div>
      </div>

      <div className="cm-drawer-search">
        <input
          type="search"
          className="cm-search-input"
          placeholder="Filter packages, version, scope…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      <div className="cm-drawer-body">
        {loading && entries.length === 0 ? (
          <div className="cm-drawer-empty">Scanning manifests…</div>
        ) : grouped.length === 0 ? (
          <div className="cm-drawer-empty">
            {query.trim()
              ? `No dependencies matching "${query.trim()}".`
              : notice ?? 'No dependencies found.'}
          </div>
        ) : (
          grouped.map(([manifestPath, group]) => (
            <section key={manifestPath} className="cm-manifest-group">
              <div className="cm-manifest-header">
                <span className={`cm-eco-badge eco-${group.ecosystem}`}>{group.ecosystem}</span>
                <span className="cm-manifest-path" title={manifestPath}>
                  {manifestPath}
                </span>
                <span className="cm-manifest-count">{group.items.length}</span>
              </div>

              <ul className="cm-dep-list">
                {group.items.map((dep) => {
                  const rowKey = `${dep.manifestPath}::${dep.name}`;
                  const isOpen = expandedPkg === rowKey;
                  const usageState = usagesByName[dep.name];
                  return (
                    <li key={`${rowKey}::${dep.scope}`} className="cm-dep-item">
                      <button
                        type="button"
                        className={`cm-dep-row ${isOpen ? 'is-open' : ''}`}
                        onClick={() => handleRowClick(dep)}
                      >
                        <span className="cm-dep-name" title={dep.name}>
                          {dep.name}
                        </span>
                        <span className={`cm-scope-badge scope-${dep.scope}`}>{dep.scope}</span>
                        <span className="cm-dep-version" title={dep.version}>
                          {dep.version}
                        </span>
                      </button>

                      {isOpen && usageState && (
                        <div className="cm-usage-box">
                          {usageState.loading ? (
                            <div className="cm-usage-meta">Searching usages…</div>
                          ) : usageState.usages.length === 0 ? (
                            <div className="cm-usage-meta">
                              {usageState.notice ?? 'No direct imports found.'}
                            </div>
                          ) : (
                            <ul className="cm-usage-list">
                              {usageState.usages.map((u, idx) => (
                                <li key={`${u.fileId}:${u.line}:${idx}`}>
                                  <button
                                    type="button"
                                    className="cm-usage-btn"
                                    onClick={() => onOpenUsage(u)}
                                    title={u.preview}
                                  >
                                    <span className="cm-usage-file">
                                      {u.relativePath}:{u.line + 1}
                                    </span>
                                    <span className="cm-usage-preview">{u.preview}</span>
                                  </button>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))
        )}
      </div>
    </aside>
  );
}
