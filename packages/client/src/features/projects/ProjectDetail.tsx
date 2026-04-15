/**
 * ProjectDetail (#55) — Full page project detail with tabs:
 * Tasks, Files, Team, Pipeline. Includes edit/delete, drag&drop file upload.
 */

import { useState, useEffect, useCallback, type DragEvent, type FormEvent } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import type { ProjectRow, ProjectFileRow, ProjectStatus } from '@shared/types';
import { useProjectStore } from '../../stores/projectStore';
import { useTeamStore } from '../../stores/teamStore';
import { api } from '../../lib/api';
import type { ApiResponse } from '../../lib/api';
import { PipelineView } from './PipelineView';
import { TaskDashboard } from '../tasks/TaskDashboard';

type DetailTab = 'tasks' | 'files' | 'team' | 'pipeline';

const TABS: Array<{ key: DetailTab; label: string }> = [
  { key: 'tasks', label: 'Tasks' },
  { key: 'files', label: 'Files' },
  { key: 'team', label: 'Team' },
  { key: 'pipeline', label: 'Pipeline' },
];

const STATUS_CONFIG: Record<ProjectStatus, { color: string; label: string }> = {
  planning: { color: '#6b7280', label: 'Planning' },
  active: { color: '#22c55e', label: 'Active' },
  paused: { color: '#f59e0b', label: 'Paused' },
  completed: { color: '#3b82f6', label: 'Completed' },
};

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

function formatDate(date: Date | string): string {
  return new Date(date).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function ProjectDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const projects = useProjectStore((s) => s.projects);
  const teams = useTeamStore((s) => s.teams);

  const [tab, setTab] = useState<DetailTab>('tasks');
  const [isEditing, setIsEditing] = useState(false);
  const [editName, setEditName] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  // Files
  const [files, setFiles] = useState<ProjectFileRow[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [isUploading, setIsUploading] = useState(false);

  const project = projects.find((p) => p.id === id) ?? null;
  const projectTeams = teams.filter((t) => t.projectId === id);

  const fetchFiles = useCallback(async () => {
    if (!id) return;
    try {
      const res = await api.get<ApiResponse<ProjectFileRow[]>>(`/projects/${id}/files`);
      setFiles(res.data);
    } catch {
      // ignore
    }
  }, [id]);

  useEffect(() => {
    fetchFiles();
  }, [fetchFiles]);

  if (!project) {
    return (
      <div className="flex h-screen items-center justify-center bg-[var(--color-bg)]">
        <div className="text-center">
          <p className="text-sm text-[var(--color-text-muted)]">Project not found</p>
          <button
            onClick={() => navigate('/projects')}
            className="mt-2 text-xs text-[var(--color-primary)] hover:underline"
          >
            Back to Projects
          </button>
        </div>
      </div>
    );
  }

  const status = STATUS_CONFIG[project.status];

  // ─── Edit ──────────────────────────────────────────
  const startEdit = () => {
    setEditName(project.name);
    setEditDescription(project.description ?? '');
    setIsEditing(true);
  };

  const handleSaveEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editName.trim()) return;
    setIsSaving(true);
    try {
      await api.patch(`/projects/${project.id}`, {
        name: editName.trim(),
        description: editDescription.trim() || null,
      });
      setIsEditing(false);
    } catch (err) {
      console.error('Failed to save:', err);
    } finally {
      setIsSaving(false);
    }
  };

  // ─── Delete ────────────────────────────────────────
  const handleDelete = async () => {
    if (!window.confirm(`Delete project "${project.name}"?`)) return;
    try {
      await api.delete(`/projects/${project.id}`);
      navigate('/projects');
    } catch (err) {
      console.error('Failed to delete:', err);
    }
  };

  // ─── File Upload ───────────────────────────────────
  const uploadFiles = async (fileList: FileList) => {
    setIsUploading(true);
    try {
      for (const file of Array.from(fileList)) {
        const formData = new FormData();
        formData.append('file', file);
        await api.upload(`/projects/${project.id}/files`, formData);
      }
      await fetchFiles();
    } catch (err) {
      console.error('Upload failed:', err);
    } finally {
      setIsUploading(false);
    }
  };

  const handleDragOver = (e: DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = () => setIsDragging(false);

  const handleDrop = (e: DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files.length > 0) {
      uploadFiles(e.dataTransfer.files);
    }
  };

  const handleFileInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      uploadFiles(e.target.files);
    }
  };

  const handleDownload = async (fileId: string, filename: string) => {
    const token = localStorage.getItem('auth_token');
    const res = await fetch(`/api/files/${fileId}/download`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleDeleteFile = async (fileId: string) => {
    try {
      await api.delete(`/files/${fileId}`);
      await fetchFiles();
    } catch (err) {
      console.error('Failed to delete file:', err);
    }
  };

  return (
    <div className="flex h-screen flex-col bg-[var(--color-bg)]">
      {/* Header */}
      <header className="flex h-12 items-center gap-3 border-b border-[var(--color-border)] bg-[var(--color-surface)] px-4">
        <button
          onClick={() => navigate('/projects')}
          className="text-sm text-[var(--color-text-muted)] transition hover:text-[var(--color-text)]"
        >
          &larr;
        </button>
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span
            className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
            style={{ backgroundColor: status.color }}
          />
          <h1 className="truncate text-sm font-semibold text-[var(--color-text)]">
            {project.name}
          </h1>
          <span
            className="shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium text-white"
            style={{ backgroundColor: status.color }}
          >
            {status.label}
          </span>
        </div>
        <button
          onClick={startEdit}
          className="rounded px-2 py-1 text-xs text-[var(--color-text-muted)] transition hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)]"
        >
          Edit
        </button>
        <button
          onClick={handleDelete}
          className="rounded px-2 py-1 text-xs text-[var(--color-text-muted)] transition hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-danger)]"
        >
          Delete
        </button>
      </header>

      {/* Edit form */}
      {isEditing && (
        <form
          onSubmit={handleSaveEdit}
          className="flex items-center gap-2 border-b border-[var(--color-border)] bg-[var(--color-surface)] px-4 py-2"
        >
          <input
            value={editName}
            onChange={(e) => setEditName(e.target.value)}
            className="flex-1 rounded border border-[var(--color-border)] bg-[var(--color-bg)] px-2 py-1 text-sm text-[var(--color-text)] outline-none"
          />
          <input
            value={editDescription}
            onChange={(e) => setEditDescription(e.target.value)}
            placeholder="Description"
            className="flex-1 rounded border border-[var(--color-border)] bg-[var(--color-bg)] px-2 py-1 text-sm text-[var(--color-text)] outline-none"
          />
          <button
            type="submit"
            disabled={isSaving}
            className="rounded bg-[var(--color-primary)] px-3 py-1 text-xs text-white"
          >
            Save
          </button>
          <button
            type="button"
            onClick={() => setIsEditing(false)}
            className="rounded px-3 py-1 text-xs text-[var(--color-text-muted)]"
          >
            Cancel
          </button>
        </form>
      )}

      {/* Tabs */}
      <div className="flex border-b border-[var(--color-border)] bg-[var(--color-surface)]">
        {TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={`px-4 py-2.5 text-xs font-medium transition ${
              tab === t.key
                ? 'border-b-2 border-[var(--color-primary)] text-[var(--color-primary)]'
                : 'text-[var(--color-text-muted)] hover:text-[var(--color-text)]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto max-w-3xl p-4">
          {/* Tasks tab */}
          {tab === 'tasks' && <TaskDashboard projectId={project.id} />}

          {/* Files tab */}
          {tab === 'files' && (
            <div className="space-y-4">
              {/* Drop zone */}
              <div
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
                className={`flex flex-col items-center justify-center rounded-lg border-2 border-dashed p-6 transition ${
                  isDragging
                    ? 'border-[var(--color-primary)] bg-[var(--color-surface-hover)]'
                    : 'border-[var(--color-border)]'
                }`}
              >
                <p className="text-xs text-[var(--color-text-muted)]">
                  {isUploading ? 'Uploading...' : 'Drop files here or'}
                </p>
                <label className="mt-1 cursor-pointer text-xs font-medium text-[var(--color-primary)] hover:underline">
                  browse
                  <input
                    type="file"
                    multiple
                    className="hidden"
                    onChange={handleFileInput}
                    disabled={isUploading}
                  />
                </label>
              </div>

              {/* File list */}
              {files.length === 0 ? (
                <p className="text-center text-xs text-[var(--color-text-muted)]">No files</p>
              ) : (
                <div className="space-y-1">
                  {files.map((f) => (
                    <div
                      key={f.id}
                      className="flex items-center gap-3 rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm text-[var(--color-text)]">{f.filename}</p>
                        <p className="text-[10px] text-[var(--color-text-muted)]">
                          {formatBytes(f.sizeBytes)} &middot; {f.mimeType} &middot;{' '}
                          {formatDate(f.createdAt)}
                        </p>
                      </div>
                      <button
                        onClick={() => handleDownload(f.id, f.filename)}
                        className="shrink-0 text-xs text-[var(--color-primary)] hover:underline"
                      >
                        Download
                      </button>
                      <button
                        onClick={() => handleDeleteFile(f.id)}
                        className="shrink-0 text-xs text-[var(--color-danger)] hover:underline"
                      >
                        Delete
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Team tab */}
          {tab === 'team' && (
            <div>
              {projectTeams.length === 0 ? (
                <p className="text-center text-xs text-[var(--color-text-muted)]">
                  No teams assigned
                </p>
              ) : (
                <div className="space-y-2">
                  {projectTeams.map((team) => (
                    <div
                      key={team.id}
                      className="rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] p-3"
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-medium text-[var(--color-text)]">
                          {team.name}
                        </span>
                        <span className="rounded-full bg-[var(--color-bg)] px-2 py-0.5 text-[10px] font-medium text-[var(--color-text-muted)]">
                          {team.status}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Pipeline tab */}
          {tab === 'pipeline' && <PipelineView project={project} />}
        </div>
      </div>
    </div>
  );
}
