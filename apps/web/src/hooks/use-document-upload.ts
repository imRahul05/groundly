'use client';

import { toast } from 'sonner';
import { useDocuments } from '@/hooks/use-documents';

/**
 * Uploads one or more files and says how each went. Shared by the Library,
 * the new chat screen and the command palette, so every upload behaves alike.
 */
export function useDocumentUpload() {
  const { uploadMutation } = useDocuments(true);

  async function uploadFiles(
    files: FileList | File[] | null,
    targetDocumentId?: string
  ): Promise<void> {
    if (!files || files.length === 0) return;

    for (const file of Array.from(files)) {
      try {
        const res = await uploadMutation.mutateAsync({ file, targetDocumentId });
        if (res.deduplicated) {
          toast.info(
            `File matches the active v${res.versionNumber} — already indexed (no duplicate created).`
          );
        } else if (res.isNewVersion) {
          toast.success(
            `Uploaded v${res.versionNumber} of "${file.name}". Previous version remains active until indexing completes.`
          );
        } else {
          toast.success(`Uploaded "${file.name}". Parsing and indexing started.`);
        }
      } catch (err) {
        toast.error(
          err instanceof Error ? err.message : `Failed to upload ${file.name}`
        );
      }
    }
  }

  return { uploadFiles, isUploading: uploadMutation.isPending };
}

export const UPLOAD_ACCEPT = '.pdf,.docx,.md,.txt,.csv';
