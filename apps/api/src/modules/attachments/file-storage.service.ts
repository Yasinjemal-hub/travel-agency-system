import { Injectable, InternalServerErrorException, Logger, NotFoundException } from '@nestjs/common';
import { createReadStream, ReadStream, promises as fs } from 'fs';
import { randomUUID } from 'crypto';
import { dirname, isAbsolute, join, relative, resolve } from 'path';
import { safeErrorMessage } from '../../common/logging/redact';

/**
 * SRS 5.4: files live on local disk outside the web root (UPLOAD_DIR, a volume that the backup job copies). Names on disk are
 * random; the database keeps the path relative to UPLOAD_DIR.
 */
@Injectable()
export class FileStorageService {
  private readonly log = new Logger(FileStorageService.name);

  private root() {
    return resolve(process.env.UPLOAD_DIR || join(process.cwd(), 'uploads'));
  }

  private resolvePath(storagePath: string) {
    const full = resolve(this.root(), storagePath);
    const rel = relative(this.root(), full);
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) throw new NotFoundException({ code: 'FILE_NOT_FOUND', message: 'File not found' });
    return full;
  }

  async save(content: Buffer, extension: string, now = new Date()): Promise<string> {
    const storagePath = `${now.toISOString().slice(0, 7).replace('-', '/')}/${randomUUID()}.${extension}`;
    const full = this.resolvePath(storagePath);
    try {
      await fs.mkdir(dirname(full), { recursive: true });
      await fs.writeFile(full, content, { flag: 'wx', mode: 0o640 });
    } catch (e) {
      this.log.error(`file could not be stored: ${safeErrorMessage(e, 200)}`);
      await this.remove(storagePath);
      throw new InternalServerErrorException({ code: 'FILE_STORAGE_FAILED', message: 'The file could not be stored. Please try again.' });
    }
    return storagePath;
  }

  async open(storagePath: string): Promise<ReadStream> {
    const full = this.resolvePath(storagePath);
    try {
      await fs.access(full);
    } catch {
      this.log.error('a stored file is missing on disk');
      throw new NotFoundException({ code: 'FILE_MISSING', message: 'The stored file is missing; contact the administrator' });
    }
    return createReadStream(full);
  }

  /** Best effort: the database row is the source of truth, a leftover file is unreachable. */
  async remove(storagePath: string): Promise<void> {
    await fs.unlink(this.resolvePath(storagePath)).catch(() => undefined);
  }
}
