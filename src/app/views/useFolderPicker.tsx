import { useRef } from 'react';
import { toast } from 'sonner';
import { FileListSource, pickDirectory, supportsDirectoryPicker } from '@/core/fs/browserSources';
import type { ProjectSource } from '@/core/fs/types';

/**
 * Opening a project folder: the folder dialog in Chrome and Edge, a hidden <input webkitdirectory> elsewhere. Render
 * `input` once; call `open` from a click (browsers only show the dialog for a user action).
 */
export function useFolderPicker(onOpen: (source: ProjectSource) => void, onEmpty: (folder?: string) => void) {
  const inputRef = useRef<HTMLInputElement>(null);
  const canPick = supportsDirectoryPicker();

  const open = async () => {
    if (!canPick) return inputRef.current?.click();
    try {
      const src = await pickDirectory();
      if (src) onOpen(src);
    } catch (e) {
      toast.error('Could not open the folder', { description: e instanceof Error ? e.message : String(e) });
    }
  };

  const input = (
    <input
      ref={inputRef}
      type="file"
      className="sr-only"
      tabIndex={-1}
      aria-hidden="true"
      data-testid="folder-input"
      {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
      onChange={(e) => {
        const files = e.currentTarget.files;
        // An empty folder gives an empty list (and no folder name).
        if (files?.length) onOpen(new FileListSource(Array.from(files)));
        else if (files) onEmpty();
        e.currentTarget.value = '';
      }}
    />
  );
  return { open, input, canPick };
}
