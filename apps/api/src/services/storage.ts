import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { ALLOWED_EXTENSIONS } from '@groundly/shared';
import { env, isNeonStorageEnabled } from '../config/env.js';

const PRESIGN_EXPIRY_SECONDS = 600; // 10 minutes
const DOWNLOAD_EXPIRY_SECONDS = 60;
const STORED_OBJECT_FILENAME_RE =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(\.[a-z0-9]+)$/i;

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

function parseS3Path(storagePath: string): { bucket: string; key: string } | null {
  if (!storagePath.startsWith('s3://')) {
    return null;
  }
  const withoutScheme = storagePath.slice('s3://'.length);
  const slashIdx = withoutScheme.indexOf('/');
  if (slashIdx <= 0 || slashIdx >= withoutScheme.length - 1) {
    return null;
  }
  return {
    bucket: withoutScheme.slice(0, slashIdx),
    key: withoutScheme.slice(slashIdx + 1),
  };
}

export async function createPresignedUploadUrl(params: {
  userId: string;
  ext: string;
  contentType: string;
}): Promise<{ uploadUrl: string; storagePath: string } | null> {
  const s3 = getNeonS3Client();
  if (!s3) {
    return null;
  }

  const objectKey = `${params.userId}/${crypto.randomUUID()}${params.ext}`;
  const command = new PutObjectCommand({
    Bucket: env.NEON_STORAGE_BUCKET,
    Key: objectKey,
    ContentType: params.contentType,
  });

  const uploadUrl = await getSignedUrl(s3, command, {
    expiresIn: PRESIGN_EXPIRY_SECONDS,
  });

  return {
    uploadUrl,
    storagePath: `s3://${env.NEON_STORAGE_BUCKET}/${objectKey}`,
  };
}

/**
 * Short-lived link to an original file; null when files are on local disk.
 * Callers must first check that the version belongs to the user.
 */
export async function createPresignedDownloadUrl(
  storagePath: string,
  userId: string
): Promise<string | null> {
  const s3 = getNeonS3Client();
  const parsed = parseS3Path(storagePath);
  if (!s3 || !parsed) {
    return null;
  }
  if (!isOwnedStoragePath(storagePath, userId)) {
    throw new Error('Stored file path does not belong to this user.');
  }
  return getSignedUrl(
    s3,
    new GetObjectCommand({
      Bucket: parsed.bucket,
      Key: parsed.key,
      // Never let a browser open an uploaded file as a page.
      ResponseContentDisposition: 'attachment',
    }),
    { expiresIn: DOWNLOAD_EXPIRY_SECONDS }
  );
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

/** Object size without downloading it; null for local files. */
export async function getStoredObjectSize(
  storagePath: string
): Promise<number | null> {
  const parsed = parseS3Path(storagePath);
  const s3 = getNeonS3Client();
  if (!parsed || !s3) {
    return null;
  }
  const head = await s3.send(
    new HeadObjectCommand({ Bucket: parsed.bucket, Key: parsed.key })
  );
  return head.ContentLength ?? null;
}

export async function readStoredDocument(storagePath: string): Promise<Buffer> {
  if (storagePath.startsWith('s3://')) {
    const s3 = getNeonS3Client();
    if (!s3) {
      throw new Error('Object storage is not configured on this server.');
    }
    const parsed = parseS3Path(storagePath);
    if (!parsed) {
      throw new Error('Invalid S3 storage path.');
    }
    const response = await s3.send(
      new GetObjectCommand({
        Bucket: parsed.bucket,
        Key: parsed.key,
      })
    );
    if (!response.Body) {
      throw new Error('Stored document object could not be read.');
    }
    const bytes = await response.Body.transformToByteArray();
    return Buffer.from(bytes);
  }

  return fs.readFile(storagePath);
}

export function isOwnedStoragePath(
  storagePath: string,
  userId: string
): boolean {
  if (
    !userId ||
    userId.includes('/') ||
    userId.includes('\\') ||
    userId.includes('..') ||
    !env.NEON_STORAGE_BUCKET
  ) {
    return false;
  }

  if (
    storagePath.includes('..') ||
    storagePath.includes('\\') ||
    storagePath.includes('\0')
  ) {
    return false;
  }

  const expectedPrefix = `s3://${env.NEON_STORAGE_BUCKET}/${userId}/`;
  if (!storagePath.startsWith(expectedPrefix)) {
    return false;
  }

  const objectFilename = storagePath.slice(expectedPrefix.length);
  if (objectFilename.includes('/')) {
    return false;
  }

  const match = STORED_OBJECT_FILENAME_RE.exec(objectFilename);
  if (!match) {
    return false;
  }

  const ext = (match[2] ?? '').toLowerCase();
  return (ALLOWED_EXTENSIONS as readonly string[]).includes(ext);
}

const DELETE_ATTEMPTS = 3;

/**
 * Removes the original file. Returns false, and logs the path, when the file
 * may still exist, so a failed cleanup is never reported as a full delete.
 */
export async function deleteStoredDocument(
  storagePath: string
): Promise<boolean> {
  for (let attempt = 1; attempt <= DELETE_ATTEMPTS; attempt++) {
    try {
      await removeStoredFile(storagePath);
      return true;
    } catch (err) {
      if (attempt === DELETE_ATTEMPTS) {
        console.error(
          `[storage] could not delete ${storagePath}:`,
          err instanceof Error ? err.message : 'unknown error'
        );
      } else {
        await new Promise((resolve) => setTimeout(resolve, attempt * 200));
      }
    }
  }
  return false;
}

async function removeStoredFile(storagePath: string): Promise<void> {
  const parsed = parseS3Path(storagePath);
  if (!parsed) {
    await fs.rm(storagePath, { force: true });
    return;
  }
  const s3 = getNeonS3Client();
  if (!s3) {
    throw new Error('Object storage is not configured on this server.');
  }
  await s3.send(
    new DeleteObjectCommand({ Bucket: parsed.bucket, Key: parsed.key })
  );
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
    `groundly-${crypto.randomUUID()}${ext}`
  );
  await fs.writeFile(tempPath, buffer);
  try {
    return await operation(tempPath);
  } finally {
    await fs.unlink(tempPath).catch(() => undefined);
  }
}
