import { Info, Upload } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ResourceUrlField,
  type ResourceUrlFieldProps,
} from './resource-url-field';

const SHADER_PRESETS = [
  'Code Data',
  'Liquid Glass',
  'Metal Rim',
  'Extruded Metal',
  'Liquid Holo',
  'Aurora',
];

interface ShaderContentProps extends Omit<
  ResourceUrlFieldProps,
  'placeholder'
> {
  uploadLabel: string;
  onUpload: (url: string) => void;
  children?: ReactNode;
}

/** Shared resource controls for a shader. */
export function ShaderContent({
  uploadLabel,
  onUpload,
  children,
  ...address
}: ShaderContentProps) {
  const fileInput = useRef<HTMLInputElement>(null);
  const reader = useRef<FileReader | null>(null);
  const [uploadError, setUploadError] = useState<string>();
  const resetKey = address.resetKey;

  useEffect(() => {
    setUploadError(undefined);
    return () => {
      reader.current?.abort();
      reader.current = null;
    };
  }, [resetKey]);

  const cancelUpload = () => {
    reader.current?.abort();
    reader.current = null;
  };

  const upload = (file: File) => {
    cancelUpload();
    setUploadError(undefined);

    // The loader already accepts data URLs. The uploaded shader then travels
    // with the design, including when an untitled design is saved elsewhere.
    const pending = new FileReader();
    reader.current = pending;
    pending.onload = () => {
      if (reader.current !== pending) return;
      reader.current = null;
      onUpload(String(pending.result));
    };
    pending.onerror = () => {
      if (reader.current !== pending) return;
      reader.current = null;
      setUploadError('无法读取着色器文件');
    };
    pending.readAsDataURL(file);
  };

  return (
    <div
      className="flex flex-col gap-3"
      onChangeCapture={(event) => {
        if (event.target !== fileInput.current) cancelUpload();
      }}
      onKeyDownCapture={(event) => {
        if (event.key === 'Escape') cancelUpload();
      }}
    >
      <div className="flex items-center gap-2">
        <ResourceUrlField
          {...address}
          placeholder="着色器路径或 URL"
          error={uploadError ?? address.error}
          onRetry={uploadError === undefined ? address.onRetry : undefined}
          onPreview={(url) => {
            setUploadError(undefined);
            address.onPreview(url);
          }}
        />
        <input
          ref={fileInput}
          type="file"
          hidden
          accept=".frag,.glsl,.fs,.fsh,.txt"
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file !== undefined) upload(file);
          }}
        />
        <button
          type="button"
          aria-label={uploadLabel}
          onClick={() => fileInput.current?.click()}
          className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-[#F4F4F5] text-[#54545A]"
        >
          <Upload size={14} aria-hidden="true" />
        </button>
      </div>
      {children}
      <div className="grid grid-cols-2 gap-2">
        {SHADER_PRESETS.map((preset) => (
          <button
            key={preset}
            type="button"
            disabled
            className="h-10 rounded-md bg-[#F4F4F5] px-[9px] text-left text-[10.5px] text-[#1C1C1F]"
          >
            {preset}
          </button>
        ))}
      </div>
      <button
        type="button"
        disabled
        className="h-8 rounded-lg bg-[#F4F4F5] text-[11px] text-[#3A3A40]"
      >
        着色器库...
      </button>
      <p className="flex gap-1.5 text-[10.5px]/[1.5] text-[#8C8C91]">
        <Info
          size={12}
          className="shrink-0 text-[#A5A5AB]"
          aria-hidden="true"
        />
        <span>
          提示：你可以让 Agent
          根据你的描述生成着色器，或在素材库中找到更多着色器。
        </span>
      </p>
    </div>
  );
}
