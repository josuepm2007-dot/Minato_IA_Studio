import { FolderTypeIcon, FileTypeIcon } from '../file-explorer/fileVisuals';
import type { TreeNode } from './projectHelpers';
import { ChevronRight, ChevronDown } from 'lucide-react';

interface WorkspaceFileTreeProps {
  nodes: TreeNode[];
  depth?: number;
  filter: string;
  collapsedDirs: Set<string>;
  toggleDir: (dirPath: string) => void;
  currentFile: string | null;
  handleOpenFile: (relPath: string) => Promise<void>;
}

export function WorkspaceFileTree({
  nodes, depth = 0, filter, collapsedDirs,
  toggleDir, currentFile,
  handleOpenFile,
}: WorkspaceFileTreeProps) {
  return (
    <>
      {nodes.map((node) => {
        if (!node.isFile) {
          const isCollapsed = !filter.trim() && collapsedDirs.has(node.path);
          return (
            <div key={node.path}>
              <button
                type="button"
                onClick={() => toggleDir(node.path)}
                style={{ paddingLeft: `${10 + depth * 14}px` }}
                className="group flex w-full items-center gap-1.5 rounded-md border border-transparent py-1.5 pr-2 text-left text-[12.5px] text-slate-300 transition-colors hover:border-sky-400/20 hover:bg-slate-800/50 hover:text-slate-100"
              >
                {isCollapsed ? (
                  <ChevronRight size={13} className="shrink-0 text-slate-500 transition-colors group-hover:text-sky-300" />
                ) : (
                  <ChevronDown size={13} className="shrink-0 text-slate-500 transition-colors group-hover:text-sky-300" />
                )}
                <FolderTypeIcon name={node.name} path={node.path} expanded={!isCollapsed} size={14} />
                <span className="truncate font-medium">{node.name}</span>
              </button>
              {!isCollapsed && (
            <WorkspaceFileTree nodes={node.children} depth={depth + 1} filter={filter} collapsedDirs={collapsedDirs} toggleDir={toggleDir} currentFile={currentFile} handleOpenFile={handleOpenFile} />
          )}
            </div>
          );
        }
        const selected = currentFile === node.path;
        return (
          <button
            key={node.path}
            type="button"
            onClick={() => handleOpenFile(node.path)}
            style={{ paddingLeft: `${26 + depth * 14}px` }}
            className={`flex w-full items-center gap-1.5 rounded-md border py-1.5 pr-2 text-left text-[12.5px] transition-all ${
              selected
                ? 'border-sky-400/35 bg-sky-500/12 font-medium text-slate-100 shadow-[inset_2px_0_0_rgba(56,189,248,0.85),0_0_12px_rgba(56,189,248,0.08)]'
                : 'border-transparent text-slate-300 hover:border-sky-400/18 hover:bg-slate-800/50 hover:text-slate-100'
            }`}
          >
            <FileTypeIcon path={node.path} size={14} />
            <span className="truncate font-mono text-[12px]">{node.name}</span>
          </button>
        );
      })}
    </>
  );
}
