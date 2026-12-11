import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  DeleteObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { env, isNeonStorageEnabled } from '../config/env.js';

let cachedS3Client: S3Client | null = null;

function getNeonS3Client(): S3Client | null {
  if (!isNeonStorageEnabled()) {
    return null;
  }
  if (!cachedS3Client) {
    cachedS3Client = new S3Client({
      region: env.AWS_REGION,
      endpoint: env.AWS_ENDPOINT_URL_S3,
      credentials: {
        accessKeyId: env.AWS_ACCESS_KEY_ID,
        secretAccessKey: env.AWS_SECRET_ACCESS_KEY,
      },
      forcePathStyle: true,
      requestChecksumCalculation: 'WHEN_REQUIRED',
    });
  }
  return cachedS3Client;
}

export async function storeRawDocument(params: {
  userId: string;
  ext: string;
  buffer: Buffer;
  contentType: string;
}): Promise<string> {
  const { userId, ext, buffer, contentType } = params;
  const objectKey = `${userId}/${crypto.randomUUID()}${ext}`;
  const s3 = getNeonS3Client();

  if (s3) {
    await s3.send(
      new PutObjectCommand({
        Bucket: env.NEON_STORAGE_BUCKET,
        Key: objectKey,
        Body: buffer,
        ContentType: contentType,
      })
    );
    return `s3://${env.NEON_STORAGE_BUCKET}/${objectKey}`;
  }

  const userDir = path.join(env.UPLOAD_DIR, userId);
  await fs.mkdir(userDir, { recursive: true });
  const localPath = path.join(userDir, path.basename(objectKey));
  await fs.writeFile(localPath, buffer);
  return localPath;
}

export async function deleteStoredDocument(storagePath: string): Promise<void> {
  if (storagePath.startsWith('s3://')) {
    const s3 = getNeonS3Client();
    if (!s3) {
      return;
    }
    const withoutScheme = storagePath.slice('s3://'.length);
    const slashIdx = withoutScheme.indexOf('/');
    if (slashIdx <= 0) {
      return;
    }
    const bucket = withoutScheme.slice(0, slashIdx);
    const key = withoutScheme.slice(slashIdx + 1);
    await s3
      .send(new DeleteObjectCommand({ Bucket: bucket, Key: key }))
      .catch(() => undefined);
    return;
  }

  await fs.unlink(storagePath).catch(() => undefined);
}

/**
 * Materializes a buffer to a short-lived temp file for stream-based parsers
 * (such as LlamaParse) and guarantees cleanup in `finally`.
 */
export async function withTempFile<T>(
  buffer: Buffer,
  ext: string,
  operation: (tempFilePath: string) => Promise<T>
): Promise<T> {
  const tempPath = path.join(
    os.tmpdir(),
    `verilens-${crypto.randomUUID()}${ext}`
  );
  await fs.writeFile(tempPath, buffer);
  try {
    return await operation(tempPath);
  } finally {
    await fs.unlink(tempPath).catch(() => undefined);
  }
}
