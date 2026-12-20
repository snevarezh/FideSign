"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { SiteHeader } from "@/components/SiteHeader";
import {
  applyVaultTemplate,
  createVaultAcl,
  createVaultFolder,
  deleteVaultFolder,
  DeletionCertificateItem,
  downloadDeletionCertificatePdf,
  emptyVaultTrash,
  getCurrentSession,
  getVaultAclsExportUrl,
  getVaultConfig,
  getVaultFilePreviewUrl,
  listVaultAcls,
  listVaultAudit,
  listVaultFiles,
  listVaultFolders,
  listVaultSchemas,
  previewSchemaImpact,
  purgeVaultFile,
  requestTrashChallenge,
  restoreVaultFile,
  revokeVaultAcl,
  searchVault,
  TrashChallengeResponse,
  trashVaultFile,
  updateVaultConfig,
  updateVaultSchema,
  uploadVaultFile,
  UserSession,
  VaultAclItem,
  VaultAuditItem,
  VaultConfig,
  VaultFileItem,
  VaultFolderItem,
  VaultLevelRule,
  VaultSchemaImpactResponse,
  VaultSchemaItem,
  VaultSearchResponse,
} from "@/lib/api";

const ROLE_PRESETS_INFO = [
  {
    code: "RECORDS_MANAGER",
    label: "Gestor de Archivo (RH / Legal)",
    desc: "Ver, subir, firmar y enviar a Papelera (sin purga definitiva).",
  },
  {
    code: "EDITOR_SIGNER",
    label: "Operador / Firmante",
    desc: "Ver, subir y firmar documentos (sin borrado).",
  },
  {
    code: "UPLOADER_ONLY",
    label: "Solo Carga (Proveedor / Sucursal)",
    desc: "Solo puede subir PDFs a carpetas asignadas; no ve ni borra otros.",
  },
  {
    code: "VIEWER_AUDITOR",
    label: "Auditor / Solo Lectura",
    desc: "Previsualizar documentos y consultar evidencia; cero escritura o borrado.",
  },
];

export default function VaultPage() {
  const router = useRouter();
  const [session, setSession] = useState<UserSession | null>(null);
  const [loading, setLoading] = useState(true);
  const [planBlocked, setPlanBlocked] = useState(false);

  const [activeTab, setActiveTab] = useState<"explorer" | "structure" | "custody" | "roles">("explorer");
  const [error, setError] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Estado Explorador
  const [folders, setFolders] = useState<VaultFolderItem[]>([]);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [files, setFiles] = useState<VaultFileItem[]>([]);
  const [selectedFile, setSelectedFile] = useState<VaultFileItem | null>(null);
  const [previewFile, setPreviewFile] = useState<VaultFileItem | null>(null);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const [showTrash, setShowTrash] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [uploading, setUploading] = useState(false);

  // Buscador Universal
  const [searchQuery, setSearchQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<VaultSearchResponse | null>(null);

  // Modal Purga tipo Google
  const [purgeTarget, setPurgeTarget] = useState<VaultFileItem | null>(null);
  const [purgeText, setPurgeText] = useState("");
  const [purging, setPurging] = useState(false);

  // Modal Vaciar Papelera con Palabra Variable y Acta de Borrado
  const [vaultTrashChallenge, setVaultTrashChallenge] = useState<TrashChallengeResponse | null>(null);
  const [vaultTrashInput, setVaultTrashInput] = useState("");
  const [emptyingVaultTrash, setEmptyingVaultTrash] = useState(false);
  const [vaultDeletionCert, setVaultDeletionCert] = useState<DeletionCertificateItem | null>(null);

  // Modal Eliminar Carpeta (con confirmación por nombre en Nivel 1 y niveles configurados)
  const [deleteFolderTarget, setDeleteFolderTarget] = useState<VaultFolderItem | null>(null);
  const [deleteFolderConfirmText, setDeleteFolderConfirmText] = useState("");
  const [deletingFolder, setDeletingFolder] = useState(false);

  // Estado Estructura & Custodia (Reglas por Carpeta Nivel 1)
  const [config, setConfig] = useState<VaultConfig | null>(null);
  const [custodyMode, setCustodyMode] = useState("FIDESIGN_GCS");
  const [externalRootId, setExternalRootId] = useState("");
  const [savingConfig, setSavingConfig] = useState(false);

  const [schemas, setSchemas] = useState<VaultSchemaItem[]>([]);
  const [selectedRootId, setSelectedRootId] = useState<string>("");
  const [schemaTemplateKey, setSchemaTemplateKey] = useState("CONTRATOS");
  const [schemaLevels, setSchemaLevels] = useState<VaultLevelRule[]>([]);
  const [allowExtraDepth, setAllowExtraDepth] = useState(false);
  const [impactReport, setImpactReport] = useState<VaultSchemaImpactResponse | null>(null);
  const [onlyNonCompliant, setOnlyNonCompliant] = useState(false);
  const [newRootName, setNewRootName] = useState("");
  const [showExamples, setShowExamples] = useState(false);
  const [catalogDrafts, setCatalogDrafts] = useState<Record<number, string>>({});

  // Estado Roles / ACLs / Auditoría
  const [acls, setAcls] = useState<VaultAclItem[]>([]);
  const [auditLogs, setAuditLogs] = useState<VaultAuditItem[]>([]);
  const [aclEmail, setAclEmail] = useState("");
  const [aclFullName, setAclFullName] = useState("");
  const [aclFolderId, setAclFolderId] = useState("");
  const [aclPreset, setAclPreset] = useState("VIEWER_AUDITOR");
  const [customPerms, setCustomPerms] = useState(false);
  const [permRead, setPermRead] = useState(true);
  const [permWrite, setPermWrite] = useState(false);
  const [permSign, setPermSign] = useState(false);
  const [permTrash, setPermTrash] = useState(false);
  const [permPurge, setPermPurge] = useState(false);

  const isAdminOrOwner =
    session?.is_superadmin || session?.role === "SUPERADMIN" || session?.role === "OWNER";

  const refreshFiles = async (folderId: string | null, trash: boolean) => {
    try {
      const list = await listVaultFiles(folderId, trash);
      setFiles(list);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "No se pudieron listar los archivos.");
    }
  };

  useEffect(() => {
    const init = async () => {
      const me = await getCurrentSession();
      if (!me) {
        router.replace("/login");
        return;
      }
      setSession(me);
      const hasVault = Boolean(me.is_superadmin || me.entitlements?.features?.vault_access);
      if (!hasVault) {
        setPlanBlocked(true);
        setLoading(false);
        return;
      }

      const [cfg, fList, schemaList] = await Promise.all([
        getVaultConfig(),
        listVaultFolders(),
        listVaultSchemas(),
      ]);
      setConfig(cfg);
      setCustodyMode(cfg.custody_mode);
      setExternalRootId(cfg.external_root_id || "");
      setFolders(fList);
      setSchemas(schemaList);
      if (schemaList[0]) {
        setSelectedRootId(schemaList[0].root_folder_id);
        setSchemaTemplateKey(schemaList[0].template_key);
        setSchemaLevels(schemaList[0].levels);
        setAllowExtraDepth(schemaList[0].allow_extra_depth);
      }

      const initialFolder = fList[0]?.id ?? null;
      setSelectedFolderId(initialFolder);
      if (initialFolder) {
        await refreshFiles(initialFolder, false);
      }

      if (me.is_superadmin || me.role === "SUPERADMIN" || me.role === "OWNER") {
        const [aclList, audList] = await Promise.all([listVaultAcls(), listVaultAudit()]);
        setAcls(aclList);
        setAuditLogs(audList);
      }
      setLoading(false);
    };

    init().catch((err: unknown) => {
      setError(err instanceof Error ? err.message : "Error cargando expedientes.");
      setLoading(false);
    });
  }, [router]);

  useEffect(() => {
    const q = searchQuery.trim();
    if (!q) {
      setSearchResults(null);
      return;
    }
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await searchVault(q, showTrash);
        setSearchResults(res);
      } finally {
        setSearching(false);
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [searchQuery, showTrash]);

  const folderMap = new Map(folders.map((f) => [f.id, f]));
  const childrenByParent = new Map<string, VaultFolderItem[]>();
  for (const f of folders) {
    const key = f.parent_id && folderMap.has(f.parent_id) ? f.parent_id : "__ROOT__";
    const list = childrenByParent.get(key) || [];
    list.push(f);
    childrenByParent.set(key, list);
  }

  const expandAncestors = (folderId: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      let curr = folderMap.get(folderId);
      while (curr) {
        next.add(curr.id);
        curr = curr.parent_id ? folderMap.get(curr.parent_id) : undefined;
      }
      return next;
    });
  };

  const toggleExpand = (folderId: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(folderId)) next.delete(folderId);
      else next.add(folderId);
      return next;
    });
  };

  const expandAll = () => setExpandedIds(new Set(folders.map((f) => f.id)));
  const collapseAll = () => setExpandedIds(new Set());

  const handleOpenSearchResultFolder = async (folderId: string) => {
    expandAncestors(folderId);
    await handleSelectFolder(folderId);
    setSearchQuery("");
    setSearchResults(null);
  };

  const handleOpenSearchResultFile = async (file: VaultFileItem) => {
    expandAncestors(file.folder_id);
    setSelectedFolderId(file.folder_id);
    await refreshFiles(file.folder_id, showTrash);
    setSelectedFile(file);
    setPreviewFile(file);
    setIsPreviewOpen(true);
    setSearchQuery("");
    setSearchResults(null);
  };

  const nonCompliantFolders = folders.filter((f) => f.is_compliant === false);
  const selectedFolderObj = selectedFolderId ? folderMap.get(selectedFolderId) : undefined;
  const selectedRootName = selectedFolderObj
    ? selectedFolderObj.full_path.split("/").filter(Boolean)[0]
    : null;
  const activeSchemaForSelected = selectedRootName
    ? schemas.find((s) => s.root_folder_name === selectedRootName)
    : undefined;
  const selectedDepth = selectedFolderObj
    ? selectedFolderObj.full_path.split("/").filter(Boolean).length
    : 0;
  const nextRuleIndex = selectedDepth - 1;
  const nextLevelRule: VaultLevelRule | null =
    selectedFolderObj && activeSchemaForSelected
      ? activeSchemaForSelected.levels[nextRuleIndex] ?? null
      : null;
  const isDepthBlocked =
    Boolean(selectedFolderObj && activeSchemaForSelected) &&
    nextRuleIndex >= (activeSchemaForSelected?.levels.length ?? 0) &&
    !activeSchemaForSelected?.allow_extra_depth;

  const renderFolderTree = (parentKey: string, depth: number): React.ReactNode => {
    const nodes = childrenByParent.get(parentKey) || [];
    return nodes.map((f) => {
      const children = childrenByParent.get(f.id) || [];
      const hasChildren = children.length > 0;
      const isExpanded = expandedIds.has(f.id);
      const isSelected = selectedFolderId === f.id;
      const isInvalid = f.is_compliant === false;
      return (
        <li key={f.id}>
          <div
            style={{ paddingLeft: `${depth * 14 + 6}px` }}
            className={`flex items-center gap-1 rounded-[10px] py-1 pr-2 transition ${
              isSelected
                ? "bg-[#E0F2FE] font-semibold text-[#0284C7]"
                : "text-[#334155] hover:bg-[#F8FAFC]"
            }`}
          >
            {hasChildren ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  toggleExpand(f.id);
                }}
                aria-label={isExpanded ? "Contraer nivel" : "Expandir nivel"}
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-[11px] text-[#334155] hover:bg-slate-200/70"
              >
                {isExpanded ? "▾" : "▸"}
              </button>
            ) : (
              <span className="flex h-5 w-5 shrink-0 items-center justify-center text-[10px] text-slate-400">
                •
              </span>
            )}
            <button
              type="button"
              onClick={() => handleSelectFolder(f.id)}
              className="flex-1 truncate text-left font-mono text-xs"
              title={f.full_path}
            >
              {f.name}
            </button>
            {isInvalid && (
              <span
                title={f.compliance_reason || "Fuera de estructura"}
                className="shrink-0 rounded bg-[#FEF3C7] px-1.5 py-0.5 text-[10px] font-semibold text-[#D97706]"
              >
                ⚠
              </span>
            )}
          </div>
          {hasChildren && isExpanded && (
            <ul className="space-y-0.5">{renderFolderTree(f.id, depth + 1)}</ul>
          )}
        </li>
      );
    });
  };

  const handleSelectFolder = async (folderId: string) => {
    setSelectedFolderId(folderId);
    setSelectedFile(null);
    setPreviewFile(null);
    setIsPreviewOpen(false);
    setError(null);
    await refreshFiles(folderId, showTrash);
  };

  const handleToggleTrash = async () => {
    const next = !showTrash;
    setShowTrash(next);
    setSelectedFile(null);
    setPreviewFile(null);
    setIsPreviewOpen(false);
    await refreshFiles(selectedFolderId, next);
  };

  const handleCreateFolder = async (e: React.FormEvent, asRoot = false) => {
    e.preventDefault();
    const targetName = asRoot ? newRootName.trim() : newFolderName.trim();
    if (!targetName) return;
    setError(null);
    setStatusMsg(null);
    try {
      const parent = asRoot ? null : selectedFolderId;
      const created = await createVaultFolder(targetName, parent);
      if (asRoot) setNewRootName("");
      else setNewFolderName("");
      const [fList, schemaList] = await Promise.all([listVaultFolders(), listVaultSchemas()]);
      setFolders(fList);
      setSchemas(schemaList);
      if (asRoot && !selectedRootId) {
        setSelectedRootId(created.id);
      }
      if (parent) expandAncestors(parent);
      setSelectedFolderId(created.id);
      await refreshFiles(created.id, showTrash);
      setStatusMsg(`Carpeta ${created.full_path} creada.`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "No se pudo crear la carpeta.");
    }
  };

  const doesFolderRequireNameConfirmation = (folder: VaultFolderItem): boolean => {
    const parts = folder.full_path.split("/").filter(Boolean);
    const depth = parts.length;
    if (depth <= 1) return true;
    const rootSchema = schemas.find((s) => s.root_folder_name === parts[0]);
    const rule = rootSchema?.levels?.[depth - 2];
    if (rule && rule.require_delete_confirmation !== undefined && rule.require_delete_confirmation !== null) {
      return Boolean(rule.require_delete_confirmation);
    }
    return depth <= 3;
  };

  const handleRequestDeleteFolder = (folder: VaultFolderItem) => {
    setDeleteFolderTarget(folder);
    setDeleteFolderConfirmText("");
  };

  const handleConfirmDeleteFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deleteFolderTarget) return;
    setDeletingFolder(true);
    setError(null);
    setStatusMsg(null);
    const targetId = deleteFolderTarget.id;
    const targetPath = deleteFolderTarget.full_path;
    const needsText = doesFolderRequireNameConfirmation(deleteFolderTarget);
    try {
      await deleteVaultFolder(
        targetId,
        needsText ? deleteFolderConfirmText.trim() : undefined
      );
      setDeleteFolderTarget(null);
      setDeleteFolderConfirmText("");
      const [fList, schemaList] = await Promise.all([listVaultFolders(), listVaultSchemas()]);
      setFolders(fList);
      setSchemas(schemaList);
      if (selectedFolderId === targetId) {
        setSelectedFolderId(fList[0]?.id ?? null);
        setSelectedFile(null);
        setPreviewFile(null);
        setIsPreviewOpen(false);
        if (fList[0]) await refreshFiles(fList[0].id, showTrash);
        else setFiles([]);
      }
      if (selectedRootId === targetId) {
        const nextRoot = schemaList[0];
        setSelectedRootId(nextRoot?.root_folder_id || "");
        setSchemaLevels(nextRoot?.levels || []);
        setAllowExtraDepth(nextRoot?.allow_extra_depth ?? true);
      }
      setStatusMsg(`Carpeta ${targetPath} eliminada.`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "No se pudo eliminar la carpeta.");
    } finally {
      setDeletingFolder(false);
    }
  };

  const handleUploadPdf = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !selectedFolderId) return;
    setUploading(true);
    setError(null);
    setStatusMsg(null);
    try {
      const uploaded = await uploadVaultFile(selectedFolderId, file);
      await refreshFiles(selectedFolderId, showTrash);
      setSelectedFile(uploaded);
      setStatusMsg(`Archivo ${uploaded.filename} cifrado (AES-256-GCM) y guardado.`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "No se pudo subir el PDF.");
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  };

  const handleTrash = async (file: VaultFileItem) => {
    setError(null);
    try {
      await trashVaultFile(file.id);
      if (selectedFile?.id === file.id) setSelectedFile(null);
      await refreshFiles(selectedFolderId, showTrash);
      setStatusMsg(`${file.filename} enviado a Papelera (Soft-Delete).`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "No tienes permiso para borrar.");
    }
  };

  const handleRestore = async (file: VaultFileItem) => {
    setError(null);
    try {
      await restoreVaultFile(file.id);
      await refreshFiles(selectedFolderId, showTrash);
      setStatusMsg(`${file.filename} restaurado.`);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "No se pudo restaurar.");
    }
  };

  const handleConfirmPurge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!purgeTarget) return;
    setPurging(true);
    setError(null);
    try {
      await purgeVaultFile(purgeTarget.id, purgeText);
      if (selectedFile?.id === purgeTarget.id) setSelectedFile(null);
      setPurgeTarget(null);
      setPurgeText("");
      await refreshFiles(selectedFolderId, showTrash);
      if (isAdminOrOwner) setAuditLogs(await listVaultAudit());
      setStatusMsg("Archivo destruido definitivamente mediante Crypto-Shredding.");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Error al purgar archivo.");
    } finally {
      setPurging(false);
    }
  };

  const handleSelectSchemaRoot = (rootId: string) => {
    setSelectedRootId(rootId);
    setImpactReport(null);
    setCatalogDrafts({});
    const found = schemas.find((s) => s.root_folder_id === rootId);
    if (found) {
      setSchemaTemplateKey(found.template_key || "CUSTOM");
      setSchemaLevels(found.levels);
      setAllowExtraDepth(found.allow_extra_depth);
    }
  };

  const handleAddCatalogOption = (levelIdx: number) => {
    const val = (catalogDrafts[levelIdx] || "").trim();
    if (!val) return;
    const next = [...schemaLevels];
    const current = next[levelIdx].allowed_values || [];
    if (!current.includes(val)) {
      next[levelIdx] = { ...next[levelIdx], allowed_values: [...current, val] };
      setSchemaLevels(next);
      setImpactReport(null);
    }
    setCatalogDrafts({ ...catalogDrafts, [levelIdx]: "" });
  };

  const handleRemoveCatalogOption = (levelIdx: number, optionVal: string) => {
    const next = [...schemaLevels];
    next[levelIdx] = {
      ...next[levelIdx],
      allowed_values: next[levelIdx].allowed_values.filter((v) => v !== optionVal),
    };
    setSchemaLevels(next);
    setImpactReport(null);
  };

  const handleEvaluateAndSaveSchema = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRootId) return;
    setError(null);
    setStatusMsg(null);
    try {
      const impact = await previewSchemaImpact(selectedRootId, {
        template_key: schemaTemplateKey,
        levels: schemaLevels,
        allow_extra_depth: allowExtraDepth,
      });
      if (impact.non_compliant_count > 0) {
        setImpactReport(impact);
        return;
      }
      await handleConfirmSchemaSave();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Error evaluando impacto de la regla.");
    }
  };

  const handleConfirmSchemaSave = async () => {
    if (!selectedRootId) return;
    setSavingConfig(true);
    setError(null);
    setStatusMsg(null);
    try {
      await updateVaultSchema(selectedRootId, {
        template_key: schemaTemplateKey,
        levels: schemaLevels,
        allow_extra_depth: allowExtraDepth,
      });
      const [fList, schemaList] = await Promise.all([listVaultFolders(), listVaultSchemas()]);
      setFolders(fList);
      setSchemas(schemaList);
      setImpactReport(null);
      setStatusMsg(
        "Regla de estructura guardada. Las carpetas que no la cumplen quedaron marcadas como Fuera de regla."
      );
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Error guardando la regla.");
    } finally {
      setSavingConfig(false);
    }
  };

  const handleSaveCustodyConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingConfig(true);
    setError(null);
    setStatusMsg(null);
    try {
      const updated = await updateVaultConfig({
        custody_mode: custodyMode,
        template_key: schemaTemplateKey,
        folder_levels: schemaLevels.map((l) => l.label),
        external_root_id: externalRootId.trim() || null,
      });
      setConfig(updated);
      setStatusMsg("Configuración de custodia guardada.");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Error guardando configuración.");
    } finally {
      setSavingConfig(false);
    }
  };

  const handlePresetSelect = (preset: string) => {
    setAclPreset(preset);
    if (preset === "RECORDS_MANAGER") {
      setPermRead(true); setPermWrite(true); setPermSign(true); setPermTrash(true); setPermPurge(false);
    } else if (preset === "EDITOR_SIGNER") {
      setPermRead(true); setPermWrite(true); setPermSign(true); setPermTrash(false); setPermPurge(false);
    } else if (preset === "UPLOADER_ONLY") {
      setPermRead(false); setPermWrite(true); setPermSign(false); setPermTrash(false); setPermPurge(false);
    } else {
      setPermRead(true); setPermWrite(false); setPermSign(false); setPermTrash(false); setPermPurge(false);
    }
  };

  const handleGrantAcl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!aclEmail.trim()) return;
    setError(null);
    setStatusMsg(null);
    try {
      await createVaultAcl({
        user_email: aclEmail.trim(),
        user_full_name: aclFullName.trim() || undefined,
        folder_id: aclFolderId || null,
        role_preset: customPerms ? "CUSTOM" : aclPreset,
        can_read: permRead,
        can_write: permWrite,
        can_sign: permSign,
        can_soft_delete: permTrash,
        can_purge: permPurge,
      });
      setAclEmail("");
      setAclFullName("");
      const [aclList, audList] = await Promise.all([listVaultAcls(), listVaultAudit()]);
      setAcls(aclList);
      setAuditLogs(audList);
      setStatusMsg("Permiso asignado y registrado en bitácora inmutable.");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Error asignando permiso.");
    }
  };

  const handleRevokeAcl = async (aclId: string) => {
    setError(null);
    try {
      await revokeVaultAcl(aclId);
      const [aclList, audList] = await Promise.all([listVaultAcls(), listVaultAudit()]);
      setAcls(aclList);
      setAuditLogs(audList);
      setStatusMsg("Acceso revocado y registrado en bitácora.");
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "No se pudo revocar el acceso.");
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A]">
        <SiteHeader active="vault" />
        <main className="mx-auto max-w-6xl px-4 py-12 text-center text-sm text-[#334155]">
          Cargando Gestión de Expedientes...
        </main>
      </div>
    );
  }

  if (planBlocked) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A]">
        <SiteHeader active="vault" />
        <main className="mx-auto max-w-2xl px-4 py-16 sm:px-6">
          <div className="space-y-4 rounded-[12px] border border-[#CBD5E1] bg-white p-8 text-center shadow-xs">
            <span className="inline-block rounded-full bg-[#E0F2FE] px-3 py-1 font-mono text-xs font-semibold text-[#1E3A8A]">
              EXCLUSIVO PLAN ENTERPRISE
            </span>
            <h1 className="font-display text-2xl font-bold text-[#0F172A]">
              Módulo de Gestión de Expedientes (fidesign-vault)
            </h1>
            <p className="text-sm text-[#334155]">
              Organiza expedientes por niveles, previsualiza PDFs, elige custodia en bucket GCS
              dedicado o Google Drive/OneDrive privado, y administra roles granulares con exportación
              auditable. Disponible únicamente en el plan <strong>Enterprise</strong>.
            </p>
            <div className="pt-2">
              <Link
                href="/dashboard"
                className="inline-block rounded-[10px] bg-[#0284C7] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#0369A1]"
              >
                Volver a Mi Panel
              </Link>
            </div>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A]">
      <SiteHeader active="vault" />

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#CBD5E1] pb-4">
          <div>
            <span className="inline-block rounded-full bg-[#E0F2FE] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#1E3A8A]">
              fidesign-vault · {config?.custody_mode || "FIDESIGN_GCS"}
            </span>
            <h1 className="font-display mt-1 text-2xl font-bold text-[#0F172A]">
              Gestión de Expedientes — {session?.tenant_name}
            </h1>
          </div>

          <div className="flex flex-wrap gap-2 text-xs font-semibold">
            {(
              [
                ["explorer", "Explorador y Visor PDF"],
                ["structure", "Reglas de Estructura"],
                ["custody", "Custodia"],
                ["roles", "Roles, Accesos y Auditoría"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setActiveTab(key)}
                className={`rounded-[10px] px-3.5 py-2 transition ${
                  activeTab === key
                    ? "bg-[#0F172A] text-white"
                    : "border border-[#CBD5E1] bg-white text-[#334155] hover:bg-[#F8FAFC]"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {error && (
          <div className="rounded-[10px] border border-[#DC2626]/40 bg-[#FEF2F2] p-3 text-xs text-[#991B1B]">
            {error}
          </div>
        )}
        {statusMsg && (
          <div className="rounded-[10px] border border-[#059669]/40 bg-[#ECFDF5] p-3 text-xs text-[#065F46]">
            {statusMsg}
          </div>
        )}

        {/* TAB 1: EXPLORADOR + PREVISUALIZADOR PDF */}
        {activeTab === "explorer" && (
          <div className="space-y-4">
            {/* Buscador Universal de Carpetas y Archivos */}
            <div className="relative rounded-[12px] border border-[#CBD5E1] bg-white p-3 shadow-xs">
              <div className="flex items-center gap-2">
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Buscar carpetas, archivos PDF o SHA-256 en tus expedientes disponibles..."
                  className="w-full rounded-[10px] border border-[#CBD5E1] bg-[#F8FAFC] px-3.5 py-2 text-xs text-[#0F172A] outline-none focus:border-[#0284C7] focus:bg-white"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery("");
                      setSearchResults(null);
                    }}
                    className="shrink-0 rounded-[10px] border border-[#CBD5E1] px-3 py-2 text-xs font-semibold text-[#334155] hover:bg-[#F8FAFC]"
                  >
                    Limpiar
                  </button>
                )}
              </div>

              {searchQuery.trim() && (
                <div className="mt-3 max-h-72 space-y-3 overflow-y-auto border-t border-[#CBD5E1] pt-3 text-xs">
                  {searching ? (
                    <p className="text-[#334155]">Buscando en expedientes disponibles...</p>
                  ) : searchResults &&
                    searchResults.folders.length === 0 &&
                    searchResults.files.length === 0 ? (
                    <p className="text-[#334155]">
                      Sin coincidencias para &ldquo;{searchQuery}&rdquo; en tus carpetas accesibles.
                    </p>
                  ) : (
                    searchResults && (
                      <>
                        {searchResults.folders.length > 0 && (
                          <div className="space-y-1">
                            <div className="font-mono text-[11px] font-semibold uppercase text-[#334155]">
                              Carpetas ({searchResults.folders.length})
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              {searchResults.folders.map((fld) => (
                                <button
                                  key={fld.id}
                                  type="button"
                                  onClick={() => handleOpenSearchResultFolder(fld.id)}
                                  className="rounded-[10px] border border-[#CBD5E1] bg-[#F8FAFC] px-2.5 py-1 font-mono text-[11px] text-[#0284C7] hover:border-[#0284C7] hover:bg-[#E0F2FE]/40"
                                >
                                  📁 {fld.full_path}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}

                        {searchResults.files.length > 0 && (
                          <div className="space-y-1">
                            <div className="font-mono text-[11px] font-semibold uppercase text-[#334155]">
                              Archivos ({searchResults.files.length})
                            </div>
                            <div className="space-y-1">
                              {searchResults.files.map((fl) => (
                                <button
                                  key={fl.id}
                                  type="button"
                                  onClick={() => handleOpenSearchResultFile(fl)}
                                  className="flex w-full items-center justify-between gap-2 rounded-[10px] border border-[#CBD5E1] bg-[#F8FAFC] px-3 py-1.5 text-left hover:border-[#0284C7] hover:bg-[#E0F2FE]/40"
                                >
                                  <div>
                                    <span className="font-semibold text-[#0F172A]">
                                      {fl.filename}
                                    </span>
                                    <span className="ml-2 font-mono text-[11px] text-[#334155]">
                                      {fl.folder_path}
                                    </span>
                                  </div>
                                  <span className="font-mono text-[10px] text-[#0284C7]">
                                    Abrir en visor &rarr;
                                  </span>
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </>
                    )
                  )}
                </div>
              )}
            </div>

            <div className="grid gap-5 lg:grid-cols-12">
            {/* Columna Izquierda: Árbol Retráctil de Carpetas */}
            <aside className="space-y-3 rounded-[12px] border border-[#CBD5E1] bg-white p-4 shadow-xs lg:col-span-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-sm font-bold text-[#0F172A]">
                  Carpetas ({folders.length})
                </h2>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleToggleTrash}
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                      showTrash
                        ? "bg-[#FEF2F2] text-[#DC2626]"
                        : "bg-slate-100 text-[#334155]"
                    }`}
                  >
                    {showTrash ? "Viendo Papelera" : "Ver Papelera"}
                  </button>
                  {showTrash && isAdminOrOwner && files.some((f) => f.status === "DELETED") && (
                    <button
                      type="button"
                      onClick={async () => {
                        setError(null);
                        setVaultDeletionCert(null);
                        try {
                          const ch = await requestTrashChallenge("vault");
                          setVaultTrashChallenge(ch);
                          setVaultTrashInput("");
                        } catch (err) {
                          setError(err instanceof Error ? err.message : "No se pudo generar la palabra variable.");
                        }
                      }}
                      className="rounded-full bg-[#DC2626] px-2.5 py-0.5 text-[11px] font-semibold text-white hover:bg-[#B91C1C]"
                    >
                      Vaciar Papelera
                    </button>
                  )}
                </div>
              </div>

              {folders.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium text-[#0284C7]">
                  <button type="button" onClick={expandAll} className="hover:underline">
                    Expandir todo
                  </button>
                  <span className="text-slate-300">|</span>
                  <button type="button" onClick={collapseAll} className="hover:underline">
                    Contraer todo
                  </button>
                  {nonCompliantFolders.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setOnlyNonCompliant(!onlyNonCompliant)}
                      className={`ml-auto rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        onlyNonCompliant
                          ? "bg-[#D97706] text-white"
                          : "bg-[#FEF3C7] text-[#D97706]"
                      }`}
                    >
                      ⚠ Fuera de regla ({nonCompliantFolders.length})
                    </button>
                  )}
                </div>
              )}

              {folders.length === 0 ? (
                <div className="space-y-2 rounded-[10px] bg-[#F8FAFC] p-3 text-xs text-[#334155]">
                  <p>Aún no hay Carpetas Maestras (Nivel 1).</p>
                  {isAdminOrOwner ? (
                    <button
                      type="button"
                      onClick={() => setActiveTab("structure")}
                      className="font-semibold text-[#0284C7] hover:underline"
                    >
                      + Crear Nivel 1 en Reglas de Estructura &rarr;
                    </button>
                  ) : (
                    <p className="text-[11px]">
                      Solicita al administrador crear una carpeta maestra Nivel 1.
                    </p>
                  )}
                </div>
              ) : onlyNonCompliant ? (
                <ul className="max-h-96 space-y-1 overflow-y-auto text-xs">
                  {nonCompliantFolders.map((f) => (
                    <li key={f.id}>
                      <button
                        type="button"
                        onClick={() => handleSelectFolder(f.id)}
                        title={f.compliance_reason || "Fuera de regla"}
                        className={`flex w-full items-center justify-between gap-2 rounded-[10px] px-2.5 py-1.5 text-left font-mono text-[11px] ${
                          selectedFolderId === f.id
                            ? "bg-[#E0F2FE] font-semibold text-[#0284C7]"
                            : "bg-[#FEF3C7]/40 text-[#92400E] hover:bg-[#FEF3C7]/70"
                        }`}
                      >
                        <span className="truncate">{f.full_path}</span>
                        <span>⚠</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <ul className="max-h-96 space-y-0.5 overflow-y-auto text-xs">
                  {renderFolderTree("__ROOT__", 0)}
                </ul>
              )}

              {/* Creador Guiado de Subcarpetas (Nivel 2+) según Reglas de Estructura */}
              <div className="space-y-2 border-t border-[#CBD5E1] pt-3">
                {!selectedFolderObj ? (
                  <div className="space-y-1.5 text-[11px] text-[#334155]">
                    <p>Selecciona una carpeta del árbol para crear subcarpetas dentro de ella.</p>
                    {isAdminOrOwner && (
                      <button
                        type="button"
                        onClick={() => setActiveTab("structure")}
                        className="font-semibold text-[#0284C7] hover:underline"
                      >
                        Administrar Carpetas Nivel 1 y Reglas &rarr;
                      </button>
                    )}
                  </div>
                ) : isDepthBlocked ? (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2 text-[11px] text-[#334155]">
                      <span className="truncate font-mono">
                        Dentro de: <strong>{selectedFolderObj.name}</strong>
                      </span>
                      <button
                        type="button"
                        onClick={() => handleRequestDeleteFolder(selectedFolderObj)}
                        className="shrink-0 font-semibold text-[#DC2626] hover:underline"
                      >
                        Eliminar
                      </button>
                    </div>
                    <div className="rounded-[10px] border border-[#D97706]/40 bg-[#FFFBEB] p-2.5 text-[11px] text-[#92400E]">
                      Nivel máximo alcanzado según la regla de{" "}
                      <code className="font-mono">/{selectedRootName}</code>. No se permiten más
                      subcarpetas aquí.
                    </div>
                  </div>
                ) : (
                  <form
                    onSubmit={(e) => handleCreateFolder(e, false)}
                    className="space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] text-[#334155]">
                      <span className="truncate font-mono">
                        Subcarpeta en: <strong>{selectedFolderObj.name}</strong> (Nivel{" "}
                        {selectedDepth + 1})
                      </span>
                      <button
                        type="button"
                        onClick={() => handleRequestDeleteFolder(selectedFolderObj)}
                        className="shrink-0 font-semibold text-[#DC2626] hover:underline"
                      >
                        Eliminar
                      </button>
                    </div>
                    {nextLevelRule?.mode === "CATALOG" &&
                    nextLevelRule.allowed_values.length > 0 ? (
                      <select
                        required
                        value={newFolderName}
                        onChange={(e) => setNewFolderName(e.target.value)}
                        className="w-full rounded-[10px] border border-[#CBD5E1] bg-white px-2.5 py-1.5 text-xs outline-none focus:border-[#0284C7]"
                      >
                        <option value="">
                          Selecciona {nextLevelRule.label} (Nivel {selectedDepth + 1})...
                        </option>
                        {nextLevelRule.allowed_values.map((val) => (
                          <option key={val} value={val}>
                            {val}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="text"
                        required
                        value={newFolderName}
                        onChange={(e) => setNewFolderName(e.target.value)}
                        placeholder={
                          nextLevelRule?.mode === "PATTERN"
                            ? `${nextLevelRule.label} (${nextLevelRule.pattern_key || "formato"})`
                            : `Nueva subcarpeta (${nextLevelRule?.label || "libre"})`
                        }
                        className="w-full rounded-[10px] border border-[#CBD5E1] px-2.5 py-1.5 text-xs outline-none focus:border-[#0284C7]"
                      />
                    )}
                    <button
                      type="submit"
                      className="w-full rounded-[10px] bg-[#0F172A] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1E293B]"
                    >
                      + Crear subcarpeta
                    </button>
                  </form>
                )}
              </div>
            </aside>

            {/* Columna Central: Archivos del Expediente */}
            <section className="space-y-4 rounded-[12px] border border-[#CBD5E1] bg-white p-4 shadow-xs lg:col-span-8">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#CBD5E1] pb-3">
                <h2 className="font-display text-sm font-bold text-[#0F172A]">
                  Documentos ({files.length})
                </h2>
                {selectedFolderId && (
                  <label className="cursor-pointer rounded-[10px] bg-[#0284C7] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0369A1]">
                    {uploading ? "Cifrando..." : "+ Subir PDF"}
                    <input
                      type="file"
                      accept="application/pdf,.pdf"
                      onChange={handleUploadPdf}
                      className="hidden"
                    />
                  </label>
                )}
              </div>

              {files.length === 0 ? (
                <p className="py-8 text-center text-xs text-[#334155]">
                  No hay documentos en esta carpeta.
                </p>
              ) : (
                <div className="space-y-2">
                  {files.map((file) => (
                    <div
                      key={file.id}
                      onClick={() => setSelectedFile(file)}
                      onDoubleClick={() => {
                        setSelectedFile(file);
                        setPreviewFile(file);
                        setIsPreviewOpen(true);
                      }}
                      className={`cursor-pointer rounded-[10px] border p-3 text-xs transition ${
                        selectedFile?.id === file.id
                          ? "border-[#0284C7] bg-[#E0F2FE]/40"
                          : "border-[#CBD5E1] hover:bg-[#F8FAFC]"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-semibold text-[#0F172A]">{file.filename}</span>
                        <span
                          className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            file.status === "DELETED"
                              ? "bg-[#FEF2F2] text-[#DC2626]"
                              : "bg-[#ECFDF5] text-[#059669]"
                          }`}
                        >
                          {file.status === "DELETED" ? "Papelera" : "Activo"}
                        </span>
                      </div>
                      <p className="mt-1 font-mono text-[10px] text-[#334155]">
                        {(file.size_bytes / 1024).toFixed(1)} KB · SHA-256: {file.sha256_hex.slice(0, 14)}…
                      </p>

                      <div className="mt-2 flex flex-wrap items-center gap-3">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedFile(file);
                            setPreviewFile(file);
                            setIsPreviewOpen(true);
                          }}
                          className="text-[11px] font-semibold text-[#0284C7] hover:underline"
                        >
                          Previsualizar PDF
                        </button>
                        {file.status === "ACTIVE" ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleTrash(file);
                            }}
                            className="text-[11px] font-semibold text-[#D97706] hover:underline"
                          >
                            Enviar a Papelera
                          </button>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleRestore(file);
                              }}
                              className="text-[11px] font-semibold text-[#059669] hover:underline"
                            >
                              Restaurar
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setPurgeTarget(file);
                                setPurgeText("");
                              }}
                              className="text-[11px] font-semibold text-[#DC2626] hover:underline"
                            >
                              Purgar definitivamente
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
            </div>

            {/* Pestaña lateral derecha fija para desplegar/plegar el visor */}
            {!isPreviewOpen && (
              <button
                type="button"
                onClick={() => setIsPreviewOpen(true)}
                title="Desplegar previsualizador PDF"
                className="fixed right-0 top-1/2 z-30 flex -translate-y-1/2 items-center gap-2 rounded-l-[10px] border border-r-0 border-[#CBD5E1] bg-[#0F172A] px-3 py-3 text-xs font-semibold text-white shadow-lg transition hover:bg-[#1E293B]"
              >
                <span>◀</span>
                <span className="hidden sm:inline">Visor PDF</span>
                {previewFile && <span className="h-2 w-2 rounded-full bg-[#38BDF8]" />}
              </button>
            )}

            {/* Drawer Deslizable de Derecha a Izquierda (Previsualizador PDF) */}
            <aside
              aria-hidden={!isPreviewOpen}
              className={`fixed inset-y-0 right-0 z-40 flex w-full max-w-2xl flex-col border-l border-[#CBD5E1] bg-white shadow-2xl transition-transform duration-300 ease-in-out ${
                isPreviewOpen ? "translate-x-0" : "pointer-events-none translate-x-full"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#CBD5E1] bg-[#F8FAFC] px-5 py-3.5">
                <div className="min-w-0">
                  <h2 className="font-display text-sm font-bold text-[#0F172A]">
                    Previsualizador PDF
                  </h2>
                  {previewFile && (
                    <p className="truncate font-mono text-[11px] text-[#334155]">
                      {previewFile.filename}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2 text-xs font-semibold">
                  {previewFile && (
                    <a
                      href={getVaultFilePreviewUrl(previewFile.id)}
                      target="_blank"
                      rel="noreferrer"
                      className="rounded-[10px] border border-[#CBD5E1] bg-white px-3 py-1.5 text-[#0284C7] hover:bg-[#E0F2FE]/40"
                    >
                      Abrir en pestaña &rarr;
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => setIsPreviewOpen(false)}
                    className="rounded-[10px] border border-[#CBD5E1] bg-white px-3 py-1.5 text-[#334155] hover:bg-slate-100"
                  >
                    Plegar ▸
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsPreviewOpen(false);
                      setPreviewFile(null);
                    }}
                    className="rounded-[10px] bg-[#0F172A] px-3 py-1.5 text-white hover:bg-[#1E293B]"
                  >
                    ✕ Cerrar
                  </button>
                </div>
              </div>

              <div className="flex flex-1 flex-col p-4">
                {previewFile ? (
                  <div className="flex flex-1 flex-col space-y-2">
                    <div className="rounded-[10px] bg-[#F8FAFC] p-2.5 font-mono text-[11px] text-[#334155]">
                      <div className="break-all">SHA-256: {previewFile.sha256_hex}</div>
                    </div>
                    <iframe
                      src={getVaultFilePreviewUrl(previewFile.id)}
                      title={previewFile.filename}
                      className="w-full flex-1 rounded-[10px] border border-[#CBD5E1]"
                    />
                  </div>
                ) : selectedFile ? (
                  <div className="flex flex-1 flex-col items-center justify-center space-y-3 p-6 text-center text-xs text-[#334155]">
                    <div className="w-full rounded-[10px] border border-[#CBD5E1] bg-[#F8FAFC] p-4 text-left font-mono text-[11px]">
                      <div className="font-semibold text-[#0F172A]">{selectedFile.filename}</div>
                      <div className="mt-1">
                        Tamaño: {(selectedFile.size_bytes / 1024).toFixed(1)} KB
                      </div>
                      <div className="mt-1 break-all">SHA-256: {selectedFile.sha256_hex}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setPreviewFile(selectedFile)}
                      className="rounded-[10px] bg-[#0284C7] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0369A1]"
                    >
                      Cargar Previsualización PDF
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-1 items-center justify-center text-center text-xs text-[#334155]">
                    Selecciona un documento y haz doble clic o pulsa &ldquo;Previsualizar PDF&rdquo;.
                  </div>
                )}
              </div>
            </aside>
          </div>
        )}

        {/* TAB 2: REGLAS DE ESTRUCTURA POR NIVEL 1 */}
        {activeTab === "structure" && (
          <div className="grid gap-6 lg:grid-cols-12">
            <section className="space-y-4 rounded-[12px] border border-[#CBD5E1] bg-white p-6 shadow-xs lg:col-span-7">
              <div>
                <h2 className="font-display text-base font-bold text-[#0F172A]">
                  Reglas de Estructura por Carpeta Nivel 1
                </h2>
                <p className="mt-1 text-xs text-[#334155]">
                  Crea libremente tus carpetas Nivel 1 y define las reglas de cada subnivel (lista
                  cerrada, nomenclatura o libre creación).
                </p>
              </div>

              {/* Crear nueva carpeta Nivel 1 siempre disponible */}
              {isAdminOrOwner && (
                <form
                  onSubmit={(e) => handleCreateFolder(e, true)}
                  className="flex gap-2 rounded-[10px] border border-[#CBD5E1] bg-[#F8FAFC] p-3"
                >
                  <input
                    type="text"
                    required
                    value={newRootName}
                    onChange={(e) => setNewRootName(e.target.value)}
                    placeholder="Nueva carpeta Nivel 1 (ej. Empleados, Sucursal_Norte, Contratos...)"
                    className="flex-1 rounded-[10px] border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs outline-none focus:border-[#0284C7]"
                  />
                  <button
                    type="submit"
                    className="shrink-0 rounded-[10px] bg-[#0F172A] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1E293B]"
                  >
                    + Nivel 1
                  </button>
                </form>
              )}

              {schemas.length > 0 && (
                <>
                  <div className="space-y-1 text-xs">
                    <span className="font-semibold text-[#334155]">
                      Selecciona la Carpeta Nivel 1 a configurar:
                    </span>
                    <div className="flex gap-2">
                      <select
                        value={selectedRootId}
                        onChange={(e) => handleSelectSchemaRoot(e.target.value)}
                        className="flex-1 rounded-[10px] border border-[#CBD5E1] bg-white px-3 py-2 font-mono text-xs font-semibold"
                      >
                        {schemas.map((s) => (
                          <option key={s.root_folder_id} value={s.root_folder_id}>
                            {s.root_folder_path}
                          </option>
                        ))}
                      </select>
                      {isAdminOrOwner && selectedRootId && (
                        <button
                          type="button"
                          onClick={() => {
                            const foundFolder = folders.find((f) => f.id === selectedRootId);
                            if (foundFolder) handleRequestDeleteFolder(foundFolder);
                          }}
                          title="Eliminar esta carpeta Nivel 1 (solo si está vacía)"
                          className="shrink-0 rounded-[10px] border border-[#DC2626]/40 bg-white px-3 py-2 text-xs font-semibold text-[#DC2626] hover:bg-[#FEF2F2]"
                        >
                          Eliminar
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Botón de Ayuda con Ejemplo Multi-Nivel */}
                  <div className="rounded-[10px] border border-[#CBD5E1] bg-[#F8FAFC] p-3 text-xs">
                    <button
                      type="button"
                      onClick={() => setShowExamples(!showExamples)}
                      className="flex w-full items-center justify-between font-semibold text-[#0284C7]"
                    >
                      <span>💡 Ayuda: ¿Cómo configurar los niveles? (Ver ejemplo Contratos)</span>
                      <span>{showExamples ? "▾" : "▸"}</span>
                    </button>
                    {showExamples && (
                      <div className="mt-3 space-y-2.5 border-t border-[#CBD5E1] pt-2.5 text-[11px] leading-relaxed text-[#334155]">
                        <p>
                          <strong>1. Carpetas Maestras (Nivel 1):</strong> Se crean aquí para
                          evitar que los usuarios inventen carpetas raíz sin control en el
                          Explorador.
                        </p>
                        <p>
                          <strong>2. Herencia automática por nivel:</strong> Cada regla que defines
                          (Nivel 2, Nivel 3, Nivel 4…) aplica automáticamente a{" "}
                          <strong>todas las carpetas ya creadas y futuras</strong> en esa
                          profundidad debajo del Nivel 1. Por ejemplo, si defines que el{" "}
                          <strong>Nivel 3</strong> sea <em>Año (4 dígitos)</em>, cualquier carpeta
                          ya existente en Nivel 2 exigirá un año de 4 dígitos cuando alguien cree una
                          subcarpeta dentro de ella.
                        </p>
                        <ul className="list-disc space-y-1 pl-4">
                          <li>
                            <strong>Lista cerrada (Catálogo):</strong> El usuario solo puede elegir
                            entre las opciones que agregues.
                          </li>
                          <li>
                            <strong>Nomenclatura validada:</strong> El usuario escribe el nombre
                            siguiendo un formato (ej. Año de 4 dígitos, RFC o código).
                          </li>
                          <li>
                            <strong>Libre creación:</strong> El usuario puede nombrar la carpeta
                            libremente.
                          </li>
                        </ul>
                        <div className="rounded-[10px] border border-[#CBD5E1] bg-white p-3 font-mono text-[11px] text-[#0F172A]">
                          <div className="mb-1 font-sans font-semibold text-[#1E3A8A]">
                            Ejemplo práctico (Carpeta Nivel 1: Contratos):
                          </div>
                          <div>Nivel 1: Contratos (Raíz)</div>
                          <div>Nivel 2 (Región — Lista cerrada): [Norte, Sur, Oriente, Poniente]</div>
                          <div>
                            Nivel 3 (Sucursal — Lista cerrada): [Sucursal 238, Sucursal 546, Sucursal
                            876]
                          </div>
                          <div>Nivel 4 (Depto — Lista cerrada): [RH, Legal]</div>
                          <div>
                            Nivel 5 (Expediente — Nomenclatura / Libre): [Empleado 3455, Empleado
                            6545]
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  <form
                    onSubmit={handleEvaluateAndSaveSchema}
                    className="space-y-3 border-t border-[#CBD5E1] pt-4"
                  >
                    <div className="flex items-center justify-between">
                      <h3 className="font-display text-sm font-bold text-[#0F172A]">
                        Reglas por Subnivel (Nivel 2+)
                      </h3>
                      {schemaLevels.length < 6 && (
                        <button
                          type="button"
                          onClick={() => {
                            const nextLvl = schemaLevels.length + 2;
                            setSchemaLevels([
                              ...schemaLevels,
                              {
                                level: nextLvl,
                                mode: "FREE",
                                label: `Nivel ${nextLvl}`,
                                allowed_values: [],
                                require_delete_confirmation: nextLvl <= 3,
                              },
                            ]);
                          }}
                          className="text-xs font-semibold text-[#0284C7] hover:underline"
                        >
                          + Agregar nivel (Nivel {schemaLevels.length + 2})
                        </button>
                      )}
                    </div>

                    {schemaLevels.map((lv, idx) => (
                      <div
                        key={idx}
                        className="space-y-2 rounded-[10px] border border-[#CBD5E1] bg-[#F8FAFC] p-3 text-xs"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-semibold text-[#0F172A]">
                            Nivel {idx + 2}
                          </span>
                          <input
                            type="text"
                            value={lv.label}
                            onChange={(e) => {
                              const next = [...schemaLevels];
                              next[idx] = { ...lv, label: e.target.value };
                              setSchemaLevels(next);
                              setImpactReport(null);
                            }}
                            placeholder="Etiqueta (ej. Año)"
                            className="flex-1 rounded-[10px] border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs"
                          />
                          <select
                            value={lv.mode}
                            onChange={(e) => {
                              const next = [...schemaLevels];
                              next[idx] = {
                                ...lv,
                                mode: e.target.value as "CATALOG" | "PATTERN" | "FREE",
                              };
                              setSchemaLevels(next);
                              setImpactReport(null);
                            }}
                            className="rounded-[10px] border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs font-semibold"
                          >
                            <option value="CATALOG">Lista cerrada (Catálogo)</option>
                            <option value="PATTERN">Nomenclatura validada</option>
                            <option value="FREE">Libre creación</option>
                          </select>
                          <button
                            type="button"
                            onClick={() => {
                              setSchemaLevels(schemaLevels.filter((_, i) => i !== idx));
                              setImpactReport(null);
                            }}
                            className="font-semibold text-[#DC2626]"
                          >
                            Quitar
                          </button>
                        </div>

                        {lv.mode === "CATALOG" && (
                          <div className="space-y-2">
                            <div className="flex gap-2">
                              <input
                                type="text"
                                value={catalogDrafts[idx] || ""}
                                onChange={(e) =>
                                  setCatalogDrafts({ ...catalogDrafts, [idx]: e.target.value })
                                }
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") {
                                    e.preventDefault();
                                    handleAddCatalogOption(idx);
                                  }
                                }}
                                placeholder="Escribe una opción (ej. Norte) y pulsa Agregar"
                                className="flex-1 rounded-[10px] border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs"
                              />
                              <button
                                type="button"
                                onClick={() => handleAddCatalogOption(idx)}
                                className="shrink-0 rounded-[10px] bg-[#0284C7] px-3 py-1 text-xs font-semibold text-white hover:bg-[#0369A1]"
                              >
                                + Agregar
                              </button>
                            </div>
                            {lv.allowed_values.length > 0 && (
                              <div className="flex flex-wrap gap-1.5">
                                {lv.allowed_values.map((opt) => (
                                  <span
                                    key={opt}
                                    className="inline-flex items-center gap-1.5 rounded-full bg-[#E0F2FE] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#1E3A8A]"
                                  >
                                    {opt}
                                    <button
                                      type="button"
                                      onClick={() => handleRemoveCatalogOption(idx, opt)}
                                      className="text-[#DC2626] hover:text-[#991B1B]"
                                      title="Quitar opción"
                                    >
                                      ✕
                                    </button>
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        )}

                        {lv.mode === "PATTERN" && (
                          <div className="space-y-2">
                            <select
                              value={lv.pattern_key || "YEAR"}
                              onChange={(e) => {
                                const next = [...schemaLevels];
                                next[idx] = { ...lv, pattern_key: e.target.value };
                                setSchemaLevels(next);
                                setImpactReport(null);
                              }}
                              className="w-full rounded-[10px] border border-[#CBD5E1] bg-white px-2.5 py-1 text-xs"
                            >
                              <option value="YEAR">Año (4 dígitos, ej. 2026)</option>
                              <option value="RFC">RFC mexicano (12 o 13 caracteres)</option>
                              <option value="YYYY_MM">Año-Mes (ej. 2026-12)</option>
                              <option value="ALPHANUM_CODE">Código alfanumérico (ej. EMP-001)</option>
                              <option value="CUSTOM_REGEX">Nomenclatura personalizada (Regex)</option>
                            </select>
                            {lv.pattern_key === "CUSTOM_REGEX" && (
                              <input
                                type="text"
                                value={lv.custom_regex || ""}
                                onChange={(e) => {
                                  const next = [...schemaLevels];
                                  next[idx] = { ...lv, custom_regex: e.target.value };
                                  setSchemaLevels(next);
                                  setImpactReport(null);
                                }}
                                placeholder="Ej. ^EXP-\d{4}$"
                                className="w-full rounded-[10px] border border-[#CBD5E1] bg-white px-2.5 py-1 font-mono text-xs"
                              />
                            )}
                          </div>
                        )}

                        <label className="flex items-center gap-2 pt-1 text-[11px] text-[#334155]">
                          <input
                            type="checkbox"
                            checked={
                              lv.require_delete_confirmation ?? idx + 2 <= 3
                            }
                            onChange={(e) => {
                              const next = [...schemaLevels];
                              next[idx] = {
                                ...lv,
                                require_delete_confirmation: e.target.checked,
                              };
                              setSchemaLevels(next);
                            }}
                          />
                          <span>Exigir escribir el nombre de la carpeta al eliminar (Nivel {idx + 2})</span>
                        </label>
                      </div>
                    ))}

                    <label className="flex items-center gap-2 text-xs text-[#334155]">
                      <input
                        type="checkbox"
                        checked={allowExtraDepth}
                        onChange={(e) => {
                          setAllowExtraDepth(e.target.checked);
                          setImpactReport(null);
                        }}
                      />
                      <span>
                        Permitir crear subcarpetas adicionales debajo del último nivel definido
                      </span>
                    </label>

                    {impactReport && impactReport.non_compliant_count > 0 ? (
                      <div className="space-y-3 rounded-[10px] border border-[#D97706] bg-[#FFFBEB] p-4 text-xs text-[#92400E]">
                        <div className="font-bold">
                          ⚠ Advertencia de impacto: {impactReport.non_compliant_count} carpeta(s)
                          existente(s) dejarán de cumplir la nueva regla
                        </div>
                        <p>
                          Ningún archivo ni carpeta será borrado ni movido, pero quedarán marcadas
                          como <strong>Fuera de regla (⚠)</strong> en el explorador:
                        </p>
                        <ul className="max-h-32 space-y-1 overflow-y-auto font-mono text-[11px]">
                          {impactReport.non_compliant_folders.map((item) => (
                            <li key={item.folder_id}>
                              • {item.full_path} — {item.reason}
                            </li>
                          ))}
                        </ul>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={handleConfirmSchemaSave}
                            disabled={savingConfig}
                            className="rounded-[10px] bg-[#D97706] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#B45309]"
                          >
                            Entiendo, aplicar nueva regla
                          </button>
                          <button
                            type="button"
                            onClick={() => setImpactReport(null)}
                            className="rounded-[10px] border border-[#CBD5E1] bg-white px-3.5 py-2 text-xs font-semibold text-[#334155]"
                          >
                            Cancelar
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="submit"
                        disabled={!isAdminOrOwner || savingConfig}
                        className="rounded-[10px] bg-[#0284C7] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0369A1] disabled:bg-slate-300"
                      >
                        {savingConfig ? "Guardando..." : "Evaluar Impacto y Guardar Regla"}
                      </button>
                    )}
                  </form>
                </>
              )}
            </section>

            {/* Columna Derecha: Visualizador de Árbol en Vivo */}
            <aside className="space-y-4 rounded-[12px] border border-[#CBD5E1] bg-[#0F172A] p-6 text-white shadow-xs lg:col-span-5 lg:sticky lg:top-20 lg:self-start">
              <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-3">
                <div>
                  <h2 className="font-display text-sm font-bold text-white">
                    Vista Previa del Árbol de Carpetas
                  </h2>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    Así se verá y comportará la jerarquía según tus reglas actuales.
                  </p>
                </div>
                <span className="rounded-full bg-[#38BDF8]/15 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-[#38BDF8]">
                  En vivo
                </span>
              </div>

              {schemas.length === 0 ? (
                <p className="py-6 text-center text-xs text-slate-400">
                  Crea tu primera Carpeta Nivel 1 para previsualizar su árbol de estructura.
                </p>
              ) : (
                <div className="space-y-1.5 font-mono text-xs">
                  {/* Raíz Nivel 1 */}
                  <div className="flex items-center gap-2 rounded-md bg-slate-800/80 px-2.5 py-1.5 font-semibold text-[#38BDF8]">
                    <span>📁</span>
                    <span>
                      {schemas.find((s) => s.root_folder_id === selectedRootId)?.root_folder_path ||
                        "/Nivel_1"}
                    </span>
                    <span className="ml-auto rounded bg-slate-700 px-1.5 py-0.5 text-[10px] text-slate-200">
                      Nivel 1 (Raíz)
                    </span>
                  </div>

                  {/* Subniveles (Nivel 2+) */}
                  {schemaLevels.length === 0 ? (
                    <div className="pl-4 pt-2 text-[11px] text-slate-400">
                      {allowExtraDepth
                        ? "└── 📁 <Cualquier subcarpeta libre (sin restricciones)>"
                        : "└── 🔒 Sin subniveles permitidos (solo archivos directos)"}
                    </div>
                  ) : (
                    <div className="space-y-2 pt-1">
                      {schemaLevels.map((lv, idx) => {
                        const indentPx = (idx + 1) * 16;
                        const modeBadge =
                          lv.mode === "CATALOG"
                            ? "Catálogo"
                            : lv.mode === "PATTERN"
                              ? lv.pattern_key || "Patrón"
                              : "Libre";
                        const sampleName =
                          lv.mode === "CATALOG"
                            ? lv.allowed_values[0] || "<Sin opciones aún>"
                            : lv.mode === "PATTERN"
                              ? lv.pattern_key === "YEAR"
                                ? "2026"
                                : lv.pattern_key === "RFC"
                                  ? "GOME850412AB1"
                                  : lv.pattern_key === "YYYY_MM"
                                    ? "2026-12"
                                    : lv.pattern_key === "ALPHANUM_CODE"
                                      ? "EMP-001"
                                      : lv.custom_regex || "<Patrón>"
                              : `<${lv.label || "Carpeta libre"}>`;

                        return (
                          <div key={idx} style={{ paddingLeft: `${indentPx}px` }} className="space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5 rounded bg-slate-900/80 px-2 py-1">
                              <span className="text-slate-500">├──</span>
                              <span>📁</span>
                              <span className="font-semibold text-white">{sampleName}</span>
                              <span className="text-[10px] text-slate-400">
                                ({lv.label || `Nivel ${idx + 2}`})
                              </span>
                              <span className="ml-auto rounded bg-[#0284C7]/25 px-1.5 py-0.5 text-[10px] text-[#38BDF8]">
                                N{idx + 2} · {modeBadge}
                              </span>
                            </div>

                            {lv.mode === "CATALOG" && lv.allowed_values.length > 1 && (
                              <div className="space-y-0.5 pl-6 text-[11px] text-slate-400">
                                {lv.allowed_values.slice(1, 4).map((extraOpt) => (
                                  <div key={extraOpt} className="flex items-center gap-1.5">
                                    <span className="text-slate-600">├──</span>
                                    <span>📁 {extraOpt}</span>
                                  </div>
                                ))}
                                {lv.allowed_values.length > 4 && (
                                  <div className="pl-5 text-[10px] text-slate-500">
                                    + {lv.allowed_values.length - 4} opción(es) más…
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}

                      {/* Indicador de profundidad final */}
                      <div
                        style={{ paddingLeft: `${(schemaLevels.length + 1) * 16}px` }}
                        className="pt-1 text-[11px]"
                      >
                        {allowExtraDepth ? (
                          <span className="text-[#059669]">
                            └── 📁 &lt;Subcarpetas adicionales permitidas&gt;
                          </span>
                        ) : (
                          <span className="text-[#FBBF24]">
                            └── 🔒 Nivel máximo (no permite más subcarpetas)
                          </span>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </aside>
          </div>
        )}

        {/* TAB 3: CUSTODIA DE ALMACENAMIENTO */}
        {activeTab === "custody" && (
          <div className="mx-auto max-w-3xl">
            <form
              onSubmit={handleSaveCustodyConfig}
              className="space-y-4 rounded-[12px] border border-[#CBD5E1] bg-white p-6 shadow-xs"
            >
              <h2 className="font-display text-base font-bold text-[#0F172A]">
                Custodia del Almacenamiento
              </h2>
              <div className="space-y-3 text-xs">
                <label className="flex cursor-pointer items-start gap-3 rounded-[10px] border border-[#CBD5E1] p-3.5">
                  <input
                    type="radio"
                    name="custody"
                    checked={custodyMode === "FIDESIGN_GCS"}
                    onChange={() => setCustodyMode("FIDESIGN_GCS")}
                  />
                  <div>
                    <div className="font-semibold text-[#0F172A]">
                      Custodia FideSign (Google Cloud Storage Dedicado)
                    </div>
                    <p className="mt-1 text-[#334155]">
                      Bucket independiente aprovisionado con nuestra Service Account, cifrado
                      AES-256-GCM por objeto y Crypto-Shredding en purga.
                    </p>
                    {config?.gcs_bucket_name && (
                      <p className="mt-1 font-mono text-[11px] text-[#059669]">
                        Bucket activo: {config.gcs_bucket_name}{" "}
                        {config.dedicated_bucket_active ? "(Dedicado)" : "(Aislado por prefijo)"}
                      </p>
                    )}
                  </div>
                </label>

                <label className="flex cursor-pointer items-start gap-3 rounded-[10px] border border-[#CBD5E1] p-3.5">
                  <input
                    type="radio"
                    name="custody"
                    checked={custodyMode === "GOOGLE_DRIVE"}
                    onChange={() => setCustodyMode("GOOGLE_DRIVE")}
                  />
                  <div>
                    <div className="font-semibold text-[#0F172A]">
                      Custodia Privada: Google Drive Corporativo (Fase 2)
                    </div>
                    <p className="mt-1 text-[#334155]">
                      Conexión OAuth con mínimo privilegio (<code>drive.file</code>) y tokens
                      cifrados AES-256-GCM. FideSign conserva solo hashes SHA-256 y bitácora.
                    </p>
                  </div>
                </label>

                <label className="flex cursor-pointer items-start gap-3 rounded-[10px] border border-[#CBD5E1] p-3.5">
                  <input
                    type="radio"
                    name="custody"
                    checked={custodyMode === "ONEDRIVE"}
                    onChange={() => setCustodyMode("ONEDRIVE")}
                  />
                  <div>
                    <div className="font-semibold text-[#0F172A]">
                      Custodia Privada: Microsoft OneDrive / SharePoint (Fase 2)
                    </div>
                    <p className="mt-1 text-[#334155]">
                      Carpeta dedicada de aplicación con Microsoft Graph y verificación de
                      integridad respaldada por FideSign.
                    </p>
                  </div>
                </label>

                {(custodyMode === "GOOGLE_DRIVE" || custodyMode === "ONEDRIVE") && (
                  <input
                    type="text"
                    value={externalRootId}
                    onChange={(e) => setExternalRootId(e.target.value)}
                    placeholder="ID de carpeta raíz en Drive / OneDrive (opcional)"
                    className="w-full rounded-[10px] border border-[#CBD5E1] px-3 py-2 font-mono text-xs"
                  />
                )}
              </div>

              <button
                type="submit"
                disabled={!isAdminOrOwner || savingConfig}
                className="rounded-[10px] bg-[#0F172A] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1E293B] disabled:bg-slate-300"
              >
                {savingConfig ? "Guardando..." : "Guardar Modo de Custodia"}
              </button>
            </form>
          </div>
        )}

        {/* TAB 3: ROLES, ACCESOS Y EXPORTACIÓN */}
        {activeTab === "roles" && (
          <div className="space-y-6">
            <div className="rounded-[10px] border border-[#D97706]/40 bg-[#FFFBEB] p-4 text-xs text-[#92400E]">
              <strong>Principio Deny-by-Default y Deslinde de Responsabilidad:</strong> Todo usuario
              nuevo (salvo el Administrador de la Empresa) inicia sin acceso a carpetas hasta que
              se le asigne explícitamente. La empresa cliente es responsable de la configuración de
              permisos de sus usuarios; cada cambio queda registrado en la bitácora auditable.
            </div>

            {isAdminOrOwner && (
              <section className="space-y-4 rounded-[12px] border border-[#CBD5E1] bg-white p-6 shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-display text-base font-bold text-[#0F172A]">
                    Asignar Acceso por Caso de Uso o Permisos Personalizados
                  </h2>
                  <div className="flex gap-2">
                    <a
                      href={getVaultAclsExportUrl("csv")}
                      className="rounded-[10px] border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC]"
                    >
                      Exportar Matriz CSV
                    </a>
                    <a
                      href={getVaultAclsExportUrl("json")}
                      className="rounded-[10px] border border-[#CBD5E1] bg-white px-3 py-1.5 text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC]"
                    >
                      Exportar JSON
                    </a>
                  </div>
                </div>

                <form onSubmit={handleGrantAcl} className="space-y-4">
                  <div className="grid gap-3 sm:grid-cols-4">
                    <input
                      type="email"
                      required
                      value={aclEmail}
                      onChange={(e) => setAclEmail(e.target.value)}
                      placeholder="usuario@empresa.mx"
                      className="rounded-[10px] border border-[#CBD5E1] px-3 py-2 text-xs"
                    />
                    <input
                      type="text"
                      value={aclFullName}
                      onChange={(e) => setAclFullName(e.target.value)}
                      placeholder="Nombre (si es nuevo)"
                      className="rounded-[10px] border border-[#CBD5E1] px-3 py-2 text-xs"
                    />
                    <select
                      value={aclFolderId}
                      onChange={(e) => setAclFolderId(e.target.value)}
                      className="rounded-[10px] border border-[#CBD5E1] bg-white px-3 py-2 text-xs"
                    >
                      <option value="">/* Todas las carpetas (Raíz)</option>
                      {folders.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.full_path}
                        </option>
                      ))}
                    </select>
                    <select
                      value={aclPreset}
                      onChange={(e) => handlePresetSelect(e.target.value)}
                      className="rounded-[10px] border border-[#CBD5E1] bg-white px-3 py-2 text-xs font-semibold"
                    >
                      {ROLE_PRESETS_INFO.map((p) => (
                        <option key={p.code} value={p.code}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex flex-wrap items-center gap-4 text-xs">
                    <label className="flex items-center gap-1.5 font-semibold text-[#0284C7]">
                      <input
                        type="checkbox"
                        checked={customPerms}
                        onChange={(e) => setCustomPerms(e.target.checked)}
                      />
                      Personalizar permisos manualmente:
                    </label>
                    {[
                      ["Ver / Previsualizar", permRead, setPermRead],
                      ["Subir / Crear", permWrite, setPermWrite],
                      ["Firmar", permSign, setPermSign],
                      ["Enviar a Papelera", permTrash, setPermTrash],
                      ["Purgar Definitivo", permPurge, setPermPurge],
                    ].map(([label, val, setter]) => (
                      <label key={label as string} className="flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          disabled={!customPerms}
                          checked={val as boolean}
                          onChange={(e) => (setter as (v: boolean) => void)(e.target.checked)}
                        />
                        <span>{label as string}</span>
                      </label>
                    ))}
                  </div>

                  <button
                    type="submit"
                    className="rounded-[10px] bg-[#0284C7] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0369A1]"
                  >
                    Otorgar Acceso
                  </button>
                </form>
              </section>
            )}

            {/* Matriz de Accesos Activos */}
            <section className="space-y-3 rounded-[12px] border border-[#CBD5E1] bg-white p-6 shadow-xs">
              <h2 className="font-display text-base font-bold text-[#0F172A]">
                Matriz de Privilegios ({acls.length})
              </h2>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#CBD5E1] text-[#334155]">
                    <tr>
                      <th className="py-2 pr-3">Usuario</th>
                      <th className="py-2 pr-3">Carpeta</th>
                      <th className="py-2 pr-3">Rol</th>
                      <th className="py-2 pr-3">Permisos (Ver/Subir/Firmar/Papelera/Purga)</th>
                      <th className="py-2">Acción</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {acls.map((a) => (
                      <tr key={a.id}>
                        <td className="py-2 pr-3 font-mono">{a.user_email}</td>
                        <td className="py-2 pr-3 font-mono">{a.folder_path}</td>
                        <td className="py-2 pr-3 font-semibold">{a.role_preset}</td>
                        <td className="py-2 pr-3 font-mono">
                          {[a.can_read, a.can_write, a.can_sign, a.can_soft_delete, a.can_purge]
                            .map((v) => (v ? "✓" : "✕"))
                            .join(" / ")}
                        </td>
                        <td className="py-2">
                          <button
                            type="button"
                            onClick={() => handleRevokeAcl(a.id)}
                            className="font-semibold text-[#DC2626] hover:underline"
                          >
                            Revocar
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Bitácora de Auditoría */}
            <section className="space-y-3 rounded-[12px] border border-[#CBD5E1] bg-white p-6 shadow-xs">
              <h2 className="font-display text-base font-bold text-[#0F172A]">
                Bitácora de Accesos y Purgas ({auditLogs.length})
              </h2>
              <div className="max-h-60 space-y-1.5 overflow-y-auto text-xs">
                {auditLogs.map((ev) => (
                  <div
                    key={ev.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-[#CBD5E1] bg-[#F8FAFC] px-3 py-2"
                  >
                    <div>
                      <span className="font-mono font-semibold text-[#0F172A]">{ev.action}</span>{" "}
                      <span className="text-[#334155]">→ {ev.target_ref}</span>
                      {ev.actor_email && (
                        <span className="ml-2 text-[#334155]">por {ev.actor_email}</span>
                      )}
                    </div>
                    <span className="font-mono text-[11px] text-[#334155]">
                      {new Date(ev.occurred_at).toLocaleString("es-MX")}
                    </span>
                  </div>
                ))}
              </div>
            </section>

          </div>
        )}
      </main>

      {/* Modal Confirmación Tipo Google para Borrado Definitivo */}
      {(vaultTrashChallenge || vaultDeletionCert) && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          {vaultDeletionCert ? (
            <div className="w-full max-w-md space-y-4 rounded-[12px] border border-emerald-300 bg-white p-6 shadow-lg">
              <h3 className="font-display text-lg font-bold text-emerald-800">
                Papelera de Bóveda Vaciada
              </h3>
              <p className="text-xs leading-relaxed text-[#334155]">
                Se ejecutó <strong>Crypto-Shredding AES-256-GCM (NIST SP 800-88)</strong> sobre{" "}
                <strong>{vaultDeletionCert.total_files}</strong> archivo(s). Folio:{" "}
                <code className="font-mono text-[#0F172A]">{vaultDeletionCert.folio}</code>.
              </p>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setVaultDeletionCert(null)}
                  className="rounded-[10px] border border-[#CBD5E1] px-4 py-2 text-xs font-semibold text-[#334155]"
                >
                  Cerrar
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadDeletionCertificatePdf(vaultDeletionCert.id, vaultDeletionCert.folio)
                  }
                  className="rounded-[10px] bg-[#0284C7] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0369A1]"
                >
                  Descargar Acta de Borrado (PDF)
                </button>
              </div>
            </div>
          ) : vaultTrashChallenge ? (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setEmptyingVaultTrash(true);
                setError(null);
                try {
                  const res = await emptyVaultTrash(vaultTrashInput);
                  setVaultTrashChallenge(null);
                  setVaultTrashInput("");
                  setVaultDeletionCert(res.certificate);
                  await refreshFiles(selectedFolderId, showTrash);
                } catch (err) {
                  setError(err instanceof Error ? err.message : "Error al vaciar papelera.");
                } finally {
                  setEmptyingVaultTrash(false);
                }
              }}
              className="w-full max-w-md space-y-4 rounded-[12px] border border-[#DC2626]/40 bg-white p-6 shadow-lg"
            >
              <h3 className="font-display text-lg font-bold text-[#DC2626]">
                Vaciar Papelera de Bóveda (Crypto-Shredding)
              </h3>
              <p className="text-xs leading-relaxed text-[#334155]">
                Se destruirán las llaves DEK y todas las versiones en GCS de los archivos en papelera conforme a{" "}
                <strong>NIST SP 800-88 Rev. 1</strong>. Se emitirá un <strong>Acta de Borrado PDF</strong> irrecuperable.
              </p>
              <label className="block space-y-1.5 text-xs">
                <span className="font-semibold text-[#0F172A]">
                  Escribe la palabra variable{" "}
                  <code className="rounded bg-rose-50 px-1.5 py-0.5 font-mono text-[#DC2626]">
                    {vaultTrashChallenge.challenge_word}
                  </code>{" "}
                  para confirmar:
                </span>
                <input
                  type="text"
                  required
                  value={vaultTrashInput}
                  onChange={(e) => setVaultTrashInput(e.target.value)}
                  placeholder={vaultTrashChallenge.challenge_word}
                  className="w-full rounded-[10px] border border-[#CBD5E1] px-3 py-2 font-mono text-xs uppercase outline-none focus:border-[#DC2626]"
                />
              </label>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setVaultTrashChallenge(null);
                    setVaultTrashInput("");
                  }}
                  className="rounded-[10px] border border-[#CBD5E1] px-4 py-2 text-xs font-semibold text-[#334155]"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={
                    emptyingVaultTrash ||
                    vaultTrashInput.trim().toUpperCase() !== vaultTrashChallenge.challenge_word
                  }
                  className="rounded-[10px] bg-[#DC2626] px-4 py-2 text-xs font-semibold text-white disabled:bg-slate-300"
                >
                  {emptyingVaultTrash ? "Destruyendo..." : "Vaciar y Emitir Acta"}
                </button>
              </div>
            </form>
          ) : null}
        </div>
      )}

      {purgeTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <form
            onSubmit={handleConfirmPurge}
            className="w-full max-w-md space-y-4 rounded-[12px] border border-[#DC2626]/40 bg-white p-6 shadow-lg"
          >
            <h3 className="font-display text-lg font-bold text-[#DC2626]">
              Destrucción Definitiva (Crypto-Shredding)
            </h3>
            <p className="text-xs leading-relaxed text-[#334155]">
              Vas a purgar definitivamente <strong>{purgeTarget.filename}</strong>. Se destruirá la
              llave de cifrado DEK y todas las versiones en Google Cloud Storage conforme a{" "}
              <strong>NIST SP 800-88</strong>. Esta acción es irreversible y el documento dejará de
              existir físicamente.
            </p>
            <label className="block space-y-1.5 text-xs">
              <span className="font-semibold text-[#0F172A]">
                Escribe exactamente{" "}
                <code className="font-mono text-[#DC2626]">ELIMINAR DEFINITIVAMENTE</code> para
                continuar:
              </span>
              <input
                type="text"
                required
                value={purgeText}
                onChange={(e) => setPurgeText(e.target.value)}
                placeholder="ELIMINAR DEFINITIVAMENTE"
                className="w-full rounded-[10px] border border-[#CBD5E1] px-3 py-2 font-mono text-xs outline-none focus:border-[#DC2626]"
              />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setPurgeTarget(null);
                  setPurgeText("");
                }}
                className="rounded-[10px] border border-[#CBD5E1] px-4 py-2 text-xs font-semibold text-[#334155]"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={purging || purgeText.trim() !== "ELIMINAR DEFINITIVAMENTE"}
                className="rounded-[10px] bg-[#DC2626] px-4 py-2 text-xs font-semibold text-white disabled:bg-slate-300"
              >
                {purging ? "Destruyendo..." : "Purgar Definitivamente"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Confirmación para Eliminar Carpeta */}
      {deleteFolderTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4">
          <form
            onSubmit={handleConfirmDeleteFolder}
            className="w-full max-w-md space-y-4 rounded-[12px] border border-[#DC2626]/40 bg-white p-6 shadow-lg"
          >
            <h3 className="font-display text-lg font-bold text-[#DC2626]">
              Eliminar Carpeta
            </h3>
            <p className="text-xs leading-relaxed text-[#334155]">
              Vas a eliminar la carpeta{" "}
              <code className="font-mono font-semibold text-[#0F172A]">
                {deleteFolderTarget.full_path}
              </code>{" "}
              (y sus subcarpetas vacías). Solo procederá si no contiene archivos activos ni en
              Papelera.
            </p>

            {doesFolderRequireNameConfirmation(deleteFolderTarget) && (
              <label className="block space-y-1.5 text-xs">
                <span className="font-semibold text-[#0F172A]">
                  Para confirmar, escribe exactamente{" "}
                  <code className="font-mono text-[#DC2626]">{deleteFolderTarget.name}</code>:
                </span>
                <input
                  type="text"
                  required
                  value={deleteFolderConfirmText}
                  onChange={(e) => setDeleteFolderConfirmText(e.target.value)}
                  placeholder={deleteFolderTarget.name}
                  className="w-full rounded-[10px] border border-[#CBD5E1] px-3 py-2 font-mono text-xs outline-none focus:border-[#DC2626]"
                />
              </label>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setDeleteFolderTarget(null);
                  setDeleteFolderConfirmText("");
                }}
                className="rounded-[10px] border border-[#CBD5E1] px-4 py-2 text-xs font-semibold text-[#334155]"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={
                  deletingFolder ||
                  (doesFolderRequireNameConfirmation(deleteFolderTarget) &&
                    deleteFolderConfirmText.trim() !== deleteFolderTarget.name)
                }
                className="rounded-[10px] bg-[#DC2626] px-4 py-2 text-xs font-semibold text-white disabled:bg-slate-300"
              >
                {deletingFolder ? "Eliminando..." : "Eliminar Carpeta"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
