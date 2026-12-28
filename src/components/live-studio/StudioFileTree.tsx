import type { FileChangeAttribution } from '../../types';
import { FolderTypeIcon, FileTypeIcon, ExplorerStatusBadge } from '../file-explorer/fileVisuals';
import type { TreeNode } from './codeUtils';
import type { OpenEditorTab } from './studioTypes';
import { ChevronDown, ChevronRight, Edit3, Trash2 } from 'lucide-react';
import type { Dispatch, SetStateAction } from 'react';

interface StudioFileTreeProps {
  nodes: TreeNode[];
  depth?: number;
  expandedDirs: Record<string, boolean>;
  fileFilter: string;
  setExpandedDirs: Dispatch<SetStateAction<Record<string, boolean>>>;
  handleRenamePath: (oldPath: string) => Promise<void>;
  handleDeletePath: (targetPath: string) => Promise<void>;
  activeTabPath: string;
  attributionByPath: Map<string, FileChangeAttribution>;
  openTabs: OpenEditorTab[];
  diagnosticCountByPath: Map<string, { errors: number; warnings: number; }>;
  openFileInEditor: (relPath: string, expectedProjectPath?: string | undefined) => Promise<void>;
}

export function StudioFileTree({
  nodes, depth = 0, expandedDirs, fileFilter,
  setExpandedDirs, handleRenamePath,
  handleDeletePath, activeTabPath, attributionByPath, openTabs,
  diagnosticCountByPath, openFileInEditor,
}: StudioFileTreeProps) {
  return (
    <>
      {nodes.map((node) => {
        if (node.isDir) {
          const expanded =
            expandedDirs[node.path] !== undefined
              ? expandedDirs[node.path]
              : depth < 2 || Boolean(fileFilter.trim());
          return (
            <div key={node.path}>
              <div
                className="group flex items-center justify-between rounded-md border border-transparent px-1.5 py-1 text-[12px] text-slate-300 transition-colors hover:border-sky-400/20 hover:bg-slate-800/55 hover:text-slate-100"
                style={{ paddingLeft: `${depth * 12 + 6}px` }}
              >
                <button
                  type="button"
                  onClick={() =>
                    setExpandedDirs((prev) => ({
                      ...prev,
                      [node.path]: !expanded,
                    }))
                  }
                  className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                >
                  {expanded ? (
                    <ChevronDown size={12} className="shrink-0 text-slate-500 transition-colors group-hover:text-sky-300" />
                  ) : (
                    <ChevronRight size={12} className="shrink-0 text-slate-500 transition-colors group-hover:text-sky-300" />
                  )}
                  <FolderTypeIcon name={node.name} path={node.path} expanded={expanded} size={14} />
                  <span className="truncate font-medium">{node.name}</span>
                </button>
                <div className="hidden items-center gap-0.5 group-hover:flex">
                  <button
                    type="button"
                    title="Renombrar carpeta"
                    onClick={() => handleRenamePath(node.path)}
                    className="rounded p-0.5 text-slate-400 hover:text-sky-300"
                  >
                    <Edit3 size={11} />
                  </button>
                  <button
                    type="button"
                    title="Eliminar carpeta"
                    onClick={() => handleDeletePath(node.path)}
                    className="rounded p-0.5 text-slate-400 hover:text-rose-400"
                  >
                    <Trash2 size={11} />
                  </button>
                </div>
              </div>
              {expanded && (
            <StudioFileTree nodes={node.children} depth={depth + 1} expandedDirs={expandedDirs} fileFilter={fileFilter} setExpandedDirs={setExpandedDirs} handleRenamePath={handleRenamePath} handleDeletePath={handleDeletePath} activeTabPath={activeTabPath} attributionByPath={attributionByPath} openTabs={openTabs} diagnosticCountByPath={diagnosticCountByPath} openFileInEditor={openFileInEditor} />
          )}
            </div>
          );
        }
      
        const active = activeTabPath === node.path;
        const att = attributionByPath.get(node.path);
        const tabDirty = openTabs.some(
          (t) => t.path === node.path && t.content !== t.savedContent
        );
        const normPath = node.path.replace(/\\/g, '/').replace(/^\/+/, '');
        const diagCounts = diagnosticCountByPath.get(normPath);
      
        return (
          <div
            key={node.path}
            className={`group flex items-center justify-between rounded-md px-1.5 py-1 text-[12px] transition-all ${
              active
                ? 'border border-sky-400/35 bg-sky-500/12 text-slate-100 shadow-[inset_2px_0_0_rgba(56,189,248,0.85),0_0_12px_rgba(56,189,248,0.08)]'
                : 'border border-transparent text-slate-300 hover:border-sky-400/18 hover:bg-slate-800/50 hover:text-slate-100'
            }`}
            style={{ paddingLeft: `${depth * 12 + 14}px` }}
          >
            <button
              type="button"
              onClick={() => openFileInEditor(node.path)}
              className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
            >
              <FileTypeIcon path={node.path} size={14} />
              <span className="truncate font-mono text-[11.5px]">{node.name}</span>
            </button>
      
            <div className="flex shrink-0 items-center gap-1">
              <ExplorerStatusBadge
                status={att?.status}
                dirty={tabDirty}
                errorCount={diagCounts?.errors || 0}
                warningCount={diagCounts?.warnings || 0}
                agentTitle={att ? `${att.agentName}: ${att.summary || att.status}` : undefined}
              />
              <div className="hidden items-center gap-0.5 group-hover:flex">
                <button
                  type="button"
                  title="Renombrar archivo"
                  onClick={() => handleRenamePath(node.path)}
                  className="rounded p-0.5 text-slate-400 hover:text-sky-300"
                >
                  <Edit3 size={11} />
                </button>
                <button
                  type="button"
                  title="Eliminar archivo"
                  onClick={() => handleDeletePath(node.path)}
                  className="rounded p-0.5 text-slate-400 hover:text-rose-400"
                >
                  <Trash2 size={11} />
                </button>
              </div>
            </div>
          </div>
        );
      })}
    </>
  );
}
