// Project File API routes (#43) — upload, list, download, delete
import type { FastifyInstance } from 'fastify';
import fs from 'node:fs';
import { successResponse } from '../plugins/response.js';
import {
  uploadFile,
  getProjectFiles,
  getFileById,
  getFileDiskPath,
  deleteFile,
} from '../services/file.js';

const MAX_FILE_SIZE = 50 * 1024 * 1024; // 50MB

async function projectFileRoutes(app: FastifyInstance): Promise<void> {
  // POST /api/projects/:id/files — multipart upload (max 50MB)
  app.post<{ Params: { id: string } }>(
    '/api/projects/:id/files',
    async (request, reply) => {
      const data = await request.file({ limits: { fileSize: MAX_FILE_SIZE } });
      if (!data) {
        return reply.status(400).send(
          successResponse(null, { error: 'No file uploaded' }),
        );
      }

      // Consume the stream into a buffer
      const chunks: Buffer[] = [];
      for await (const chunk of data.file) {
        chunks.push(chunk);
      }
      const buffer = Buffer.concat(chunks);

      // Check if file was truncated (exceeded size limit)
      if (data.file.truncated) {
        return reply.status(400).send({
          success: false,
          data: null,
          error: {
            code: 'VALIDATION_ERROR',
            message: `File exceeds maximum size of ${MAX_FILE_SIZE / (1024 * 1024)}MB`,
          },
          meta: null,
        });
      }

      const record = await uploadFile(
        request.params.id,
        buffer,
        data.filename,
        data.mimetype,
      );

      return successResponse(record);
    },
  );

  // GET /api/projects/:id/files — list project files
  app.get<{ Params: { id: string } }>(
    '/api/projects/:id/files',
    async (request) => {
      const files = await getProjectFiles(request.params.id);
      return successResponse(files);
    },
  );

  // GET /api/files/:fileId/download — download file with security headers
  app.get<{ Params: { fileId: string } }>(
    '/api/files/:fileId/download',
    async (request, reply) => {
      const file = await getFileById(request.params.fileId);
      const diskPath = getFileDiskPath(file.filepath);

      // Verify file exists on disk
      if (!fs.existsSync(diskPath)) {
        return reply.status(404).send({
          success: false,
          data: null,
          error: { code: 'NOT_FOUND', message: 'File not found on disk' },
          meta: null,
        });
      }

      const stream = fs.createReadStream(diskPath);

      return reply
        .header('Content-Type', file.mimeType)
        .header('Content-Disposition', `attachment; filename="${encodeURIComponent(file.filename)}"`)
        .header('X-Content-Type-Options', 'nosniff')
        .header('Content-Length', file.sizeBytes)
        .send(stream);
    },
  );

  // DELETE /api/files/:fileId — delete file from disk + DB
  app.delete<{ Params: { fileId: string } }>(
    '/api/files/:fileId',
    async (request) => {
      const result = await deleteFile(request.params.fileId);
      return successResponse(result);
    },
  );
}

export default projectFileRoutes;
