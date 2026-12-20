"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { VaultFolderItem } from "@/lib/api";

interface VaultFolderPickerProps {
  folders: VaultFolderItem[];
  value: string;
  onChange: (folderId: string) => void;
  emptyLabel?: string;
}

interface TreeNode {
  folder: VaultFolderItem;
  children: TreeNode[];
}

export function VaultFolderPicker({
  folders,
  value,
  onChange,
  emptyLabel = "No archivar automáticamente",
}: VaultFolderPickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  const byId = useMemo(() => {
    const map = new Map<string, VaultFolderItem>();
    for (const f of folders) map.set(f.id, f);
    return map;
  }, [folders]);

  const roots = useMemo(() => {
    const childrenMap = new Map<string | null, VaultFolderItem[]>();
    for (const f of folders) {
      const pid = f.parent_id && byId.has(f.parent_id) ? f.parent_id : null;
      const list = childrenMap.get(pid) || [];
      list.push(f);
      childrenMap.set(pid, list);
    }
    for (const list of childrenMap.values()) {
      list.sort((a, b) => a.name.localeCompare(b.name, "es"));
    }
    const build = (pid: string | null): TreeNode[] =>
      (childrenMap.get(pid) || []).map((folder) => ({
        folder,
        children: build(folder.id),
      }));
    return build(null);
  }, [folders, byId]);

  // Auto-expandir ancestros cuando hay una carpeta seleccionada
  useEffect(() => {
    if (!value) return;
    const toExpand: Record<string, boolean> = {};
    let curr = byId.get(value);
    while (curr?.parent_id && byId.has(curr.parent_id)) {
      toExpand[curr.parent_id] = true;
      curr = byId.get(curr.parent_id);
    }
    if (Object.keys(toExpand).length > 0) {
      setExpanded((prev) => ({ ...prev, ...toExpand }));
    }
  }, [value, byId]);

  const selectedFolder = value ? byId.get(value) : undefined;
  const cleanQuery = query.trim().toLowerCase();

  const searchResults = useMemo(() => {
    if (!cleanQuery) return [];
    return folders
      .filter(
        (f) =>
          f.name.toLowerCase().includes(cleanQuery) ||
          f.full_path.toLowerCase().includes(cleanQuery)
      )
      .slice(0, 60);
  }, [folders, cleanQuery]);

  const toggleExpand = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setExpanded((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const renderNode = (node: TreeNode, depth: number) => {
    const { folder, children } = node;
    const hasChildren = children.length > 0;
    const isExpanded = !!expanded[folder.id];
    const isSelected = value === folder.id;

    return (
      <div key={folder.id}>
        <div
          onClick={() => {
            onChange(folder.id);
            setOpen(false);
          }}
          style={{ paddingLeft: `${8 + depth * 16}px` }}
          className={`flex cursor-pointer items-center gap-1.5 rounded-[6px] py-1.5 pr-2 text-xs transition ${
            isSelected
              ? "bg-[#E0F2FE] font-semibold text-[#0284C7]"
              : "text-[#0F172A] hover:bg-[#F8FAFC]"
          }`}
        >
          {hasChildren ? (
            <button
              type="button"
              onClick={(e) => toggleExpand(folder.id, e)}
              className="flex h-4 w-4 shrink-0 items-center justify-center rounded text-[10px] text-[#64748B] hover:bg-[#E2E8F0]"
              aria-label={isExpanded ? "Plegar carpeta" : "Expandir carpeta"}
            >
              {isExpanded ? "▾" : "▸"}
            </button>
          ) : (
            <span className="inline-block w-4 shrink-0" />
          )}
          <span className="shrink-0 text-[11px] opacity-75">📁</span>
          <span className="truncate">{folder.name}</span>
        </div>
        {hasChildren && isExpanded && (
          <div>{children.map((child) => renderNode(child, depth + 1))}</div>
        )}
      </div>
    );
  };

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="mt-1 flex w-full items-center justify-between gap-2 rounded-[8px] border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-left text-xs text-[#0F172A] hover:border-[#94A3B8]"
      >
        <span className="truncate">
          {selectedFolder ? `📁 ${selectedFolder.full_path}` : emptyLabel}
        </span>
        <span className="shrink-0 text-[10px] text-[#64748B]">{open ? "▲" : "▼"}</span>
      </button>

      {open && (
        <div className="absolute left-0 right-0 z-30 mt-1 rounded-[10px] border border-[#CBD5E1] bg-white p-2 shadow-lg">
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar carpeta o ruta (ej. Norte, 238, RH)..."
            className="w-full rounded-[8px] border border-[#CBD5E1] bg-[#F8FAFC] px-2.5 py-1.5 text-xs outline-none focus:border-[#0284C7]"
          />

          <div className="mt-1.5 max-h-60 overflow-y-auto space-y-0.5">
            <button
              type="button"
              onClick={() => {
                onChange("");
                setOpen(false);
              }}
              className={`w-full rounded-[6px] px-2.5 py-1.5 text-left text-xs transition ${
                !value
                  ? "bg-[#E0F2FE] font-semibold text-[#0284C7]"
                  : "text-[#475569] hover:bg-[#F8FAFC]"
              }`}
            >
              {emptyLabel}
            </button>

            {folders.length === 0 ? (
              <p className="px-2.5 py-2 text-[11px] text-[#64748B]">
                No hay carpetas creadas en Expedientes todavía.
              </p>
            ) : cleanQuery ? (
              searchResults.length === 0 ? (
                <p className="px-2.5 py-2 text-[11px] text-[#64748B]">
                  Sin coincidencias para &ldquo;{query}&rdquo;.
                </p>
              ) : (
                searchResults.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => {
                      onChange(f.id);
                      setOpen(false);
                    }}
                    className={`flex w-full items-center gap-1.5 rounded-[6px] px-2.5 py-1.5 text-left text-xs transition ${
                      value === f.id
                        ? "bg-[#E0F2FE] font-semibold text-[#0284C7]"
                        : "text-[#0F172A] hover:bg-[#F8FAFC]"
                    }`}
                  >
                    <span className="shrink-0 text-[11px] opacity-75">📁</span>
                    <span className="truncate">{f.full_path}</span>
                  </button>
                ))
              )
            ) : (
              roots.map((node) => renderNode(node, 0))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
