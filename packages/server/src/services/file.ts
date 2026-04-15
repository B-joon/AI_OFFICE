// File Service (#43) — Upload, download, delete with security validation + PDF extraction
import { eq, and } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { writeFile, unlink, stat, readFile } from 'node:fs/promises';
import path from 'node:path';
import { db } from '../db/index.js';
import { projectFiles, projects } from '../db/schema.js';
import { env } from '../lib/env.js';
import { AppError, ERROR_CODES } from '../lib/errors.js';
import { broadcastEvent } from '../ws/event-emitter.js';
import { WS_EVENTS } from '@ai-office/shared';

// ─── Security: blocked executable extensions ────────────

const BLOCKED_EXTENSIONS = new Set([
  '.exe', '.sh', '.bat', '.cmd', '.ps1', '.com', '.msi',
  '.dll', '.so', '.dylib', '.vbs', '.wsf', '.scr', '.pif',
  '.cpl', '.hta', '.inf', '.reg', '.rgs', '.sct', '.wsc',
]);

// ─── Allowed MIME patterns ──────────────────────────────

const ALLOWED_MIME_EXACT = new Set([
  'image/png', 'image/jpeg', 'image/gif', 'image/webp',
  'application/pdf', 'application/zip', 'application/json',
]);

function isAllowedMime(mime: string): boolean {
  if (mime.startsWith('text/')) return true;
  return ALLOWED_MIME_EXACT.has(mime);
}

// ─── Magic byte → MIME mapping for validation ───────────

async function validateMagicBytes(buffer: Buffer, declaredMime: string): Promise<void> {
  // Dynamic ESM import of file-type
  const { fileTypeFromBuffer } = await import('file-type');
  const detected = await fileTypeFromBuffer(buffer);

  // text/* files may not have magic bytes — skip validation
  if (declaredMime.startsWith('text/') && !detected) return;
  // application/json has no magic bytes
  if (declaredMime === 'application/json' && !detected) return;

  if (detected) {
    // Block executables detected by magic bytes
    if (BLOCKED_EXTENSIONS.has(`.${detected.ext}`)) {
      throw new AppError(
        ERROR_CODES.VALIDATION_ERROR,
        `File type blocked: detected as ${detected.ext}`,
        400,
      );
    }
    // Verify magic bytes match declared MIME (within reason)
    if (!isAllowedMime(detected.mime)) {
      throw new AppError(
        ERROR_CODES.VALIDATION_ERROR,
        `Detected MIME type ${detected.mime} is not allowed`,
        400,
      );
    }
  }
}

// ─── PDF text extraction (async, best-effort) ───────────

const MAX_EXTRACTED_TEXT = 50_000;

async function extractPdfText(buffer: Buffer): Promise<string | null> {
  try {
    // pdf-parse is CJS — use dynamic import
    const pdfParse = (await import('pdf-parse')).default;
    const result = await pdfParse(buffer);
    if (!result.text) return null;
    return result.text.length > MAX_EXTRACTED_TEXT
      ? result.text.slice(0, MAX_EXTRACTED_TEXT)
      : result.text;
  } catch {
    // PDF extraction failure is non-fatal
    return null;
  }
}

// ─── Upload file ────────────────────────────────────────

export async function uploadFile(
  projectId: string,
  fileBuffer: Buffer,
  originalFilename: string,
  declaredMime: string,
  uploadedBy: string = 'user',
) {
  // Verify project exists
  const [proj] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.deletedAt, null!)))
    .limit(1);

  if (!proj) {
    throw new AppError(ERROR_CODES.PROJECT_NOT_FOUND, 'Project not found', 404);
  }

  // Check blocked extensions
  const ext = path.extname(originalFilename).toLowerCase();
  if (BLOCKED_EXTENSIONS.has(ext)) {
    throw new AppError(
      ERROR_CODES.VALIDATION_ERROR,
      `File extension ${ext} is blocked`,
      400,
    );
  }

  // Check declared MIME
  if (!isAllowedMime(declaredMime)) {
    throw new AppError(
      ERROR_CODES.VALIDATION_ERROR,
      `MIME type ${declaredMime} is not allowed`,
      400,
    );
  }

  // Validate magic bytes
  await validateMagicBytes(fileBuffer, declaredMime);

  // Generate UUID filename (preserve extension for Content-Type on download)
  const uuidName = `${randomUUID()}${ext}`;
  const fullPath = path.join(path.resolve(env.UPLOAD_DIR), uuidName);

  // Write to disk
  await writeFile(fullPath, fileBuffer);

  // Build metadata
  const metadata: Record<string, unknown> = {};

  // PDF text extraction (async, non-blocking)
  if (declaredMime === 'application/pdf') {
    const extractedText = await extractPdfText(fileBuffer);
    if (extractedText !== null) {
      metadata.extractedText = extractedText;
    }
  }

  // Insert DB record
  const [record] = await db
    .insert(projectFiles)
    .values({
      projectId,
      filename: originalFilename,
      filepath: uuidName,
      mimeType: declaredMime,
      sizeBytes: fileBuffer.length,
      uploadedBy,
      metadata,
    })
    .returning();

  await broadcastEvent(WS_EVENTS.PROJECT_FILE_UPLOADED, {
    id: record.id,
    projectId,
    filename: originalFilename,
    mimeType: declaredMime,
    sizeBytes: fileBuffer.length,
  });

  return record;
}

// ─── List project files ─────────────────────────────────

export async function getProjectFiles(projectId: string) {
  return await db
    .select({
      id: projectFiles.id,
      projectId: projectFiles.projectId,
      filename: projectFiles.filename,
      mimeType: projectFiles.mimeType,
      sizeBytes: projectFiles.sizeBytes,
      uploadedBy: projectFiles.uploadedBy,
      createdAt: projectFiles.createdAt,
    })
    .from(projectFiles)
    .where(eq(projectFiles.projectId, projectId));
}

// ─── Get file by ID (for download) ─────────────────────

export async function getFileById(fileId: string) {
  const [file] = await db
    .select()
    .from(projectFiles)
    .where(eq(projectFiles.id, fileId))
    .limit(1);

  if (!file) {
    throw new AppError(ERROR_CODES.NOT_FOUND, 'File not found', 404);
  }

  return file;
}

export function getFileDiskPath(filepath: string): string {
  return path.join(path.resolve(env.UPLOAD_DIR), filepath);
}

// ─── Delete file ────────────────────────────────────────

export async function deleteFile(fileId: string) {
  const [file] = await db
    .select()
    .from(projectFiles)
    .where(eq(projectFiles.id, fileId))
    .limit(1);

  if (!file) {
    throw new AppError(ERROR_CODES.NOT_FOUND, 'File not found', 404);
  }

  // Delete from filesystem
  const fullPath = getFileDiskPath(file.filepath);
  try {
    await unlink(fullPath);
  } catch {
    // File may already be deleted from disk — continue with DB cleanup
  }

  // Delete DB record
  await db.delete(projectFiles).where(eq(projectFiles.id, fileId));

  await broadcastEvent(WS_EVENTS.PROJECT_FILE_DELETED, {
    id: fileId,
    projectId: file.projectId,
    filename: file.filename,
  });

  return { id: fileId, filename: file.filename };
}
