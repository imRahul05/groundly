'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import {
  ALLOWED_CHAT_IMAGE_TYPES,
  MAX_CHAT_IMAGE_ATTACHMENTS,
  MAX_CHAT_IMAGE_BYTES,
  MAX_REFERENCE_URLS,
  referenceUrlSchema,
  type ChatImageAttachment,
} from '@groundly/shared';

type AllowedImageMediaType = (typeof ALLOWED_CHAT_IMAGE_TYPES)[number];

function isAllowedImageType(type: string): type is AllowedImageMediaType {
  return (ALLOWED_CHAT_IMAGE_TYPES as readonly string[]).includes(type);
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Could not read image file'));
      }
    };
    reader.onerror = () => reject(new Error('Could not read image file'));
    reader.readAsDataURL(file);
  });
}

export interface ChatAttachmentsController {
  images: ChatImageAttachment[];
  referenceUrls: string[];
  isWebSearchEnabled: boolean;
  addImageFiles: (files: FileList | readonly File[]) => Promise<void>;
  removeImage: (id: string) => void;
  clearImages: () => void;
  addReferenceUrl: (rawUrl: string) => boolean;
  removeReferenceUrl: (url: string) => void;
  clearReferenceUrls: () => void;
  toggleWebSearch: () => void;
}

export function useChatAttachments(): ChatAttachmentsController {
  const [images, setImages] = useState<ChatImageAttachment[]>([]);
  const [referenceUrls, setReferenceUrls] = useState<string[]>([]);
  const [isWebSearchEnabled, setIsWebSearchEnabled] = useState(false);

  async function addImageFiles(fileList: FileList | readonly File[]) {
    const incoming = Array.from(fileList);
    if (incoming.length === 0) return;

    const remaining = MAX_CHAT_IMAGE_ATTACHMENTS - images.length;
    if (remaining <= 0) {
      toast.error(
        `You can attach up to ${MAX_CHAT_IMAGE_ATTACHMENTS} images per message.`
      );
      return;
    }

    const accepted: ChatImageAttachment[] = [];
    for (const file of incoming.slice(0, remaining)) {
      if (!isAllowedImageType(file.type)) {
        toast.error(
          `${file.name}: unsupported image format. Use PNG, JPEG, WebP, or GIF.`
        );
        continue;
      }
      if (file.size > MAX_CHAT_IMAGE_BYTES) {
        toast.error(`${file.name}: image must be 5 MB or smaller.`);
        continue;
      }
      try {
        const dataUrl = await readFileAsDataUrl(file);
        accepted.push({
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          filename: file.name,
          mediaType: file.type,
          dataUrl,
        });
      } catch {
        toast.error(`Could not read ${file.name}.`);
      }
    }

    if (accepted.length > 0) {
      setImages((prev) =>
        [...prev, ...accepted].slice(0, MAX_CHAT_IMAGE_ATTACHMENTS)
      );
    }
  }

  function removeImage(id: string) {
    setImages((prev) => prev.filter((item) => item.id !== id));
  }

  function clearImages() {
    setImages([]);
  }

  function addReferenceUrl(rawUrl: string): boolean {
    const trimmed = rawUrl.trim();
    const withScheme = /^https?:\/\//i.test(trimmed)
      ? trimmed
      : `https://${trimmed}`;
    const parsed = referenceUrlSchema.safeParse(withScheme);
    if (!parsed.success) {
      toast.error('Enter a valid http:// or https:// URL.');
      return false;
    }
    if (referenceUrls.includes(parsed.data)) {
      return true;
    }
    if (referenceUrls.length >= MAX_REFERENCE_URLS) {
      toast.error(
        `You can attach up to ${MAX_REFERENCE_URLS} reference links per message.`
      );
      return false;
    }
    setReferenceUrls((prev) => [...prev, parsed.data]);
    return true;
  }

  function removeReferenceUrl(url: string) {
    setReferenceUrls((prev) => prev.filter((item) => item !== url));
  }

  function clearReferenceUrls() {
    setReferenceUrls([]);
  }

  function toggleWebSearch() {
    setIsWebSearchEnabled((prev) => !prev);
  }

  return {
    images,
    referenceUrls,
    isWebSearchEnabled,
    addImageFiles,
    removeImage,
    clearImages,
    addReferenceUrl,
    removeReferenceUrl,
    clearReferenceUrls,
    toggleWebSearch,
  };
}
