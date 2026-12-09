export interface SaveFileOptions {
  suggestedName: string;
  mimeType: string;
  description?: string;
  extensions?: string[];
}

type SaveFilePickerFn = (opts?: {
  suggestedName?: string;
  types?: Array<{ description?: string; accept: Record<string, string[]> }>;
}) => Promise<{
  createWritable: () => Promise<{
    write: (data: Blob) => Promise<void>;
    close: () => Promise<void>;
  }>;
}>;

/**
 * Prompts the user to choose where to save a file via the native "Save As"
 * dialog (File System Access API) when supported, falling back to a standard
 * browser download otherwise. Returns `false` if the user cancelled.
 */
export async function saveFileWithPicker(
  blob: Blob,
  { suggestedName, mimeType, description, extensions }: SaveFileOptions,
): Promise<boolean> {
  const picker = (window as unknown as { showSaveFilePicker?: SaveFilePickerFn })
    .showSaveFilePicker;

  if (typeof picker === 'function') {
    try {
      const handle = await picker({
        suggestedName,
        types: extensions?.length
          ? [
              {
                description: description ?? suggestedName,
                accept: { [mimeType]: extensions },
              },
            ]
          : undefined,
      });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return true;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return false;
      }
      // Fall back to standard download if picker fails unexpectedly
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = suggestedName;
  a.click();
  URL.revokeObjectURL(url);
  return true;
}
