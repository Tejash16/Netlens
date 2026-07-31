import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { join, dirname } from 'node:path';

/**
 * Object storage abstraction for offloaded flow bodies.
 *
 * Large captured bodies are NOT stored in Postgres (see schema notes) — they
 * are content-addressed and pushed to object storage, referenced from the
 * Flow JSON by `blobId`. In production this is S3 / Supabase Storage; for local
 * dev we ship a disk-backed implementation. The gateway/ingest path only ever
 * talks to this interface.
 */
export interface BlobStorage {
  /** store bytes, returning a content-addressed blob id (sha256) */
  put(data: Buffer, mimeType?: string): Promise<{ blobId: string; size: number; sha256: string }>;
  get(blobId: string): Promise<Buffer | null>;
  exists(blobId: string): Promise<boolean>;
  delete(blobId: string): Promise<void>;
}

export const BLOB_STORAGE = Symbol('BLOB_STORAGE');

/**
 * Local-disk implementation. Blobs are sharded by the first 2 hex chars of
 * their sha256 to keep directory fan-out sane.
 */
@Injectable()
export class LocalDiskBlobStorage implements BlobStorage {
  private readonly logger = new Logger(LocalDiskBlobStorage.name);
  private readonly root: string;

  constructor(@Inject(ConfigService) config: ConfigService) {
    this.root = config.get<string>('storage.localDir') ?? '.blobstore';
  }

  private pathFor(blobId: string): string {
    return join(this.root, blobId.slice(0, 2), blobId);
  }

  async put(data: Buffer): Promise<{ blobId: string; size: number; sha256: string }> {
    const sha256 = createHash('sha256').update(data).digest('hex');
    const blobId = sha256;
    const path = this.pathFor(blobId);
    // content addressed: if it already exists the bytes are identical, skip write
    if (!(await this.exists(blobId))) {
      await fs.mkdir(dirname(path), { recursive: true });
      await fs.writeFile(path, data);
      this.logger.debug(`stored blob ${blobId} (${data.length} bytes)`);
    }
    return { blobId, size: data.length, sha256 };
  }

  async get(blobId: string): Promise<Buffer | null> {
    try {
      return await fs.readFile(this.pathFor(blobId));
    } catch {
      return null;
    }
  }

  async exists(blobId: string): Promise<boolean> {
    try {
      await fs.access(this.pathFor(blobId));
      return true;
    } catch {
      return false;
    }
  }

  async delete(blobId: string): Promise<void> {
    try {
      await fs.unlink(this.pathFor(blobId));
    } catch {
      /* already gone */
    }
  }
}
