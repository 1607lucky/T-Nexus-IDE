import { useState } from 'react';
import { handleDropFiles } from './ContextChips';

export function useComposerDrag(
  onAddImage: (name: string, dataUrl: string) => void,
  onAddFile: (path: string) => void,
  onAddPaste?: (content: string) => void
) {
  const [dragging, setDragging] = useState(false);
  const onDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(true);
  };
  const onDragLeave = (e: React.DragEvent) => {
    if (e.currentTarget === e.target) {
      setDragging(false);
    }
  };
  const onDrop = (e: React.DragEvent<HTMLElement>) => {
    setDragging(false);
    handleDropFiles(e, onAddImage, onAddFile, onAddPaste);
  };
  return { dragging, onDragOver, onDragLeave, onDrop };
}
