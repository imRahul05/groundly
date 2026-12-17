import { getFileKind, getFileLabel } from '@/lib/file-kind';
import { cn } from '@/lib/utils';

const KIND_COLOR = {
  pdf: 'text-[#c0392b]',
  docx: 'text-[#2f6fd6]',
  csv: 'text-[#1d8a4e]',
  other: 'text-muted-foreground',
} as const;

/** A small page with the file type written at the bottom. */
export function FileIcon({ filename, small = false }: { filename: string; small?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'grid shrink-0 place-items-end justify-items-center rounded-[7px] border border-line2 bg-card pb-[5px] font-mono leading-none font-semibold uppercase',
        small ? 'h-9 w-[30px] text-[8.5px]' : 'h-[42px] w-9 text-[9.5px]',
        KIND_COLOR[getFileKind(filename)]
      )}
    >
      {getFileLabel(filename)}
    </span>
  );
}
