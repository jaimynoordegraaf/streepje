/** Een bestand laten downloaden vanuit de browser. */
export function download(filename: string, content: string | Uint8Array, mimeType: string): void {
  // Een nieuwe kopie als gewone ArrayBuffer, want een Blob wil geen gedeelde buffer.
  const part: BlobPart = typeof content === 'string' ? content : new Uint8Array(content).buffer;
  const url = URL.createObjectURL(new Blob([part], { type: mimeType }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** "Lopende rekening 2026" -> "lopende-rekening-2026", voor in een bestandsnaam. */
export function slugify(text: string): string {
  const slug = text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'lijst';
}
