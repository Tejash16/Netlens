import { Global, Module } from '@nestjs/common';
import { BLOB_STORAGE, LocalDiskBlobStorage } from './blob-storage';

/**
 * Binds the BlobStorage interface token to the configured driver. Swap the
 * provider here for an S3 implementation without touching any consumer.
 */
@Global()
@Module({
  providers: [{ provide: BLOB_STORAGE, useClass: LocalDiskBlobStorage }],
  exports: [BLOB_STORAGE],
})
export class StorageModule {}
