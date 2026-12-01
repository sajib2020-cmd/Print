import { useRef } from 'react';
import { Camera, Image as ImageIcon } from 'lucide-react';

interface Props {
  multiple?: boolean;
  accept?: string;
  disabled?: boolean;
  onFiles: (files: File[]) => void;
}

/** Camera and Gallery buttons backed by two hidden file inputs. */
export default function UploadSlot({ multiple, accept = 'image/*', disabled, onFiles }: Props) {
  const camera = useRef<HTMLInputElement>(null);
  const gallery = useRef<HTMLInputElement>(null);
  const picked = (input: HTMLInputElement) => {
    const files = Array.from(input.files ?? []);
    input.value = ''; // allow choosing the same file again
    if (files.length) onFiles(files);
  };
  return (
    <div className="grid grid-cols-2 gap-3">
      <button type="button" disabled={disabled} className="btn flex-col bg-emerald-700 py-4 text-white" onClick={() => camera.current?.click()}>
        <Camera size={28} />
        <span>ক্যামেরা<span className="block text-xs font-normal opacity-80">Camera</span></span>
      </button>
      <button type="button" disabled={disabled} className="btn-ghost flex-col py-4" onClick={() => gallery.current?.click()}>
        <ImageIcon size={28} />
        <span>গ্যালারি<span className="block text-xs font-normal text-slate-500">{multiple ? 'Gallery / Files' : 'Gallery'}</span></span>
      </button>
      <input ref={camera} data-testid="camera" type="file" accept="image/*" capture="environment" hidden onChange={(e) => picked(e.currentTarget)} />
      <input ref={gallery} data-testid="gallery" type="file" accept={accept} multiple={multiple} hidden onChange={(e) => picked(e.currentTarget)} />
    </div>
  );
}
